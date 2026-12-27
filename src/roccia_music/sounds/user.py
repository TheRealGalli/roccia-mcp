"""User sample folders and individual files. The user declares the licence; we never guess it. Files stay where they are (only indexed).

Registration record (in core.paths.user_index_path(), table `folders`):
  alias, path, licence (declared), music_use ("free"|"attribution"|"share-alike"|"personal-only"|"unknown"), author, credit,
  redistributable (bool), added, last_scan.
Sounds of a folder are scanned (category/role guessed from folder + file names + analysis: pitch, length,
envelope, bands) and indexed with the declared licence. Unknown licence -> music_use "unknown": usable for drafts,
flagged by the licence audit before any export.
"""
from __future__ import annotations

import logging
import os
import re
import sqlite3
import time

from ..core import paths
from ..core.errors import RocciaError
from . import index
from .policy import ATTRIBUTION_LICENCES, SHARE_ALIKE_LICENCES, normalize_licence, normalize_music_use

log = logging.getLogger("roccia_music.sounds")

AUDIO_EXT = {".wav", ".flac", ".aif", ".aiff", ".ogg", ".mp3"}

_FOLDERS_DDL = """CREATE TABLE IF NOT EXISTS folders (alias TEXT PRIMARY KEY, path TEXT NOT NULL, licence TEXT NOT NULL,
music_use TEXT NOT NULL, author TEXT, credit TEXT, redistributable INTEGER NOT NULL DEFAULT 0, added REAL, last_scan REAL,
count INTEGER DEFAULT 0, single_file TEXT)"""

# (regex on the lower-case relative path, category, subcategory, role). First match wins.
_RULES = [
    # SFZ vowel regions such as S_oh_mf_C4 are not open hi-hats.
    (r"(^|/)[satb]_(ah|eh|ee|oh|oo)_(p|mf|f)_[a-g][sb#]?\d[.]", "choir", "sustain", "choir"),
    (r"808", "bass", "808", "808"),
    (r"(^|[^a-z])(kick|kik|bd|bassdrum|bass drum|cassa)([^a-z]|$)", "drums", "kick", "kick"),
    (r"(snare|rullante|(^|[^a-z])sd([^a-z]|$)|rimshot|rim)", "drums", "snare", "snare"),
    (r"clap", "drums", "clap", "clap"),
    (r"(open ?hat|openhat|(^|[^a-z])oh([^a-z]|$)|hat ?open|hataperto)", "drums", "hat_open", "hat_open"),
    (r"(hihat|hi-hat|hi hat|(^|[^a-z])hh([^a-z]|$)|hat|chiuso)", "drums", "hat_closed", "hat_closed"),
    (r"(crash|ride|cymbal|piatt|splash|china)", "drums", "cymbal", "cymbal"),
    (r"tom", "drums", "tom", "tom"),
    (r"(shaker|tambourine|tamb|conga|bongo|cowbell|perc|clave|woodblock|guiro|cabasa)", "perc", "perc", "perc"),
    (r"(riser|uplifter|build ?up|sweep ?up|salita)", "fx", "riser", "transition"),
    (r"(downlifter|sweep ?down|discesa)", "fx", "downlifter", "transition"),
    (r"(impact|hit|boom|impatto)", "fx", "impact", "transition"),
    (r"(reverse|rev[^a-z]|rovescio)", "fx", "reverse", "transition"),
    (r"(fx|sfx|noise|texture)", "fx", "texture", "texture"),
    (r"(vox|vocal|voice|voce|chant|choir|coro)", "vocal", "vocal", "vocal"),
    (r"(sub|bass|basso|reese)", "bass", "bass", "bass"),
    (r"(pad|atmo|ambient)", "synth", "pad", "pad"),
    (r"(lead|pluck|arp|stab|synth|saw)", "synth", "lead", "lead"),
    (r"(piano|keys|rhodes|organ|epiano)", "keys", "keys", "chords"),
    (r"(guitar|chitarra)", "guitar", "guitar", "guitar"),
    (r"(string|violin|cello|viola)", "strings", "strings", "strings"),
    (r"(brass|horn|trumpet|trombone)", "brass", "brass", "brass"),
    (r"(ir|impulse|reverb)[^a-z]", "ir", "ir", "ir"),
]


def guess_category(rel_path: str) -> tuple[str, str, str]:
    """(category, subcategory, role) from folder + file names; ("unknown", None, None) when nothing matches."""
    s = rel_path.lower().replace("\\", "/")
    for rx, cat, sub, role in _RULES:
        if re.search(rx, s):
            return cat, sub, role
    return "unknown", "", ""


