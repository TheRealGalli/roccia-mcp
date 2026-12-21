"""Recipe store + renderer.

Recipe JSON:
{
  "id": "bass_pulse_dx", "role": "bass" , "genres": ["synthwave", "gta"], "description": "...",
  "layers": [{"engine": "surge", "patch": "patches_factory/Basses/Sub 1.fxp", "transpose": 0, "gain_db": -4,
              "vel_scale": 1.0, "param": {}, "raw": {}, "fx": [...]}],
  "fx": [...],
  "tail_s": 2.0,                                # optional: minimum tail for this recipe (pads)
  "licence": "CC0-1.0", "author": "Roccia Music"
}
Dexed layers: {"engine": "dexed", "cartridge": "SynprezFM/SynprezFM_13.syx", "program": 13} (a cartridge shipped
with the official Dexed install, path relative to Dexed's Cartridges folder) or {"engine": "dexed", "voice": "<310 hex
chars>"} (a 155-byte DX7 voice we authored, CC0). Odin2: {"engine": "odin", "param": {...}}.
fx items: {"pb": "<pedalboard class>", "args": {...}} (note values like "1/8d" allowed for times), {"vst": "<plugin>",
"param": {...}} (skipped with a warning if missing), {"ir": "<synthetic IR / pack IR / file>", "mix", "tail_s",
"predelay_ms", "lowcut", "highcut"}.
Roles: bass, bass_drop, pad, lead, arp, pluck, keys, fx, drone, ... (same vocabulary as sounds index roles).
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

import numpy as np

from ..core import paths, plugins
from ..core.audio import SR
from ..core.errors import MissingSound, RocciaError
from ..fx import _dsp
from . import host

SHIPPED = Path(__file__).with_name("recipes")


def user_dir() -> Path:
    return paths.data_dir() / "recipes"


def _read_dir(d: Path, origin: str) -> dict:
    out = {}
    if d.is_dir():
        for f in sorted(d.glob("*.json")):
            try:
                r = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            r.setdefault("id", f.stem)
            r["_origin"] = origin
            r["_file"] = str(f)
            out[r["id"]] = r
    return out


def _all() -> dict:
    return {**_read_dir(SHIPPED, "shipped"), **_read_dir(user_dir(), "user")}


def _missing(r: dict) -> list[str]:
    """What is missing on this machine to render the recipe exactly (synths and their content)."""
    miss = []
    for L in r.get("layers", []):
        eng = L.get("engine")
        name = host.ENGINES.get(eng)
        if name and plugins.find(name) is None:
            miss.append(f"plugin {name}")
            continue
        try:
            if eng == "surge":
                host.find_surge_patch(L["patch"])
            elif eng == "dexed" and not L.get("voice"):
                host.find_cartridge(L["cartridge"])
        except MissingSound as e:
            miss.append(str(e))
    return sorted(set(miss))


def _optional(r: dict) -> list[str]:
    names = [e["vst"] for e in r.get("fx", []) if "vst" in e]
    for L in r.get("layers", []):
        names += [e["vst"] for e in L.get("fx", []) if "vst" in e]
    # OTT is never missing: without Xfer OTT the chain uses Roccia's own multiband (synth/host.py fx_chain)
    return sorted({n for n in names if n != "OTT" and plugins.find(n) is None})


def list_recipes(role: str | None = None, genre: str | None = None) -> list[dict]:
    """[{id, role, genres, description, engines: [...], available: bool (all synths installed)}]"""
    out = []
    for rid, r in sorted(_all().items()):
        if role and r.get("role") != role:
            continue
        if genre and genre not in (r.get("genres") or []):
            continue
        miss = _missing(r)
        out.append({"id": rid, "role": r.get("role"), "genres": r.get("genres", []), "description": r.get("description", ""),
                    "engines": sorted({L.get("engine") for L in r.get("layers", [])}), "available": not miss,
                    "missing": miss, "optional_fx_missing": _optional(r), "origin": r.get("_origin")})
    return out


def get(recipe_id: str) -> dict:
    """A recipe by id, or a synth preset id ("surge:Basses/Sub 1", "dexed:SynprezFM_03/12") as a one-layer recipe."""
    from . import presets
    if recipe_id.startswith("pack:presets/"):
        from ..sounds.index import info
        preset_id = info(recipe_id).get("preset")
        if not presets.is_preset_id(preset_id):
            raise MissingSound(f"No native preset for {recipe_id!r}", hint='Call synth_recipes(presets="").')
        recipe_id = preset_id
    if presets.is_preset_id(recipe_id):
        return presets.recipe_for(recipe_id)
    a = _all()
    if recipe_id not in a:
        raise MissingSound(f"unknown recipe {recipe_id!r}", hint="call synth_recipes to list them")
    return a[recipe_id]


def validate(recipe: dict) -> dict:
    """Check a recipe dict; returns a clean copy (no private keys). Raises RocciaError with a hint."""
    if not isinstance(recipe, dict):
        raise RocciaError("recipe must be a JSON object")
    r = {k: v for k, v in recipe.items() if not k.startswith("_")}
    if not re.fullmatch(r"[a-z0-9][a-z0-9_\-]{1,63}", str(r.get("id", ""))):
        raise RocciaError("recipe id must be 2-64 chars: lowercase letters, digits, _ or -")
    if not r.get("role"):
        raise RocciaError("recipe needs a role (bass, bass_drop, pad, lead, arp, pluck, keys, fx, drone ...)")
    layers = r.get("layers")
    if not isinstance(layers, list) or not layers:
        raise RocciaError("recipe needs at least one layer")
    for L in layers:
        eng = L.get("engine")
        if eng not in host.ENGINES:
            raise RocciaError(f"layer engine must be one of {list(host.ENGINES)}")
        if eng == "surge" and not L.get("patch"):
            raise RocciaError("surge layer needs 'patch' (relative to the Surge XT data folder)")
        if eng == "dexed":
            if L.get("voice"):
                if not re.fullmatch(r"[0-9a-fA-F]{310}", str(L["voice"])):
                    raise RocciaError("dexed 'voice' must be 310 hex chars (155-byte DX7 voice)")
            elif not L.get("cartridge"):
                raise RocciaError("dexed layer needs 'cartridge' (+ 'program') or 'voice'")
        for e in L.get("fx", []):
            _check_fx(e)
    for e in r.get("fx", []):
        _check_fx(e)
    r.setdefault("genres", [])
    r.setdefault("description", "")
    return r


def _check_fx(e):
    if not isinstance(e, dict) or not any(k in e for k in ("pb", "vst", "ir")):
        raise RocciaError(f"bad fx item {e!r}", hint='use {"pb": ...}, {"vst": ...} or {"ir": ...}')


def save(recipe: dict, overwrite: bool = False) -> str:
    """Validate and save a user recipe to <data_dir>/recipes/<id>.json. Returns path."""
    r = validate(recipe)
    if r["id"] in _all() and not overwrite:
        raise RocciaError(f"recipe {r['id']!r} already exists", hint="pick another id or pass overwrite=true")
    d = user_dir()
    d.mkdir(parents=True, exist_ok=True)
    p = d / f"{r['id']}.json"
    p.write_text(json.dumps(r, indent=1, ensure_ascii=False), encoding="utf-8")
    return str(p)


def render_info(recipe: str | dict, notes: list[tuple], tail_s: float = 2.0, normalize: bool = True,
                bpm: float | None = None, automation: dict | None = None) -> tuple[np.ndarray, dict]:
    """render() + {"plugins": [...], "warnings": [...], "recipe": id}. automation: {knob: (times_s, raw values)}
    turned on every layer whose synth has that knob (see host.play_automated)."""
    r = get(recipe) if isinstance(recipe, str) else validate(recipe)
    if not notes:
        raise RocciaError("no notes", hint="notes: [[start, midi, duration, velocity 0..1], ...]")
    miss = _missing(r)
    if miss:
        from ..core.errors import NotInstalled
        raise NotInstalled(f"recipe {r['id']!r} cannot render here: missing {', '.join(miss)}",
                           hint="call plugins_install for the missing synths (asks the user first), or pick another recipe")
    tail = max(float(tail_s), float(r.get("tail_s", 0)))
    end = max(t + d for t, _, d, _ in notes) + tail
    with host.quiet_stdout():
        mix, used, warnings, moved = _render_layers(r, notes, end, bpm, automation or {})
    if not np.isfinite(mix).all():
        raise RocciaError("the synth produced invalid samples (NaN/inf)", hint="check the recipe parameters")
    if normalize:
        mix = _dsp.normalize_loudness(mix, -16.0, -1.0, 4.0)
    return mix, {"plugins": sorted(set(used)), "warnings": warnings, "recipe": r["id"], "automated": moved}


def _render_layers(r: dict, notes: list[tuple], end: float, bpm: float | None, automation: dict):
    mix = np.zeros((2, int(end * SR)))
    used, warnings = [], []
    loaded = [host.load_layer(L, key=f"{i}") for i, L in enumerate(r["layers"])]
    moved = {k: [i for i, p in enumerate(loaded) if k in p.parameters] for k in automation}
    lost = [k for k, v in moved.items() if not v]
    if lost:
        import difflib
        names = sorted({n for p in loaded for n in p.parameters})
        sug = {k: difflib.get_close_matches(k, names, 3, 0.5) for k in lost}
        raise RocciaError(f"no synth of this recipe has the knob(s) {lost}",
                          hint=f"close names: {sug}; synth_recipes(knobs=<recipe or preset>) lists the knobs")
    for i, (L, p) in enumerate(zip(r["layers"], loaded, strict=True)):
        used.append(host.ENGINES[L["engine"]])
        curves = {k: c for k, c in automation.items() if i in moved[k]}
        if curves:
            y = host.play_automated(p, notes, end, curves, L.get("transpose", 0), L.get("vel_scale", 1.0))
        else:
            y = host.play(p, notes, end, L.get("transpose", 0), L.get("vel_scale", 1.0))
        ch = host.fx_chain(L.get("fx"), bpm)
        y = ch(y, SR)
        warnings += ch.warnings
        used += ch.plugins
        n = min(mix.shape[1], y.shape[1])
        mix[:, :n] += y[:, :n] * 10 ** (L.get("gain_db", 0) / 20)
    ch = host.fx_chain(r.get("fx"), bpm)
    mix = ch(mix, SR)
    warnings += ch.warnings
    used += ch.plugins
    return mix, used, warnings, {k: [r["layers"][i]["engine"] for i in v] for k, v in moved.items()}


def knobs(recipe: str | dict, words: str | None = None, limit: int = 60) -> dict:
    """The knobs of every synth of a recipe or preset (see host.knobs). words: filter every parameter by name."""
    r = get(recipe) if isinstance(recipe, str) else validate(recipe)
    miss = _missing(r)
    if miss:
        from ..core.errors import NotInstalled
        raise NotInstalled(f"cannot open {r['id']!r} here: missing {', '.join(miss)}", hint="plugins_install repairs it")
    ws = [w for w in (words or "").replace("_", " ").split() if w]
    out = []
    with host.quiet_stdout():
        for i, L in enumerate(r["layers"]):
            p = host.load_layer(L, key=f"knobs{i}", sync_controller=True)
            out.append({"layer": i, "engine": L["engine"], **host.knobs(p, L["engine"], ws, limit)})
    return {"recipe": r["id"], "layers": out,
            "how": "automation={knob: [[time, raw 0..1], ...]} in synth_render; 'scale' shows what a raw value means"}


def render(recipe: str | dict, notes: list[tuple], tail_s: float = 2.0, normalize: bool = True) -> np.ndarray:
    """Render notes -> (2, n). normalize: about -16 LUFS, peak <= -1 dBFS, at most 4 dB of limiting (original rule)."""
    return render_info(recipe, notes, tail_s, normalize)[0]


def shipped_ids() -> list[str]:
    return sorted(os.path.splitext(f)[0] for f in os.listdir(SHIPPED) if f.endswith(".json"))
