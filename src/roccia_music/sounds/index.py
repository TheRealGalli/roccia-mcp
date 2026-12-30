'''SQLite index (same schema for packs, the starter set and user folders).

CREATE TABLE meta   (key TEXT PRIMARY KEY, value TEXT);      -- pack name, version, schema "roccia.index/1", created, ...
CREATE TABLE sounds (
  id TEXT PRIMARY KEY,          -- "<category>/<subcategory>/<name>" unique within the pack; multisampled instruments
                                --   are "instruments/<instrument-id>" (path -> the .sfz); user sounds "<alias>/<rel path>"
  path TEXT NOT NULL,           -- relative to the pack's files/ dir (POSIX separators); user folders: relative to the folder
  kind TEXT NOT NULL,           -- oneshot | loop | multisample (an SFZ instrument) | ir | ambience | collection (a folder
                                --   of related samples, e.g. single-cycle waveforms; path -> the folder)
  category TEXT NOT NULL,       -- drums | bass | keys | strings | brass | woodwinds | choir | guitar | synth
                                --   | fx | foley | ambience | ir | perc | vocal | world
  subcategory TEXT,             -- kick, snare, riser, impact, piano, cello, ...
  role TEXT,                    -- musical role: kick, snare, hat_closed, 808, bass, pad, lead, arp, main_sound, transition, texture...
  genre_tags TEXT,              -- JSON list: ["hardtekk", "phonk", "synthwave", "cinematic", ...]
  mood_tags TEXT,               -- JSON list: ["dark", "glassy", "warm", ...]
  root_midi REAL,               -- measured pitch (NULL = unpitched)
  key TEXT,                     -- for loops/tonal material, e.g. "G minor"
  bpm REAL,                     -- loops only
  duration_s REAL, sample_rate INTEGER, channels INTEGER,
  loudness_lufs REAL, peak_db REAL,
  bands TEXT,                   -- JSON list, 7 band levels (measure.BANDS)
  licence TEXT NOT NULL,        -- SPDX-like: CC0-1.0 | CC-BY-3.0 | CC-BY-4.0 | CC-BY-SA-4.0 | PD | user-declared:<x> | unknown
  redistributable INTEGER NOT NULL,   -- 1 if the SAMPLE itself may be redistributed (packs: always 1)
  music_use TEXT NOT NULL,      -- "free" | "attribution" | "share-alike" | "personal-only" | "unknown" (use in released music)
  author TEXT, source_url TEXT, credit TEXT,   -- credit = exact line for CREDITS.txt (required if music_use = attribution)
  description TEXT,             -- one line for the AI: character, best use
  clap BLOB,                    -- optional 512-float32 CLAP embedding (NULL if not computed)
  -- extensions (roccia.index/1, all optional):
  source TEXT,                  -- source key (LICENSES/<source>.txt in a pack)
  quality_notes TEXT,           -- measurement / listening notes
  star INTEGER DEFAULT 0        -- 1 = best-of pick (ranked first when nothing else orders the results)
);
CREATE VIRTUAL TABLE sounds_fts USING fts5(id, category, subcategory, role, genre_tags, mood_tags, description, content='sounds');
CREATE INDEX ... ON sounds(category, role), sounds(licence), sounds(root_midi), sounds(bpm).

Refs: "pack:<pack>/<id>" (pack = "core", also accepted as "roccia-core"; the highest installed version wins and, if the
pack is missing, the starter set is tried with the same id), "starter:<id>", "user:<alias>/<rel path>". An existing
absolute file path is returned as is.
'''
from __future__ import annotations

import json
import os
import re
import sqlite3
from pathlib import Path

from ..core import paths
from ..core.errors import MissingSound
from . import sky

SCHEMA_VERSION = "roccia.index/1"
GENERATED_SOURCE = "roccia-cinematic"
GENERATED_FOLDER = "roccia-generated"  # per-file provenance only, no folder-level licence

COLUMNS = ["id", "path", "kind", "category", "subcategory", "role", "genre_tags", "mood_tags", "root_midi", "key", "bpm",
           "duration_s", "sample_rate", "channels", "loudness_lufs", "peak_db", "bands", "licence", "redistributable",
           "music_use", "author", "source_url", "credit", "description", "clap", "source", "quality_notes", "star"]
JSON_COLUMNS = ("genre_tags", "mood_tags", "bands")

