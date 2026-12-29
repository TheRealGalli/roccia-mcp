"""Tool-level dispatch for fx_apply / sound_design. Writes the output + manifest (sources = the input's sources)."""
from __future__ import annotations

import inspect
import os
import tempfile
from pathlib import Path

import numpy as np

from ..core import dsp
from ..core.errors import RocciaError
from ..core.manifest import manifest_path
from ..core.notes import note_to_midi
from ..lock import heavy_job
from . import _dsp, _io, design, pitched, space, time
from . import stretch as _st
from .edits import edit_audio
from .vocal import PROCESSORS as VOCAL
from .vocoder import vocoder

PROCESSORS = [*VOCAL, "vocoder", "edit_audio", "tape_stop", "stutter", "reverse", "reverse_swell", "echo_throw", "granular",
              "convolution_reverb", "gated_reverb", "underwater", "radio", "tune_to", "saturate", "filter_sweep", "bitcrush", "widen",
              "mono_below", "stretch", "pitch_shift", "paulstretch", "multiband"]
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


def _tune_to(x, target: str | float = "C4", root: str | float | None = None, keep_length: bool = False,
             keep_formants: bool = False):
    """keep_length=True: pitch shift with the length kept (fx.stretch.pitch_shift, best available engine);
    otherwise resampling like a sampler (pitch and length change together)."""
    tgt = float(note_to_midi(target))
    r = None if root is None else float(note_to_midi(root))
    if not keep_length:
        return pitched.tune_to(x, tgt, r, False)
    if r is None:
        r = pitched.detect_pitch(x)
        if r is None:
            raise RocciaError("cannot retune: no stable pitch found in this sound",
                              hint="pass root (the note it plays) or pick a pitched sound")
    return _st.pitch_shift(x, tgt - r, keep_formants=keep_formants)


def _stretch(x, ratio: float | None = None, from_bpm: float | None = None, to_bpm: float | None = None,
             to_length_s: float | None = None, quality: str = "auto", transients: bool = True):
    """Exactly one of: ratio (new/old length), to_bpm (+ from_bpm, default fx_apply's bpm), to_length_s."""
    given = [k for k, v in (("ratio", ratio), ("to_bpm", to_bpm), ("to_length_s", to_length_s)) if v is not None]
    if len(given) != 1:
        raise RocciaError("stretch needs exactly one of ratio, to_bpm or to_length_s",
                          hint='e.g. {"ratio": 2.0} or {"to_bpm": 140, "from_bpm": 130} or {"to_length_s": 4.0}')
    if to_bpm is not None:
        if not from_bpm:
            raise RocciaError("stretch to_bpm needs from_bpm", hint="pass params.from_bpm or fx_apply's bpm")
        ratio = float(from_bpm) / float(to_bpm)
    elif to_length_s is not None:
        ratio = float(to_length_s) * 48000 / max(1, x.shape[1])
    return _st.stretch(x, float(ratio), quality=quality, transients=transients)


def _pitch_shift(x, semitones: float = 0.0, keep_formants: bool = False, quality: str = "auto"):
    return _st.pitch_shift(x, float(semitones), keep_formants=keep_formants, quality=quality)


def _paulstretch(x, factor: float = 8.0, window_s: float = 0.25, seed: int = 1):
    return _st.paulstretch(x, float(factor), window_s=float(window_s), seed=int(seed))


def _multiband(x, preset: str = "ott", depth: float | None = None, upward: float | None = None,
               downward: float | None = None, time: float | None = None, in_gain_db: float | None = None,
               out_gain_db: float | None = None, xover: list | None = None, bands: dict | None = None,
               ceiling_db: float = -0.3, limit: bool = True, auto_gain: bool = True):
    """OTT-style 3-band upward + downward compressor in pure numpy (fx/multiband.py); presets ott, gentle,
    bass_glue, upward_only, squash_pad."""
    from . import multiband
    if preset not in multiband.PRESETS:
        raise RocciaError(f"unknown multiband preset {preset!r}", hint=f"presets: {sorted(multiband.PRESETS)}")
    return multiband.ott(x, preset, depth=depth, upward=upward, downward=downward, time=time, in_gain_db=in_gain_db,
                         out_gain_db=out_gain_db, xover=None if xover is None else tuple(xover), bands=bands,
                         ceiling_db=ceiling_db, limit=limit, auto_gain=auto_gain)


