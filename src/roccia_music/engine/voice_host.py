"""One-shot native VST3 worker for optional voice processors. Audio stays local."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

from ..core.audio import SR
from .voice_plugins import AIR, PARAMS, ZL, locate


def _number(param, value):
    """Invert the plugin's own monotone display curve, including logarithmic Hz/Q and delay ms/s."""
    low, high = 0., 1.
    for _ in range(24):
        mid = (low + high) / 2
        text = param.get_text_for_raw_value(mid)
        current = float(text.split()[0]) * (1000 if text.endswith(" s") else 1)
        if current == value:
            break
        if current < value:
            low = mid
        else:
            high = mid
    param.raw_value = mid
    if abs(current - value) > max(.01, abs(value) * .01):
        raise ValueError(f"{param.name} refused {value}, got {current}")


def configure(p, name, args):
    if name in AIR:
        from .juce_state import airwindows
        # The fifth parameter switches DeBess to the removed signal. ADT needs unity output.
        values = (args["intense"], args["sharp"], args["depth"], args["filter"], 0.) if name == "DeBess" else (
            .5, args["a_delay"], .5 + args["a_level"] / 2, args["b_delay"], .5 + args["b_level"] / 2, .5)
        airwindows(p, name, values)
        return
    if name == "BYOD" or name.startswith("Dragonfly"):
        for key, value in args.items():
            if key not in p.parameters:
                raise ValueError(f"Unknown control {key}")
            setattr(p, key, value)
        return
    # The normalized controls avoid thousands of text conversions per Quackapella knob.
    controls = {v.name: v for v in p._parameters}
    if name == "Quackapella":
        for key, target in {"key": "Key", "scale": "Scale", "style": "Style", "harmony": "Harmony On",
                            "vocoder": "Vocoder On"}.items():
            choices = PARAMS[name][key]
            control = controls[target]
            control.raw_value = choices.index(args[key]) / (len(choices) - 1)
            if control.string_value != args[key]:
                raise ValueError(f"Unexpected {key}: {control.string_value}")
        for key, target in {"pitch_st": "Pitch", "formant_st": "Formant", "retune_ms": "Retune",
                            "humanize": "Humanize", "correction": "Correction", "robot": "Robot", "glitch": "Glitch"}.items():
            _, lo, hi = PARAMS[name][key]
            controls[target].raw_value = (args[key] - lo) / (hi - lo)
    elif name == ZL:
        _number(controls["Output Gain"], args["output_db"])
        for i, b in enumerate(args["bands"]):
            controls[f"Filter Status{i}"].raw_value = 1.
            for field, key in [("Freq", "hz"), ("Gain", "db"), ("Q", "q")]:
                _number(controls[field + str(i)], b[key])
            if "target_db" in b:
                controls[f"Dynamic ON{i}"].raw_value = 1.
                _number(controls[f"Target Gain{i}"], b["target_db"])
                _number(controls[f"Threshold (dB){i}"], b["threshold_db"])
    elif name == "ZL Compressor":
        for key, target in {"threshold_db": "Threshold (dB)", "ratio": "Ratio", "attack_ms": "Attack",
                            "release_ms": "Release", "knee_db": "Knee Width", "makeup_db": "Makeup Gain"}.items():
            _number(controls[target], args[key])
    elif name == "ChowMatrix":
        _number(controls["Dry"], 0.)
        _number(controls["Wet"], args["wet_db"])
        for k in ("Node 1: ", "Node 2: "):
            _number(controls[k + "Delay"], args["delay_ms"])
            controls[k + "Feedback"].raw_value = args["feedback"] / .98
            controls[k + "Diffusion"].raw_value = args["diffusion"]
            controls[k + "Distortion"].raw_value = args["distortion"]
    else:
        raise ValueError("Unsupported voice plugin")


def main():
    from ..core.plugins import _load_cached
    root = Path(sys.argv[1])
    name, args = json.load(sys.stdin)
    path = locate(name)
    if not path or name in ("RNNoise", "Signalsmith Stretch"):
        raise ValueError("No matching VST3")
    p = _load_cached(str(path), name)
    configure(p, name, args)
    x = np.load(root / "input.npy", allow_pickle=False)
    # Quackapella 0.1.0 at 48 kHz leaves 48 frames after the host compensates
    # reported latency. Flush them with zeros so the last consonant is retained.
    extra = 48 if name == "Quackapella" and p.reported_latency_samples == 543 else 0
    source = np.pad(x, ((0, 0), (0, extra))) if extra else x
    y = p(source, SR, reset=True)[:, extra:]
    if y.shape != x.shape or not np.isfinite(y).all():
        raise ValueError("Invalid native plugin output")
    if np.max(np.abs(x)) > .001 and np.max(np.abs(y)) < 1e-7:
        raise ValueError("Plugin returned silence. Check input, levels or bypass this step.")
    np.save(root / "output.npy", y, allow_pickle=False)


if __name__ == "__main__":
    main()
