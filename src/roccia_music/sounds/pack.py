'''Sound pack (.rmpack) download, verification, unpacking.

FORMAT  roccia-sounds-<name>-v<N>.rmpack  = a ZIP (stored, no compression for audio; deflate for text) containing:
    pack.json         {"schema": "roccia.pack/1", "name", "version", "created", "description", "count", "size_bytes",
                       "licences": {"CC0-1.0": n, ...}, "min_roccia_version"}
    index.sqlite      the sounds index (sounds/index.py schema); paths relative to files/
    files/...         audio (FLAC, lossless, original sample rate; lossy originals such as MP3/OGG stay as they are),
                      SFZ files, IRs
    LICENSES/<source>.txt   the full licence text of every source included
    CREDITS.md        generated: one section per source with credit line, author, url, licence
  If the zip is > 1.9 GB it is split: .rmpack.part1, .part2, ... (byte split, joined before unzip).
  Release manifest (asset "roccia-sounds.json" on the GitHub Release): {"schema": "roccia.release/1", "packs": [{"name",
  "version", "file", "parts": [{"url", "sha256", "size"}], "sha256" (joined), "size", "unpacked_size", "count",
  "description"}]}. A part url may be relative to the manifest url.

CACHE  core.paths.packs_dir()/<name>-v<N>/ (unpacked) ; downloads in core.paths.downloads_dir() (resumable, verified
       with sha256 before unpacking; zip-slip safe extraction; never executes anything from the pack).
'''
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import stat
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

from ..core import paths
from ..core.errors import NotInstalled, RocciaError
from . import index

log = logging.getLogger("roccia_music.sounds")

REPO = "TheRealGalli/rocciamusic-mcp"
DEFAULT_MANIFEST_URL = f"https://github.com/{REPO}/releases/latest/download/roccia-sounds.json"
DISK_FACTOR = 2.2          # parts + joined zip + unpacked files must fit at the same time (we delete as we go)
CHUNK = 1 << 20
USER_AGENT = "roccia-music-mcp"


def manifest_url() -> str:
    return os.environ.get("ROCCIA_MUSIC_MANIFEST_URL") or DEFAULT_MANIFEST_URL


def _open(url: str, offset: int = 0, timeout: float = 60):
    """Open a URL (https or file://) for reading from `offset`. Returns (stream, honoured_offset: bool)."""
    if url.startswith("file:"):
        p = urllib.request.url2pathname(urllib.parse.urlparse(url).path)
        f = open(p, "rb")
        f.seek(offset)
        return f, True
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    if offset:
        req.add_header("Range", f"bytes={offset}-")
    r = urllib.request.urlopen(req, timeout=timeout)  # noqa: S310 (https/file only, checked by the caller)
    return r, bool(offset) and getattr(r, "status", 200) == 206


def _check_scheme(url: str) -> None:
    s = urllib.parse.urlparse(url).scheme
    if s not in ("https", "file", "http"):
        raise RocciaError(f"unsupported URL scheme in {url!r}", hint="packs are downloaded over https")


def available_packs(manifest_url: str | None = None) -> list[dict]:
    """Read the release manifest (network)."""
    url = manifest_url or globals()["manifest_url"]()
    _check_scheme(url)
    try:
        f, _ = _open(url)
        with f:
            data = json.loads(f.read().decode("utf-8"))
    except Exception as e:
        raise RocciaError(f"cannot read the pack manifest at {url}: {e}",
                          hint="check the internet connection; the starter set keeps working offline") from e
    packs = data.get("packs", []) if isinstance(data, dict) else []
    for p in packs:
        for part in p.get("parts", []):
            part["url"] = urllib.parse.urljoin(url, part["url"])
    return packs


def _sha256(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(CHUNK), b""):
            h.update(b)
    return h.hexdigest()


