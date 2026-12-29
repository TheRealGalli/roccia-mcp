"""Tool-level functions for instruments (what mcp_tools calls). Must write the part + manifest (core.manifest)."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..fx import _io
from ..lock import heavy_job
from .catalog import list_instruments  # noqa: F401  (re-export)
from .produce import STYLES, produce
from .sampler import Instrument, fold_loop, render_curves, render_notes, render_section


def instrument_render(instrument: str, notes: list, out_path: str, bpm: float | None = None, time_unit: str = "seconds",
                      style: str = "auto", section_voices: int = 0, pedal: list | None = None, curves: list | None = None,
                      loop_bars: float | None = None, tail_s: float = 1.0, midi=None) -> dict:
    """Returns {"path", "manifest", "duration_s", "lufs", "peak_db", "warnings": [transposition warnings...], "credit"}.
    The file starts at time 0 of the notes (pre-roll before 0 is folded in only with loop_bars). Length = last note
    end + tail_s, or exactly loop_bars bars (needs bpm) with tails wrapped to the start.
    midi: a .mid file (or {"path", "track", ...}, see core.midifile) played instead of notes: its sustain pedal (CC64)
    and mod wheel (CC1, the dynamics) are used too."""
    mi = None
    if midi is not None:
        if notes:
            raise RocciaError("give notes or midi, not both")
        from ..core import midifile
        m = midifile.read(midi, bpm)
        notes, bpm, time_unit, mi = m["notes"], m["bpm"], "beats", m["info"]
        if pedal is None and m["pedal"]:
            pedal = m["pedal"]
    notes = _io.to_notes(notes or [], time_unit, bpm, keep_dyn=True)
    k = 60.0 / bpm if (time_unit == "beats" and bpm) else 1.0
    phrases = []
    for c in curves or []:
        pts = [(float(p[0]) * k, float(p[1])) for p in c.get("points", [])]
        if not pts:
            raise RocciaError("a curve needs points [[dt, midi], ...]")
        vel = float(c.get("velocity", 0.8))
        if not np.isfinite(vel):
            raise RocciaError("curve velocity must be finite", hint="use 0..1")
        if vel > 0:
            phrases.append((float(c.get("start", 0)) * k, pts, float(c.get("duration", max(pts[-1][0] / k, 0.5))) * k,
                            vel, float(c.get("vibrato_cents", 0)), float(c.get("vibrato_hz", 5.0))))
    if not notes and not phrases:
        raise RocciaError("no playable notes", hint="give at least one note or curve a positive velocity")
    pedal_s = [(float(a) * k, float(b) * k) for a, b in (pedal or [])]
    if loop_bars and not bpm:
        raise RocciaError("loop_bars needs bpm")
    ends = [n[0] + n[2] for n in notes] + [p[0] + p[2] for p in phrases] + [b for _, b in pedal_s]
    content_s = loop_bars * 4 * 60.0 / bpm if loop_bars else max(ends) + tail_s
    inst = Instrument(instrument)
    style = inst.entry.get("default_style", "none") if style == "auto" else style
    if style not in STYLES:
        raise RocciaError(f"unknown style {style!r}", hint=f"styles: auto, {STYLES}")
    pad_s = 2.5 if style.startswith("choir") else 1.0
    pad_s = max(pad_s, -min([n[0] for n in notes] + [0.0]) + 0.2)
    with heavy_job(f"instrument_render:{inst.id}"):
        if section_voices and section_voices > 1:
            x, P = render_section(inst, notes, content_s, voices=int(section_voices), pad_s=pad_s)
        elif notes:
            x, P = render_notes(inst, notes, content_s, pedal=pedal_s, pad_s=pad_s)
        else:
            x, P = np.zeros((2, int(round(content_s * SR)) + 2 * int(pad_s * SR))), int(pad_s * SR)
        if phrases:
            y, _ = render_curves(inst, phrases, content_s, pad_s=pad_s)
            x = x + y
        x = produce(x, style, bpm)
        n = int(round(content_s * SR))
        if loop_bars:
            y = fold_loop(x, P, n)
        else:
            y = x[:, P:P + n]
            f = min(y.shape[1], int(0.01 * SR))
            y[:, -f:] *= np.linspace(1, 0, f) ** 2
        pk = float(np.max(np.abs(y))) if y.size else 0.0
        warnings = list(dict.fromkeys(inst.warnings))
        if pk > 0.99:
            y = y * (0.89 / pk)
            warnings.append(f"output peaked at {20 * np.log10(pk):+.1f} dBFS: scaled to -1 dBFS (lower velocities to avoid it)")
    params = {"instrument": instrument, "bpm": bpm, "time_unit": time_unit, "style": style, "section_voices": section_voices,
              "pedal": pedal, "curves": curves, "loop_bars": loop_bars, "tail_s": tail_s}
    notes_out = list(notes) + [(p[0], p[1][0][1], p[2], p[3]) for p in phrases]
    r = _io.write_part(y, out_path, "instrument_render", params, inst.sources, notes=notes_out, bpm=bpm,
                       instrument={"id": inst.id, "sfz": inst.entry.get("sfz"), "credit": inst.entry.get("credit")})
    r.update({"warnings": warnings, "credit": inst.entry.get("credit", ""), "style": style})
    if mi:
        r["midi"] = mi
    return r


def sample_chop(input: str, out_dir: str, mode: str = "onsets", bpm: float | None = None, divisions=None,
                sensitivity: float = 0.5, to_bpm: float | None = None, root: str = "C1", name: str | None = None,
                fmt: str = "flac", start_s: float = 0.0, end_s: float | None = None, register_as: str | None = None) -> dict:
    """Chop a sound into a playable slice kit (SFZ + samples + MIDI pattern). See instruments.chop.chop_sound."""
    from .chop import chop_sound
    with heavy_job("sample_chop"):
        return chop_sound(input, out_dir, mode=mode, bpm=bpm, divisions=divisions, sensitivity=sensitivity, to_bpm=to_bpm,
                          root=root, name=name, fmt=fmt, start_s=start_s, end_s=end_s, register_as=register_as)


def sample_resample(input: str, out_dir: str, name: str, low: str = "C1", high: str = "C6", step_st: int = 3,
                    root: str | None = None, start_s: float = 0.0, end_s: float | None = None, fmt: str = "flac",
                    max_len_s: float = 12.0) -> dict:
    """Any sound -> multisampled SFZ registered as a user instrument. See instruments.chop.resample_sound."""
    from .chop import resample_sound
    with heavy_job("sample_resample"):
        return resample_sound(input, out_dir, name, low=low, high=high, step_st=step_st, root=root, start_s=start_s,
                              end_s=end_s, fmt=fmt, max_len_s=max_len_s)
