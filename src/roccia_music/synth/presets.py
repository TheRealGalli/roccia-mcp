"""Every preset of the synths that come with the package, ready to play: Surge XT's patches (about 640 factory and
2,400 by third-party sound designers, shipped with Surge under its licence) and the voices of Dexed's built-in
cartridges (Dexed_01 and the 32 SynprezFM cartridges, 32 voices each). Nothing is copied: the presets are read where
the plugins keep them (core.paths.surge_data_dirs / dexed_cartridge_dirs).

Ids:
  "surge:Basses/Sub 1"                         factory patch (patches_factory/<Category>/<Name>.fxp)
  "surge:3rdparty/Luna/Pads/Glass Choir"       third-party patch (patches_3rdparty/<Author>/<Category>/<Name>.fxp)
  "dexed:SynprezFM_03/12"                      Dexed cartridge (file stem) and program 0..31

synth_render plays an id directly (recipes.get turns it into a one-layer recipe); `layer` is the recipe layer to
use it inside a saved recipe with fx or other layers.
"""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

from ..core import paths, plugins
from ..core.errors import MissingSound, RocciaError

# Surge categories that are not playable sounds on their own (audio input, init templates, lessons)
SKIP = {"templates", "tutorials", "vocoder", "audio in"}

# category / name words -> role (same vocabulary as recipes and the sound index)
_ROLE_WORDS = [
    ("bass", ("bass", "sub ", "808", "reese")),
    ("pad", ("pad", "atmospher", "ambien", "drone", "texture", "choir", "voice", "vox")),
    ("lead", ("lead", "solo", "sync")),
    ("pluck", ("pluck", "harp", "pizz")),
    ("keys", ("key", "piano", "e.piano", "epiano", "ep ", "rhodes", "wurli", "clav", "organ", "harpsi", "celest")),
    ("bell", ("bell", "mallet", "marimba", "vibe", "glock", "xylo", "kalimba", "chime")),
    ("brass", ("brass", "horn", "trumpet", "trombone", "tuba", "sax")),
    ("strings", ("string", "strng", "violin", "cello", "viola", "orch")),
    ("winds", ("wind", "flute", "clarinet", "oboe", "bassoon", "pipe", "whistle")),
    ("guitar", ("guitar", "gtr", "sitar", "banjo", "koto")),
    ("arp", ("arp", "seq", "rhythm", "pattern", "gate")),
    ("perc", ("drum", "perc", "kick", "snare", "hat", "tom ", "cymbal", "clap")),
    ("fx", ("fx", "sfx", "noise", "riser", "sweep", "laser", "zap", "effect")),
    ("chords", ("chord", "stab")),
    ("poly", ("poly", "synth", "mpe", "split", "modelled")),
]


def role_of(*texts: str) -> str:
    """Role from a category and/or a preset name (first match wins), "other" when nothing matches."""
    for t in texts:
        low = f" {str(t).lower()} "
        for role, words in _ROLE_WORDS:
            if any(w in low for w in words):
                return role
    return "other"


def _surge_entries(root: Path) -> list[dict]:
    out = []
    fac = root / "patches_factory"
    for f in sorted(fac.glob("*/*.fxp")) if fac.is_dir() else []:
        cat = f.parent.name
        if cat.lower() in SKIP:
            continue
        out.append({"id": f"surge:{cat}/{f.stem}", "engine": "surge", "name": f.stem, "category": cat,
                    "author": "Surge Synth Team", "role": role_of(cat, f.stem),
                    "layer": {"engine": "surge", "patch": f"patches_factory/{cat}/{f.name}"}})
    third = root / "patches_3rdparty"
    for f in sorted(third.glob("*/*/*.fxp")) if third.is_dir() else []:
        cat, author = f.parent.name, f.parent.parent.name
        if cat.lower() in SKIP:
            continue
        out.append({"id": f"surge:3rdparty/{author}/{cat}/{f.stem}", "engine": "surge", "name": f.stem,
                    "category": cat, "author": author, "role": role_of(cat, f.stem),
                    "layer": {"engine": "surge", "patch": f"patches_3rdparty/{author}/{cat}/{f.name}"}})
    return out


def _voice_names(data: bytes) -> list[str]:
    return [data[6 + 128 * i + 118:6 + 128 * i + 128].decode("ascii", "replace").strip() for i in range(32)]


def _dexed_entries(root: Path) -> list[dict]:
    out = []
    for f in sorted(root.rglob("*.syx")):
        d = f.read_bytes()
        if len(d) != 4104 or d[:6] != bytes([0xF0, 0x43, 0x00, 0x09, 0x20, 0x00]):
            continue                      # not a 32-voice DX7 cartridge
        rel = f.relative_to(root).as_posix()
        for prog, name in enumerate(_voice_names(d)):
            out.append({"id": f"dexed:{f.stem}/{prog}", "engine": "dexed", "name": name or f"voice {prog}",
                        "category": f.stem, "author": "Dexed built-in cartridges", "role": role_of(name),
                        "layer": {"engine": "dexed", "cartridge": rel, "program": prog}})
    return out