def guess_bpm(name: str) -> float | None:
    m = re.search(r"(?<!\d)(\d{2,3})\s*-?\s*bpm", name.lower()) or re.search(r"[_\- ](\d{2,3})[_\- ]", name)
    if m:
        v = float(m.group(1))
        if 60 <= v <= 220:
            return v
    return None


def guess_key(name: str) -> str | None:
    m = re.search(r"(?:^|[_\- (])([A-G])([#b]?)\s*(maj|min|m|major|minor)(?=$|[_\- ).])", name)
    if not m:
        return None
    from ._measure import KEY_NAMES
    pcs = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
    pc = (pcs[m.group(1)] + (1 if m.group(2) == "#" else -1 if m.group(2) == "b" else 0)) % 12
    mode = "major" if m.group(3) in ("maj", "major") else "minor"
    return f"{KEY_NAMES[pc]} {mode}"


def quick_analysis(path: str, max_s: float = 8.0) -> dict:
    """duration, sample rate, channels; for files up to max_s also pitch, loudness, peak and bands (numpy only)."""
    import numpy as np
    import soundfile as sf

    from . import _measure as M
    out: dict = {}
    try:
        inf = sf.info(path)
        out.update(duration_s=round(inf.frames / inf.samplerate, 3), sample_rate=inf.samplerate, channels=inf.channels)
    except Exception:
        return out
    if out["duration_s"] > max_s or out["duration_s"] <= 0:
        return out
    try:
        x, sr = sf.read(path, dtype="float64", always_2d=True)
        x = x.T
        m = x.mean(axis=0)
        out["peak_db"] = round(M.db(np.abs(x).max()), 2)
        out["loudness_lufs"] = M.integrated_lufs(x[:2], sr)
        out["bands"] = M.band_balance(m[: int(sr * 2)], sr)
        p = M.detect_pitch(m, sr, max_s=1.0)
        if p["midi"] is not None and p["confidence"] >= 0.5:
            out["root_midi"] = p["midi"]
    except Exception as e:  # analysis is best-effort
        log.debug("analysis failed for %s: %s", path, e)
    return out


def _db() -> str:
    p = paths.user_index_path()
    index.create(str(p), {"name": "user", "kind": "user"})
    con = index.connect(p)
    try:
        con.execute("BEGIN IMMEDIATE")
        con.execute(_FOLDERS_DDL)
        if "single_file" not in {c[1] for c in con.execute("PRAGMA table_info(folders)")}:
            con.execute("ALTER TABLE folders ADD COLUMN single_file TEXT")
        con.commit()
    finally:
        con.close()
    return str(p)


