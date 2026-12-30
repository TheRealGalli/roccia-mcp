"""Instrument catalogue = catalog.json (shipped, owned by B) + instruments found in installed packs + user SFZs.

catalog.json entry:
  "piano": {"pack": "core", "sfz": "instruments/piano/piano.sfz",
            "family": "keys", "range": ["A0", "C8"], "max_st": 2, "lead_s": 0.0, "release_s": 0.30,
            "threshold_db": -30, "vel_curve": 1.7, "default_style": "piano",
            "credit": "Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0", "licence": "CC-BY-3.0",
            "notes": "short description for the AI: character, best register, what it is good for",
            "star": true,                         # best of its kind (false = fallback quality)
            "region_filter": {"path_contains": "/notes/"},   # optional: keep only these SFZ regions
            "tune_st": 0,                         # optional: correction added to every root (libraries an octave off)
            "build": {...},                       # how package C builds the pack SFZ (names -> write_sfz_from_names, or sfz copy)
            "starter_sfz": "vsco2-ce/.../x.sfz"}  # optional: the same instrument in the offline starter set (files/ dir)
Fields: max_st = max transposition before a warning; lead_s = pre-roll for slow-speaking bowed/wind instruments;
release_s = natural release fade; threshold_db = attack detection threshold below the peak; vel_curve = gain = vel**curve.

The SFZ path is relative to an installed pack's files/ dir (<packs_dir>/<pack>-v<N>/files/, also accepted:
roccia-<pack>-vN, roccia-sounds-<pack>-vN) or to the starter set. "pack" is "core" (the main pack) or the name of an
optional pack v2 part ("keys", "band", "drums-plus", "winds-orch", "synths-vintage", "textures-space", "world",
"crate"): such an instrument is installed only once that part is (sounds_install("<part>")); its sfz is
"<source-id>/<rel>.sfz" inside the part. Part entries are merged from the content's catalog fragments by
scripts/merge_fragments.py (listed under "_merged_fragments"). NOT included: the Sonatina/VPO choir (dubious
provenance) -> docs/NOT-INCLUDED.md.

User SFZs: register_user(id, sfz_path, **fields) stores them in <data_dir>/user-instruments.json.
"""
from __future__ import annotations

import json
import os
import re
from functools import lru_cache
from pathlib import Path

from ..core import paths
from ..core import sound_terms as terms
from ..core.errors import MissingSound, RocciaError
from ..core.sound_holds import licence_hold

CATALOG = Path(__file__).with_name("catalog.json")
DEFAULTS = {"max_st": 2, "lead_s": 0.0, "release_s": 0.25, "threshold_db": -30, "vel_curve": 1.2, "default_style": "none",
            "family": "other", "range": None, "credit": "", "licence": "unknown", "notes": "", "star": False, "tune_st": 0.0}


@lru_cache(maxsize=1)
def _shipped() -> dict:
    with open(CATALOG, encoding="utf-8") as f:
        return {k: v for k, v in json.load(f).items() if not k.startswith("_")}


def _user_file() -> Path:
    return paths.data_dir() / "user-instruments.json"


def _user() -> dict:
    p = _user_file()
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
    return {}


def register_user(instrument_id: str, sfz_path: str, **fields) -> dict:
    """Register a user SFZ instrument (absolute path kept on this machine only). Returns the entry."""
    if not re.fullmatch(r"[a-z0-9_\-]+", instrument_id):
        raise RocciaError("instrument id must be lowercase letters, digits, _ or -")
    p = os.path.abspath(os.path.expanduser(sfz_path))
    if not os.path.exists(p):
        raise MissingSound(f"SFZ not found: {sfz_path}")
    users = _user()
    users[instrument_id] = {**{k: v for k, v in DEFAULTS.items()}, "family": fields.pop("family", "user"),
                            "licence": fields.pop("licence", "user-declared:unknown"), **fields, "path": p, "user": True}
    _user_file().write_text(json.dumps(users, indent=1), encoding="utf-8")
    return users[instrument_id]


