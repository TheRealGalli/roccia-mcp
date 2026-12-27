"""Read-only lookup of local Studio master previews. Never open a path taken from a manifest."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

PROFILES = ("naturale", "definito", "potente")
MIB = 1024**2


def _plain(root: Path, *names: str) -> Path | None:
    path = root
    for name in names:
        path = path / name
        if path.is_symlink():
            return None
    return path if path.is_file() else None


def _digest(path):
    with path.open("rb") as f:
        h = hashlib.sha256()
        while data := f.read(MIB):
            h.update(data)
        return h.hexdigest()


def read_trial(project: Path, version: str, preview: str | None = None, key: str | None = None):
    """Return a manifest or an approved audio path for a particular preview of the same score."""
    from .multiverse import _hash

    if not isinstance(version, str) or not re.fullmatch(r"v[1-9]\d*", version):
        raise ValueError("Versione non valida")
    if (key is not None or preview is not None) and (key not in PROFILES or not re.fullmatch(r"[a-f0-9]{24}", preview or "")):
        raise ValueError("Prova non valida")
    base = project / "auditions" / "masters"
    if base.parent.is_symlink() or base.is_symlink() or not base.is_dir():
        return None
    score = _plain(project, "arrangements", f"{version}.json")
    if not score:
        return None
    digest = _digest(score)
    newest = None
    for folder in ([base / preview] if preview else base.iterdir()):
        if not re.fullmatch(r"[a-f0-9]{24}", folder.name) or folder.is_symlink() or not folder.is_dir():
            continue
        try:
            path = _plain(folder, "manifest.json")
            if not path or path.stat().st_size > 2*MIB:
                continue
            doc = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(doc, dict) or doc.get("schema") != "roccia.masters/1" or doc.get("version") != version:
                continue
            if doc.get("preview_id") != folder.name or doc.get("source_bytes_sha256") != digest:
                continue
            if _hash({k: v for k, v in doc.items() if k != "preview_id"})[:24] != folder.name:
                continue
            candidates = doc.get("candidates")
            if not isinstance(candidates, list) or len(candidates) != 3:
                continue
            if {r.get("id") for r in candidates if isinstance(r, dict)} != set(PROFILES):
                continue
            if any(row.get("file") != row["id"]+".wav" for row in candidates):
                continue
            if key:
                file = _plain(folder, key+".wav")
                item = next(row for row in candidates if row["id"] == key)
                if file and 44 < file.stat().st_size <= 9*MIB and _digest(file) == item.get("wav_sha256"):
                    return file
                return None
            if any(not _plain(folder, k+".wav") for k in PROFILES):
                continue
            stamp = (str(doc.get("created_at", "")), folder.name)
            if newest is None or stamp > newest[0]:
                newest = stamp, doc
        except (OSError, ValueError, TypeError, RecursionError):
            continue
    return newest[1] if newest else None
