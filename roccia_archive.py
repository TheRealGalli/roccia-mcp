"""Private project snapshots and opt-in removal of verified duplicate outputs.

Python 3.10+, standard library only. Never import or execute a project's code.
See ARCHIVE.md for the command and recovery procedure.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys
import tempfile


ARCHIVE = ".roccia-archive"
SCHEMA = "roccia.archive/1"
METADATA = {".json", ".jsonl", ".visions", ".py", ".js", ".mjs", ".ts", ".toml",
            ".yaml", ".yml", ".md", ".txt", ".csv", ".mid", ".midi", ".svg", ".srt", ".vtt"}
RENDERS = {"vision": {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".png", ".jpg", ".jpeg", ".webp"},
           "audio": {".wav", ".flac", ".mp3", ".m4a", ".aiff", ".aif", ".ogg"}}
KINDS = {name: kind for kind, names in {
    "camera": "camera cameras cameramoves camerapath lens framing",
    "motion": "movement movements motion moves pose poses keyframes animation animations path "
              "trajectory rig posepath choreography tracking gestures expressions curves dynamics",
    "scene": "scene scenes shots acts timeline cuts sequence layers",
    "effect": "effects particles world material strokes fx fields",
    "link": "timing music song audio avrevision audioversion links",
    "audio": "arrangement tracks tempo bpm sections automation instruments patterns",
    "version": "version versions revision revisions",
}.items() for name in names.split()}


def checked(path: Path, folder=False):
    """Do not traverse links, junctions, special files or aliased regular files."""
    info = path.lstat()
    ok = stat.S_ISDIR(info.st_mode) if folder else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    if not ok or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(f"Expected an ordinary {'directory' if folder else 'file'}: {path.name}")
    return info


def child(root: Path, rel: str, folder=False) -> Path:
    parts = rel.split("/")
    if any(p in {"", ".", ".."} or "\\" in p or ":" in p or p.endswith((" ", "."))
           or not p.isprintable() for p in parts):
        raise ValueError("Invalid relative path")
    path = root
    checked(path, True)
    for i, part in enumerate(parts):
        path = path / part
        checked(path, folder or i + 1 < len(parts))
    return path


def signature(info):
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns]


def digest(path: Path) -> tuple[str, list]:
    before = signature(checked(path))
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    if signature(checked(path)) != before:
        raise ValueError("File changed during verification")
    return h.hexdigest(), before


def encode(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def components(rel, obj):
    """Index data by RFC 6901 pointer, preserving the original values and timing."""
    def walk(node, pointer):
        if isinstance(node, dict):
            for key, value in node.items():
                target = pointer + "/" + key.replace("~", "~0").replace("/", "~1")
                kind = KINDS.get(key.casefold().replace("_", "").replace("-", ""))
                if kind:
                    yield {"path": rel, "pointer": target, "kind": kind}
                yield from walk(value, target)
        elif isinstance(node, list):
            for n, value in enumerate(node):
                if isinstance(value, (dict, list)):
                    yield from walk(value, pointer + "/" + str(n))
    if rel.startswith(("versions/", "revisions/", ".monitor/", "arrangements/")):
        yield {"path": rel, "pointer": "", "kind": "version"}
    yield {"path": rel, "pointer": "", "kind": "recipe"}
    yield from walk(obj, "")


def documents(root):
    def visit(folder):
        for path in sorted(folder.iterdir()):
            if path.name in {ARCHIVE, ".git", ".venv", "node_modules", "__pycache__", ".cache"}:
                continue
            if stat.S_ISDIR(path.lstat().st_mode):
                checked(path, True)
                yield from visit(path)
            elif path.suffix.lower() in METADATA:
                checked(path)
                yield path
            elif path.is_symlink():
                raise ValueError("Linked project entries are not supported")
    yield from visit(root)


def inventory(root, module):
    files, parts, total = [], [], 0
    for path in documents(root):
        rel = path.relative_to(root).as_posix()
        child(root, rel)
        size = checked(path).st_size
        total += size
        if size > 32*1024**2 or total > 256*1024**2 or len(files) >= 10000:
            raise ValueError("Project metadata exceeds archive limits")
        data = path.read_bytes()
        if len(data) != size:
            raise ValueError("Metadata changed while indexing")
        files.append({"path": rel, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        if path.suffix.lower() == ".json":
            try:
                doc = json.loads(data)
            except (ValueError, UnicodeError) as error:
                raise ValueError(f"Incomplete JSON: {rel}") from error
            for part in components(rel, doc):
                if len(parts) >= 50000:
                    raise ValueError("Too many indexed components")
                parts.append(part)
    if not any(f["path"].endswith((".json", ".visions", ".py", ".js", ".mjs"))
               and not f["path"].startswith(("assets/", "out/", "renders/", "render/"))
               and f["size"] for f in files):
        raise ValueError("No project recipe to preserve")
    index = dict(schema=SCHEMA, project=root.name, module=module, files=files, components=parts)
    index["revision"] = hashlib.sha256(encode(index)).hexdigest()
    return index


def verify_snapshot(folder, index):
    if child(folder, "index.json").read_bytes() != encode(index):
        raise ValueError("Unexpected snapshot index")
    for item in index["files"]:
        if digest(child(folder, "files/" + item["path"]))[0] != item["sha256"]:
            raise ValueError("Snapshot differs from inventory")


def ensure_folder(folder):
    folder.mkdir(mode=0o700, exist_ok=True)
    checked(folder, True)


def snapshot(root, index):
    archive = root / ARCHIVE
    ensure_folder(archive)
    latest = archive / "index.json"
    if os.path.lexists(latest):
        checked(latest)
        previous = json.loads(latest.read_bytes())
        saved = previous.pop("revision", None) if isinstance(previous, dict) else None
        if not saved or previous.get("schema") != SCHEMA or saved != hashlib.sha256(encode(previous)).hexdigest():
            raise ValueError("Unknown archive index")
    base = archive / "snapshots"
    ensure_folder(base)
    final = base / index["revision"]
    if not os.path.lexists(final):
        with tempfile.TemporaryDirectory(dir=base) as tmp:
            draft = Path(tmp) / "new"
            draft.mkdir(mode=0o700)
            for item in index["files"]:
                dest = draft / "files" / item["path"]
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(child(root, item["path"]).read_bytes())
            (draft / "index.json").write_bytes(encode(index))
            verify_snapshot(draft, index)
            draft.rename(final)
    verify_snapshot(final, index)
    if inventory(root, index["module"]) != index:
        raise ValueError("Project changed while archiving")
    with tempfile.TemporaryDirectory(dir=archive) as tmp:
        pending = Path(tmp) / "index.json"
        pending.write_bytes(encode(index))
        pending.replace(latest)


def candidate(root, module, kind, rel, mirror):
    path = child(root, rel)
    source_hash, identity = digest(path)
    if not identity[2]:
        raise ValueError("Empty file")
    parts = PurePosixPath(rel).parts
    if any(p.startswith(".") or p.lower() in {"assets.source", "originals", "sources", "recordings", "takes"}
           or p.endswith(".source") for p in parts):
        raise ValueError("Protected source directory")
    dependencies = {}
    if kind == "model":
        if module != "vision" or len(parts) != 2 or parts[0] != "assets" or path.suffix != ".rvp":
            raise ValueError("Only imported Vision derivatives are eligible")
        receipt = child(root, "assets/.rvp-imports/" + path.stem + ".json")
        if checked(receipt).st_size > 8192:
            raise ValueError("Invalid import receipt")
        meta = json.loads(receipt.read_bytes())
        if not isinstance(meta, dict) or meta.get("version") != 1 or meta.get("output") != source_hash:
            raise ValueError("Missing or obsolete import receipt")
        ref = meta.get("source")
        if not isinstance(ref, str) or not ref.startswith("assets/") or ref.lower().endswith(".rvp"):
            raise ValueError("No independent source model")
        original = child(root, ref)
        if original.suffix.lower() not in {".glb", ".obj", ".stl", ".ply", ".json"} or not original.stat().st_size:
            raise ValueError("Missing original model")
        for dep in (original, receipt):
            dependencies[dep.relative_to(root).as_posix()] = signature(checked(dep))
    else:
        area = {"out", "render", "renders"} if module == "vision" else {"renders"}
        if parts[0] not in area or path.suffix.lower() not in RENDERS[module]:
            raise ValueError("Expected a render inside a known output folder")
    if mirror is None:
        return dict(kind=kind, path=rel, sha256=source_hash, size=identity[2], original=identity)
    backup = child(mirror, rel)
    backup_hash, backup_id = digest(backup)
    if backup_hash != source_hash or backup_id[:2] == identity[:2]:
        raise ValueError("An independent byte-identical copy is required")
    return dict(kind=kind, path=rel, sha256=source_hash, size=identity[2],
                original=identity, backup=backup_id, dependencies=dependencies)


def create_copy(root, module, selected, target):
    """Write only to a brand-new directory, never overwrite a previous backup."""
    requested = Path(target).expanduser().absolute()
    checked(requested.parent, True)
    dest = requested.parent.resolve(strict=True) / requested.name
    if not requested.name or dest.is_relative_to(root.parent) or requested.name in {".", ".."}:
        raise ValueError("Choose a new backup folder outside the project library")
    prepare = [candidate(root, module, kind, rel, None) for kind, rel in selected]
    if len({tuple(t["original"][:2]) for t in prepare}) != len(prepare):
        raise ValueError("Duplicate selection")
    dest.mkdir(mode=0o700)
    for item in prepare:
        rel = item["path"]
        output = dest / rel
        output.parent.mkdir(parents=True, exist_ok=True)
        with child(root, rel).open("rb") as source, output.open("xb") as backup:
            shutil.copyfileobj(source, backup, 1024*1024)
            backup.flush()
            os.fsync(backup.fileno())
        if digest(child(dest, rel))[0] != item["sha256"]:
            raise ValueError("Copy verification failed. The project is untouched.")
    return {"action": "copied", "files": [item["path"] for item in prepare],
            "bytes": sum(item["size"] for item in prepare)}


def component(root, module, revision, number):
    """Retrieve just the requested part, even if the live recipe has changed."""
    if not re.fullmatch(r"[a-f0-9]{64}", revision) or not re.fullmatch(r"[0-9]{1,5}", number):
        raise ValueError("Expected revision and zero-based component number")
    base = child(root, ARCHIVE + "/snapshots/" + revision, folder=True)
    index = json.loads(child(base, "index.json").read_bytes())
    if (not isinstance(index, dict) or index.pop("revision", None) != revision or
            hashlib.sha256(encode(index)).hexdigest() != revision or
            index.get("schema") != SCHEMA or index.get("module") != module or
            index.get("project") != root.name):
        raise ValueError("Unexpected archive index")
    if int(number) >= len(index["components"]):
        raise ValueError("Component out of range")
    part = index["components"][int(number)]
    item = next((f for f in index["files"] if f["path"] == part["path"]), None)
    if not item or not part["path"].lower().endswith(".json"):
        raise ValueError("Missing component document")
    data = child(base, "files/" + part["path"]).read_bytes()
    if hashlib.sha256(data).hexdigest() != item["sha256"]:
        raise ValueError("Changed component document")
    value = json.loads(data)
    for token in part["pointer"].split("/")[1:]:
        key = token.replace("~1", "/").replace("~0", "~")
        value = value[int(key)] if isinstance(value, list) else value[key]
    return dict(revision=revision, component=part, value=value)


def run(args):
    chosen = Path(args.project).expanduser().absolute()
    checked(chosen, True)
    checked(chosen.parent, True)
    root = chosen.resolve(strict=True)
    module = {"projects": "vision", "progetti": "audio"}.get(root.parent.name)
    if not module or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,100}", root.name):
        raise ValueError("Select exactly one projects/<id> or progetti/<id> folder")
    if args.component:
        if args.archive or args.render or args.model or args.copy or args.backup_to or args.confirm:
            raise ValueError("Read a component separately")
        return component(root, module, *args.component)
    index = inventory(root, module)
    selected = [("render", p) for p in args.render] + [("model", p) for p in args.model]
    if args.backup_to is not None:
        if not selected or not args.backup_to or args.copy or args.archive or args.confirm is not None:
            raise ValueError("--backup-to needs a new destination and selected outputs only")
        return create_copy(root, module, selected, args.backup_to)
    if bool(selected) != bool(args.copy) or (args.confirm and not selected):
        raise ValueError("Cleanup needs selected outputs and --copy pointing to a separate project mirror")
    if args.archive and selected:
        raise ValueError("Use --archive separately from cleanup")
    mirror, targets = None, []
    if selected:
        supplied = Path(args.copy).expanduser().absolute()
        checked(supplied, True)
        mirror = supplied.resolve(strict=True)
        if mirror.is_relative_to(root) or root.is_relative_to(mirror):
            raise ValueError("Use a separate mirror")
        targets = [candidate(root, module, kind, rel, mirror) for kind, rel in selected]
        if len({tuple(t["original"][:2]) for t in targets}) != len(targets):
            raise ValueError("Duplicate selection")
    plan = {"project": root.name, "module": module, "revision": index["revision"],
            "documents": len(index["files"]), "components": len(index["components"]),
            "targets": targets, "bytes": sum(t["size"] for t in targets)}
    fingerprint = hashlib.sha256(encode([str(root), str(mirror), plan])).hexdigest()
    if args.confirm is not None and args.confirm != fingerprint:
        raise ValueError("Plan mismatch. Review the current plan before confirming.")
    if args.archive or args.confirm:
        snapshot(root, index)
    if args.confirm:
        # Hash all selected files in the planning pass. Check their identities again
        # after snapshotting, then immediately before each individual removal.
        def verify(t):
            if (signature(checked(child(root, t["path"]))) != t["original"] or
                    signature(checked(child(mirror, t["path"]))) != t["backup"] or
                    any(signature(checked(child(root, rel))) != expected
                        for rel, expected in t["dependencies"].items())):
                raise ValueError("Output or mirror changed")
        for item in targets:
            verify(item)
        for item in targets:
            verify(item)
            child(root, item["path"]).unlink()
    plan["action"] = "cleaned" if args.confirm else "archived" if args.archive else "plan"
    if targets and not args.confirm:
        plan["fingerprint"] = fingerprint
    return plan


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project")
    parser.add_argument("--component", nargs=2, metavar=("REVISION", "NUMBER"),
                        help="Read one saved component, numbered from zero")
    parser.add_argument("--archive", action="store_true", help="Snapshot project metadata only")
    parser.add_argument("--render", action="append", default=[], metavar="RELATIVE_FILE")
    parser.add_argument("--model", action="append", default=[], metavar="RELATIVE_RVP")
    parser.add_argument("--backup-to", metavar="NEW_DIRECTORY", help="Copy only the selected outputs")
    parser.add_argument("--copy", metavar="MIRROR_ROOT", help="Verified independent project mirror")
    parser.add_argument("--confirm", metavar="PLAN_FINGERPRINT")
    args = parser.parse_args(argv)
    try:
        result = run(args)
    except (OSError, ValueError, RecursionError, KeyError, TypeError, IndexError) as error:
        print(error, file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