_PROC = {
    **VOCAL, "vocoder": vocoder, "edit_audio": edit_audio,
    "tape_stop": time.tape_stop, "stutter": time.stutter, "reverse": time.reverse, "reverse_swell": time.reverse_swell,
    "echo_throw": time.echo_throw, "granular": time.granular, "convolution_reverb": space.convolution_reverb,
    "gated_reverb": space.gated_reverb, "underwater": space.underwater, "radio": design.radio, "tune_to": _tune_to,
    "saturate": _saturate, "filter_sweep": _filter_sweep, "bitcrush": _bitcrush, "widen": _widen, "mono_below": _mono_below,
    "stretch": _stretch, "pitch_shift": _pitch_shift, "paulstretch": _paulstretch, "multiband": _multiband,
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
    unknown = [k for k in kw if k == "x" or k not in sig.parameters]
    if unknown:
        allowed = [p for p in sig.parameters if p != "x"]
        raise RocciaError(f"unknown parameter(s) {unknown} for {fn.__name__}", hint=f"allowed: {allowed}")
    return fn(x, **kw)


_FRESH = "Choose a fresh output path to preserve the recording and its manifest."


def _fresh_output(path):
    if not path:
        raise RocciaError("out_path is required")
    target = Path(os.path.abspath(os.path.expanduser(path)))
    if os.path.lexists(target) or os.path.lexists(manifest_path(str(target))):
        raise RocciaError(_FRESH)
    return target


def _write_fresh(x, target, generator, params, sources, **extra):
    """Stage both files beside the destination. Expose the audio only once its metadata exists."""
    from ..core.manifest import publish_file
    sidecar = Path(manifest_path(str(target)))
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".fx-", dir=target.parent) as tmp:
        staged = Path(tmp) / target.name
        result = _io.write_part(x, str(staged), generator, params, sources, **extra)
        meta = Path(result["manifest"])
        stamp = meta.stat()
        try:
            publish_file(meta, sidecar)
            try:
                publish_file(staged, target)
            except BaseException:
                # A concurrent writer may already have replaced or edited our sidecar.
                try:
                    current = sidecar.lstat()
                    if (os.path.samestat(current, stamp) and current.st_size == stamp.st_size
                            and current.st_mtime_ns == stamp.st_mtime_ns):
                        sidecar.unlink()
                except FileNotFoundError:
                    pass
                raise
        except FileExistsError:
            raise RocciaError(_FRESH) from None
        return {**result, "path": str(target), "manifest": str(sidecar)}


def fx_apply(input_path: str, effect: str, out_path: str, params: dict | None = None, bpm: float | None = None) -> dict:
    """Returns {"path", "manifest", "duration_s", "peak_db"}. Unknown effect -> error listing PROCESSORS."""
    if effect not in _PROC:
        raise RocciaError(f"unknown effect {effect!r}", hint=f"effects: {PROCESSORS}; generators via sound_design: {GENERATORS}")
    target = _fresh_output(out_path)
    kw = dict(params or {})
    out_bpm = bpm
    if effect == "stretch" and kw.get("to_bpm") is not None:
        if kw.get("from_bpm") is None and bpm:
            kw["from_bpm"] = bpm
        out_bpm = float(kw["to_bpm"])
    with heavy_job(f"fx_apply:{effect}"):
        x, sources = _io.load_sound(input_path)
        y = _call(_PROC[effect], x, kw, bpm)
        return _write_fresh(y, target, "fx_apply", {"input": input_path, "effect": effect, "params": params or {}, "bpm": bpm},
                            sources, bpm=out_bpm)


def sound_design(kind: str, out_path: str, bpm: float, bars: float = 2, note: str | float | None = None,
                 source: str | None = None, params: dict | None = None) -> dict:
    """Generators (+ the processors that make sense from a source). source = sound id or file path."""
    target = _fresh_output(out_path)
    params = dict(params or {})
    midi = None if note is None else float(note_to_midi(note))
    if kind == "vocoder" and midi is not None:
        if "midi" in params and params["midi"] != midi:
            raise RocciaError("Choose one vocoder pitch using note or params.midi.")
        params["midi"] = midi
    with heavy_job(f"sound_design:{kind}"):
        src, sources = _io.load_sound(source) if source else (None, [])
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
        elif kind in GENERATORS:
            sources = [*sources, _io.OURS]
        return _write_fresh(np.asarray(y), target, "sound_design",
                            {"kind": kind, "bpm": bpm, "bars": bars, "note": note, "source": source, "params": params},
                            sources, bpm=bpm)