def _pack_dirs(pack: str) -> list[Path]:
    """Installed pack files/ dirs for `pack`, newest version first."""
    out = []
    try:
        root = paths.packs_dir()
        rx = re.compile(rf"^(?:roccia-sounds-|roccia-)?{re.escape(pack)}-v(\d+)$")
        for d in root.iterdir():
            m = rx.match(d.name)
            if m and d.is_dir():
                out.append((int(m.group(1)), d / "files" if (d / "files").is_dir() else d))
    except OSError:
        pass
    return [d for _, d in sorted(out, reverse=True)]


_LIBRARY_DIRS = {"salamander grand piano v3": "salamander-grand", "vsco-2-ce": "vsco2-ce", "jrhodes3d": "jrhodes3d",
                 "emilyguitar": "emilyguitar", "hadzi-fia": "hadzi-fia-voice"}


def _build_of(entry: dict) -> dict:
    """The entry's build spec; an entry without one borrows it from the shipped entry that shares its sfz."""
    b = entry.get("build") or {}
    if b or not entry.get("sfz"):
        return b
    for other in _shipped().values():
        if other.get("sfz") == entry["sfz"] and other.get("build"):
            return other["build"]
    return {}


def _source_sfz_candidates(entry: dict, files: Path) -> list[Path]:
    """Where a core instrument's program sits inside the pack: the core pack ships each library as it was staged
    (<library>/<program>.sfz), so the curated instruments/<id>/<id>.sfz path is resolved from the build spec."""
    b = _build_of(entry)
    out: list[Path] = []
    if entry.get("starter_sfz"):
        out.append(files / entry["starter_sfz"])
    if b.get("staging"):
        out.append(files / b["staging"])
    lib = (b.get("library") or "").lower()
    libdir = next((v for k, v in _LIBRARY_DIRS.items() if lib.startswith(k)), None)
    if not libdir:
        return out
    base = files / libdir
    if b.get("source_sfz"):
        out.append(base / b["source_sfz"])
    if b.get("from") == "names":
        folder = b.get("folder") or ""
        slug = re.sub(r"[^a-z0-9]+", "-", folder.lower()).strip("-")
        for d in ([base / folder] if folder else []) + ([base / f"vsco2-{slug}"] if slug else []) + ([] if folder else [base]):
            if d.is_dir():
                progs = sorted(p for p in d.rglob("*.sfz") if "modules" not in p.parts)
                out += progs[:1]
    return out


def sfz_path(entry: dict) -> str | None:
    """Absolute path of an entry's SFZ if installed, else None."""
    if entry.get("path"):
        return entry["path"] if os.path.exists(entry["path"]) else None
    rel = entry.get("sfz")
    if not rel:
        return None
    dirs = _pack_dirs(entry.get("pack", "core"))
    cands = [d / rel for d in dirs]
    for d in dirs:
        cands += _source_sfz_candidates(entry, d)
    st = paths.starter_dir()
    cands += [st / "files" / rel, st / rel]
    if entry.get("starter_sfz"):
        cands.append(st / "files" / entry["starter_sfz"])
    for c in cands:
        if c.exists():
            return str(c)
    return None


def _pack_found() -> dict:
    """SFZ instruments present in installed packs but not in catalog.json (instruments/<id>/<id>.sfz)."""
    found = {}
    shipped = _shipped()
    known = {v.get("sfz") for v in shipped.values()}
    try:
        for d in paths.packs_dir().iterdir():
            m = re.match(r"^(?:roccia-sounds-|roccia-)?(.+)-v\d+$", d.name)
            if not m:
                continue
            base = d / "files" if (d / "files").is_dir() else d
            for sfz in sorted((base / "instruments").glob("*/*.sfz")):
                rel = sfz.relative_to(base).as_posix()
                iid = sfz.parent.name
                if rel in known or iid in shipped or iid in found or licence_hold(f"instrument:{iid}", rel):
                    continue
                found[iid] = {**DEFAULTS, "pack": m.group(1), "sfz": rel, "notes": "found in an installed pack (no catalogue notes)"}
    except OSError:
        pass
    return found


