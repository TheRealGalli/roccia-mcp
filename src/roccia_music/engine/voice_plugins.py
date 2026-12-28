"""Named vocal processors. No project-supplied paths, binaries, opaque states or Python callbacks."""
from __future__ import annotations

import ctypes
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

from ..core import plugins
from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.paths import data_dir

AIR = {"DeBess", "ADT"}
ZL = "ZL Equalizer 2"
SPACE = {"dry_level": (93, 0, 100), "low_cut_hz": (150, 0, 200), "high_cut_hz": (8000, 1000, 16000)}
TAIL = {"predelay_ms": (22, 0, 100), "decay_s": (1.3, .1, 10)}
ROOM = {**SPACE, **TAIL, "early_level": (5, 0, 100), "late_level": (9, 0, 100)}
# Natural units. Lists specify the supported enum strings, tuples are (default, min, max).
PARAMS = {
    ZL: {"output_db": (0, -18, 12)},
    "ZL Compressor": {"threshold_db": (-22, -80, 0), "ratio": (2.5, 1, 20), "attack_ms": (12, .1, 500),
                      "release_ms": (105, 5, 3000), "knee_db": (6, 0, 32), "makeup_db": (0, -18, 12)},
    "DeBess": {"intense": (.4, 0, 1), "sharp": (.5, 0, 1), "depth": (.45, 0, 1), "filter": (.5, 0, 1)},
    "ADT": {"a_delay": (.45, 0, 1), "b_delay": (.55, 0, 1), "a_level": (.18, -.8, .8), "b_level": (.14, -.8, .8)},
    "DragonflyHallReverb": {**ROOM, "size_m": (24, 10, 60)},
    "DragonflyRoomReverb": {**ROOM, "size_m": (12, 8, 32)},
    "DragonflyPlateReverb": {**SPACE, **TAIL, "wet_level": (12, 0, 100)},
    "DragonflyEarlyReflections": {**SPACE, "wet_level": (10, 0, 100), "size_m": (16, 10, 60)},
    "ChowMatrix": {"wet_db": (-18, -60, 0), "beats": (.75, .03125, 2), "feedback": (.24, 0, .85),
                   "diffusion": (.08, 0, 1), "distortion": (.02, 0, 1)},
    "BYOD": {"program": ["Tube Screamer", "Centaur", "Big Muff", "Hot Fuzz", "RAT", "Gainful Clipper", "OctaVerb"],
             "in_gain": (0, -30, 12), "out_gain": (-6, -30, 6), "dry_wet": (15, 0, 100)},
    "Quackapella": {"key": "C C# D D# E F F# G G# A A# B".split(),
                    "scale": ["Chromatic", "Major", "Minor", "Harmonic minor", "Melodic minor", "Dorian",
                              "Mixolydian", "Major pentatonic", "Minor pentatonic", "Blues"],
                    "style": ["Natural", "Tune"], "pitch_st": (0, -24, 24), "formant_st": (0, -12, 12),
                    "correction": (.55, 0, 1), "retune_ms": (65, 0, 400), "humanize": (.2, 0, 1),
                    "harmony": ["Off", "On"], "vocoder": ["Off", "On"], "robot": (.0, 0, 1), "glitch": (.0, 0, 1)},
    "RNNoise": {},
    "Signalsmith Stretch": {"semitones": (-12, -24, 24)},
}
BAND = {"hz": (1000, 20, 20000), "db": (0, -24, 24), "q": (.9, .1, 16),
        "target_db": (0, -24, 24), "threshold_db": (-32, -80, 0)}
EXAMPLE_EQ = [{"hz": f, "db": g} for f, g in [(95, -1), (270, -1.5), (700, 0), (2100, 1), (5500, 0), (11500, .8)]]


def _rn_path():
    spec = importlib.util.find_spec("pyrnnoise")
    if spec and spec.origin:
        lib = {"darwin": "librnnoise.dylib", "win32": "rnnoise.dll"}.get(sys.platform, "librnnoise.so")
        return Path(spec.origin).with_name(lib)


