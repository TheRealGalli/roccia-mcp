from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..fx import _io
from ..instruments.sampler import fold_loop
from ..lock import heavy_job
from . import presets, recipes  # noqa: F401  (presets: searched through mcp_tools)
from .recipes import list_recipes  # noqa: F401
from .recipes import save as save_recipe  # noqa: F401


def synth_render(recipe: str, notes: list | None, out_path: str, bpm: float | None = None, time_unit: str = "seconds",
                 tail_s: float = 2.0, normalize: bool = True, loop_bars: float | None = None, midi=None,
                 automation: dict | None = None) -> dict:
    """Returns {"path", "manifest", "duration_s", "lufs", "peak_db", "plugins": [...], "warnings": [...]}.
    loop_bars (needs bpm): exactly that many bars, tails wrapped to the start (seamless loop).
    midi: a .mid file (or {"path", "track", ...}, see core.midifile) played instead of notes.
    automation: {knob name: [[time, raw value 0..1], ...]} with times in the notes' unit (beats when midi is given):
    the knob moves along the line between the points (held before the first and after the last)."""
    notes, bpm, time_unit, mi = _from_midi(midi, notes, bpm, time_unit, static_bends=False)
    ns = _io.to_notes(notes or [], time_unit, bpm)
    if not ns:
        raise RocciaError("no playable notes", hint="give a MIDI file or at least one note with positive velocity")
    if loop_bars and not bpm:
        raise RocciaError("loop_bars needs bpm")
    r = recipes.get(recipe) if isinstance(recipe, str) else recipes.validate(recipe)
    curves = _curves(automation, time_unit, bpm)
    with heavy_job(f"synth_render:{r['id']}"):
        x, info = recipes.render_info(r, ns, tail_s, normalize, bpm, curves)
        if loop_bars:
            n = int(round(loop_bars * 4 * 60.0 / bpm * SR))
            x = fold_loop(x, 0, n)
            pk = float(np.max(np.abs(x)))
            if normalize and pk > 10 ** (-1 / 20):
                x = x * (10 ** (-1 / 20) / pk)
    native = r.get("preset") if r.get("_origin") == "preset" else None
    sources = [{"id": native or "roccia:synthesis", "licence": "plugin-render", "music_use": "free",
                "redistributable": False, "note": "Local synth render. No patches or cartridges are included."}]
    out = _io.write_part(x, out_path, "synth_render", {"recipe": native or r["id"], "bpm": bpm, "time_unit": time_unit,
                                                       "tail_s": tail_s, "normalize": normalize, "loop_bars": loop_bars,
                                                       "automation": automation},
                         sources, notes=ns, bpm=bpm, recipe=recipes.validate(r), plugins=info["plugins"])
    out.update({"plugins": info["plugins"], "warnings": info["warnings"]})
    if native:
        out["preset"] = native
    if curves:
        out["automated"] = info["automated"]
    if mi:
        out["midi"] = mi
        if mi.get("pitch_bends"):
            out["warnings"].append("Plugin recipes use written MIDI keys. Pitch bends are not sent.")
    return out


def _curves(automation, time_unit: str, bpm: float | None) -> dict:
    """{knob: [[t, raw], ...]} in the notes' unit -> {knob: (times_s, raws)}."""
    if not automation:
        return {}
    if not isinstance(automation, dict):
        raise RocciaError("automation must be {knob name: [[time, value 0..1], ...]}")
    k = 60.0 / bpm if time_unit == "beats" else 1.0
    out = {}
    for name, pts in automation.items():
        try:
            arr = np.array(sorted((float(t) * k, float(v)) for t, v in pts), dtype=np.float64)
        except (TypeError, ValueError) as e:
            raise RocciaError(f"bad automation points for {name!r}", hint="[[time, value 0..1], ...]") from e
        if arr.size == 0:
            raise RocciaError(f"automation of {name!r} has no points")
        if (arr[:, 1] < 0).any() or (arr[:, 1] > 1).any():
            raise RocciaError(f"automation values of {name!r} must be raw 0..1",
                              hint="synth_recipes(knobs=...) shows what each raw value means (e.g. 0.5 = 587 Hz)")
        out[str(name)] = (arr[:, 0], arr[:, 1])
    return out


def knobs(recipe: str, words: str | None = None, limit: int = 60) -> dict:
    with heavy_job(f"synth_knobs:{recipe}"):
        return recipes.knobs(recipe, words, limit)


