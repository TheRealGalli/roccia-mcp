"""Tool-level dispatch for fx_apply / sound_design. Writes the output + manifest (sources = the input's sources)."""
from __future__ import annotations

import inspect

import numpy as np

from ..core import dsp
from ..core.errors import RocciaError
from ..core.notes import note_to_midi
from ..lock import heavy_job
from . import _dsp, _io, design, pitched, space, time

PROCESSORS = ["tape_stop", "stutter", "reverse", "reverse_swell", "echo_throw", "granular", "convolution_reverb",
              "gated_reverb", "underwater", "radio", "tune_to", "saturate", "filter_sweep", "bitcrush", "widen", "mono_below"]
GENERATORS = ["riser", "downlifter", "impact", "sub_drop", "drone"]


def _saturate(x, drive: float = 2.0):
    return dsp.saturate(x, drive)


def _filter_sweep(x, mode: str = "lp", from_hz: float = 300.0, to_hz: float = 18000.0, resonance: float = 0.2,
                  shape: float = 1.0, slope: int = 12):
    return _dsp.moving_filter(x, _dsp.exp_curve(x.shape[1], from_hz, to_hz, shape), mode, resonance, slope=slope)


def _bitcrush(x, bits: float = 8, decimate: int = 4, mix: float = 1.0):
    return (1 - mix) * x + mix * _dsp.bitcrush(x, bits, decimate)


def _widen(x, db: float = 3.0, above_hz: float = 1500.0):
    return dsp.widen(x, db, above_hz)


def _mono_below(x, hz: float = 150.0):
    return dsp.mono_below(x, hz)


def _tune_to(x, target: str | float = "C4", root: str | float | None = None, keep_length: bool = False):
    return pitched.tune_to(x, float(note_to_midi(target)), None if root is None else float(note_to_midi(root)), keep_length)


_PROC = {
    "tape_stop": time.tape_stop, "stutter": time.stutter, "reverse": time.reverse, "reverse_swell": time.reverse_swell,
    "echo_throw": time.echo_throw, "granular": time.granular, "convolution_reverb": space.convolution_reverb,
    "gated_reverb": space.gated_reverb, "underwater": space.underwater, "radio": design.radio, "tune_to": _tune_to,
    "saturate": _saturate, "filter_sweep": _filter_sweep, "bitcrush": _bitcrush, "widen": _widen, "mono_below": _mono_below,
}


def _call(fn, x, params: dict, bpm: float | None):
    sig = inspect.signature(fn)
    kw = dict(params)
    if "bpm" in sig.parameters and "bpm" not in kw:
        if bpm is None:
            raise RocciaError(f"{fn.__name__} needs bpm", hint="pass bpm")
        kw["bpm"] = bpm
    if "duration_s" in sig.parameters and "duration_s" not in kw:
        kw["duration_s"] = 2 * 60.0 / bpm if bpm else 1.0           # default: two beats
    if fn is time.granular:
        kw.setdefault("from_s", 0.0)
        kw.setdefault("to_s", x.shape[1] / 48000)
    unknown = [k for k in kw if k not in sig.parameters]
    if unknown:
        allowed = [p for p in sig.parameters if p != "x"]
        raise RocciaError(f"unknown parameter(s) {unknown} for {fn.__name__}", hint=f"allowed: {allowed}")
    return fn(x, **kw)


def fx_apply(input_path: str, effect: str, out_path: str, params: dict | None = None, bpm: float | None = None) -> dict:
    """Returns {"path", "manifest", "duration_s", "peak_db"}. Unknown effect -> error listing PROCESSORS."""
    if effect not in _PROC:
        raise RocciaError(f"unknown effect {effect!r}", hint=f"effects: {PROCESSORS}; generators via sound_design: {GENERATORS}")
    x, sources = _io.load_sound(input_path)
    with heavy_job(f"fx_apply:{effect}"):
        y = _call(_PROC[effect], x, params or {}, bpm)
    return _io.write_part(y, out_path, "fx_apply", {"input": input_path, "effect": effect, "params": params or {}, "bpm": bpm},
                          sources, bpm=bpm)


def sound_design(kind: str, out_path: str, bpm: float, bars: float = 2, note: str | float | None = None,
                 source: str | None = None, params: dict | None = None) -> dict:
    """Generators (+ the processors that make sense from a source). source = sound id or file path."""
    params = dict(params or {})
    src, sources = (None, [])
    if source:
        src, sources = _io.load_sound(source)
    midi = None if note is None else float(note_to_midi(note))
    with heavy_job(f"sound_design:{kind}"):
        if kind in GENERATORS:
            fn = getattr(design, kind)
            sig = inspect.signature(fn)
            kw = {"bars": bars, **params}
            if midi is not None and "note" in sig.parameters:
                kw["note"] = midi
            if src is not None:
                if "source" not in sig.parameters:
                    raise RocciaError(f"{kind} does not use a source", hint="omit source")
                kw["source"] = src
            bad = [k for k in kw if k not in sig.parameters]
            if bad:
                raise RocciaError(f"unknown parameter(s) {bad} for {kind}", hint=f"allowed: {list(sig.parameters)[1:]}")
            y = fn(bpm, **kw)
        elif kind in _PROC:
            if src is None:
                raise RocciaError(f"{kind} is a processor: it needs a source", hint="pass source (a sound ref or file)")
            y = _call(_PROC[kind], src, params, bpm)
        else:
            raise RocciaError(f"unknown kind {kind!r}", hint=f"generators: {GENERATORS}; processors (with source): {PROCESSORS}")
    if not sources:
        sources = [_io.OURS]
    else:
        sources = sources + ([_io.OURS] if kind in GENERATORS else [])
    return _io.write_part(np.asarray(y), out_path, "sound_design",
                          {"kind": kind, "bpm": bpm, "bars": bars, "note": note, "source": source, "params": params},
                          sources, bpm=bpm)