def locate(name):
    if name not in PARAMS:
        return None
    if name == "RNNoise":
        lib = _rn_path()
        return lib if lib and lib.is_file() else None
    if name == "Signalsmith Stretch":
        from ..fx.stretch import _has_signalsmith
        return "python-stretch" if _has_signalsmith() else None
    if name in AIR:
        return plugins.find("Airwindows Consolidated")
    local = data_dir() / "voice-vst3" / (name + ".vst3")
    return local if local.exists() else plugins.find(name)


def _values(params, controls):
    if not isinstance(params, dict) or set(params) - controls.keys():
        raise RocciaError(f"Expected control names from {list(controls)}")
    p = {}
    for key, spec in controls.items():
        v = params.get(key, spec[0])
        if isinstance(spec, list):
            if v not in spec:
                raise RocciaError(f"{key} must be one of {spec}")
        elif type(v) not in (float, int) or not spec[1] <= v <= spec[2]:
            raise RocciaError(f"{key} must be in {spec[1]}..{spec[2]}")
        p[key] = v
    return p


def settings(name, params, bpm):
    if name not in PARAMS:
        raise RocciaError("Unknown voice processor")
    params = dict(params)
    if name == ZL:
        bands = params.pop("bands", None)
        if not isinstance(bands, list) or not 1 <= len(bands) <= 24:
            raise RocciaError("ZL Equalizer 2 requires 1–24 bands")
        checked = []
        for band in bands:
            b = _values(band, BAND)
            if not {"hz", "db"} <= band.keys() or ("threshold_db" in band and "target_db" not in band):
                raise RocciaError("EQ requires hz, db and optional q. Use target_db to enable dynamics.")
            checked.append({k: v for k, v in b.items() if k in ("hz", "db", "q") or "target_db" in band})
        return {**_values(params, PARAMS[name]), "bands": checked}
    p = _values(params, PARAMS[name])
    if name == "ChowMatrix":
        p["delay_ms"] = 60000 * p.pop("beats") / bpm
        if p["delay_ms"] > 1500:
            raise RocciaError("Shorten the ChowMatrix delay to at most 1.5 seconds")
    return p


def _denoise(x):
    # Call the 48 kHz float ABI directly. No resampling, int16 clipping or extra I/O dependencies.
    lib = ctypes.CDLL(str(_rn_path()))
    ptr = ctypes.c_void_p
    lib.rnnoise_create.argtypes, lib.rnnoise_create.restype = [ptr], ptr
    lib.rnnoise_destroy.argtypes, lib.rnnoise_destroy.restype = [ptr], None
    lib.rnnoise_process_frame.argtypes, lib.rnnoise_process_frame.restype = [ptr, ptr, ptr], ctypes.c_float
    n = lib.rnnoise_get_frame_size()
    if n != 480:
        raise RocciaError("Unexpected RNNoise frame size")
    # The native ABI consumes consecutive float samples. A transposed stereo
    # recording may instead have interleaved strides. Pack one channel at a
    # time in bounded blocks, preserving the state across block boundaries.
    size = x.shape[1]
    delay = 2 * n  # pyrnnoise 0.4.3
    total = size + delay + (-size) % n
    frames = np.empty(64 * n, dtype=np.float32)
    processed = np.empty_like(frames)
    out = np.empty(x.shape, dtype=np.float64)
    for src, dst in zip(x, out, strict=True):
        state = lib.rnnoise_create(None)
        if not state:
            raise RocciaError("Cannot initialize RNNoise")
        try:
            for start in range(0, total, len(frames)):
                length = min(len(frames), total - start)
                valid = max(0, min(length, size - start))
                np.multiply(src[start:start + valid], 32768., out=frames[:valid])
                frames[valid:length] = 0
                for i in range(0, length, n):
                    lib.rnnoise_process_frame(state, processed.ctypes.data + i * processed.itemsize,
                                              frames.ctypes.data + i * frames.itemsize)
                # Discard the initial delay and flush both final frames.
                lo, hi = max(start, delay), min(start + length, size + delay)
                if hi > lo:
                    np.multiply(processed[lo - start:hi - start], 1 / 32768.,
                                out=dst[lo - delay:hi - delay], dtype=np.float64)
        finally:
            lib.rnnoise_destroy(state)
    return out


