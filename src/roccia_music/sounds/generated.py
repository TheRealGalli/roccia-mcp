"""Publish original PCM as a reproducible Studio sound and a searchable MCP sample.

The portable arrangement ref belongs to Studio. The user: alias is local to the
engine running this call. No scan or blanket licence grant for the surrounding
folder (it can also contain the user's private uploads).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import tempfile
import time
from contextlib import closing, contextmanager
from pathlib import Path

import numpy as np
import soundfile as sf

from .. import lock
from ..core.errors import LicenceError, RocciaError
from ..engine.project import slugify
from . import _measure, index, user
from .policy import PACK_ALLOWED, music_use_for

SCHEMA = "roccia.library/1"
GENERATOR = index.GENERATED_SOURCE
ORIGINAL = {"id": "roccia:synthesis", "licence": "user-declared:ours", "music_use": "free",
            "credit": "", "redistributable": False}


def _rights(sources):
    if not isinstance(sources, list) or not sources:
        raise LicenceError("Provide the original sources and licences")
    uses = ("free", "attribution", "share-alike")
    strictest = 0
    credits = []
    for source in sources:
        if not isinstance(source, dict) or not (source.get("id") or source.get("ref") or source.get("file")):
            raise LicenceError("Missing source")
        lic = source.get("licence")
        local_preset = lic == "plugin-render" and source.get("redistributable") is False
        if not local_preset and (not isinstance(lic, str) or (lic not in {"user-declared:own-recording", "user-declared:ours"}
                                                              and lic.removeprefix("user-declared:") not in PACK_ALLOWED)):
            raise LicenceError("Missing or unsupported source licence")
        use = music_use_for(lic)
        credit = str(source.get("credit") or "").strip()
        if use != source.get("music_use", use) or (use != "free" and not credit):
            raise LicenceError("Check music_use and credits for each source")
        if credit:
            credits.append(credit)
        strictest = max(strictest, uses.index(use))
    # Keep every source in the manifest, and the most restrictive licence in SQLite.
    use = uses[strictest]
    licences = [s["licence"] for s in sources if music_use_for(s["licence"]) == use]
    return dict(licence="plugin-render" if "plugin-render" in licences else licences[0],
                music_use=use, credit=" · ".join(dict.fromkeys(credits)), redistributable=False)


def _measurements(x, sr):
    # Accumulate energy over both channels and the full tail. Do not lose
    # antiphase detail, the initial transient or a late riser in a mono window.
    n = 8192
    hop = n // 2
    window = np.hanning(n)
    spectrum = np.zeros(n // 2 + 1)
    for channel in x:
        padded = np.pad(channel, (hop, n))
        blocks = np.lib.stride_tricks.sliding_window_view(padded, n)[::hop]
        for offset in range(0, len(blocks), 32):
            spectrum += np.sum(abs(np.fft.rfft(blocks[offset:offset+32] * window)) ** 2, axis=0)
    hz = np.fft.rfftfreq(n, 1 / sr)
    total = max(float(spectrum[hz >= 20].sum()), 1e-20)
    bands = [round(max(-60., _measure.db(spectrum[(hz >= a) & (hz < b)].sum() / total) / 2), 2)
             for a, b in _measure.BANDS]
    centroid = float(spectrum @ hz / max(float(spectrum.sum()), 1e-20))
    envelope = np.max(abs(x), axis=0)
    peak = float(envelope.max())
    duration = x.shape[1] / sr
    return dict(bands=bands, peaks=[round(float(part.max()) / peak, 5) for part in np.array_split(envelope, 64)],
                duration_s=round(duration, 6), sample_rate=sr, channels=x.shape[0], peak_db=round(_measure.db(peak), 2),
                loudness_lufs=_measure.integrated_lufs(x, sr), width_db=_measure.width_db(x), centroid_hz=round(centroid, 2),
                x=round(.1 + .8 * min(1., math.log1p(centroid / 50) / math.log(201)), 6),
                y=round(.1 + .8 * min(1., math.log1p(duration / .035) / math.log(401)), 6))


@contextmanager
def _library_lock(folder):
    # Same stable inode as the standalone loops.py CLI. File close releases it.
    with (folder / ".loops-library.lock").open("a+b") as fp:
        deadline = time.monotonic() + 10
        while True:
            try:
                lock._lock(fp)
                break
            except OSError as exc:
                if time.monotonic() >= deadline:
                    raise RocciaError("Studio sound library is busy. Retry publication.") from exc
                time.sleep(.025)
        yield


def _read_catalog(path):
    if not path.exists():
        return None, {"schema": SCHEMA, "suoni": []}
    raw = path.read_bytes()
    try:
        doc = json.loads(raw)
    except ValueError as exc:
        raise RocciaError("Unreadable personal sound index. Kept the original.") from exc
    if (not isinstance(doc, dict) or doc.get("schema") != SCHEMA or not isinstance(doc.get("suoni"), list)
            or not all(isinstance(s, dict) for s in doc["suoni"])):
        raise RocciaError("Invalid personal sound index. Kept the original.")
    return raw, doc


def _register(con, alias, folder, wav, row):
    now = time.time()
    old = con.execute("SELECT path, licence FROM folders WHERE alias=?", (alias,)).fetchone()
    if old and (old["path"] != str(folder) or old["licence"] != index.GENERATED_FOLDER):
        raise RocciaError("The generated sound alias is already in use")
    con.execute("INSERT OR IGNORE INTO folders(alias,path,licence,music_use,added) VALUES (?,?,?,'unknown',?)",
                (alias, str(folder), index.GENERATED_FOLDER, now))
    index.insert_rows(con, [{**row, "id": alias + "/" + wav.name, "path": wav.name, "source": GENERATOR}])
    con.execute("UPDATE folders SET count=(SELECT COUNT(*) FROM sounds WHERE id LIKE ?), last_scan=? WHERE alias=?",
                (alias + "/%", now, alias))


def _encode(doc):
    return json.dumps(doc, ensure_ascii=False, allow_nan=False, indent=1).encode("utf-8")


def publish(studio_dir, name, audio, sr, recipe, *, role, category, root_midi=None, tags=(), description="",
            subcategory="", sources=None):
    """Publish a channels-first render. Return both portable Studio and MCP references."""
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 160 or not isinstance(recipe, dict):
        raise RocciaError("Supply a sound name (1–160 characters) and a recipe object")
    if not all(isinstance(s, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", s) for s in (category, role, subcategory or role)):
        raise RocciaError("Use lowercase category, role and subcategory IDs")
    if root_midi is not None and (type(root_midi) not in (int, float) or not 0 <= root_midi <= 127):
        raise RocciaError("root_midi must be a number from 0 to 127 or null")
    if not isinstance(tags, (tuple, list)) or not all(isinstance(t, str) for t in tags) or not isinstance(description, str):
        raise RocciaError("Supply text tags and a description")
    x = np.atleast_2d(np.asarray(audio, dtype=np.float64))
    if (type(sr) is not int or not 8000 <= sr <= 192000 or x.ndim != 2 or x.shape[0] not in (1, 2)
            or not 64 <= x.shape[1] <= sr * 60 or not np.isfinite(x).all() or not 2**-23 <= np.max(abs(x)) <= 1):
        raise RocciaError("Expected finite, audible mono/stereo PCM, channels first, up to 60 s without clipping")
    sources = [ORIGINAL] if sources is None else sources
    rights = _rights(sources)
    name = name.strip()
    params = dict(name=name, role=role, category=category, subcategory=subcategory or role, recipe=recipe,
                  root_midi=root_midi, detected_midi=root_midi, pitch_choice="auto" if root_midi is not None else "fixed",
                  genre_tags=list(dict.fromkeys(tags)), description=description.strip() or name,
                  generated=True, star=True, upload=True, kind="oneshot", **_measurements(x, sr))
    root = Path(studio_dir).expanduser().resolve()
    folder = root / "suoni-miei" / "loops"
    catalog = folder / "indice.json"
    if any(p.is_symlink() for p in (folder.parent, folder, catalog, folder / ".loops-library.lock")):
        raise RocciaError("Studio sound library paths cannot be symbolic links")
    folder.mkdir(parents=True, exist_ok=True)
    alias = "cinema-" + hashlib.blake2s(os.fsencode(folder), digest_size=8).hexdigest()
    with tempfile.TemporaryDirectory(prefix=".publish-", dir=folder) as temp:
        stage = Path(temp)
        sf.write(stage / "audio.wav", x.T, sr, subtype="PCM_24")
        with _library_lock(folder):
            raw, doc = _read_catalog(catalog)
            names = {p.name for p in folder.iterdir()}
            names.update(str(s.get("file", "")).split("/")[-1] for s in doc["suoni"])
            base = slugify(name)[:72]
            slug = base
            i = 1
            while slug + ".wav" in names or slug + ".roccia.json" in names:
                i += 1
                slug = f"{base}-{i}"
            wav = folder / (slug + ".wav")
            manifest = wav.with_suffix(".roccia.json")
            params["mcp_ref"] = f"user:{alias}/{wav.name}"
            rel = wav.relative_to(root).as_posix()
            row = {**params, **rights, "file": rel, "ref": "../../" + rel}
            doc["suoni"].insert(0, row)
            data = _encode(doc)
            (stage / "index").write_bytes(data)
            (stage / "part").write_bytes(_encode(dict(schema="roccia.part/1", generator=GENERATOR, params=params, sources=sources)))
            # Write files first and publish the index last. A failed operation
            # must never remove any WAV or metadata that predated this call.
            created = []
            published = False
            with closing(index.connect(user._db())) as con:
                try:
                    con.execute("BEGIN IMMEDIATE")
                    _register(con, alias, folder, wav, row)
                    for src, dest in (("part", manifest), ("audio.wav", wav)):
                        os.link(stage / src, dest)
                        created.append(dest)
                    if (catalog.read_bytes() if catalog.exists() else None) != raw:
                        raise RocciaError("Library changed during publication. Retry.")
                    (stage / "index").replace(catalog)
                    published = True
                    con.commit()
                except Exception:
                    con.rollback()
                    if published:
                        if catalog.read_bytes() != data:
                            raise
                        if raw is None:
                            catalog.unlink()
                        else:
                            (stage / "before").write_bytes(raw)
                            (stage / "before").replace(catalog)
                    for path in created:
                        path.unlink(missing_ok=True)
                    raise
    return dict(ref=row["ref"], mcp_ref=row["mcp_ref"], file=str(wav), manifest=str(manifest), metadata=row)


def sync_edits(db):
    """Refresh searchable names, categories and tuning changed by the offline Studio.

    Only update rows already registered by publish. The portable library cannot
    register a new path or modify the original rights through this operation.
    """
    with closing(index.connect(db, readonly=True)) as reader:
        folders = list(reader.execute("SELECT alias, path FROM folders WHERE licence=?", (index.GENERATED_FOLDER,)))
    labels = {}
    for alias, directory in folders:
        catalog = Path(directory) / "indice.json"
        if catalog.is_symlink() or not catalog.is_file():
            continue
        _, doc = _read_catalog(catalog)
        edits = []
        for point in doc["suoni"]:
            ref = point.get("mcp_ref")
            if not isinstance(ref, str) or not ref.startswith(f"user:{alias}/") or point.get("generated") is not True:
                continue
            name = ref.split("/", 1)[1]
            if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*\.wav", name) or point.get("file") != f"suoni-miei/loops/{name}":
                continue
            tags = tuple(point.get(k) for k in ("category", "subcategory", "role"))
            if not all(isinstance(s, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", s) for s in tags):
                continue
            root = point.get("root_midi")
            if root is not None and (type(root) not in (int, float) or not 0 <= root <= 127):
                continue
            # Keep sound design notes intact while making renamed stars discoverable in FTS.
            description = None
            label, notes = point.get("name"), point.get("description")
            if isinstance(label, str) and 0 < len(label) <= 160:
                labels[ref] = label
                if point.get("originalLabel"):
                    description = label if not isinstance(notes, str) or notes == label else f"{label} · {notes}"
            edits.append((*tags, root, description, ref[5:], GENERATOR))
        if not edits:
            continue
        with closing(index.connect(db, readonly=True)) as reader:
            old = {r[0]: tuple(r[1:]) for r in reader.execute(
                "SELECT id,category,subcategory,role,root_midi,description FROM sounds WHERE source=?", (GENERATOR,))}
        changes = []
        for *settings, description, sid, source in edits:
            if sid not in old:
                continue
            values = (*settings, description or old[sid][-1])
            if values != old[sid]:
                changes.append((*values, sid, source))
        if changes:
            with closing(index.connect(db)) as writer, writer:
                writer.executemany("UPDATE sounds SET category=?,subcategory=?,role=?,root_midi=?,description=? "
                                   "WHERE id=? AND source=?", changes)
                writer.execute("INSERT INTO sounds_fts(sounds_fts) VALUES ('rebuild')")
    return labels