_DDL = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS sounds (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, kind TEXT NOT NULL, category TEXT NOT NULL, subcategory TEXT, role TEXT,
  genre_tags TEXT, mood_tags TEXT, root_midi REAL, key TEXT, bpm REAL, duration_s REAL, sample_rate INTEGER,
  channels INTEGER, loudness_lufs REAL, peak_db REAL, bands TEXT, licence TEXT NOT NULL, redistributable INTEGER NOT NULL,
  music_use TEXT NOT NULL, author TEXT, source_url TEXT, credit TEXT, description TEXT, clap BLOB,
  source TEXT, quality_notes TEXT, star INTEGER DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS sounds_fts USING fts5(id, category, subcategory, role, genre_tags, mood_tags,
  description, content='sounds');
CREATE INDEX IF NOT EXISTS sounds_cat_role ON sounds(category, role);
CREATE INDEX IF NOT EXISTS sounds_licence ON sounds(licence);
CREATE INDEX IF NOT EXISTS sounds_root ON sounds(root_midi);
CREATE INDEX IF NOT EXISTS sounds_bpm ON sounds(bpm);
"""


def connect(db_path: str | os.PathLike, readonly: bool = False) -> sqlite3.Connection:
    if readonly:
        con = sqlite3.connect(f"file:{Path(db_path).as_posix()}?mode=ro", uri=True)
    else:
        con = sqlite3.connect(str(db_path))
    con.row_factory = sqlite3.Row
    return con


def create(db_path: str, meta: dict) -> None:
    """Create an empty index with the schema above (idempotent; meta keys are upserted)."""
    os.makedirs(os.path.dirname(os.path.abspath(db_path)) or ".", exist_ok=True)
    con = connect(db_path)
    try:
        con.executescript(_DDL)
        m = {"schema": SCHEMA_VERSION, **{k: v for k, v in (meta or {}).items()}}
        con.executemany("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)",
                        [(k, v if isinstance(v, str) else json.dumps(v)) for k, v in m.items()])
        con.commit()
    finally:
        con.close()


def _norm_row(r: dict) -> dict:
    from .policy import music_use_for, normalize_licence
    row = {c: r.get(c) for c in COLUMNS}
    for c in JSON_COLUMNS:
        v = row[c]
        if v is not None and not isinstance(v, str):
            row[c] = json.dumps(v, ensure_ascii=False)
    lic = row["licence"]
    if not lic:
        row["licence"] = "unknown"
    elif not str(lic).startswith("user-declared:"):
        row["licence"] = normalize_licence(lic)
    if not row["music_use"]:
        row["music_use"] = music_use_for(row["licence"])
    row["redistributable"] = int(bool(row["redistributable"]))
    row["star"] = int(bool(row.get("star")))
    if row["path"] is not None:
        row["path"] = str(row["path"]).replace("\\", "/")
    if isinstance(row["clap"], (list, tuple)) or hasattr(row["clap"], "dtype"):
        import numpy as np
        row["clap"] = np.asarray(row["clap"], dtype=np.float32).tobytes()
    for need in ("id", "path", "kind", "category"):
        if not row[need]:
            raise ValueError(f"index row without {need}: {r.get('id')}")
    return row


def insert_rows(con: sqlite3.Connection, rows: list[dict]) -> None:
    """Add rows to an open index transaction, including searchable metadata."""
    rows = [_norm_row(r) for r in rows]
    q = f"INSERT OR REPLACE INTO sounds({', '.join(COLUMNS)}) VALUES ({', '.join('?' * len(COLUMNS))})"
    con.executemany(q, [tuple(r[c] for c in COLUMNS) for r in rows])
    con.execute("INSERT INTO sounds_fts(sounds_fts) VALUES ('rebuild')")


def add(db_path: str, rows: list[dict]) -> int:
    """Insert or replace rows (dicts with the COLUMNS keys; lists are JSON-encoded). Rebuilds the FTS table."""
    con = connect(db_path)
    try:
        con.executescript(_DDL)
        insert_rows(con, rows)
        con.commit()
    finally:
        con.close()
    return len(rows)


def delete_where(db_path: str, where: str, params: tuple = ()) -> int:
    con = connect(db_path)
    try:
        n = con.execute(f"DELETE FROM sounds WHERE {where}", params).rowcount
        con.execute("INSERT INTO sounds_fts(sounds_fts) VALUES ('rebuild')")
        con.commit()
        return n
    finally:
        con.close()


def read_meta(db_path: str) -> dict:
    con = connect(db_path, readonly=True)
    try:
        return {r["key"]: r["value"] for r in con.execute("SELECT key, value FROM meta")}
    finally:
        con.close()


# ---------------------------------------------------------------------------------------------------- installed indexes

def _count(db: Path) -> int:
    try:
        con = connect(db, readonly=True)
        try:
            return int(con.execute("SELECT COUNT(*) FROM sounds").fetchone()[0])
        finally:
            con.close()
    except sqlite3.Error:
        return 0


def version_key(v) -> tuple:
    return tuple(int(p) if p.isdigit() else 0 for p in re.split(r"[.\-]", str(v)))


def installed_indexes() -> list[dict]:
    """[{"name", "version", "kind": "pack"|"starter"|"user", "db": path, "files_dir": path, "count"}]
    Packs first (highest version first per name), then the starter set, then user folders."""
    out = []
    pd = paths.packs_dir()
    for d in sorted(pd.iterdir()) if pd.exists() else []:
        db = d / "index.sqlite"
        if not d.is_dir() or d.name.startswith(".") or not db.exists():
            continue
        name, version = d.name, "0"
        mm = re.match(r"^(.*)-v(\d[\w.]*)$", d.name)
        if mm:
            name, version = mm.group(1), mm.group(2)
        try:
            pj = json.loads((d / "pack.json").read_text(encoding="utf-8"))
            name, version = pj.get("name", name), str(pj.get("version", version))
        except (OSError, ValueError):
            pass
        out.append({"name": name, "version": version, "kind": "pack", "db": str(db), "files_dir": str(d / "files"),
                    "dir": str(d), "count": _count(db)})
    out.sort(key=lambda r: (r["name"], tuple(-x for x in version_key(r["version"]))))
    sd = paths.starter_dir()
    if (sd / "index.sqlite").exists():
        out.append({"name": "starter", "version": "0", "kind": "starter", "db": str(sd / "index.sqlite"),
                    "files_dir": str(sd / "files"), "dir": str(sd), "count": _count(sd / "index.sqlite")})
    up = paths.user_index_path()
    if up.exists():
        out.append({"name": "user", "version": "0", "kind": "user", "db": str(up), "files_dir": "", "dir": str(up.parent),
                    "count": _count(up)})
    return out


def _pack_names(pack: str) -> list[str]:
    names = [pack]
    for pre in ("roccia-sounds-", "roccia-"):
        if pack.startswith(pre):
            names.append(pack[len(pre):])
    names += [re.sub(r"-v\d+$", "", n) for n in list(names)]
    return list(dict.fromkeys(names))


def _row(db: str, sid: str) -> dict | None:
    con = connect(db, readonly=True)
    try:
        r = con.execute("SELECT * FROM sounds WHERE id = ?", (sid,)).fetchone()
        return dict(r) if r else None
    finally:
        con.close()


def user_folder(alias: str) -> dict | None:
    up = paths.user_index_path()
    if not up.exists():
        return None
    con = connect(up, readonly=True)
    try:
        try:
            r = con.execute("SELECT * FROM folders WHERE alias = ?", (alias,)).fetchone()
        except sqlite3.Error:
            return None
        return dict(r) if r else None
    finally:
        con.close()


def _lookup(ref: str) -> tuple[dict, str, dict]:
    """ref -> (row, absolute path, index descriptor). Raises MissingSound."""
    hint_pack = "call sounds_status, then sounds_install() to download the sound library (or pick a starter: sound)"
    if ref.startswith("pack:"):
        pack, _, sid = ref[5:].partition("/")
        if not sid:
            raise MissingSound(f"bad pack ref {ref!r}: expected pack:<pack>/<id>", hint="see sounds_search results for refs")
        names = _pack_names(pack)
        idx = installed_indexes()
        for ix in idx:
            if ix["kind"] == "pack" and ix["name"] in names:
                row = _row(ix["db"], sid)
                if row:
                    return row, os.path.join(ix["files_dir"], *row["path"].split("/")), ix
        for ix in idx:
            if ix["kind"] == "starter":
                row = _row(ix["db"], sid)
                if row:
                    return row, os.path.join(ix["files_dir"], *row["path"].split("/")), ix
        installed = [ix for ix in idx if ix["kind"] == "pack" and ix["name"] in names]
        raise MissingSound(f"sound {ref!r} not found" + ("" if installed else f" (pack {pack!r} is not installed)"),
                           hint=hint_pack if not installed else "use sounds_search to find an existing id")
    if ref.startswith("starter:"):
        sid = ref[8:]
        for ix in installed_indexes():
            if ix["kind"] == "starter":
                row = _row(ix["db"], sid)
                if row:
                    return row, os.path.join(ix["files_dir"], *row["path"].split("/")), ix
        raise MissingSound(f"starter sound {ref!r} not found", hint="sounds_search(...) lists the starter set")
    if ref.startswith("user:"):
        alias, _, rel = ref[5:].partition("/")
        folder = user_folder(alias)
        if not folder:
            raise MissingSound(f"user folder {alias!r} is not registered", hint="user_samples_add(path, licence, music_use)")
        row = _row(str(paths.user_index_path()), f"{alias}/{rel}")
        p = os.path.join(folder["path"], *rel.split("/"))
        if folder.get("single_file") and (row is None or rel != folder["single_file"] or os.path.islink(p)):
            raise MissingSound(f"{ref!r} is not the registered audio file")
        if row is None:
            if folder.get("licence") == GENERATED_FOLDER:
                raise MissingSound(f"{ref!r} is not a published sound")
            if not os.path.exists(p):
                raise MissingSound(f"{ref!r} not found in the user folder", hint="rescan the folder or check the name")
            from .policy import music_use_for
            lic = folder.get("licence") or "unknown"
            row = {"id": f"{alias}/{rel}", "path": rel, "kind": "oneshot", "category": "unknown", "licence": lic,
                   "music_use": folder.get("music_use") or music_use_for(lic),
                   "redistributable": folder.get("redistributable", 0), "author": folder.get("author"),
                   "credit": folder.get("credit")}
        return row, p, {"kind": "user", "name": "user", "files_dir": folder["path"]}
    raise MissingSound(f"not a sound ref: {ref!r}", hint="refs look like pack:core/<id>, starter:<id> or user:<alias>/<file>")


def resolve(ref: str) -> str:
    """"pack:<pack>/<id>" | "starter:<id>" | "user:<alias>/<rel>" -> absolute file path. Raises core.MissingSound
    (hint: sounds_install / user_samples_add) if not available. THE contract used by engine, instruments, fx, drums."""
    if not isinstance(ref, str) or not ref:
        raise MissingSound(f"empty sound ref {ref!r}", hint="pass a ref from sounds_search")
    if not ref.startswith(("pack:", "starter:", "user:")):
        p = os.path.abspath(os.path.expanduser(ref))
        if os.path.exists(p):
            return p
        raise MissingSound(f"file not found: {ref}", hint="refs look like pack:core/<id>, starter:<id> or user:<alias>/<file>")
    row, p, _ = _lookup(ref)
    if not os.path.exists(p):
        raise MissingSound(f"{ref!r} is indexed but its file is missing ({row['path']})",
                           hint="reinstall the pack (sounds_install) or rescan the user folder")
    return os.path.abspath(p)


def clap_vector(blob):
    """Decode a stored CLAP vector. Missing or damaged entries can be regenerated."""
    if not isinstance(blob, bytes) or len(blob) != 512 * 4:
        return None
    import numpy as np
    values = np.frombuffer(blob, dtype=np.float32)
    return values if np.isfinite(values).all() and np.any(values) else None


def decode_row(row: dict) -> dict:
    from .policy import correct_source, licence_hold
    out = correct_source(dict(row))
    if reason := licence_hold(out.get("id"), out.get("path"), out.get("source")):
        out.update(licence="unknown", music_use="unknown", redistributable=False, credit="", licence_warning=reason)
    for c in JSON_COLUMNS:
        if isinstance(out.get(c), str):
            try:
                out[c] = json.loads(out[c])
            except ValueError:
                pass
    clap = out.pop("clap", None)
    out["has_clap"] = clap_vector(clap) is not None
    out["redistributable"] = bool(out.get("redistributable"))
    out["star"] = bool(out.get("star"))
    return out


def ref_for(ix: dict, sid: str) -> str:
    if ix["kind"] == "pack":
        return f"pack:{ix['name']}/{sid}"
    if ix["kind"] == "starter":
        return f"starter:{sid}"
    return f"user:{sid}"


def preset_previews(ids: set[str]) -> dict[str, str]:
    """Only playable previews for this page of native presets. No audio or vectors loaded."""
    if not ids:
        return {}
    found = {}
    for ix in installed_indexes():
        if ix["kind"] != "pack" or ix["name"] != "presets":
            continue
        try:
            con = connect(ix["db"], readonly=True)
            try:
                placeholders = ",".join("?" for _ in ids)
                sql = f"SELECT source, id, path FROM sounds WHERE source IN ({placeholders}) ORDER BY id"
                for source, sid, rel in con.execute(sql, tuple(ids)):
                    if source not in found and os.path.isfile(os.path.join(ix["files_dir"], rel)):
                        found[source] = ref_for(ix, sid)
            finally:
                con.close()
        except sqlite3.Error:
            continue  # An optional preview index must never disable the native synth.
    return found


def preset_fields(ix: dict, row: dict) -> dict:
    """Early local preview packs inherited the CC0 label of oscillator-only synthesis."""
    if ix["kind"] != "pack" or ix["name"] != "presets" or not (row.get("source") or "").startswith(("surge:", "dexed:")):
        return {}
    extra = {"preset": row["source"], "redistributable": False}
    if row["licence"] == "CC0-1.0":
        extra["licence"] = "plugin-render"
    return extra


def generated_fields(ix: dict, row: dict, *, path: str | None = None) -> dict:
    """Keep searches lightweight. Read the full recipe only when inspecting one generated sound."""
    if ix["kind"] != "user" or row.get("source") != GENERATED_SOURCE:
        return {}
    fields = {"generated": True, "studio_ref": "../../suoni-miei/loops/" + row["path"]}
    if not path:
        return fields
    sidecar = Path(path).with_suffix(".roccia.json")
    if sidecar.is_symlink():
        return fields
    try:
        part = json.loads(sidecar.read_bytes())
    except (OSError, ValueError):
        return fields
    if isinstance(part, dict) and part.get("generator") == GENERATED_SOURCE and isinstance(part.get("params"), dict):
        params = part["params"]
        for key in ("name", "recipe", "width_db", "centroid_hz", "x", "y", "category", "role", "subcategory", "root_midi"):
            if key in params:
                fields[key] = params[key]
        fields["sources"] = part.get("sources", [])
    return fields


def info(ref: str | list[str]) -> dict:
    """Full row for one sound reference, or a preview map for a page of native preset IDs."""
    if isinstance(ref, list):
        # Resolve one catalogue page in a single query without exposing DB access to synth.
        if len(ref) > 500 or not all(isinstance(s, str) and s.startswith(("surge:", "dexed:")) for s in ref):
            raise ValueError("Expected up to 500 native preset IDs")
        return {"previews": preset_previews(set(ref))}
    if not isinstance(ref, str) or not ref.startswith(("pack:", "starter:", "user:")):
        p = resolve(ref)
        found = find_by_path(p)
        if found:
            return found
        return {"ref": ref, "path": p, "exists": True, "licence": "unknown", "music_use": "unknown",
                "note": "plain file, not in any index: its licence is unknown"}
    row, p, ix = _lookup(ref)
    out = decode_row(row)
    out.update(sky.fields(ref_for(ix, row["id"])))
    out.update(preset_fields(ix, row))
    out.update(generated_fields(ix, row, path=p))
    out.update({"ref": ref, "rel_path": row["path"], "path": os.path.abspath(p), "exists": os.path.exists(p),
                "index": ix.get("kind")})
    if out.get("root_midi") is not None:
        from ._measure import midi_name
        out["root_note"] = midi_name(out["root_midi"])
    return out


def find_by_path(path: str) -> dict | None:
    """Reverse lookup: an absolute file path inside an installed pack, the starter set or a user folder -> info()."""
    raw = os.path.abspath(path)
    ap = os.path.normcase(raw)   # compare case-insensitively on Windows, but keep the real case for ids
    for ix in installed_indexes():
        if ix["kind"] == "user":
            con = connect(ix["db"], readonly=True)
            try:
                try:
                    folders = [dict(r) for r in con.execute("SELECT alias, path FROM folders")]
                except sqlite3.Error:
                    folders = []
            finally:
                con.close()
            for f in folders:
                base = os.path.normcase(os.path.abspath(f["path"]))
                if ap.startswith(base + os.sep):
                    rel = raw[len(base) + 1:].replace(os.sep, "/")
                    try:
                        return info(f"user:{f['alias']}/{rel}")
                    except MissingSound:
                        continue
            continue
        base = os.path.normcase(os.path.abspath(ix["files_dir"]))
        if not ap.startswith(base + os.sep):
            continue
        rel = raw[len(base) + 1:].replace(os.sep, "/")
        from .policy import licence_hold
        if reason := licence_hold(rel):
            return dict(path=raw, rel_path=rel, licence="unknown", music_use="unknown",
                        redistributable=False, licence_warning=reason)
        con = connect(ix["db"], readonly=True)
        try:
            r = con.execute("SELECT id FROM sounds WHERE path = ?", (rel,)).fetchone()
            if not r:   # a sample inside a multisample instrument / collection: licence of its source folder
                top = rel.split("/")[0]
                r = con.execute("SELECT id FROM sounds WHERE path LIKE ? ORDER BY length(path) LIMIT 1",
                                (top + "/%",)).fetchone()
                inside = True
            else:
                inside = False
        finally:
            con.close()
        if r:
            d = info(ref_for(ix, r["id"]))
            if inside:
                d.update({"path": ap, "rel_path": rel, "note": "file inside a packaged source; licence of its source"})
            return d
    return None