def process(name, params, bpm, x=None):
    p = settings(name, params, bpm)
    if not locate(name):
        raise RocciaError(f"{name} unavailable. Check vocal_plugins or bypass this step.")
    if x is None:
        return
    if name == "RNNoise":
        return _denoise(x)
    if name == "Signalsmith Stretch":
        from ..fx.stretch import pitch_shift
        return pitch_shift(x, p["semitones"], quality="signalsmith")
    # One fresh host per insert. A faulty VST cannot kill the MCP or leak its state into the next take.
    with tempfile.TemporaryDirectory(prefix="roccia-voice-") as tmp:
        base = Path(tmp)
        np.save(base / "input.npy", np.ascontiguousarray(x, dtype=np.float32), allow_pickle=False)
        env = os.environ.copy()
        env["PYTHONPATH"] = os.pathsep.join([str(Path(__file__).resolve().parents[2]), env.get("PYTHONPATH", "")])
        try:
            result = subprocess.run([sys.executable, "-m", "roccia_music.engine.voice_host", tmp],
                                    input=json.dumps([name, p]).encode(), env=env, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.PIPE, timeout=max(90, 2 * x.shape[1] / SR))
        except subprocess.TimeoutExpired as e:
            raise RocciaError(f"{name} timed out") from e
        if result.returncode or not (base / "output.npy").is_file():
            raise RocciaError(f"{name} failed ({result.returncode}): {result.stderr[-480:].decode(errors='replace')}")
        return np.load(base / "output.npy", allow_pickle=False).astype(np.float64)


def catalog(name=None):
    from .inserts import VST
    if name is not None and name not in PARAMS and name not in VST:
        raise RocciaError("Unknown processor. Call vocal_plugins() for the list.")
    items = {}
    for n, spec in {**VST, **PARAMS}.items():
        if name is not None and n != name:
            continue
        row = {"available": bool(locate(n) if n in PARAMS else plugins.find(n))}
        if name:
            row["controls"] = {k: ({"choices": v} if isinstance(v, list) else dict(zip(("default", "min", "max"), v, strict=True)))
                               for k, v in spec.items()}
            row["example"] = {"effect": "plugin", "params": {"name": n}}
            if n == ZL:
                row["example"]["params"]["bands"] = EXAMPLE_EQ
                row["bands"] = "1-24 {hz, db, q?, target_db? (dynamic), threshold_db?}"
            if n in ("RNNoise", "Signalsmith Stretch", "BYOD"):
                row["example"]["mix"] = .25
        items[n] = row
    return {"processors": items, "libebur128": importlib.util.find_spec("pyebur128") is not None,
            "usage": "Call vocal_plugins(name) for controls. Use the example in vocal_produce chains or master_inserts."}


def meter(path):
    import soundfile as sf
    try:
        import pyebur128 as e
    except ImportError as exc:
        raise RocciaError("Install pyebur128 to cross-check loudness") from exc
    mode = e.MeasurementMode
    with sf.SoundFile(path) as f:
        if f.channels not in (1, 2) or f.samplerate < 8000 or f.samplerate > 384000:
            raise RocciaError("Choose mono or stereo audio at 8–384 kHz")
        state = e.R128State(f.channels, f.samplerate, int(mode.MODE_I | mode.MODE_TRUE_PEAK | mode.MODE_LRA))
        for block in f.blocks(65536, dtype="float32", always_2d=True):
            state.add_frames(block.ravel(), len(block))
        peak = max(e.get_true_peak(state, c) for c in range(f.channels))
        loud = e.get_loudness_global(state)
        return {"lufs": loud if np.isfinite(loud) else None, "true_peak_dbtp": 20 * np.log10(peak) if peak > 0 else None,
                "lra_lu": e.get_loudness_range(state) if len(f) >= 3 * f.samplerate else None}