def _download(url: str, dest: Path, size: int | None, sha256: str | None, progress=None) -> Path:
    """Resumable download to dest (via dest.partial), verified with sha256. A corrupted file is deleted and refused."""
    _check_scheme(url)
    if dest.exists() and (size is None or dest.stat().st_size == size) and (not sha256 or _sha256(dest) == sha256):
        return dest
    part = dest.with_name(dest.name + ".partial")
    have = part.stat().st_size if part.exists() else 0
    if size is not None and have > size:
        part.unlink(); have = 0
    if size is None or have < size:
        stream, resumed = _open(url, have)
        mode = "ab" if (have and resumed) else "wb"
        if mode == "wb":
            have = 0
        with stream, open(part, mode) as out:
            while True:
                b = stream.read(CHUNK)
                if not b:
                    break
                out.write(b)
                have += len(b)
                if progress:
                    progress(dest.name, have, size)
    if size is not None and part.stat().st_size != size:
        raise RocciaError(f"download of {dest.name} is incomplete ({part.stat().st_size} of {size} bytes)",
                          hint="run sounds_install again: the download resumes where it stopped")
    if sha256:
        got = _sha256(part)
        if got != sha256:
            part.unlink()
            raise RocciaError(f"checksum mismatch for {dest.name} (expected {sha256[:12]}..., got {got[:12]}...): file deleted",
                              hint="run sounds_install again; if it repeats the release asset is damaged")
    os.replace(part, dest)
    return dest


