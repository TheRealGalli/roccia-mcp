"""The sound library for the studio: what is installed (for /api/stato), search, the map (constellation), similar
sounds and categories. Index rows are read straight from sounds.index (no CLAP: the band levels and the duration
measured at indexing time are the feature space). Nothing here returns an absolute path."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import math
import os
import re
import sqlite3
import stat
import threading
import time
from pathlib import Path
from typing import Any

from .. import __version__

BANDS = [(20, 45), (45, 70), (70, 110), (110, 200), (200, 500), (500, 2000), (2000, 20000)]
_LOG_CENTERS = [math.log2(math.sqrt(lo * hi)) for lo, hi in BANDS]
_LO, _HI = _LOG_CENTERS[0], _LOG_CENTERS[-1]
MAP_KINDS = ("oneshot", "loop", "ambience", "ir")          # one playable file each (no SFZ, no folders)
_COLS = ("id, path, kind, category, subcategory, role, root_midi, key, bpm, duration_s, licence, music_use, credit, "
         "genre_tags, star, description, bands, source")

_lock = threading.Lock()
_cache: dict[str, Any] = {"key": None, "rows": [], "by_ref": {}, "cats": None, "info": None, "info_at": 0.0}


def _strip(sound: dict) -> dict:
    return {k: v for k, v in sound.items() if k != "path"}


def _indexes() -> list[dict]:
    from ..sounds import index
    return index.installed_indexes()


def _index_key(idx: list[dict]) -> tuple:
    return tuple((ix["db"], os.path.getmtime(ix["db"]) if os.path.exists(ix["db"]) else 0) for ix in idx)


def brightness(bands: Any) -> float | None:
    """Energy-weighted log-frequency centroid of the 7 band levels, 0 (dark) .. 1 (bright)."""
    if not isinstance(bands, (list, tuple)) or len(bands) != len(BANDS):
        return None
    try:
        w = [10 ** (float(b) / 10) if b is not None else 0.0 for b in bands]
    except (TypeError, ValueError):
        return None
    tot = sum(w)
    if tot <= 0:
        return None
    c = sum(wi * lc for wi, lc in zip(w, _LOG_CENTERS, strict=False)) / tot
    return min(1.0, max(0.0, (c - _LO) / (_HI - _LO)))


def _band_vec(bands: Any) -> list[float] | None:
    if not isinstance(bands, (list, tuple)) or len(bands) != len(BANDS):
        return None
    try:
        return [max(-60.0, min(0.0, float(b))) if b is not None else -60.0 for b in bands]
    except (TypeError, ValueError):
        return None


def _load() -> dict:
    """Read every installed index once (light columns), cache until an index file changes."""
    from ..sounds import index, search
    from ..sounds.policy import licence_hold
    idx = _indexes()
    key = _index_key(idx)
    with _lock:
        if _cache["key"] == key:
            return _cache
        rows, by_ref, seen = [], {}, set()
        cats: dict[str, dict[str, int]] = {}
        # A partial Core pack can be repaired with hard links to the same Live samples.
        # Keep Live's existing star and let both project references resolve to it.
        linked = {}
        for ix in sorted(idx, key=lambda x: x["name"] != "live"):
            try:
                con = index.connect(ix["db"], readonly=True)
            except sqlite3.Error:
                continue
            try:
                raw = [dict(r) for r in con.execute(f"SELECT {_COLS} FROM sounds")]
            except sqlite3.Error:
                raw = []
            finally:
                con.close()
            for r in raw:
                if ix["kind"] != "user" and licence_hold(r["id"], r["path"], r["source"]):
                    continue
                k = ("pack" if ix["kind"] in ("pack", "starter") else ix["kind"], r["id"])
                if ix["kind"] == "starter" and k in seen:
                    continue          # the starter set repeats pack ids: keep the pack copy (as search_ex does)
                if r.get("kind") not in MAP_KINDS:
                    continue
                try:
                    full = search._compact(ix, r)
                except Exception:
                    continue
                if not full.get("path"):
                    continue
                try:
                    file = os.stat(full["path"])
                except OSError:
                    continue          # partial pack
                if not stat.S_ISREG(file.st_mode):
                    continue
                # Only a playable pack file should displace its bundled starter copy.
                seen.add(k)
                identity = None
                if ix["kind"] == "pack" and ix["name"] in ("live", "core") and file.st_nlink > 1 and file.st_ino:
                    identity = (file.st_dev, file.st_ino, r["source"], r["kind"], r["category"], r["role"],
                                r["root_midi"], r["licence"], r["music_use"], r["credit"])
                    if ix["name"] == "core" and identity in linked:
                        existing = linked[identity]
                        existing["sound"].setdefault("aliases", []).append(full["ref"])
                        by_ref[full["ref"]] = existing
                        continue
                cat, role = r.get("category") or "?", r.get("role") or r.get("subcategory") or ""
                cats.setdefault(cat, {})
                cats[cat][role] = cats[cat].get(role, 0) + 1
                snd = _strip(full)
                dec = index.decode_row({"bands": r.get("bands")})
                dur = r.get("duration_s")
                row = {"sound": snd, "file": full["path"], "ix": ix["kind"], "pack": ix["name"], "id": r["id"],
                       "category": (r.get("category") or "").lower(), "subcategory": (r.get("subcategory") or "").lower(),
                       "role": (r.get("role") or "").lower(), "star": bool(r.get("star")),
                       "b": brightness(dec.get("bands")), "bands": _band_vec(dec.get("bands")),
                       "l": math.log2(dur) if isinstance(dur, (int, float)) and dur > 0 else None,
                       "h": hashlib.blake2s(r["id"].encode(), digest_size=4).hexdigest()}
                rows.append(row)
                by_ref[snd["ref"]] = row
                if identity is not None and ix["name"] == "live":
                    linked[identity] = row
        _cache.update(key=key, rows=rows, by_ref=by_ref, cats=cats, music=None)
        return _cache


# ------------------------------------------------------------------------------------------------ /api/stato

def mcp_info(max_age: float = 30.0) -> dict:
    with _lock:
        if _cache["info"] is not None and time.monotonic() - _cache["info_at"] < max_age:
            return _cache["info"]
    packs, total = [], 0
    try:
        for ix in _indexes():
            total += int(ix.get("count") or 0)
            if ix["kind"] == "pack":
                packs.append({"nome": ix["name"], "versione": ix["version"], "suoni": ix.get("count") or 0})
    except Exception:
        pass
    info = {"versione": __version__, "pack": packs, "suoni": total, "synth": _synth_count()}
    with _lock:
        _cache["info"], _cache["info_at"] = info, time.monotonic()
    return info


def _synth_count() -> int:
    """Synth recipes (shipped + the user's), counted without importing the plugin host."""
    from ..core.paths import data_dir, package_dir
    n = 0
    for d in (package_dir() / "synth" / "recipes", data_dir() / "recipes"):
        try:
            n += sum(1 for f in os.listdir(d) if f.endswith(".json"))
        except OSError:
            pass
    return n


def capabilities() -> dict:
    def has(m: str) -> bool:
        try:
            return importlib.util.find_spec(m) is not None
        except (ImportError, ValueError):
            return False
    audio = has("numpy") and has("soundfile")
    lib = bool(mcp_info().get("suoni"))
    return {"libreria": lib, "render": audio and has("pedalboard"), "valida": True, "scolpisci": audio,
            "registra": audio, "interfaccia": True, "timbro": audio and has("pedalboard")}


# ------------------------------------------------------------------------------------------------ search and map

def search(q: str | None, categoria: str | None, ruolo: str | None, tipo: str | None, genere: str | None,
           limite: int) -> dict:
    # Apply the limit after checking files. Partial packs can fill a whole page with unavailable rows.
    rows = [r for r in _query(_load()["rows"], q) if _match(r, categoria, ruolo)
            and (not tipo or r["sound"]["kind"] == tipo)
            and (not genere or genere.lower() in [str(g).lower() for g in r["sound"].get("genre_tags") or []])]
    term = (q or "").strip().casefold()
    rows.sort(key=lambda r: (bool(term) and term != (r["sound"].get("name") or "").casefold(), not r["star"], r["h"]))
    res = [r["sound"] for r in rows[:limite]]
    return {"risultati": res, "totale": len(res), "avvisi": []}


def _match(row: dict, categoria: str | None, ruolo: str | None) -> bool:
    if categoria:
        c = categoria.lower()
        if not (row["category"] == c or row["category"].startswith(c + "/") or row["subcategory"] == c):
            return False
    if ruolo:
        r = ruolo.lower()
        if not (row["role"] == r or row["subcategory"] == r or r in row["role"]):
            return False
    return True


def _query(rows, q):
    if not q or not q.strip():
        return rows
    from . import music_terms

    terms = music_terms.query(q)
    if not terms:
        ids = _fts_ids(q)
        term = q.strip().casefold()
        return [r for r in rows if (r["ix"], r["id"]) in ids or term in (r["sound"].get("name") or "").casefold()]
    # Compute brightness once against the full map, before filters and limits.
    # The next catalog revision drops this derived index with the old rows.
    with _lock:
        music = _cache.get("music") if rows is _cache["rows"] else None
        if music is None:
            xs = _spread([r["b"] for r in rows])
            music = [music_terms.labels(r["sound"], x) for r, x in zip(rows, xs, strict=True)]
            if rows is _cache["rows"]:
                _cache["music"] = music
    return [r for r, tags in zip(rows, music, strict=True) if terms <= tags]


def _fts_ids(q: str) -> set[tuple[str, str]]:
    """(index kind, id) of the rows that match the words of q (all words, else any word)."""
    from ..sounds import index
    from ..sounds import search as S
    out: set[tuple[str, str]] = set()
    for ix in _indexes():
        try:
            con = index.connect(ix["db"], readonly=True)
        except sqlite3.Error:
            continue
        try:
            for mode in ("AND", "OR"):
                fq = S._fts_query(q, mode)
                if not fq:
                    break
                got = [r[0] for r in con.execute(
                    "SELECT s.id FROM sounds s JOIN (SELECT rowid AS rid FROM sounds_fts WHERE sounds_fts MATCH ?) f "
                    "ON s.rowid = f.rid", (fq,))]
                if got:
                    out.update((ix["kind"], g) for g in got)
                    break
        except sqlite3.Error:
            pass
        finally:
            con.close()
    return out


def _spread(values: list[float | None]) -> list[float]:
    """0..1 positions: half rank (fills the space), half min-max (keeps real distances). Missing -> the middle."""
    known = sorted((v, i) for i, v in enumerate(values) if v is not None)
    out = [0.5] * len(values)
    if not known:
        return out
    lo, hi = known[0][0], known[-1][0]
    n = len(known)
    i = 0
    while i < n:                      # equal values share their mean rank
        j = i
        while j + 1 < n and known[j + 1][0] == known[i][0]:
            j += 1
        rank = ((i + j) / 2) / (n - 1) if n > 1 else 0.5
        for k in range(i, j + 1):
            v, idx = known[k]
            mm = (v - lo) / (hi - lo) if hi > lo else 0.5
            out[idx] = round(0.5 * rank + 0.5 * mm, 4)
        i = j + 1
    return out


def sound_map(categoria: str | None, ruolo: str | None, q: str | None, limite: int, *, include_bands: bool = False) -> dict:
    c = _load()
    rows = [r for r in _query(c["rows"], q) if _match(r, categoria, ruolo)]
    total = len(rows)
    if len(rows) > limite:            # stars first, then a stable spread over every source (not alphabetical)
        rows = sorted(rows, key=lambda r: (not r["star"], r["h"]))[:limite]
    xs = _spread([r["b"] for r in rows])
    ys = _spread([r["l"] for r in rows])
    punti = [{**r["sound"], "x": x, "y": y, **({"bands": r["bands"]} if include_bands else {})}
             for r, x, y in zip(rows, xs, ys, strict=False)]
    return {"punti": punti, "totale": total,
            "assi": {"x": "più scuro → più brillante", "y": "più corto → più lungo"}}


def project_catalog(project: Path) -> list[dict]:
    """Use the Studio refs and tuning for local stars, including a moved Studio with no SQLite alias."""
    from ..engine.arrangement import LOOP_REF
    base = sound_map(None, None, None, 100000, include_bands=True)["punti"]
    if project.parent.name != "progetti":
        return base
    folder = project.parent.parent / "suoni-miei" / "loops"
    path = folder / "indice.json"
    if not path.is_file() or any(p.is_symlink() for p in (folder.parent, folder, path)):
        return base
    try:
        doc = json.loads(path.read_bytes())
    except (OSError, ValueError):
        return base
    if not isinstance(doc, dict) or doc.get("schema") != "roccia.library/1" or not isinstance(doc.get("suoni"), list):
        return base
    local, seen = [], set()
    for sound in doc["suoni"]:
        if not isinstance(sound, dict) or sound.get("generated") is not True:
            continue
        ref = sound.get("ref")
        match = LOOP_REF.fullmatch(ref) if isinstance(ref, str) else None
        if not match or ref in seen or sound.get("file") != ref[6:] or sound.get("music_use") not in ("free", "attribution", "share-alike"):
            continue
        wav = folder / match[1]
        if not wav.is_file() or wav.is_symlink() or wav.with_suffix(".roccia.json").is_symlink():
            continue
        point = {k: v for k, v in sound.items() if k not in ("file", "aliases", "mcp_ref")}
        alias = sound.get("mcp_ref")
        if isinstance(alias, str) and re.fullmatch("user:cinema-[0-9a-f]{16}/" + re.escape(wav.name), alias):
            point.update(mcp_ref=alias, aliases=[alias])
            seen.add(alias)
        local.append(point)
        seen.add(ref)
    return local + [s for s in base if s["ref"] not in seen]


def _find_row(c: dict, ref: str) -> dict | None:
    row = c["by_ref"].get(ref)
    if row is not None:
        return row
    from ..sounds import index
    if ref.startswith("pack:"):
        pack, _, sid = ref[5:].partition("/")
        names = set(index._pack_names(pack))
        for r in c["rows"]:
            if r["id"] == sid and ((r["ix"] == "pack" and r["pack"] in names) or r["ix"] == "starter"):
                return r
    elif ref.startswith("starter:"):
        sid = ref[8:]
        for r in c["rows"]:
            if r["id"] == sid and r["ix"] in ("starter", "pack"):
                return r
    return None


def _distance(a: dict, b: dict) -> float:
    if a["bands"] is not None and b["bands"] is not None:
        band = math.sqrt(sum((x - y) ** 2 for x, y in zip(a["bands"], b["bands"], strict=False)) / len(BANDS)) / 12.0
    else:
        band = 1.0
    dur = abs(a["l"] - b["l"]) / 2.0 if a["l"] is not None and b["l"] is not None else 1.0
    return math.sqrt(band * band + dur * dur)


def similar(ref: str, limite: int) -> dict | None:
    c = _load()
    me = _find_row(c, ref)
    if me is None:
        return None
    def score(r: dict) -> float:     # same category first (sort key); inside it, another role/subcategory is farther
        other = (me["subcategory"] and r["subcategory"] != me["subcategory"]) or (me["role"] and r["role"] != me["role"])
        return _distance(me, r) + (0.5 if other else 0.0)
    scored = [(r["category"] != me["category"], score(r), r) for r in c["rows"] if r is not me]
    scored.sort(key=lambda t: (t[0], t[1]))
    return {"ref": me["sound"]["ref"],
            "simili": [{**r["sound"], "distanza": round(d, 4)} for _, d, r in scored[:limite]]}


def categories() -> dict:
    c = _load()
    out = []
    for cat, roles in sorted(c["cats"].items()):
        rl = [{"ruolo": r, "n": n} for r, n in sorted(roles.items(), key=lambda t: (-t[1], t[0]))]
        out.append({"categoria": cat, "ruoli": rl, "n": sum(roles.values())})
    return {"categorie": out}
