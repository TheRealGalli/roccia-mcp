"""Fixed-duration, ordered track inserts. Parameter checks are shared by validation and rendering."""
from __future__ import annotations

import numpy as np

from ..core import plugins
from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.stdio import quiet_stdout
from ..fx.inserts import CONTROLS, VST, _settings


def _plugin(x, name, p):
    from .juce_state import airwindows
    with quiet_stdout():
        processor = plugins.load(name, "insert-" + name)
        if name == "CHOWTapeModel":
            processor.wow_flutter_on_off = False
            processor.tape_drive = p["drive"]
            processor.tape_saturation = p["saturation"]
            processor.dry_wet = 100 * p["mix"]
        else:
            airwindows(processor, "Density2")
            processor.density = p["density"]
            processor.dry_wet = p["mix"]
        return processor(np.ascontiguousarray(x, dtype=np.float32), SR, reset=True).astype(np.float64)


def _step(x, name, params, bpm, frames):
    from ..fx import api, vocal
    from ..fx.edits import edit_audio, validate_edits
    if name == "edit_audio":
        if set(params) != {"edits"}:
            raise RocciaError("edit_audio requires edits, using the project's BPM")
        if x is None:
            return validate_edits(params["edits"], bpm, frames)
        return edit_audio(x, bpm, params["edits"])
    if name in vocal.PROCESSORS:
        return vocal.apply(x if x is not None else np.zeros((2, 0)), name, params)
    if name == "plugin":
        from . import voice_plugins
        name = params.get("name")
        if isinstance(name, str) and name in voice_plugins.PARAMS:
            return voice_plugins.process(name, {k: v for k, v in params.items() if k != "name"}, bpm, x)
        if not isinstance(name, str) or name not in VST:
            raise RocciaError(f"plugin.name must be one of {list(VST) + list(voice_plugins.PARAMS)}")
        p = _settings(name, {k: v for k, v in params.items() if k != "name"}, VST[name])
        if plugins.find(name) is None:
            raise RocciaError(f"{name} unavailable. Check doctor or bypass this step.")
        return None if x is None else _plugin(x, name, p)
    if name not in CONTROLS:
        raise RocciaError(f"Unknown track insert {name!r}. See guide(topic='vocals').")
    p = _settings(name, params, CONTROLS[name])
    if name == "delay" and not 0 < 60 * p["beats"] / bpm <= 10:
        raise RocciaError("delay must be at most ten seconds")
    if x is None:
        return
    if name in api._PROC:
        return api._call(api._PROC[name], x, p, bpm)
    if name == "gain":
        return x * 10 ** (p["db"] / 20)
    if name == "reverb":
        from .buses import reverb_send
        return reverb_send(x, p)[0]
    import pedalboard as pb
    if name == "eq":
        fx = pb.PeakFilter(cutoff_frequency_hz=p["hz"], gain_db=p["db"], q=p["q"])
    elif name in ("highpass", "lowpass"):
        fx = (pb.HighpassFilter if name == "highpass" else pb.LowpassFilter)(p["hz"])
    elif name == "delay":
        fx = pb.Delay(delay_seconds=60 * p.pop("beats") / bpm, **p)
    else:
        fx = {"compressor": pb.Compressor, "gate": pb.NoiseGate, "chorus": pb.Chorus}[name](**p)
    return fx(np.ascontiguousarray(x, dtype=np.float32), SR).astype(np.float64)


def _crossfade(dry, wet, length, offset):
    """Use only the part of each 5 ms ramp that falls within this slice of the selection."""
    edge = min(SR // 200, length // 2)
    if not edge:
        return
    fade = np.linspace(0, 1, edge)
    end = offset + dry.shape[1]
    left = min(edge, end) - offset
    right = end - max(offset, length-edge)
    if left > 0:
        g = fade[offset:offset+left]
        wet[:, :left] = dry[:, :left] * (1 - g) + wet[:, :left] * g
    if right > 0:
        g = fade[end-right-length+edge:end-length+edge]
        wet[:, -right:] = dry[:, -right:] * g + wet[:, -right:] * (1 - g)


def chain(steps, bpm, frames=None, x=None, *, origin=None):
    """Validate or process stereo audio. For a probe pass the absolute origin and full timeline length in frames."""
    if origin is not None and (x is None or frames is None or origin < 0 or origin + x.shape[1] > frames):
        raise RocciaError("Invalid insert window")
    if not isinstance(steps, list) or len(steps) > 32:
        raise RocciaError("inserts must be a list of at most 32 steps")
    for i, step in enumerate(steps):
        if (not isinstance(step, dict) or set(step) - {"effect", "params", "bypass", "mix", "bars"}
                or not isinstance(step.get("effect"), str) or not isinstance(step.get("params", {}), dict)
                or type(step.get("bypass", False)) is not bool):
            raise RocciaError(f"inserts[{i}] needs effect, optional params object, mix and bypass")
        mix = step.get("mix", 1)
        if type(mix) not in (int, float) or not 0 <= mix <= 1:
            raise RocciaError(f"inserts[{i}].mix must be 0..1")
        if step.get("bypass") or not mix:
            continue
        a, b = 0, frames if x is None else x.shape[1]
        if "bars" in step:
            bars = step["bars"]
            if (step["effect"] == "edit_audio" or not isinstance(bars, list) or len(bars) != 2
                    or any(type(t) not in (int, float) or not 0 <= t <= 1e6 for t in bars)):
                raise RocciaError(f"inserts[{i}].bars needs [start,end] for a non-edit effect")
            a, end = [round(t * 240 * SR / bpm) for t in bars]
            limit = b if origin is None else frames
            if end <= a or (limit is not None and end > limit):
                raise RocciaError(f"inserts[{i}].bars is outside the timeline or empty")
            length = end - a
            offset = 0 if origin is None else max(0, origin-a)
            if origin is None:
                b = end
            else:
                a, b = max(a-origin, 0), min(end-origin, b)
                if a >= b:
                    continue
        try:
            dry = None if x is None else x[:, a:b]
            y = _step(dry, step["effect"], step.get("params", {}), bpm, frames)
            if x is not None:
                if y.shape != dry.shape or not np.isfinite(y).all():
                    raise RocciaError("invalid output shape or non-finite samples")
                if "bars" in step:
                    # Crossfade the return inside the selection. Nothing outside it changes.
                    wet = y if mix == 1 else dry * (1 - mix) + y * mix
                    _crossfade(dry, wet, length, offset)
                    x = x.copy()
                    x[:, a:b] = wet
                else:
                    x = y if mix == 1 else x * (1 - mix) + y * mix
        except (ValueError, KeyError, TypeError, OverflowError, RocciaError) as exc:
            raise RocciaError(f"inserts[{i}] {step['effect']}: {exc}", hint=getattr(exc, "hint", "")) from exc
    return x
