"""Controls for the built-in insert processors and bundled VSTs."""
from ..core.errors import RocciaError

# Each triple gives default, minimum and maximum. Only expose known audio processors to arrangement files.
CONTROLS = {
    "gain": {"db": (0, -80, 24)},
    "highpass": {"hz": (80, 20, 20000)},
    "lowpass": {"hz": (8000, 20, 20000)},
    "eq": {"hz": (3200, 20, 20000), "db": (0, -24, 24), "q": (.8, .1, 16)},
    "gate": {"threshold_db": (-52, -96, 0), "ratio": (2, 1, 20), "attack_ms": (2, .1, 500), "release_ms": (120, 1, 3000)},
    "compressor": {"threshold_db": (-18, -80, 0), "ratio": (3, 1, 30), "attack_ms": (12, .1, 500), "release_ms": (90, 1, 3000)},
    "chorus": {"rate_hz": (.7, .05, 10), "depth": (.2, 0, 1), "mix": (.15, 0, 1)},
    "delay": {"beats": (.75, .015625, 4), "feedback": (.26, 0, .95), "mix": (.11, 0, 1)},
    "reverb": {"room": (.45, 0, 1), "damping": (.55, 0, 1), "hp": (240, 20, 5000), "wet": (.1, 0, 1)},
    "saturate": {"drive": (1.3, .1, 12)},
    "widen": {"db": (2, -18, 12), "above_hz": (1500, 30, 20000)},
    "mono_below": {"hz": (150, 20, 5000)},
    "bitcrush": {"bits": (10, 2, 16), "decimate": (3, 1, 64), "mix": (.25, 0, 1)},
    "vocoder": {"midi": (48, 24, 84), "bands": (24, 12, 48), "clarity": (.6, 0, 1)},
}
VST = {
    "CHOWTapeModel": {"drive": (.4, 0, 1), "saturation": (.4, 0, 1), "mix": (.25, 0, 1)},
    "Airwindows Consolidated": {"density": (.15, 0, 1), "mix": (.25, 0, 1)},
}


def _settings(name, params, controls):
    extra = set(params) - controls.keys()
    if extra:
        raise RocciaError(f"{name}: unknown {sorted(extra)}, supported controls: {sorted(controls)}")
    values = {}
    for key, (default, low, high) in controls.items():
        v = params.get(key, default)
        if key in ("decimate", "bands") and type(v) is not int:
            raise RocciaError(f"{name}.{key} must be an integer in {low}..{high}")
        if type(v) not in (int, float) or not low <= v <= high:
            raise RocciaError(f"{name}.{key} must be in {low}..{high}")
        values[key] = v
    return values
