#!/usr/bin/env python3
"""Workspace diagnostics, Claude configuration preview and local Vision installation (Python 3.10+).

Run doctor or claude with the path of a trusted Roccia MCP folder. No workspace
code is executed. Only install-vision writes to the workspace. Review the printed
entries before merging with client settings.
"""
from __future__ import annotations

import argparse
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
from tempfile import TemporaryDirectory
import unicodedata
from zipfile import BadZipFile, ZipFile

NAMES = {"audio": "Roccia Audio", "vision": "Roccia Vision"}
SERVERS = {"audio": "roccia-mcp", "vision": "roccia-visions"}
PYTHON = "Scripts/python.exe" if os.name == "nt" else "bin/python"
ENV_KEYS = {"ROCCIA_STUDIO_DIR": "audio", "ROCCIA_MUSIC_DIR": "audio",
            "ROCCIA_VISION_DIR": "vision", "VISIONS_HOME": "vision"}


def local_file(folder: Path, file: str) -> bool:
    path = folder / file
    return path.is_file() and path.resolve().is_relative_to(folder)


def read_metadata(folder: Path, file: str) -> str:
    path = folder / file
    if not local_file(folder, file) or path.stat().st_size > 65536:
        raise ValueError(f"Missing, external or oversized {file}")
    return path.read_text(encoding="utf-8")


def manifest(root: Path) -> dict:
    """The manifest describes the shipped layout. It cannot provide commands or select paths."""
    path = root / "roccia.json"
    if not path.exists() and not path.is_symlink():
        return {}
    doc = json.loads(read_metadata(root, "roccia.json"))
    if not isinstance(doc, dict) or doc.get("schema") != "roccia.workspace/1":
        raise ValueError("Unsupported roccia.json schema")
    modules = doc.get("modules")
    if not isinstance(modules, dict):
        raise ValueError("Expected modules in roccia.json")
    for key, entry in modules.items():
        if (key not in NAMES or not isinstance(entry, dict) or entry.get("root") != NAMES[key]
                or not isinstance(entry.get("version"), str) or not entry["version"].strip()):
            raise ValueError("Invalid module name, root or version in roccia.json")
    return modules


def optional_slot(path: Path) -> bool:
    """Only a genuinely empty directory qualifies, including hidden entries."""
    return (not path.is_symlink() and path.is_dir() and path.resolve() == path
            and next(path.iterdir(), None) is None)


def vision_release() -> dict:
    # Trust only the catalog shipped beside the portal CLI, never workspace metadata.
    from scripts.build import check_vision
    catalog = json.loads(read_metadata(Path(__file__).resolve().parent, "catalog.json"))
    if not isinstance(catalog, dict) or catalog.get("schema") != "roccia.catalog/1":
        raise ValueError("Invalid portal catalog")
    modules = catalog.get("modules")
    entry = modules.get("vision") if isinstance(modules, dict) else None
    if not isinstance(entry, dict) or entry.get("access") != "public":
        raise ValueError("No official Vision release in the portal catalog")
    check_vision(entry)
    return entry


def unpack_vision(archive: ZipFile, folder: Path) -> None:
    seen = set()
    for item in archive.infolist():
        name = item.orig_filename
        top, sep, rest = name.partition("/")
        if top != NAMES["vision"] or not sep or name != item.filename or "\\" in name:
            raise ValueError("Unexpected Vision ZIP root or path")
        mode = stat.S_IFMT(item.external_attr >> 16)
        if mode not in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG):
            raise ValueError("Unsupported Vision ZIP entry")
        if item.is_dir() and item.file_size:
            raise ValueError("Nonempty directory entry")
        key = unicodedata.normalize("NFC", name.removesuffix("/")).casefold()
        if key in seen:
            raise ValueError("Duplicate Vision ZIP entry")
        seen.add(key)
        if not rest:
            continue
        parts = rest.removesuffix("/").split("/")
        if any(not part or part.endswith((".", " ")) or ":" in part for part in parts):
            raise ValueError("Invalid Vision ZIP path")
        dest = folder.joinpath(*parts)
        if item.is_dir():
            dest.mkdir(parents=True, exist_ok=True)
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(item) as source, dest.open("xb") as target:
                shutil.copyfileobj(source, target)
            if item.external_attr >> 16 & 0o111:
                dest.chmod(0o755)


