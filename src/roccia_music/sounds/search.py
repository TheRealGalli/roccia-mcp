"""Search across every installed index (packs + starter + user folders)."""
from __future__ import annotations

import json
import logging
import os
import re
import sqlite3

import numpy as np

from . import index
from ._measure import midi_name
from .policy import FREE_LICENCES

log = logging.getLogger("roccia_music.sounds")

_FREE_SQL = ("(licence IN ({free}) OR licence IN ({ufree}) OR (licence LIKE 'user-declared:%' AND music_use = 'free' "
             "AND lower(licence) IN ('user-declared:own-recording', 'user-declared:ours', 'user-declared:cc0', "
             "'user-declared:pd', 'user-declared:public domain')))")


def _free_clause() -> str:
    free = ", ".join(f"'{x}'" for x in sorted(FREE_LICENCES))
    ufree = ", ".join(f"'user-declared:{x}'" for x in sorted(FREE_LICENCES))
    return _FREE_SQL.format(free=free, ufree=ufree)


def _fts_query(q: str, mode: str = "AND") -> str:
    words = [w for w in re.findall(r"[\w#]+", q.lower()) if w]
    return f" {mode} ".join(f'"{w}"*' for w in words)


def _norm_key(key: str) -> str | None:
    try:
        from ..core.notes import parse_key
        pc, mode, _ = parse_key(key)
        names = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
        return f"{names[pc % 12]} {mode}"
    except Exception:
        return None


def _compact(ix: dict, r: dict) -> dict:
    gt = r.get("genre_tags")
    try:
        gt = json.loads(gt) if isinstance(gt, str) else gt
    except ValueError:
        pass
    p = os.path.join(ix["files_dir"], *r["path"].split("/")) if ix["kind"] != "user" else None
    if ix["kind"] == "user":
        alias = r["id"].split("/")[0]
        f = index.user_folder(alias)
        p = os.path.join(f["path"], *r["path"].split("/")) if f else None
    return {"ref": index.ref_for(ix, r["id"]), "kind": r["kind"], "category": r["category"],
            "subcategory": r.get("subcategory"), "role": r.get("role"),
            "root_note": midi_name(r.get("root_midi")), "root_midi": r.get("root_midi"), "key": r.get("key"),
            "bpm": r.get("bpm"), "duration_s": r.get("duration_s"), "licence": r["licence"], "music_use": r["music_use"],
            "credit": r.get("credit") or None, "genre_tags": gt, "star": bool(r.get("star")),
            "description": r.get("description"), "path": p}


def search_ex(query: str | None = None, category: str | None = None, role: str | None = None, genre: str | None = None,
              key: str | None = None, root_midi_near: float | None = None, bpm: float | None = None,
              licence: str | None = None, music_use: str | None = None, kind: str | None = None,
              similar_to: str | None = None, text_clap: str | None = None, limit: int = 20) -> dict:
    """Like search() but returns {"results": [...], "warnings": [...], "searched": [index names]}."""
    warnings: list[str] = []
    where, params = [], []
    if category:
        where.append("(lower(category) = ? OR lower(category) LIKE ? OR lower(subcategory) = ?)")
        c = category.lower()
        params += [c, c + "/%", c]
    if role:
        where.append("(lower(role) = ? OR lower(subcategory) = ? OR lower(role) LIKE ?)")
        r = role.lower()
        params += [r, r, f"%{r}%"]
    if genre:
        where.append("lower(genre_tags) LIKE ?")
        params.append(f'%"{genre.lower()}"%')
    if key:
        nk = _norm_key(key)
        where.append("key = ?")
        params.append(nk or key)
    if bpm:
        where.append("bpm IS NOT NULL AND (abs(bpm - ?) <= ? OR abs(bpm * 2 - ?) <= ? OR abs(bpm / 2 - ?) <= ?)")
        tol = max(1.0, 0.02 * bpm)
        params += [bpm, tol, bpm, tol, bpm, tol]
    if licence:
        if licence.lower() == "free":
            where.append(_free_clause())
        else:
            where.append("(lower(licence) = ? OR lower(licence) = ?)")
            params += [licence.lower(), "user-declared:" + licence.lower()]
    if music_use:
        where.append("music_use = ?")
        params.append(music_use)
    if kind:
        where.append("kind = ?")
        params.append(kind)
    if root_midi_near is not None:
        where.append("root_midi IS NOT NULL")

    rows: list[tuple[dict, dict, float]] = []
    searched = []
    seen = set()
    want = max(limit * 10, 200) if (similar_to or text_clap) else max(limit * 5, 100)
    for ix in index.installed_indexes():
        searched.append(f"{ix['kind']}:{ix['name']}")
        try:
            con = index.connect(ix["db"], readonly=True)
        except sqlite3.Error as e:
            warnings.append(f"cannot open {ix['db']}: {e}")
            continue
        try:
            got = []
            for mode in ("AND", "OR") if query else ("",):
                w, p = list(where), list(params)
                if query:
                    fq = _fts_query(query, mode)
                    if not fq:
                        break
                    sql = ("SELECT s.*, f.score AS score FROM sounds s JOIN (SELECT rowid AS rid, bm25(sounds_fts) AS score "
                           "FROM sounds_fts WHERE sounds_fts MATCH ?) f ON s.rowid = f.rid" +
                           (" WHERE " + " AND ".join(w) if w else ""))
                    p = [fq] + p
                else:
                    sql = "SELECT s.*, 0.0 AS score FROM sounds s" + (" WHERE " + " AND ".join(w) if w else "")
                if root_midi_near is not None:
                    sql += " ORDER BY abs(root_midi - ?), star DESC"
                    p.append(root_midi_near)
                elif query:
                    sql += " ORDER BY score, star DESC"
                else:
                    sql += " ORDER BY star DESC, category, id"
                sql += " LIMIT ?"
                p.append(want)
                got = [dict(r) for r in con.execute(sql, p)]
                if got:
                    break
        except sqlite3.Error as e:
            warnings.append(f"search failed on {ix['kind']}:{ix['name']}: {e}")
            got = []
        finally:
            con.close()
        for r in got:
            if (ix["kind"], r["id"]) in seen or (ix["kind"] == "starter" and ("pack", r["id"]) in seen):
                continue   # the starter set repeats pack ids: keep the pack copy
            seen.add((ix["kind"] if ix["kind"] != "pack" else "pack", r["id"]))
            rows.append((ix, r, float(r.get("score") or 0.0)))

    # global ordering
    if root_midi_near is not None:
        rows.sort(key=lambda t: (abs((t[1]["root_midi"] or 0) - root_midi_near), -int(t[1].get("star") or 0)))
    elif query:
        rows.sort(key=lambda t: (t[2], -int(t[1].get("star") or 0)))
    else:
        rows.sort(key=lambda t: -int(t[1].get("star") or 0))

    if similar_to or text_clap:
        rows = _clap_rank(rows, similar_to, text_clap, warnings)
    out = [_compact(ix, r) for ix, r, _ in rows[:limit]]
    if not searched:
        warnings.append("no sound index installed: the starter set is missing and no pack is installed (sounds_install)")
    return {"results": out, "warnings": warnings, "searched": searched}


