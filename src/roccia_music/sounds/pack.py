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
  Release manifest v2 ("roccia.release/2", pack v2): the same "packs" list, where every entry may also carry
  "kind": "core" | "part", "title" and "requires" (e.g. ["core"]). Optional named parts ("keys", "band", "drums-plus",
  ...) are installed one by one (sounds_install("keys") or "keys,band" or "all"); each unpacks into its own
  <name>-v<N>/ folder, and search merges every installed index. A v2 manifest may list them under "parts" instead of
  "packs" and call their byte chunks "chunks" or "files"; both shapes are normalised by parse_manifest(). A v1
  manifest (core only) keeps working unchanged.
  Plugins: the manifest's top-level "plugins" list holds the free plugins for each OS ({"name": "plugins", "os": "mac" |
  "win" | "linux", "arch", "version", "file" or "url", "size", "sha256", "unpacked_size", "plugins": {name: version}});
  install/plugins.py installs the one for this computer. It is a separate key so that older clients never see it.

CACHE  core.paths.packs_dir()/<name>-v<N>/ (unpacked) ; downloads in core.paths.downloads_dir() (resumable, verified
       with sha256 before unpacking; zip-slip safe extraction; never executes anything from the pack).
'''
from __future__ import annotations

import errno
import hashlib
import http.client
import json
import logging
import os
import shutil
import stat
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

from ..core import paths
from ..core.errors import NotInstalled, RocciaError
from . import index

log = logging.getLogger("roccia_music.sounds")

REPO = "TheRealGalli/roccia-mcp"
DEFAULT_MANIFEST_URL = f"https://github.com/{REPO}/releases/latest/download/roccia-sounds.json"
DISK_FACTOR = 2.2          # parts + joined zip + unpacked files must fit at the same time (we delete as we go)
CHUNK = 1 << 20
USER_AGENT = "roccia-mcp"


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


def read_manifest(url: str | None = None) -> dict:
    """The release manifest as it is (network). Besides "packs" it may carry "plugins": one entry per OS for the free
    plugins that come with the package (install/plugins.py); older versions of this code ignore that key."""
    url = url or globals()["manifest_url"]()
    _check_scheme(url)
    try:
        f, _ = _open(url)
        with f:
            data = json.loads(f.read().decode("utf-8"))
    except Exception as e:
        raise RocciaError(f"cannot read the pack manifest at {url}: {e}",
                          hint="check the internet connection; the starter set keeps working offline") from e
    return data if isinstance(data, dict) else {}


def available_packs(manifest_url: str | None = None) -> list[dict]:
    """Read the release manifest (network)."""
    url = manifest_url or globals()["manifest_url"]()
    return parse_manifest(read_manifest(url), url)


def parse_manifest(data, base_url: str = "") -> list[dict]:
    """Release manifest v1 or v2 -> [pack entries] with "kind", "requires", "title" filled in and every byte-part url
    made absolute (relative urls are resolved against base_url). A pack entry may carry "patches": [{"id", "file" or
    "url", "size", "sha256", "description"}]: small zips of corrected files (scripts/build_core_patch.py) that
    sounds_install unpacks over the installed pack's files/, once each (see apply_patches)."""
    if not isinstance(data, dict):
        return []
    packs = data.get("packs")
    if packs is None and isinstance(data.get("parts"), list):    # v2 alternative: named parts at the top level
        packs = data["parts"]
    out = []
    for p in packs or []:
        if not isinstance(p, dict) or not p.get("name"):
            continue
        p = dict(p)
        chunks = p.get("parts")
        if chunks is None:
            chunks = p.get("chunks") if p.get("chunks") is not None else p.get("files", [])
        norm = []
        for c in chunks or []:
            c = dict(c)
            if not c.get("url") and c.get("file"):
                c["url"] = c["file"]
            if c.get("url"):
                c["url"] = urllib.parse.urljoin(base_url, c["url"]) if base_url else c["url"]
                norm.append(c)
        p["parts"] = norm
        fixes = []
        for c in p.get("patches") or []:
            c = dict(c)
            if not c.get("url") and c.get("file"):
                c["url"] = c["file"]
            if c.get("url") and c.get("id"):
                c["url"] = urllib.parse.urljoin(base_url, c["url"]) if base_url else c["url"]
                fixes.append(c)
        p["patches"] = fixes
        p.setdefault("kind", "core" if p["name"] == "core" else "part")
        p["requires"] = [str(r) for r in (p.get("requires") or [])]
        p.setdefault("title", p["name"])
        out.append(p)
    return out


def _names(name) -> list[str]:
    """"keys" | "keys,band" | ["keys", "band"] | "all" (resolved later) -> list of names."""
    if isinstance(name, (list, tuple)):
        items = [str(n) for n in name]
    else:
        items = str(name or "core").split(",")
    return list(dict.fromkeys(n.strip() for n in items if n and n.strip()))


def _sha256(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(CHUNK), b""):
            h.update(b)
    return h.hexdigest()


def _saved(dl: Path, part: dict) -> int:
    """Bytes of this download already on disk, complete or interrupted."""
    name = Path(urllib.parse.urlparse(part["url"]).path).name
    return next((f.stat().st_size for f in (dl / name, dl / (name + ".partial")) if f.exists()), 0)


def _download(url: str, dest: Path, size: int | None, sha256: str | None, progress=None) -> Path:
    """_fetch with errors the assistant can act on. What was downloaded stays, the next call resumes from there."""
    again = "What was downloaded is kept. Run sounds_install again: it resumes where it stopped"
    try:
        return _fetch(url, dest, size, sha256, progress)
    except urllib.error.HTTPError as e:
        raise RocciaError(f"the download server answered {e.code} for {dest.name}", hint=f"Wait a few minutes. {again}") from e
    except (urllib.error.URLError, http.client.HTTPException, ConnectionError, TimeoutError) as e:
        raise RocciaError(f"the connection dropped while downloading {dest.name}", hint=f"Check the internet connection. {again}") from e
    except OSError as e:
        if e.errno != errno.ENOSPC:
            raise
        raise NotInstalled(f"the disk filled up while downloading {dest.name}", hint=f"Free some space. {again}") from e


def _fetch(url: str, dest: Path, size: int | None, sha256: str | None, progress=None) -> Path:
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


def applied_patches(pack_dir: str | Path) -> list[str]:
    """Ids of the patches already applied to an installed pack (<pack dir>/patches.json)."""
    try:
        return [str(x) for x in json.loads((Path(pack_dir) / "patches.json").read_text(encoding="utf-8"))]
    except (OSError, ValueError):
        return []


def pending_patches(entry: dict, pack_dir: str | Path) -> list[dict]:
    done = set(applied_patches(pack_dir))
    return [p for p in entry.get("patches") or [] if str(p["id"]) not in done]


def apply_patches(entry: dict, pack_dir: str | Path, progress=None) -> list[str]:
    """Download and apply the manifest's patches that this installed pack does not have yet. A patch is a small zip
    of corrected files, unpacked over the pack's files/ (same safety checks as a pack). Returns the ids applied."""
    pack_dir = Path(pack_dir)
    files = pack_dir / "files"
    root = files.resolve()
    applied = []
    for p in pending_patches(entry, pack_dir):
        fname = Path(urllib.parse.urlparse(p["url"]).path).name
        zp = _download(p["url"], paths.downloads_dir() / fname, p.get("size"), p.get("sha256"), progress)
        with zipfile.ZipFile(zp) as z:
            for zi in _safe_members(z):
                target = (files / zi.filename).resolve()
                if root not in target.parents:
                    raise RocciaError(f"unsafe path in patch: {zi.filename!r}", hint="not applied")
                if zi.is_dir():
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                tmp = target.with_name(target.name + ".partial")
                with z.open(zi) as src, open(tmp, "wb") as out:
                    shutil.copyfileobj(src, out, CHUNK)
                os.replace(tmp, target)
        zp.unlink()
        applied.append(str(p["id"]))
        (pack_dir / "patches.json").write_text(json.dumps(applied_patches(pack_dir) + [str(p["id"])]), encoding="utf-8")
    return applied


def _installed(name: str) -> list[dict]:
    return [ix for ix in index.installed_indexes() if ix["kind"] == "pack" and ix["name"] == name]


def _absent(ix: dict) -> int:
    con = index.connect(ix["db"], readonly=True)
    try:
        files = [r["path"] for r in con.execute("SELECT DISTINCT path FROM sounds")]
    finally:
        con.close()
    return sum(not os.path.exists(os.path.join(ix["files_dir"], f)) for f in files)


def missing_files(ix: dict) -> int:
    """Indexed files of an installed pack that are no longer on disk. Search hides those sounds. Files the published
    pack itself never had (counted right after a repair) are not missing, or a repair would never end."""
    try:
        never = int(json.loads((Path(ix["dir"]) / "repaired.json").read_text(encoding="utf-8"))["absent"])
    except (OSError, ValueError, KeyError, TypeError):
        never = 0
    try:
        return max(0, _absent(ix) - never)
    except Exception as e:      # an unreadable index is reported by the search itself
        log.warning("could not check the files of %s: %s", ix["name"], e)
        return 0


def damaged() -> dict[str, int]:
    """{pack: files missing on disk}, only the packs that miss some."""
    return {ix["name"]: n for ix in index.installed_indexes() if ix["kind"] == "pack" and (n := missing_files(ix))}


def install(name="all", version: str | None = None, manifest_url: str | None = None, progress=None,
            repair: bool = False) -> dict:
    """Download (resumable), verify sha256, join parts, unpack safely, register. Checks free disk first
    (needs ~2.2x pack size; refuses below that with a clear message). Returns {"name", "version", "dir", "count", "size_bytes"}.
    The default "all" installs the whole free library (core + every section), which is what users should have.
    name may also list several packs/sections ("keys,band", ["keys", "band"]) or "core": they are installed one at a
    time (so the disk only ever holds one download) and the result is {"installed": [...], "count", "size_bytes"}.
    repair=True downloads again an installed pack whose files are missing. Never on its own: the user may have removed
    them to save space."""
    names = _names(name)
    if len(names) == 1 and names[0] != "all":
        return _install_one(names[0], version, manifest_url, progress, repair=repair)
    avail = available_packs(manifest_url)
    if names == ["all"]:
        names = list(dict.fromkeys(p["name"] for p in sorted(avail, key=lambda p: (p.get("kind") != "core", p["name"]))))
    known = {p["name"] for p in avail}
    missing = [n for n in names if n not in known]
    if missing:
        raise RocciaError(f"not in the release manifest: {', '.join(missing)}",
                          hint="sounds_status(check_updates=True) lists the available packs and parts")
    done = [_install_one(n, None, manifest_url, progress, _avail=avail, repair=repair) for n in names]
    return {"installed": done, "count": sum(int(d.get("count") or 0) for d in done),
            "size_bytes": sum(int(d.get("size_bytes") or 0) for d in done)}


def _install_one(name: str, version: str | None, manifest_url: str | None, progress, _avail: list | None = None,
                 repair: bool = False) -> dict:
    packs = [p for p in (_avail if _avail is not None else available_packs(manifest_url)) if p.get("name") == name]
    if version is not None:
        packs = [p for p in packs if str(p.get("version")) == str(version)]
    if not packs:
        raise RocciaError(f"pack {name!r}{' v' + str(version) if version else ''} is not in the release manifest",
                          hint="sounds_status lists what is installed; available names come from the manifest")
    entry = max(packs, key=lambda p: index.version_key(p.get("version", 0)))
    ver = str(entry["version"])
    for ix in _installed(name):
        if ix["version"] == ver:
            lost = missing_files(ix)
            if lost and repair:
                break
            fixed = apply_patches(entry, ix["dir"], progress)
            note = (f"{lost} files are missing on disk. Ask the user: sounds_install({name!r}, repair=true) downloads "
                    f"{int(entry.get('size') or 0) / 1e9:.1f} GB again")
            return {"name": name, "version": ver, "dir": ix["dir"], "count": ix["count"], "already_installed": True,
                    "size_bytes": entry.get("size"), **({"patched": fixed} if fixed else {}),
                    **({"missing_files": lost, "note": note} if lost else {})}
    size = int(entry.get("size") or sum(int(p.get("size") or 0) for p in entry["parts"]))
    dl = paths.downloads_dir()
    pdir = paths.packs_dir()
    need = DISK_FACTOR * size - sum(_saved(dl, p) for p in entry["parts"])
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
    fixed = apply_patches(entry, target, progress)
    if repair:
        absent = _absent({"db": str(target / "index.sqlite"), "files_dir": str(target / "files")})
        (target / "repaired.json").write_text(json.dumps({"absent": absent}), encoding="utf-8")
    count = index._count(target / "index.sqlite")
    res = {"name": name, "version": ver, "dir": str(target), "count": count, "size_bytes": size,
           "description": pj.get("description", ""), "kind": entry.get("kind", "core"),
           **({"patched": fixed} if fixed else {})}
    need_first = [r for r in entry.get("requires") or [] if not _installed(r)]
    if need_first:
        res["note"] = f"this part is meant to be used with: {', '.join(need_first)} (not installed yet)"
    return res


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


def list_parts(manifest_url: str | None = None, check_remote: bool = True) -> list[dict]:
    """Every pack/part known locally or in the release manifest, with its status:
    [{"name", "kind", "title", "description", "installed_version", "available_version", "status": "installed" | "update"
    | "available" | "installed-only", "size_gb", "count", "requires"}]. Remote errors raise RocciaError."""
    inst: dict[str, dict] = {}
    for ix in index.installed_indexes():
        if ix["kind"] == "pack" and ix["name"] not in inst:      # highest version first
            inst[ix["name"]] = ix
    avail: dict[str, dict] = {}
    if check_remote:
        for p in available_packs(manifest_url):
            cur = avail.get(p["name"])
            if cur is None or index.version_key(p.get("version", 0)) > index.version_key(cur.get("version", 0)):
                avail[p["name"]] = p
    out = []
    for name in sorted(set(inst) | set(avail), key=lambda n: (n != "core", n)):
        i, a = inst.get(name), avail.get(name)
        fixes = pending_patches(a, i["dir"]) if i and a and str(i["version"]) == str(a.get("version")) else []
        if i and a:
            st = "installed" if index.version_key(i["version"]) >= index.version_key(a.get("version", 0)) else "update"
            st = "update" if fixes else st
        elif i:
            st = "installed" if not check_remote else "installed-only"
        else:
            st = "available"
        size = sum(int(f.get("size") or 0) for f in fixes) if fixes else (a or {}).get("size")
        out.append({"name": name, "kind": (a or {}).get("kind") or ("core" if name == "core" else "part"),
                    "title": (a or {}).get("title") or name, "description": (a or {}).get("description", ""),
                    "installed_version": i["version"] if i else None,
                    "available_version": str(a["version"]) if a and a.get("version") is not None else None,
                    "status": st, "size_gb": round(int(size) / 1e9, 2) if size else None,
                    "count": i["count"] if i else (a or {}).get("count"), "requires": (a or {}).get("requires") or [],
                    **({"fixes": [f.get("description") or str(f["id"]) for f in fixes]} if fixes else {})})
    return out


def status(check_updates: bool = False) -> dict:
    """{"installed": [...], "parts": [...], "starter": {...}, "disk_free_gb", "update_available": bool|None}"""
    idx = index.installed_indexes()
    inst = [{"name": ix["name"], "version": ix["version"], "dir": ix["dir"], "count": ix["count"],
             **({"missing_files": lost} if (lost := missing_files(ix)) else {})} for ix in idx if ix["kind"] == "pack"]
    st = next((ix for ix in idx if ix["kind"] == "starter"), None)
    starter = {"count": st["count"], "dir": st["dir"], "size_mb": round(_dir_size(Path(st["dir"])) / 1e6, 1)} if st else \
        {"count": 0, "dir": str(paths.starter_dir()), "missing": True}
    upd = None
    notes = []
    parts = None
    if check_updates:
        try:
            parts = list_parts(check_remote=True)
            upd = any(p["status"] == "update" for p in parts)
            todo = [p for p in parts if p["status"] in ("available", "update")]
            if todo:
                gb = round(sum(float(p.get("size_gb") or 0) for p in todo), 1)
                if all(p.get("fixes") for p in todo):
                    notes.append("a small fix for the sound library is available (" + "; ".join(
                        f for p in todo for f in p["fixes"]) + "): sounds_install() applies it")
                else:
                    notes.append(f"the sound library is not complete ({', '.join(p['name'] for p in todo)} missing, "
                                 f"{gb} GB to download): tell the user the size, ask once, then sounds_install() "
                                 "installs everything")
        except RocciaError as e:
            notes.append(str(e))
    if parts is None:
        parts = list_parts(check_remote=False)
    if lost := {p["name"]: p["missing_files"] for p in inst if p.get("missing_files")}:
        notes.append(f"some sound files are missing on disk ({', '.join(f'{k}: {n}' for k, n in lost.items())}): search hides them. "
                     "They may have been removed to save space. Only if the user wants them back: sounds_install(repair=true)")
    if not inst:
        notes.append("the sound library is not installed: tell the user the size (sounds_status(check_updates=true)), "
                     "ask once, then sounds_install() downloads all of it; the starter set works meanwhile")
    return {"installed": inst, "starter": starter, "disk_free_gb": round(shutil.disk_usage(paths.packs_dir()).free / 1e9, 1),
            "update_available": upd, "manifest_url": manifest_url(), "notes": notes, "parts": parts}