def _slug(s: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")
    return s or "samples"


def _scan(alias: str, root: str, licence: str, music_use: str, author: str, credit: str, redistributable: bool,
          analyze: bool, single_file: str | None = None) -> tuple[list[dict], dict]:
    rows, by_cat = [], {}
    # An individual download never authorizes indexing its neighbours.
    paths_to_scan = [(root, [], [single_file])] if single_file else os.walk(root)
    for dp, dns, fns in paths_to_scan:
        dns[:] = sorted(d for d in dns if not d.startswith("."))
        for fn in sorted(fns):
            if fn.startswith(".") or os.path.splitext(fn)[1].lower() not in AUDIO_EXT:
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            cat, sub, role = guess_category(rel)
            bpm = guess_bpm(fn)
            kind = "loop" if ("loop" in rel.lower() or bpm) else "oneshot"
            row = {"id": f"{alias}/{rel}", "path": rel, "kind": kind, "category": cat, "subcategory": sub or None,
                   "role": role or None, "bpm": bpm if kind == "loop" else None, "key": guess_key(fn),
                   "licence": f"user-declared:{licence}", "music_use": music_use, "redistributable": redistributable,
                   "author": author or None, "credit": credit or None, "source": f"user:{alias}",
                   "description": f"user sample ({cat}{'/' + sub if sub else ''}) from folder {alias}"}
            if analyze:
                row.update(quick_analysis(full))
            rows.append(row)
            by_cat[cat] = by_cat.get(cat, 0) + 1
    return rows, by_cat


def _warnings(licence: str, music_use: str, credit: str) -> list[str]:
    w = []
    if music_use == "unknown":
        w.append("licence unknown: these sounds work in drafts, but the licence audit blocks them in exports until "
                 "the user confirms the licence (user_samples_add again with the right licence)")
    if music_use == "personal-only":
        w.append("personal-only: never export or publish tracks that use these sounds")
    lic = normalize_licence(licence)
    if lic in ATTRIBUTION_LICENCES | SHARE_ALIKE_LICENCES and not credit:
        w.append(f"{lic} needs a credit line: pass credit='...' so exports can list it")
    if lic in ATTRIBUTION_LICENCES and music_use == "free":
        w.append(f"{lic} requires attribution: music_use should be 'attribution'")
    return w


def add_folder(path: str, alias: str | None = None, licence: str = "unknown", music_use: str = "unknown",
               author: str = "", credit: str = "", redistributable: bool = False, analyze: bool = True) -> dict:
    """Returns {"alias", "count", "by_category": {...}, "warnings": [...]}."""
    root = os.path.abspath(os.path.expanduser(path))
    single = None
    if os.path.isfile(root):
        root, single = os.path.split(root)
        if (single.startswith(".") or "\\" in single or os.path.splitext(single)[1].lower() not in AUDIO_EXT
                or os.path.islink(os.path.join(root, single))):
            raise RocciaError("Choose an individual audio file (wav, flac, aif, aiff, ogg or mp3), not a shortcut")
    elif not os.path.isdir(root):
        raise RocciaError(f"not a folder or file: {path}", hint="pass the folder or the individual audio file")
    music_use = normalize_music_use(music_use)
    licence = (licence or "unknown").strip()
    alias = _slug(alias or single or os.path.basename(root))
    db = _db()
    rows, by_cat = _scan(alias, root, licence, music_use, author, credit, redistributable, analyze, single)
    con = index.connect(db)
    try:
        con.execute("BEGIN IMMEDIATE")
        old = con.execute("SELECT path, licence, single_file FROM folders WHERE alias = ?", (alias,)).fetchone()
        if old and old["licence"] == index.GENERATED_FOLDER:
            raise RocciaError("Generated sounds have individual licences. Choose a different alias.")
        if old and (os.path.normcase(old["path"]) != os.path.normcase(root) or old["single_file"] != single):
            raise RocciaError(f"alias {alias!r} is already used for another folder or file", hint="pass a different alias")
        con.execute("DELETE FROM sounds WHERE id LIKE ?", (alias + "/%",))
        index.insert_rows(con, rows)
        now = time.time()
        con.execute("INSERT OR REPLACE INTO folders(alias, path, licence, music_use, author, credit, redistributable, added, "
                    "last_scan, count, single_file) VALUES (?, ?, ?, ?, ?, ?, ?, "
                    "COALESCE((SELECT added FROM folders WHERE alias = ?), ?), ?, ?, ?)",
                    (alias, root, licence, music_use, author, credit, int(bool(redistributable)), alias, now, now, len(rows), single))
        con.commit()
    finally:
        con.close()
    w = _warnings(licence, music_use, credit)
    if not rows:
        w.append("no audio files found (wav, flac, aif, ogg, mp3)")
    return {"alias": alias, "path": os.path.join(root, single) if single else root, "count": len(rows),
            "by_category": by_cat, "licence": f"user-declared:{licence}",
            "music_use": music_use, "ref_example": f"user:{rows[0]['id']}" if rows else None, "warnings": w}


def rescan(alias: str) -> dict:
    f = index.user_folder(alias)
    if not f:
        raise RocciaError(f"user folder {alias!r} is not registered", hint="user_samples_add first")
    path = f["path"]
    if f.get("single_file"):
        path = os.path.join(path, f["single_file"])
        if not os.path.isfile(path):
            raise RocciaError("Registered audio file missing. Restore the original file before rescanning.")
    return add_folder(path, alias=alias, licence=f["licence"], music_use=f["music_use"], author=f.get("author") or "",
                      credit=f.get("credit") or "", redistributable=bool(f.get("redistributable")))


def remove_folder(alias: str) -> dict:
    """Unregister (never deletes the user's files)."""
    p = paths.user_index_path()
    if not p.exists():
        return {"alias": alias, "removed": 0}
    n = index.delete_where(str(p), "id LIKE ?", (alias + "/%",))
    con = index.connect(p)
    try:
        con.execute(_FOLDERS_DDL)
        con.execute("DELETE FROM folders WHERE alias = ?", (alias,))
        con.commit()
    finally:
        con.close()
    return {"alias": alias, "removed": n, "files_deleted": 0}


def list_folders() -> list[dict]:
    p = paths.user_index_path()
    if not p.exists():
        return []
    con = index.connect(p, readonly=True)
    try:
        try:
            return [dict(r) for r in con.execute("SELECT * FROM folders ORDER BY alias")]
        except sqlite3.Error:
            return []
    finally:
        con.close()
