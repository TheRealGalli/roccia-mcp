"""Review and explicitly commit the retirement of older, generated revisions."""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
from pathlib import Path

from ..core.errors import RocciaError
from ..lock import heavy_job
from . import folder as F
from .config import read_json, write_json_atomic


def _render_files(directory: Path) -> list[Path]:
    """Only retire identified Roccia outputs. Leave custom renders and unrelated files alone."""
    report = read_json(directory / "report.json", {})
    if not isinstance(report, dict) or report.get("schema") != "roccia.render/1":
        return []
    owner = Path(str(report.get("arrangement"))).stem
    if owner != directory.name:
        return []
    files = []
    for path in directory.rglob("*"):
        rel = path.relative_to(directory).as_posix()
        if path.is_symlink() or rel == ".studio-render":
            raise RocciaError("Render in corso o collegamento nella cartella. Pulizia sospesa.")
        if path.is_file() and (re.fullmatch(r"(?:mix(?:-slowed)?\.(?:wav|mp3|roccia\.json)|(?:report|measurements)(?:-slowed)?\.json)", rel)
                               or rel in {"stems/" + Path(str(v)).name for v in (report.get("stems") or {}).values()}):
            files.append(path)
    return files


def _preview(root: Path, final: str, base: str | None):
    if not (root / "project.json").is_file() or any((root / p).is_symlink() for p in ("project.json","arrangements","renders")):
        raise RocciaError("Scegli una cartella progetto locale valida.")
    if (root / "arrangements" / "live.json").exists():
        raise RocciaError("Bozza live attiva. Concludi la composizione prima di riordinare le versioni.")
    versions = {}
    paths = {}
    for name in F.version_names(root):
        if not re.fullmatch(r"v[1-9]\d*", name):
            continue
        path = root / "arrangements" / (name + ".json")
        if path.is_symlink():
            raise RocciaError("Collegamento tra gli arrangiamenti. Pulizia sospesa.")
        arr = read_json(path, {})
        if isinstance(arr, dict) and arr.get("schema") == "roccia.arrangement/1" and isinstance(arr.get("tracks"), list):
            versions[name] = arr
            paths[name] = path
    if final not in versions:
        raise RocciaError("Versione finale non trovata.")
    if not versions[final]["tracks"]:
        raise RocciaError("La versione finale è vuota.")
    prior = list(versions)[:list(versions).index(final)]
    previous = read_json(root / ".studio-final.json", {})
    if not base and isinstance(previous, dict) and previous.get("base") in versions:
        base = previous["base"]
    if not base:
        # The last instrumental preceding the first recording is the backing anchor.
        base = next(iter(versions))
        for name in prior:
            if any(t.get("bus") in ("voce","vocals") and t.get("stem") for t in versions[name]["tracks"]):
                break
            base = name
    if base not in versions:
        raise RocciaError("Base non trovata.")
    keep = [name for name in versions if name not in prior or name == base]
    # A legacy print without a stored mix delta needs its manual source.
    # Working copies can also audition a previous printed vocal.
    for name in keep:
        meta = versions[name].get("meta") or {}
        if not isinstance(meta, dict):
            continue
        cast = meta.get("roccia_constellation")
        if isinstance(cast, dict) and cast.get("mode") == "montage" and isinstance(cast.get("sources"), list):
            for source in [cast.get("base"), *cast["sources"]]:
                if isinstance(source, str) and source in versions and source not in keep:
                    keep.append(source)
        for key in ("production", "auto_master"):
            layer = meta.get(key)
            if not isinstance(layer, dict):
                continue
            printed = layer.get("print")
            sources = [printed.get("version") if isinstance(printed, dict) else None]
            if not isinstance(layer.get("changes"), list):
                sources.append(layer.get("from"))
            for source in sources:
                if isinstance(source, str) and source in versions and source not in keep:
                    keep.append(source)
    keep = [name for name in versions if name in keep]
    retained = json.dumps([versions[n] for n in keep], ensure_ascii=False).replace(chr(92)*2, "/")
    remove = []
    files = []
    watched = [root / "project.json", *paths.values()]
    if (root / ".studio-final.json").exists():
        watched.append(root / ".studio-final.json")
    for name in versions:
        directory = root / "renders" / name
        # A preview must never clean up a crashed render. Only retrying that render can recover it.
        if directory.is_symlink() or (directory / F.RENDERING).exists():
            raise RocciaError(f"Render in corso, interrotto o collegamento su {name}. Pulizia sospesa.")
        if name in keep:
            continue
        if f"renders/{name}/" in retained or f"arrangements/{name}.json" in retained:
            keep.append(name)
            continue
        remove.append(name)
        files.append(paths[name])
        if directory.is_dir():
            files.extend(_render_files(directory))
    def stamp(path):
        st = path.stat()
        return (path.relative_to(root).as_posix(), st.st_size, st.st_mtime_ns, st.st_ino)
    stamps = sorted(stamp(f) for f in set(watched + files))
    token = hashlib.sha256(json.dumps([str(root), final, base, remove, stamps]).encode()).hexdigest()
    result = dict(final=final, base=base, keep=keep, remove=remove, files=[f.relative_to(root).as_posix() for f in files],
                  bytes=sum(f.stat().st_size for f in files), preview_id=token, applied=False)
    return result, files


def project_finalize(project_dir: str, final: str, base: str | None = None,
                     apply: bool = False, preview_id: str | None = None) -> dict:
    root = Path(project_dir).expanduser().resolve()
    if not apply:
        return _preview(root, final, base)[0]
    with heavy_job("project_finalize", timeout_s=1), F._io_lock:
        plan, files = _preview(root, final, base)
        if not preview_id or plan["preview_id"] != preview_id:
            raise RocciaError("Anteprima scaduta. Controlla di nuovo le versioni da eliminare.")
        # Move only listed files. Roll back the moves if any fails before commit.
        stage = Path(tempfile.mkdtemp(prefix=".cleanup-", dir=root))
        moved = []
        try:
            for path in files:
                dest = stage / path.relative_to(root)
                dest.parent.mkdir(parents=True, exist_ok=True)
                path.rename(dest)
                moved.append((path, dest))
            write_json_atomic(root / ".studio-final.json", {"final": final, "base": plan["base"],
                                                             "confirmed": F.now_iso()})
        except BaseException:
            for path, dest in reversed(moved):
                if not path.exists():
                    dest.rename(path)
            raise
        shutil.rmtree(stage)
        for name in plan["remove"]:
            directory = root / "renders" / name
            for sub in (directory / "stems", directory):
                try:
                    sub.rmdir()
                except OSError:
                    pass  # User files or custom outputs still present.
        return {**plan, "applied": True}