def _safe_members(z: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    """Reject absolute paths, drive letters, '..', backslash tricks and symlinks (zip-slip)."""
    out = []
    for zi in z.infolist():
        name = zi.filename
        if "\\" in name or name.startswith("/") or (len(name) > 1 and name[1] == ":"):
            raise RocciaError(f"unsafe path in pack: {name!r}", hint="the pack file is not trustworthy; not extracted")
        parts = PurePosixPath(name).parts
        if any(p in ("..", "") for p in parts) or not parts:
            raise RocciaError(f"unsafe path in pack: {name!r}", hint="the pack file is not trustworthy; not extracted")
        mode = (zi.external_attr >> 16) & 0o170000
        if mode == stat.S_IFLNK:
            raise RocciaError(f"symlink in pack: {name!r}", hint="the pack file is not trustworthy; not extracted")
        out.append(zi)
    return out


def extract_pack(zip_path: str | Path, dest_dir: str | Path) -> dict:
    """Safely unpack a .rmpack into dest_dir (atomic: unpack beside it, validate, rename). Returns pack.json."""
    dest_dir = Path(dest_dir)
    tmp = dest_dir.with_name("." + dest_dir.name + ".partial")
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    root = tmp.resolve()
    try:
        with zipfile.ZipFile(zip_path) as z:
            members = _safe_members(z)
            for zi in members:
                target = (tmp / zi.filename).resolve()
                if root not in target.parents and target != root:
                    raise RocciaError(f"unsafe path in pack: {zi.filename!r}", hint="not extracted")
                if zi.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(zi) as src, open(target, "wb") as out:
                    shutil.copyfileobj(src, out, CHUNK)
        pj = json.loads((tmp / "pack.json").read_text(encoding="utf-8"))
        if not (tmp / "index.sqlite").exists():
            raise RocciaError("pack has no index.sqlite", hint="the pack file is damaged")
        if dest_dir.exists():
            shutil.rmtree(dest_dir)
        os.replace(tmp, dest_dir)
        return pj
    except Exception:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def _installed(name: str) -> list[dict]:
    return [ix for ix in index.installed_indexes() if ix["kind"] == "pack" and ix["name"] == name]


def install(name: str = "core", version: str | None = None, manifest_url: str | None = None, progress=None) -> dict:
    """Download (resumable), verify sha256, join parts, unpack safely, register. Checks free disk first
    (needs ~2.2x pack size; refuses below that with a clear message). Returns {"name", "version", "dir", "count", "size_bytes"}."""
    packs = [p for p in available_packs(manifest_url) if p.get("name") == name]
    if version is not None:
        packs = [p for p in packs if str(p.get("version")) == str(version)]
    if not packs:
        raise RocciaError(f"pack {name!r}{' v' + str(version) if version else ''} is not in the release manifest",
                          hint="sounds_status lists what is installed; available names come from the manifest")
    entry = max(packs, key=lambda p: index.version_key(p.get("version", 0)))
    ver = str(entry["version"])
    for ix in _installed(name):
        if ix["version"] == ver:
            return {"name": name, "version": ver, "dir": ix["dir"], "count": ix["count"], "already_installed": True,
                    "size_bytes": entry.get("size")}
    size = int(entry.get("size") or sum(int(p.get("size") or 0) for p in entry["parts"]))
    dl = paths.downloads_dir()
    pdir = paths.packs_dir()
    already = sum((dl / Path(urllib.parse.urlparse(p["url"]).path).name).stat().st_size
                  for p in entry["parts"] if (dl / Path(urllib.parse.urlparse(p["url"]).path).name).exists())
    need = DISK_FACTOR * size - already
    free = shutil.disk_usage(pdir).free
    if free < need:
        raise NotInstalled(f"not enough disk space for the {name} pack: needs about {need / 1e9:.1f} GB free "
                           f"({size / 1e9:.2f} GB download, unpacked beside it), only {free / 1e9:.1f} GB available",
                           hint="free some space (or set ROCCIA_MUSIC_PACKS to a bigger disk) and run sounds_install again; "
                                "the starter set keeps working meanwhile")
    files = []
    for p in entry["parts"]:
        fname = Path(urllib.parse.urlparse(p["url"]).path).name
        files.append(_download(p["url"], dl / fname, p.get("size"), p.get("sha256"), progress))
    fname = entry.get("file") or f"roccia-sounds-{name}-v{ver}.rmpack"
    if len(files) == 1:
        joined = files[0]
    else:
        joined = dl / fname
        h = hashlib.sha256()
        with open(joined, "wb") as out:
            for fp in files:
                with open(fp, "rb") as f:
                    for b in iter(lambda: f.read(CHUNK), b""):
                        out.write(b); h.update(b)
        for fp in files:
            fp.unlink()
        if entry.get("sha256") and h.hexdigest() != entry["sha256"]:
            joined.unlink()
            raise RocciaError("joined pack checksum mismatch", hint="run sounds_install again")
    if len(files) == 1 and entry.get("sha256") and entry["parts"][0].get("sha256") != entry["sha256"]:
        if _sha256(joined) != entry["sha256"]:
            joined.unlink()
            raise RocciaError("pack checksum mismatch", hint="run sounds_install again")
    target = pdir / f"{name}-v{ver}"
    pj = extract_pack(joined, target)
    joined.unlink()
    for ix in _installed(name):     # keep only the new version
        if ix["version"] != ver:
            shutil.rmtree(ix["dir"], ignore_errors=True)
    count = index._count(target / "index.sqlite")
    return {"name": name, "version": ver, "dir": str(target), "count": count, "size_bytes": size,
            "description": pj.get("description", "")}


def uninstall(name: str) -> dict:
    removed = []
    for ix in _installed(name):
        shutil.rmtree(ix["dir"], ignore_errors=True)
        removed.append(ix["dir"])
    return {"name": name, "removed": removed}


def _dir_size(p: Path) -> int:
    t = 0
    for dp, _, fs in os.walk(p):
        for f in fs:
            try:
                t += os.path.getsize(os.path.join(dp, f))
            except OSError:
                pass
    return t


def status(check_updates: bool = False) -> dict:
    """{"installed": [...], "starter": {...}, "disk_free_gb", "update_available": bool|None}"""
    idx = index.installed_indexes()
    inst = [{"name": ix["name"], "version": ix["version"], "dir": ix["dir"], "count": ix["count"]} for ix in idx
            if ix["kind"] == "pack"]
    st = next((ix for ix in idx if ix["kind"] == "starter"), None)
    starter = {"count": st["count"], "dir": st["dir"], "size_mb": round(_dir_size(Path(st["dir"])) / 1e6, 1)} if st else \
        {"count": 0, "dir": str(paths.starter_dir()), "missing": True}
    upd = None
    notes = []
    if check_updates:
        try:
            avail = available_packs()
            upd = any(not any(i["name"] == a["name"] and i["version"] == str(a["version"]) for i in inst) for a in avail)
        except RocciaError as e:
            notes.append(str(e))
    if not inst:
        notes.append("the full sound pack is not installed: offer sounds_install('core') (size is shown first); "
                     "the starter set works meanwhile")
    return {"installed": inst, "starter": starter, "disk_free_gb": round(shutil.disk_usage(paths.packs_dir()).free / 1e9, 1),
            "update_available": upd, "manifest_url": manifest_url(), "notes": notes}