@lru_cache(maxsize=4)
def _catalog(surge_dirs: tuple[str, ...], dexed_dirs: tuple[str, ...]) -> tuple[dict, ...]:
    seen, out = set(), []
    for d in surge_dirs:
        for e in _surge_entries(Path(d)):
            if e["id"] not in seen:            # the package copy comes first, a system copy never doubles it
                seen.add(e["id"])
                out.append(e)
    for d in dexed_dirs:
        for e in _dexed_entries(Path(d)):
            if e["id"] not in seen:
                seen.add(e["id"])
                out.append(e)
    return tuple(out)


def catalog() -> list[dict]:
    sd = tuple(str(d) for d in paths.surge_data_dirs() if Path(d).is_dir())
    dd = tuple(str(d) for d in paths.dexed_cartridge_dirs() if Path(d).is_dir())
    return list(_catalog(sd, dd))


def clear_cache() -> None:
    _catalog.cache_clear()


def _describe(entries: list[dict]) -> list[dict]:
    from ..sounds.index import info
    from .host import ENGINES
    present = {name: plugins.find(ENGINES[name]) is not None for name in {e["engine"] for e in entries}}
    audio = info([e["id"] for e in entries])["previews"]
    return [{**e, "name": e["name"].translate({0: None, 127: None}),
             "available": present[e["engine"]], "preview_ref": audio.get(e["id"])} for e in entries]


def describe(preset_id: str) -> dict:
    """A native recipe can render many notes even if no preview sample exists."""
    return {**_describe([get(preset_id)])[0], "kind": "preset",
            "hint": "Use id as synth_render recipe. Only preview_ref, when present, is a sample reference."}


def find(query: str | None = None, role: str | None = None, engine: str | None = None,
         limit: int = 40, offset: int = 0, refresh: bool = False) -> dict:
    """Search the presets: every word of `query` must appear in the engine, author, category or name (case ignored).
    -> {"total", "shown", "presets": [...], "by_role": {role: n}, "by_engine": {engine: n}}."""
    if refresh:
        clear_cache()
    if engine:
        engine = engine.strip().lower()
        if engine not in ("surge", "dexed"):
            raise RocciaError("Unknown preset engine", hint="Use surge or dexed.")
    if offset < 0:
        raise RocciaError("offset must be non-negative")
    text = (query or "").strip().casefold()
    exact = is_preset_id(text)
    words = [w for w in re.split(r"[\s/]+", text) if w]
    rows = []
    for e in catalog():
        if role and e["role"] != role.lower():
            continue
        if engine and e["engine"] != engine:
            continue
        if exact:
            if e["id"].casefold() == text:
                rows.append(e)
            continue
        hay = f"{e['id']} {e['author']} {e['category']} {e['name']} {e['role']}".casefold()
        if all(w in hay for w in words):
            rows.append(e)
    by_role, by_engine = {}, {}
    for e in rows:
        by_role[e["role"]] = by_role.get(e["role"], 0) + 1
        by_engine[e["engine"]] = by_engine.get(e["engine"], 0) + 1
    limit = max(1, min(int(limit or 40), 500))
    page = rows[offset:offset + limit]
    return {"total": len(rows), "shown": len(page), "presets": _describe(page), "offset": offset,
            "next_offset": offset + limit if offset + limit < len(rows) else None,
            "by_role": dict(sorted(by_role.items(), key=lambda kv: -kv[1])), "by_engine": by_engine}


def is_preset_id(s) -> bool:
    return isinstance(s, str) and s.split(":", 1)[0] in ("surge", "dexed") and ":" in s


def get(preset_id: str) -> dict:
    for e in catalog():
        if e["id"] == preset_id:
            return e
    eng = preset_id.split(":", 1)[0]
    raise MissingSound(f"unknown {eng} preset {preset_id!r}",
                       hint="synth_recipes(presets='words') searches the presets; ids look like 'surge:Basses/Sub 1' "
                            "or 'dexed:SynprezFM_03/12'")


def recipe_for(preset_id: str) -> dict:
    """A one-layer recipe that plays the preset as it is (no extra fx)."""
    e = get(preset_id)
    slug = re.sub(r"[^a-z0-9]+", "_", e["id"].lower()).strip("_")[:64]
    if len(slug) < 2:
        raise RocciaError(f"bad preset id {preset_id!r}")
    return {"id": slug, "role": e["role"], "genres": [], "layers": [dict(e["layer"])], "fx": [],
            "description": f"{e['engine']} preset {e['name']!r} ({e['category']}, {e['author']}), played as it is",
            "preset": e["id"], "_origin": "preset"}