def find_by_sfz(sfz: str) -> str | None:
    """Catalogue id whose SFZ (in an installed pack or in the starter set) is the file `sfz`, else None.
    Lets an instrument played by path (e.g. the starter cello SFZ) keep its catalogue licence and credit."""
    target = os.path.normcase(os.path.realpath(os.path.expanduser(sfz)))
    for iid, e in all_entries().items():
        rels = [r for r in (e.get("sfz"), e.get("starter_sfz")) if r]
        if e.get("path"):
            cands = [Path(e["path"])]
        else:
            st = paths.starter_dir()
            cands = [d / r for r in rels[:1] for d in _pack_dirs(e.get("pack", "core"))]
            cands += [st / "files" / r for r in rels] + [st / r for r in rels[:1]]
        if any(os.path.normcase(os.path.realpath(str(c))) == target for c in cands):
            return iid
    return None


def all_entries() -> dict[str, dict]:
    return {**_pack_found(), **_shipped(), **_user()}


def get(instrument_id: str) -> dict:
    """Entry with defaults filled in, plus "id", "installed" and "sfz_abs"."""
    entries = all_entries()
    if instrument_id not in entries:
        raise MissingSound(f"unknown instrument {instrument_id!r}",
                           hint="call instruments_list to see the available instruments (or pass a path to an .sfz file)")
    return _resolved(instrument_id, entries[instrument_id])


def _resolved(instrument_id, entry):
    e = {**DEFAULTS, **entry, "id": instrument_id}
    e["sfz_abs"] = sfz_path(e)
    e["installed"] = e["sfz_abs"] is not None
    e["install"] = None if e["installed"] or e.get("user") else f"sounds_install('{e.get('pack') or 'core'}')"
    return e


def list_instruments(family: str | None = None, pack: str | None = None, installed_only: bool = False,
                     query: str | None = None, verify: bool = False, verify_audio: str | None = None) -> list[dict]:
    """[{id, family, range, credit, licence, installed: bool, notes, pack, install}] (+ default_style, star).
    pack: only that pack/part ("core", "keys", ...); install = the call that installs a missing one.
    verify checks local SFZ dependencies. verify_audio selects one exact ID for a bounded decode check.
    installed always means the program is present."""
    out = []
    ranks = {}
    words = set(terms.query_words(query)) if query else set()
    families = {family, terms.filter_name(family, family=True)}
    entries = all_entries()
    if verify_audio is not None:
        if not isinstance(verify_audio, str) or verify_audio not in entries:
            raise RocciaError("verify_audio needs one exact ID from instruments_list")
        entries = {verify_audio: entries[verify_audio]}
    for iid, entry in entries.items():
        if family and entry.get("family", "other") not in families:
            continue
        if pack and (entry.get("pack") or ("user" if entry.get("user") else "core")) != pack:
            continue
        if words:
            rank = terms.instrument_rank(words, iid, {**DEFAULTS, **entry})
            if rank is None:
                continue
            ranks[iid] = (iid != query.strip().casefold(), *rank)
        e = _resolved(iid, entry)
        if installed_only and not e["installed"]:
            continue
        out.append({k: e.get(k) for k in ("id", "family", "range", "credit", "licence", "installed", "notes",
                                          "default_style", "star", "pack", "install")})
        if (verify or verify_audio is not None) and e["installed"]:
            from .sample_check import check_samples
            out[-1]["sample_check"] = check_samples(e, decode=verify_audio is not None)
    out.sort(key=lambda r: (ranks.get(r["id"]), r["family"], not r["star"], r["id"]))
    return out