def _clap_rank(rows, similar_to, text_clap, warnings):
    from . import ear
    if not ear.available():
        warnings.append("CLAP ranking skipped: torch/transformers failed to import (reinstall the package: pip install -e .)")
        return rows
    try:
        targets = []
        if text_clap:
            targets.append(ear.embed_text([text_clap])[0])
        if similar_to:
            targets.append(ear.embed_audio(index.resolve(similar_to) if ":" in similar_to[:8] else similar_to))
        t = np.mean(targets, axis=0)
        t /= np.linalg.norm(t) + 1e-12
        scored = []
        budget = 60   # embeddings computed on the fly (cached afterwards); stored ones are free
        for ix, r, s in rows:
            e = None
            if r.get("clap"):
                e = np.frombuffer(r["clap"], dtype=np.float32)
            elif budget > 0 and r["kind"] in ("oneshot", "loop", "ambience", "ir"):
                budget -= 1
                p = os.path.join(ix["files_dir"], *r["path"].split("/")) if ix["kind"] != "user" else index.resolve(
                    index.ref_for(ix, r["id"]))
                e = ear.embed_audio(p)
            if e is None:
                continue
            e = e / (np.linalg.norm(e) + 1e-12)
            scored.append((float(e @ t), (ix, r, s)))
        if not scored:
            warnings.append("CLAP ranking: no candidate could be embedded")
            return rows
        scored.sort(key=lambda z: -z[0])
        return [x for _, x in scored]
    except Exception as e:  # ranking is a bonus: never fail the search
        warnings.append(f"CLAP ranking failed: {e}")
        return rows


def search(query: str | None = None, category: str | None = None, role: str | None = None, genre: str | None = None,
           key: str | None = None, root_midi_near: float | None = None, bpm: float | None = None,
           licence: str | None = None, music_use: str | None = None, kind: str | None = None,
           similar_to: str | None = None, text_clap: str | None = None, limit: int = 20) -> list[dict]:
    """Search all installed indexes (packs + starter + user). Full-text on query; filters combine with AND;
    licence accepts "free" (CC0/PD only) or an SPDX id; similar_to (sound ref) / text_clap (description) rank by
    CLAP embedding similarity (the ear is part of the package; a broken install is reported in the warnings field).
    Returns compact rows: {ref, category, role, root_note, bpm, duration_s, licence, music_use, description, path}."""
    r = search_ex(query, category, role, genre, key, root_midi_near, bpm, licence, music_use, kind, similar_to, text_clap, limit)
    if r["warnings"]:
        for row in r["results"][:1]:
            row["warning"] = "; ".join(r["warnings"])
        log.info("sounds.search: %s", "; ".join(r["warnings"]))
    return r["results"]
