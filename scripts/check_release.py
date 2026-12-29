"""Check Git inputs and built wheel/site archives for workspace files before distribution."""
from __future__ import annotations

import re
import stat
import subprocess
import sys
import zipfile
from pathlib import Path, PurePosixPath
from unicodedata import normalize

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = {".studio", "projects", "progetti", "suoni-miei", "archivio", "renders", "arrangements", "node_modules"}
MEDIA = {".wav", ".flac", ".mp3", ".aac", ".aiff", ".aif", ".m4a", ".ogg", ".mp4", ".mov", ".rvp",
         ".glb", ".obj", ".blend", ".gltf", ".fbx", ".midi", ".mid", ".sqlite", ".zip", ".tgz"}
STARTER = "Roccia MCP/"
EMPTY = {"progetti/", "suoni-miei/", ".studio/", ".studio/locale", "motore/"}
ROOT_FILES = {"AGENTS.md", "CLAUDE.md", "LEGGIMI.md", "Roccia MCP.html", "motore/libreria.json"}


def refused(name: str, *, site=False) -> bool:
    path = PurePosixPath(name.replace(chr(92), "/").casefold())
    if path.is_absolute() or ".." in path.parts or PRIVATE.intersection(path.parts):
        return True
    if path.name.startswith(".env") or path.name.endswith((".timing.json", ".roccia.json", ".performance.json")):
        return True
    if path.name in {"project.json", "commands.json", "pianeti.json", "registro.json"}:
        return True
    if path.suffix not in MEDIA:
        return False
    rel = str(path).removeprefix("src/")
    if rel.startswith("roccia_music/sounds/starter/") and path.suffix in {".wav", ".flac", ".sqlite"}:
        return False
    if rel.startswith("tests/fixtures/") and path.suffix == ".wav":
        return False
    prefix = "" if site else "roccia_music/studio/web/"
    return not re.fullmatch(prefix + r"demo/supercastle-[1-4]\.mp3", rel)


def check_git(names):
    bad = [name for name in names if refused(name) or (ROOT / name).is_symlink()]
    if bad:
        raise SystemExit(f"Review private or unexpected files in Git: {bad[:12]}")
    print(f"Git · {len(names)} files checked")


def check_archive(archive, label, tracked):
    """Validate before extraction. Only the download ZIP can have an empty workspace."""
    entries = archive.infolist()
    starter = label.endswith(".zip") and any(item.filename.startswith(STARTER) for item in entries)
    site = label.endswith(".zip") and not starter
    seen = set()
    for item in entries:
        name = item.orig_filename
        key = normalize("NFC", name.removesuffix("/")).casefold()
        kind = stat.S_IFMT(item.external_attr >> 16)
        if (not key or key in seen or name != item.filename or "\\" in name or ":" in name
                or any(not part or part.endswith((".", " ")) for part in key.split("/"))
                or kind not in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG)):
            raise SystemExit(f"Unsafe archive entry in {label}: {name!r}")
        seen.add(key)
        if starter:
            if not name.startswith(STARTER):
                raise SystemExit(f"Unexpected download root: {name!r}")
            name = name.removeprefix(STARTER)
            if name in EMPTY:
                if item.file_size:
                    raise SystemExit(f"Non-empty workspace entry: {name!r}")
                continue
            if name in ROOT_FILES:
                continue
            if not name.startswith("motore/") or name.removeprefix("motore/") not in tracked:
                raise SystemExit(f"Unexpected download file: {name!r}")
            name = name.removeprefix("motore/")
        if refused(name, site=site):
            raise SystemExit(f"Review private or unexpected file in {label}: {name!r}")
        if PurePosixPath(name).suffix.casefold() in MEDIA:
            source = name if starter else ("src/roccia_music/studio/web/" if site else "src/") + name
            if source not in tracked or archive.read(item) != (ROOT / source).read_bytes():
                raise SystemExit(f"Untracked or altered media in {label}: {name!r}")
    if starter and not {STARTER + name for name in EMPTY | ROOT_FILES}.issubset(archive.namelist()):
        raise SystemExit(f"Incomplete starter layout in {label}")
    print(f"{label} · {len(entries)} files checked")


if __name__ == "__main__":
    paths = subprocess.check_output(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT)
    check_git(paths.decode().split("\0")[:-1])
    tracked = set(subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")[:-1])
    for arg in sys.argv[1:]:
        with zipfile.ZipFile(arg) as archive:
            check_archive(archive, Path(arg).name, tracked)