def _from_midi(midi, notes, bpm, time_unit, keep_dyn: bool = False, *, static_bends=True):
    """notes from a MIDI file when `midi` is given -> (notes, bpm, time_unit, info or None)."""
    if midi is None:
        return notes, bpm, time_unit, None
    if notes:
        raise RocciaError("give notes or midi, not both")
    from ..core import midifile
    m = midifile.read(midi, bpm, static_bends=static_bends)
    ns = m["notes"] if keep_dyn else [n[:4] for n in m["notes"]]
    return ns, m["bpm"], "beats", m["info"]


# ------------------------------------------------------------------ numpy voices (no plugins)
VOICES = ("acid303", "logdrum", "padsynth", "wavetable", "resonator", "phisem")


def _voice_mod(voice: str):
    """Lazy import (keeps server start fast)."""
    import importlib
    if voice not in VOICES:
        raise RocciaError(f"unknown voice {voice!r}", hint=f"voices: {list(VOICES)} (synth_recipes lists their presets)")
    return importlib.import_module(f".voices.{voice}", __package__)


def list_voices() -> dict:
    """{voice: {"about", "presets": {name: short note}}} for the numpy voices."""
    about = {
        "acid303": "TB-303 style acid bass/lead (ladder filter, accent, slide); port of Open303 (MIT)",
        "logdrum": "amapiano log drum: pitched woody bass-drum with a 'pew' drop and slides (our own design)",
        "padsynth": "PADsynth pads: lush, seamlessly looping ensemble pads (choir, strings, glass, warm saw, air)",
        "wavetable": "wavetable synth (formant vox, hard sync lead, PWM pad, drawbar organ, pluck, digital grit)",
        "resonator": "tuned resonators: Karplus-Strong string and modal bank (bell, marimba, gong); can make any "
                     "sound (params.excite = a file or sound ref) ring at a note",
        "phisem": "PhISEM shakers (STK port): maraca, cabasa, sekere, tambourine, sleighbells, bamboo, guiro, water; "
                  "every hit different",
    }
    out = {}
    for v in VOICES:
        m = _voice_mod(v)
        pres = m.PRESETS
        notes = {}
        for k, p in pres.items():
            d = (p.get("notes") or p.get("about")) if isinstance(p, dict) else None
            if not d and isinstance(p, dict):
                d = ", ".join(f"{a}={b}" for a, b in p.items() if isinstance(b, (int, float, str)))
            notes[k] = str(d or "default settings")[:160]
        entry = {"about": about[v], "presets": notes}
        if v == "phisem":
            entry["kinds"] = m.kinds()
        out[v] = entry
    return out


def _voice_notes(notes, time_unit: str, bpm: float | None) -> tuple[list[list], float, float]:
    """-> (notes as [[start, midi, dur, vel, *extra]] in the voice's own units, bpm_for_voice, seconds per unit)."""
    if time_unit not in ("beats", "seconds"):
        raise RocciaError(f"time_unit must be 'beats' or 'seconds', not {time_unit!r}")
    if time_unit == "beats" and not bpm:
        raise RocciaError("time_unit='beats' needs bpm", hint="pass bpm or use time_unit='seconds'")
    from ..core.notes import note_to_midi
    out = []
    for n in notes or []:
        if not isinstance(n, (list, tuple)) or len(n) < 3:
            raise RocciaError(f"bad note {n!r}", hint="each note is [start, midi or 'A1', duration, velocity 0..1, ...]")
        vel = _io.note_velocity(n)
        if vel:
            out.append([float(n[0]), float(note_to_midi(n[1])), float(n[2]), vel, *n[4:]])
    if notes and not out:  # phisem generates a pattern only when no notes were supplied
        raise RocciaError("all notes are muted", hint="give at least one note a positive velocity")
    vbpm = float(bpm) if time_unit == "beats" else 60.0     # beats at 60 bpm = seconds
    return out, vbpm, 60.0 / vbpm


