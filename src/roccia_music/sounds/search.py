"""Search across every installed index (packs + starter + user folders)."""
from __future__ import annotations

import json
import logging
import math
import os
import re
import sqlite3
from urllib.parse import urlsplit

import numpy as np

from ..core.errors import RocciaError
from . import index, sky, terms
from ._measure import midi_name
from .policy import FREE_LICENCES, PACK_ALLOWED, correct_source, licence_hold, music_use_for

log = logging.getLogger("roccia_music.sounds")

_FREE_SQL = ("(licence IN ({free}) OR licence IN ({ufree}) OR (licence LIKE 'user-declared:%' AND music_use = 'free' "
             "AND lower(licence) IN ('user-declared:own-recording', 'user-declared:ours', 'user-declared:cc0', "
             "'user-declared:pd', 'user-declared:public domain')))")


def _free_clause() -> str:
    free = ", ".join(f"'{x}'" for x in sorted(FREE_LICENCES))
    ufree = ", ".join(f"'user-declared:{x}'" for x in sorted(FREE_LICENCES))
    return _FREE_SQL.format(free=free, ufree=ufree)


def _open_row(row):
    """Conservative pack metadata check. Does not verify the upstream rights chain."""
    licence = row["licence"]
    if (licence not in PACK_ALLOWED or row["music_use"] != music_use_for(licence)
            or row["redistributable"] != 1
            or (licence not in FREE_LICENCES and not (row["credit"] or "").strip())):
        return False
    try:
        source = (row["source_url"] or "").strip()
        url = urlsplit(source)
        return url.scheme in {"http", "https"} and bool(url.hostname) and not re.search(r"\s", source)
    except ValueError:
        return False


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
    if ix["kind"] != "user":
        r = correct_source(dict(r))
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
    ref = index.ref_for(ix, r["id"])
    return {"ref": ref, **sky.fields(ref), "kind": r["kind"], "category": r["category"],
            "subcategory": r.get("subcategory"), "role": r.get("role"),
            "root_note": midi_name(r.get("root_midi")), "root_midi": r.get("root_midi"), "key": r.get("key"),
            "bpm": r.get("bpm"), "duration_s": r.get("duration_s"), "licence": r["licence"], "music_use": r["music_use"],
            "credit": r.get("credit") or None, "genre_tags": gt, "star": bool(r.get("star")),
            "description": r.get("description"), "path": p, **index.preset_fields(ix, r), **index.generated_fields(ix, r)}


# Group existing relative power measurements without decoding the bank.
_COMPONENTS = {"sub": (0, 2), "body": (2, 5), "mids": (5, 6), "highs": (6, 7)}


def _component_db(raw, name):
    try:
        bands = json.loads(raw) if isinstance(raw, str) else raw
        if not isinstance(bands, list) or len(bands) != 7:
            return None
        if not all(type(v) in (float, int) and math.isfinite(v) and v <= 1 for v in bands):
            return None
        power = [10 ** (v / 10) for v in bands]
        lo, hi = _COMPONENTS[name]
        total = sum(power)
        if total < .01:
            return None
        return round(10 * math.log10(max(1e-12, sum(power[lo:hi]) / total)), 2)
    except (ValueError, TypeError, OverflowError):
        return None


def _shape_order(row, cues):
    """Only for family fallback. File length and high-band share are proxies, never audio verdicts."""
    key = []
    if "short" in cues or "long" in cues:
        duration = row.get("duration_s")
        known = isinstance(duration, (int, float)) and math.isfinite(duration) and duration > 0
        key.append((not known, (duration if "short" in cues else -duration) if known else 0))
    if "bright" in cues or "dark" in cues:
        highs = _component_db(row.get("bands"), "highs")
        key.append((highs is None, (highs if "dark" in cues else -highs) if highs is not None else 0))
    return key


def _variety(rows):
    """Offer different timbres before alternate velocities, rounds and notes of the same pack sound."""
    seen = set()
    for ix, row, _ in rows:
        if ix["kind"] == "user" or row["kind"] != "oneshot":
            continue
        sid = re.sub(r"[-_](?:vl|rr)\d+(?=[-_]|$)", "", row["id"], flags=re.I)
        if row.get("root_midi") is not None:
            sid = re.sub(r"[-_][a-g][sb#]?\d$", "", sid, flags=re.I)
        variant = (ix["name"], sid)
        row["_alternate"] = variant in seen
        seen.add(variant)
    rows.sort(key=lambda t: (t[1].get("_family_rank", (0, 0)), t[1].get("_alternate", False)))