def install_vision(root: Path, archive: Path) -> dict:
    """Populate an existing empty slot from one verified, local public release."""
    root = root.expanduser().resolve(strict=True)
    slot = root / NAMES["vision"]
    if not optional_slot(slot):
        raise ValueError("Prepare an empty Roccia Vision directory. Existing data will not be replaced.")
    if "vision" in manifest(root) or (root / "motore").exists() or (root / "motore").is_symlink():
        raise ValueError("Check the existing or legacy installation before continuing.")
    lock = vision_release()
    archive = archive.expanduser()
    if not archive.is_file() or archive.stat().st_size != lock["bytes"]:
        raise ValueError("Vision archive size differs from catalog.json")
    data = archive.read_bytes()
    if len(data) != lock["bytes"] or sha256(data).hexdigest() != lock["sha256"]:
        raise ValueError("Vision archive differs from catalog.json")
    # Read the same bytes we verified. Publish only after every file has been checked.
    with TemporaryDirectory(dir=root, prefix=".vision-") as tmp:
        staged = Path(tmp) / NAMES["vision"]
        staged.mkdir()
        with ZipFile(BytesIO(data)) as package:
            unpack_vision(package, staged)
        info = vision_info(staged)
        if info["status"] == "incomplete" or info.get("version") != lock["version"]:
            raise ValueError("Incomplete Vision module or unexpected version")
        if not optional_slot(slot):
            raise ValueError("Vision destination changed during installation")
        if os.name == "nt":
            # Windows rename cannot replace even an empty directory.
            slot.rmdir()
            try:
                staged.rename(slot)
            except OSError:
                slot.mkdir(exist_ok=True)
                raise
        else:
            # POSIX rename refuses a nonempty destination, including a concurrent project.
            staged.rename(slot)
    return {**info, "root": str(slot)}


def candidates(root: Path, layout: str) -> dict:
    """Inspect known locations only. A modern workspace never borrows a neighbour's Vision."""
    audio = root / NAMES["audio"]
    vision = root / NAMES["vision"]
    old = root / "motore"
    paths = {"audio": [], "vision": []}
    if layout != "legacy":
        paths["audio"].append(audio)
        if not optional_slot(vision):
            paths["vision"].append(vision)
    if layout != "modules" and (old.exists() or old.is_symlink()):
        paths["audio"].append(root)
        sibling = root.parent / NAMES["vision"]
        if not optional_slot(sibling):
            paths["vision"].append(sibling)
        paths["vision"].extend([root.parent / "MCP Vision", root / "MCP Vision"])
    if root.name in (NAMES["vision"], "MCP Vision"):
        paths["vision"].append(root)
    return {key: list(dict.fromkeys(p.resolve() for p in options if p.exists() or p.is_symlink()))
            for key, options in paths.items()}


def audio_info(folder: Path, legacy: bool) -> dict:
    engine = folder / "motore"
    marker = local_file(folder, ".studio/locale")
    offline = ("Roccia MCP.html", "motore/libreria.json")
    result = {"marker": marker, "offlineFiles": all(local_file(folder, f) for f in offline)}
    files = ("motore/pyproject.toml", "motore/src/roccia_music/__main__.py",
             "motore/src/roccia_music/__init__.py", "motore/src/roccia_music/server.py")
    missing = [f for f in files if not local_file(folder, f)]
    if not marker and (not legacy or folder.name == NAMES["audio"]):
        missing.append(".studio/locale")
    if missing:
        return {**result, "status": "incomplete", "missing": missing}
    source = read_metadata(folder, "motore/src/roccia_music/__init__.py")
    version = re.search(r"""^__version__\s*=\s*["']([^"']+)["']""", source, re.M)
    if version:
        result["version"] = version.group(1)
    # Preserve the venv path. Resolving the interpreter symlink would bypass its site-packages.
    interpreters = [engine / name / PYTHON for name in (".venv", "venv")]
    found = [p for p in interpreters if p.is_file() and os.access(p, os.X_OK)]
    if not found:
        return {**result, "status": "setup-required", "missing": ["Python virtual environment"]}
    if len(found) > 1 and found[0].parent.resolve() != found[1].parent.resolve():
        return {**result, "status": "conflict", "candidates": list(map(str, found))}
    return {**result, "status": "configurable", "command": str(found[0])}


def vision_info(folder: Path) -> dict:
    files = ("package.json", "mcp/server.js", "engine/project.js")
    missing = [f for f in files if not local_file(folder, f)]
    guides = folder / "guides"
    if not guides.is_dir() or not guides.resolve().is_relative_to(folder) or not any(
            local_file(folder, str(guide.relative_to(folder))) for guide in guides.glob("*.md")):
        missing.append("guides/")
    if missing:
        return {"status": "incomplete", "missing": missing}
    package = json.loads(read_metadata(folder, "package.json"))
    if not isinstance(package, dict) or package.get("name") != "roccia-visions":
        raise ValueError("Unexpected Vision package.json")
    version = package.get("version")
    if not isinstance(version, str) or not version.strip():
        return {"status": "incomplete", "missing": ["package.json version"]}
    result = {"version": version}
    node = shutil.which("node")
    if not node:
        missing.append("Node.js on PATH")
    if not local_file(folder, "node_modules/@napi-rs/canvas/package.json"):
        missing.append("npm install")
    if missing:
        return {**result, "status": "setup-required", "missing": missing}
    return {**result, "status": "configurable", "command": str(Path(node).absolute())}