def _render_voice(voice: str, ns: list, vbpm: float, spu: float, preset, params: dict, seed: int,
                  tail_s: float | None, length_units: float | None):
    m = _voice_mod(voice)
    p = dict(params)
    sec = [(n[0] * spu, n[1], n[2] * spu, n[3]) for n in ns]
    if voice == "acid303":
        steps = [(n[1], n[0], n[2], bool(n[4]) if len(n) > 4 else n[3] >= 0.8, bool(n[5]) if len(n) > 5 else False)
                 for n in ns]
        kw = {"tail_s": 0.3 if tail_s is None else tail_s, "length_beats": length_units}
        return m.render(steps, vbpm, preset if preset is not None else "classic", seed=seed, **kw, **p)
    if voice == "logdrum":
        steps = [(n[1], n[0], n[2], n[3], bool(n[4]) if len(n) > 4 else False) for n in ns]
        return m.logdrum(steps, vbpm, preset=preset if preset is not None else "classic", seed=seed, tail_s=tail_s,
                         length_beats=length_units, **p)
    if voice == "phisem":
        hits = [(n[0], n[3]) for n in ns] if ns else int(p.pop("hits", 16))
        if length_units is not None:
            p.setdefault("length_s", length_units * spu)
        if tail_s is not None:
            p.setdefault("tail_s", tail_s)
        if preset is None and "kind" in p:
            return m.shaker(p.pop("kind"), hits, bpm=vbpm, seed=seed, **p)
        return m.render(hits, vbpm, preset if preset is not None else "trap_shaker", seed=seed, **p)
    if not ns:
        raise RocciaError(f"{voice} needs notes", hint="notes: [[start, midi or 'C4', duration, velocity], ...]")
    if voice == "padsynth":
        return m.render_notes(sec, preset or "strings", seed=seed, tail_s=tail_s, **p)
    if voice == "wavetable":
        return m.render(sec, preset or "formant_vox", seed=seed, tail_s=tail_s, **p)
    # resonator: one rendered note per entry, placed in time
    excite = p.pop("excite", None)
    if isinstance(excite, str):
        excite = _io.load_sound(excite)[0]
    hits = []
    for t, midi, _d, v in sec:
        x = m.render(preset or "pluck", midi, excite=excite, seed=seed, **p)
        hits.append((int(round(t * SR)), x * v))
    end = max(o + x.shape[1] for o, x in hits)
    if tail_s is not None:
        end = min(end, int(round((max(t + d for t, _, d, _ in sec) + tail_s) * SR)))
    y = np.zeros((2, end))
    for o, x in hits:
        k = min(x.shape[1], end - o)
        if k > 0:
            y[:, o:o + k] += x[:, :k]
    return y


def synth_voice(voice: str, out_path: str, notes: list | None = None, bpm: float | None = None,
                time_unit: str = "beats", preset: str | None = None, params: dict | None = None, seed: int = 0,
                tail_s: float | None = None, loop_bars: float | None = None, normalize: bool = True, midi=None) -> dict:
    """Render notes with a numpy voice (no plugins) to a WAV part + manifest. Returns {"path", "manifest",
    "duration_s", "peak_db", "voice", "preset"}. See mcp_tools.synth_voice for the note conventions.
    midi: a .mid file played instead of notes (only start, note, duration, velocity are read from it)."""
    notes, bpm, time_unit, mi = _from_midi(midi, notes, bpm, time_unit)
    if voice in ("list", "", None):
        raise RocciaError("pick a voice", hint=f"voices: {list(VOICES)}; synth_recipes lists their presets")
    if loop_bars and not bpm:
        raise RocciaError("loop_bars needs bpm")
    ns, vbpm, spu = _voice_notes(notes, time_unit, bpm)
    length_units = None
    if loop_bars:
        length_units = loop_bars * 4 * (bpm / vbpm)      # in the voice's units (beats, or seconds at 60)
    with heavy_job(f"synth_voice:{voice}"):
        try:
            x = _render_voice(voice, ns, vbpm, spu, preset, dict(params or {}), int(seed), tail_s, length_units)
        except TypeError as e:
            raise RocciaError(f"bad parameter for {voice}: {e}",
                              hint="synth_recipes lists each voice's presets; see the voice docs for its params") from e
        x = np.asarray(x, dtype=np.float64)
        if loop_bars:
            n = int(round(loop_bars * 4 * 60.0 / bpm * SR))
            x = fold_loop(x, 0, n)
        pk = float(np.max(np.abs(x))) if x.size else 0.0
        if normalize and pk > 0:
            x = x * (10 ** (-1 / 20) / pk)
        elif pk > 1.0:
            x = x / pk
    src = dict(_io.OURS)
    if voice in ("acid303", "phisem", "wavetable"):
        src["note"] = {"acid303": "numpy port of Open303 (MIT, Robin Schmidt)",
                       "phisem": "numpy port of STK Shakers (MIT-style, Perry R. Cook and Gary P. Scavone)",
                       "wavetable": "recipes partly ported from Plaits wavetables (MIT, Emilie Gillet)"}[voice] + \
            "; the audio is our output, CC0"
    out = _io.write_part(x, out_path, "synth_voice", {"voice": voice, "preset": preset, "params": params or {},
                                                      "bpm": bpm, "time_unit": time_unit, "seed": seed,
                                                      "tail_s": tail_s, "loop_bars": loop_bars},
                         [src], notes=_io.to_notes([n[:4] for n in ns], time_unit, bpm) if ns else None, bpm=bpm)
    out.update({"voice": voice, "preset": preset})
    if mi:
        out["midi"] = mi
    return out