def search_ex(query: str | None = None, category: str | None = None, role: str | None = None, genre: str | None = None,
              key: str | None = None, root_midi_near: float | None = None, bpm: float | None = None,
              licence: str | None = None, music_use: str | None = None, kind: str | None = None,
              similar_to: str | None = None, text_clap: str | None = None, limit: int = 20, *, available_only: bool = False,
              component: str | None = None) -> dict:
    """Like search() but returns {"results": [...], "warnings": [...], "searched": [index names]}."""
    warnings: list[str] = []
    where, params = [], []
    if component is not None:
        if component not in _COMPONENTS:
            raise RocciaError("component must be sub, body, mids or highs")
        if similar_to or text_clap:
            raise RocciaError("Use component with text filters, or use similarity ranking separately")
        where.extend(["kind IN ('oneshot','loop','ambience')", "bands IS NOT NULL",
                      "music_use IN ('free','attribution','share-alike')"])
    if category:
        c = terms.filter_name(category)
        choices = dict.fromkeys((category.lower(), c, {"winds": "woodwinds", "perc": "percussion"}.get(c, c)))
        where.append("(" + " OR ".join("(lower(category) = ? OR lower(category) LIKE ? OR lower(subcategory) = ?)"
                                       for _ in choices) + ")")
        for value in choices:
            params += [value, value + "/%", value]
    if role:
        choices = dict.fromkeys((role.lower(), terms.filter_name(role)))
        where.append("(" + " OR ".join("(lower(role) = ? OR lower(subcategory) = ? OR lower(role) LIKE ?)"
                                       for _ in choices) + ")")
        for value in choices:
            params += [value, value, f"%{value}%"]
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
    lic = licence.lower() if licence else None
    if lic:
        if lic == "free":
            where.append(_free_clause())
        elif lic == "open":
            where.append("redistributable = 1")
        elif lic == "plugin-render":
            # Match the effective licence exposed by index.preset_fields,
            # including genuine pre-migration previews but never unknowns.
            where.append("(source GLOB 'surge:*' OR source GLOB 'dexed:*') AND licence IN ('plugin-render', 'CC0-1.0')")
        else:
            where.append("(lower(licence) = ? OR lower(licence) = ?)")
            params += [lic, "user-declared:" + lic]
    if music_use:
        where.append("music_use = ?")
        params.append(music_use)
    presets_only = kind == "preset"
    if kind and not presets_only:
        where.append("kind = ?")
        params.append(kind)
    if root_midi_near is not None:
        where.append("root_midi IS NOT NULL")

    rows: list[tuple[dict, dict, float]] = []
    labels = {}
    display = query.strip().removeprefix("@") if query else ""
    named = sky.ref_for_name(display)
    musical = terms.fts(query)
    words = set(terms.query_words(query)) if musical else set()
    cues = words & {"short", "long", "bright", "dark"}
    priority = {named: 0} if named else {}
    fallback = []
    searched = []
    seen = set()
    want = max(limit * 10, 200) if (similar_to or text_clap) else max(limit * 5, 100)
    for ix in index.installed_indexes():
        preset_bank = ix["kind"] == "pack" and ix["name"] == "presets"
        if lic == "open" and (ix["kind"] not in {"pack", "starter"} or preset_bank):
            continue
        if presets_only and not preset_bank:
            continue
        if (lic == "plugin-render" and not preset_bank) or (preset_bank and lic in ("free", "cc0-1.0")):
            continue  # Old local preview banks used to inherit CC0 incorrectly.
        searched.append(f"{ix['kind']}:{ix['name']}")
        if ix["kind"] == "user":
            from .generated import sync_edits
            try:
                labels.update(sync_edits(ix["db"]))
            except (OSError, sqlite3.Error, RocciaError) as error:
                warnings.append(f"Using previous local star metadata: {error}")
        try:
            con = index.connect(ix["db"], readonly=True)
        except sqlite3.Error as e:
            warnings.append(f"cannot open {ix['db']}: {e}")
            continue
        try:
            got = []
            exact = query and query.strip().lower().startswith(("surge:", "dexed:"))
            if exact and not preset_bank:
                continue
            prefix = index.ref_for(ix, "")
            name_ids = [named[len(prefix):]] if named and named.startswith(prefix) else []
            if query and ix["kind"] == "user":
                names = {query.strip().casefold(), display.casefold()}
                matches = [ref for ref, label in labels.items() if label.casefold() in names]
                priority.update(dict.fromkeys(matches, 1))
                name_ids = [ref[len(prefix):] for ref in matches]
            modes = ("AND", "OR") if query and not exact and len(re.findall(r"[\w#]+", query)) > 1 else ("AND",)
            if musical:
                modes = tuple(musical)
            # A source preset may share its old title with another star.
            # Try exact display names first, then retain ordinary text matches.
            if name_ids:
                modes = ("NAME", *modes)
            for mode in modes:
                w, p = list(where), list(params)
                if exact:
                    w.append("lower(source) = lower(?)")
                    p.append(query.strip())
                if mode == "NAME":
                    w.append("id IN (" + ",".join("?" for _ in name_ids) + ")")
                    p.extend(name_ids)
                if query and not exact and mode != "NAME":
                    fq = musical[mode] if musical else _fts_query(query, mode)
                    if not fq:
                        break
                    # The family and role outweigh incidental words in a description.
                    rank = "bm25(sounds_fts,2,4,5,6,1,1,1)" if musical else "bm25(sounds_fts)"
                    sql = (f"SELECT s.*, f.score AS score FROM sounds s JOIN (SELECT rowid AS rid, {rank} AS score "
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
                # Every preset with a precomputed vector must be considered,
                # including names beyond the first alphabetic page.
                full_rank = component is not None or (preset_bank and (similar_to or text_clap)) or (
                    mode == "FAMILY" and cues and root_midi_near is None)
                if not full_rank and not available_only and ix["kind"] == "user":
                    sql += " LIMIT ?"
                    p.append(want)
                # A partially populated bank can have hundreds of missing
                # files before the first playable result. Stream until full.
                for row in con.execute(sql, p):
                    if ix["kind"] != "user" and licence_hold(row["id"], row["path"], row["source"]):
                        continue
                    if lic == "open" and not _open_row(correct_source(dict(row))):
                        continue
                    if available_only:
                        if ix["kind"] == "user":
                            path = _compact(ix, dict(row)).get("path")
                        else:
                            path = os.path.join(ix["files_dir"], row["path"])
                        if not path or not os.path.isfile(path):
                            continue
                    entry = dict(row)
                    if musical and mode != "NAME":
                        rank = terms.sample_rank(words, entry)
                        if rank is None:
                            continue
                        entry["_family_rank"] = rank
                    if component:
                        db = _component_db(entry.get("bands"), component)
                        if db is None:
                            continue
                        entry["component_db"] = db
                    got.append(entry)
                    if not full_rank and len(got) >= want:
                        break
                if got and mode != "NAME":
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
            # A broad OR hit in a large bank must not displace a complete
            # match in a smaller one. BM25 is relative to each index.
            group = fallback if mode == "FAMILY" or (available_only and mode == "OR") else rows
            group.append((ix, r, float(r.get("score") or 0.0)))
    use_shape = False
    if not rows:
        rows = fallback
        if musical and rows:
            use_shape = bool(cues and root_midi_near is None and not (similar_to or text_clap or component))
            warnings.append("No complete text match. Showing the requested instrument family." + (
                " Used indexed duration or high-band share where available. Confirm the timbre by ear." if use_shape else ""))

    # global ordering
    if root_midi_near is not None:
        rows.sort(key=lambda t: (abs((t[1]["root_midi"] or 0) - root_midi_near), -int(t[1].get("star") or 0)))
    elif musical:
        rows.sort(key=lambda t: (t[1].get("_family_rank", (0, 0)), _shape_order(t[1], cues) if use_shape else (),
                                 t[2], -int(t[1].get("star") or 0)))
    elif query:
        rows.sort(key=lambda t: (t[2], -int(t[1].get("star") or 0)))
    else:
        rows.sort(key=lambda t: -int(t[1].get("star") or 0))
    if ((musical or (role and not query)) and root_midi_near is None
            and not (use_shape or component or similar_to or text_clap or priority)):
        _variety(rows)

    if similar_to or text_clap:
        rows = _clap_rank(rows, similar_to, text_clap, warnings)
    if component:
        # A semitone of required retuning costs one dB of band prominence.
        # Ties retain the usual text and star ranking.
        def relevance(item):
            row = item[1]
            distance = abs(row["root_midi"] - root_midi_near) if root_midi_near is not None else 0
            return distance - row["component_db"]
        rows.sort(key=relevance)
    if priority:
        rows.sort(key=lambda t: priority.get(index.ref_for(t[0], t[1]["id"]), 2))
    out = [_compact(ix, r) for ix, r, _ in rows[:limit]]
    for hit in out:
        if hit.get("generated") and hit["ref"] in labels:
            hit["name"] = labels[hit["ref"]]
    if component:
        for hit, (_, row, _) in zip(out, rows[:limit], strict=True):
            hit["component_db"] = row["component_db"]
            if root_midi_near is not None:
                pitch = root_midi_near - row["root_midi"]
                if abs(pitch) <= 24:
                    hit["pitch"] = round(pitch, 4)
    if presets_only and lic in ("free", "cc0-1.0", "open"):
        warnings.append("Local preset previews are plugin-render audio, excluded by this licence filter.")
    elif presets_only and not searched:
        warnings.append("no preset previews indexed yet: run scripts/index_presets.py or use synth_recipes(presets=...)")
    elif not searched and lic == "open":
        warnings.append("No starter or sound pack index available for the open licence filter.")
    elif not searched:
        warnings.append("no sound index installed: the starter set is missing and no pack is installed (sounds_install)")
    return {"results": out, "warnings": warnings, "searched": searched}


def _preset_target(ref):
    """Reuse the stored embedding, even if the source is excluded by search filters."""
    if not ref:
        return None, None, None
    if ref.startswith("pack:presets/"):
        key, value = "id", ref.split("/", 1)[1]
    elif ref.startswith(("surge:", "dexed:")):
        key, value = "source", ref
    else:
        return None, None, None
    for ix in index.installed_indexes():
        if ix["kind"] == "pack" and ix["name"] == "presets":
            con = index.connect(ix["db"], readonly=True)
            try:
                row = con.execute(f"SELECT clap, id, bands, duration_s FROM sounds WHERE {key} = ?", (value,)).fetchone()
            finally:
                con.close()
            if row:
                vector = index.clap_vector(row["clap"])
                return vector, index.ref_for(ix, row["id"]), _profile(row)
    return None, None, None


def _profile(row):
    """Seven relative band levels plus a small duration term for local banks without CLAP."""
    try:
        bands = json.loads(row["bands"]) if isinstance(row["bands"], str) else row["bands"]
        if not bands or len(bands) != 7:
            return None
        levels = [max(-50., min(0., float(v))) for v in bands]
        duration = float(row["duration_s"])
        if duration > 0:
            return [*levels, 6 * np.log2(duration)]
    except (ValueError, TypeError):
        pass
    return None


def _clap_rank(rows, similar_to, text_clap, warnings):
    from . import ear
    try:
        stored, source, profile = _preset_target(similar_to)
    except (sqlite3.Error, ValueError) as exc:
        warnings.append(f"preset reference lookup failed: {exc}")
        return rows
    if similar_to and similar_to.startswith(("surge:", "dexed:")) and not source:
        warnings.append(f"preset {similar_to!r} has no indexed preview")
        return rows
    if source:
        rows = [item for item in rows if index.ref_for(item[0], item[1]["id"]) != source]
        if not text_clap and profile and (stored is None or not any(r.get("clap") for _, r, _ in rows)):
            # Compare the entire preview bank, not only the first 60 names
            # that an on-demand model could afford to embed.
            matches = [(p, item) for item in rows if (p := _profile(item[1])) is not None]
            if matches:
                delta = np.asarray([p for p, _ in matches]) - profile
                order = np.argsort(np.sum(delta ** 2, axis=1), kind="stable")
                warnings.append("CLAP vectors unavailable. Ranked by seven measured frequency bands and duration.")
                return [matches[i][1] for i in order]
    if (stored is None or text_clap) and not ear.available():
        warnings.append("CLAP ranking skipped: torch/transformers failed to import (reinstall the package: pip install -e .)")
        return rows
    try:
        targets = []
        if text_clap:
            targets.append(ear.embed_text([text_clap])[0])
        if similar_to:
            targets.append(stored if stored is not None else ear.embed_audio(index.resolve(source or similar_to)))
        t = np.mean(targets, axis=0)
        t /= np.linalg.norm(t) + 1e-12
        scored = []
        # A preset-to-preset match needs neither torch nor any model download.
        budget = 0 if stored is not None else 60
        for ix, r, s in rows:
            e = None
            if r.get("clap"):
                e = index.clap_vector(r["clap"])
            elif budget > 0 and r["kind"] in ("oneshot", "loop", "ambience", "ir"):
                budget -= 1
                p = os.path.join(ix["files_dir"], *r["path"].split("/")) if ix["kind"] != "user" else index.resolve(
                    index.ref_for(ix, r["id"]))
                e = ear.embed_audio(p)
            if e is None or e.shape != t.shape or not np.isfinite(e).all():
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