def inspect(root: Path, layout="auto") -> dict:
    root = root.expanduser().resolve()
    if not root.is_dir():
        raise ValueError("Choose an existing workspace folder")
    declared = manifest(root)
    modules, errors, warnings = {}, [], []
    report = {"workspace": str(root), "modules": modules, "errors": errors, "warnings": warnings,
              "clientConnection": "not-tested", "runtimeDependencies": "not-tested"}
    for key, paths in candidates(root, layout).items():
        if not paths:
            info = {"status": "absent"}
            if key == "vision" and layout != "legacy" and optional_slot(root / NAMES[key]):
                if key in declared:
                    info = {"status": "incomplete", "missing": ["declared Vision module"]}
                else:
                    info.update(optional=True, prepared=True, root=str(root / NAMES[key]))
        elif len(paths) > 1:
            info = {"status": "conflict", "candidates": list(map(str, paths))}
        else:
            folder = paths[0]
            info = audio_info(folder, folder == root) if key == "audio" else vision_info(folder)
            info["root"] = str(folder)
        modules[key] = info
        if key in declared:
            info["declaredVersion"] = declared[key]["version"]
            if info.get("version") != info["declaredVersion"] or not (root / NAMES[key]).exists():
                warnings.append(f"{key}: local files differ from roccia.json. Check the installed version.")
        if info["status"] == "conflict":
            errors.append(f"{key}: multiple installations. Select a single layout or environment.")
        elif info["status"] in ("incomplete", "setup-required"):
            warnings.append(f"{key}: {info['status']} ({', '.join(info['missing'])}). See the module setup guide.")
        if key == "audio" and info.get("offlineFiles") is False:
            warnings.append("Audio: check Roccia MCP.html and motore/libreria.json before opening Studio offline.")
    if all(info["status"] == "absent" for info in modules.values()):
        errors.append("No Audio or Vision installation found")
    # Reject conflicting explicit settings, including variables pointing at a different workspace.
    expected = environment(modules)
    for name in ENV_KEYS:
        setting = os.environ.get(name)
        if not setting:
            continue
        path = Path(setting).expanduser()
        if name not in expected or not path.is_absolute() or path.resolve() != Path(expected[name]).resolve():
            errors.append(f"{name} conflicts with this workspace. Check the override before continuing.")
    return report


def environment(modules: dict) -> dict:
    env = {}
    for name, key in ENV_KEYS.items():
        if modules[key]["status"] in ("configurable", "setup-required"):
            folder = Path(modules[key]["root"])
            env[name] = str(folder / "projects" if name == "VISIONS_HOME" else folder)
    return env


def claude(report: dict, profile=None) -> dict:
    if report["errors"]:
        raise ValueError(" ".join(report["errors"]))
    servers = {}
    for key, info in report["modules"].items():
        if info["status"] != "configurable":
            continue
        folder = Path(info["root"])
        env = environment(report["modules"])
        if key == "audio":
            # Use this copy's sources even after moving a workspace with an editable installation.
            env["PYTHONPATH"] = str(folder / "motore/src")
            args = ["-m", "roccia_music"]
        else:
            if profile:
                if profile not in ("ai", "full"):
                    raise ValueError("Invalid Vision profile")
                if os.environ.get("ROCCIA_VISION_TOOLS", profile) != profile:
                    raise ValueError("The chosen profile differs from ROCCIA_VISION_TOOLS.")
                env["ROCCIA_VISION_TOOLS"] = profile
            args = [str(folder / "mcp/server.js")]
            env.pop("ROCCIA_STUDIO_DIR", None)
        servers[SERVERS[key]] = {"command": info["command"], "args": args, "env": env}
    if not servers:
        raise ValueError("No configurable MCP server. Run doctor and finish module setup first.")
    return {"mcpServers": servers}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["doctor", "claude", "install-vision"])
    parser.add_argument("workspace", type=Path, default=Path.cwd(), nargs="?")
    parser.add_argument("--archive", type=Path, help="Local official RocciaVision.zip for install-vision only.")
    parser.add_argument("--layout", choices=["auto", "legacy", "modules"], default="auto",
                        help="Resolve a conflict by choosing root motore or nested modules.")
    parser.add_argument("--vision-profile", choices=["ai", "full"],
                        help="Preview the compact or complete tool list for an authorized Vision module.")
    args = parser.parse_args(argv)
    try:
        if args.command == "install-vision":
            if not args.archive or args.layout == "legacy" or args.vision_profile:
                raise ValueError("Use install-vision WORKSPACE --archive PATH_TO_ZIP")
            print(json.dumps(install_vision(args.workspace, args.archive), indent=2))
            return 0
        if args.archive:
            raise ValueError("--archive requires install-vision")
        report = inspect(args.workspace, args.layout)
        if args.command == "claude":
            for message in report["warnings"]:
                print(message, file=sys.stderr)
            print(json.dumps(claude(report, args.vision_profile), indent=2))
        else:
            print(json.dumps(report, indent=2))
            if report["errors"] or any(m["status"] == "incomplete" for m in report["modules"].values()):
                return 1
        return 0
    except (OSError, ValueError, RuntimeError, BadZipFile) as error:
        print(f"roccia: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
