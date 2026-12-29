"""Time-based processors (ports of sounddesign_v12.py, generalised: they work on ANY sound the caller passes)."""
from __future__ import annotations

import math
import re

import numpy as np

from ..core.audio import SR
from ..core.dsp import pitch_resample
from ..core.errors import RocciaError
from . import _dsp


def _finite(value):
    return (not isinstance(value, bool) and isinstance(value, (int, float, np.integer, np.floating))
            and -(2**53) < value < 2**53)


def division_s(division: str, bpm: float) -> float:
    """"1/16" -> a sixteenth in seconds; suffix "d" = dotted (x1.5), "t" = triplet (x2/3). "1/8d" = 3/16."""
    m = re.fullmatch(r"\s*(\d+)\s*/\s*(\d+)\s*([dt]?)\s*", str(division))
    if not m or not _finite(bpm) or bpm <= 0:
        raise ValueError("use positive bpm and a note division such as 1/16, 1/8d or 1/4t")
    numerator, denominator = int(m[1]), int(m[2])
    if not numerator or not denominator:
        raise ValueError("grid numerator and denominator must be positive")
    try:
        seconds = 240.0 / bpm * numerator / denominator * {"d": 1.5, "t": 2 / 3, "": 1.0}[m[3]]
    except OverflowError:
        raise ValueError("grid duration exceeds the sample clock") from None
    if not _finite(seconds * SR) or seconds * SR < 1:
        raise ValueError("grid duration must cover at least one sample within the sample clock")
    return seconds


def tape_stop(x: np.ndarray, duration_s: float, shape: float = 1.6, start_s: float = 0.0) -> np.ndarray:
    """Tape stopping: from start_s the playback rate goes 1 -> 0 over duration_s (shape > 1 stays fast longer),
    losing highs as it slows, rumble removed, 40 ms fade at the end. Output length = start_s + duration_s."""
    try:
        if not all(isinstance(v, (float, int, np.floating, np.integer)) and not isinstance(v, bool) and math.isfinite(v)
                   for v in (start_s, duration_s, shape)) or start_s < 0 or shape <= 0:
            raise RocciaError("tape_stop expects non-negative start_s and positive duration_s and shape")
        i0, n = _dsp.ns(start_s), _dsp.ns(duration_s)
    except OverflowError:
        raise RocciaError("tape_stop values exceed the sample clock") from None
    x = _dsp.st2(x)
    if i0 >= x.shape[1] or not 1 <= n < 2**53:
        raise RocciaError("tape_stop must start inside the source with a positive duration within the sample clock")
    seg = x[:, i0:]
    u = np.linspace(0, 1, n)
    rate = np.clip(1 - u ** shape, 0, 1)
    y = _dsp.varispeed(seg, rate)
    y = _dsp.moving_filter(y, 18000 * rate ** 1.5 + 200, "lp", 0.1, slope=12)   # slowing tape loses the highs
    y = _dsp.hp(_dsp.hp(y, 28), 28)                                             # no DC/subsonic thump at the stop
    y = _dsp.fade(y, 0, 0.04)
    return np.concatenate([x[:, :i0], y], 1)


def stutter(x: np.ndarray, bpm: float, grid: str = "1/16", repeats: int = 8, pitch_from_st: float = 0.0,
            pitch_to_st: float = 12.0, grain_from_s: float = 0.0, vel_from: float = 0.75, vel_to: float = 1.0,
            accelerate: bool = False) -> np.ndarray:
    """Repeats of a grain of x (from grain_from_s, one grid step long) with pitch and level ramps.
    accelerate=True: the step halves every quarter of the repeats (1/8 -> 1/16 -> 1/32 ...), a build-up roll."""
    if isinstance(repeats, bool) or not isinstance(repeats, (int, np.integer)) or repeats <= 0:
        raise RocciaError("stutter repeats must be a positive integer")
    if not all(_finite(v) for v in (pitch_from_st, pitch_to_st, vel_from, vel_to, grain_from_s)) or grain_from_s < 0:
        raise RocciaError("Check stutter pitch, velocity and grain_from_s")
    if max(abs(pitch_from_st), abs(pitch_to_st)) > 120:
        raise RocciaError("Choose a stutter transposition within ten octaves")
    try:
        step = division_s(grid, bpm) * SR
    except ValueError as error:
        raise RocciaError(str(error)) from None
    x = _dsp.st2(x)
    first = _dsp.ns(grain_from_s)
    if first >= x.shape[1]:
        raise RocciaError("grain_from_s must be inside the source")
    # Use integer eighths of a grid step. Round each absolute edge only once.
    repeats = int(repeats)
    groups = 4 if accelerate else 1
    edges = [(j * repeats + groups - 1) // groups for j in range(groups + 1)]
    ticks = sum((edges[j+1] - edges[j]) * (8 >> j) for j in range(groups))
    if not _finite(ticks) or not _finite(ticks * step / 8) or step < 2 ** (groups * (repeats - 1) // repeats):
        raise RocciaError("Choose a stutter grid with at least one sample per repeat")
    y = np.zeros((2, round(ticks * step / 8)))
    ticks = start = 0
    last_pitch = None
    for k in range(repeats):
        ticks += 8 >> (groups * k // repeats)
        stop = round(ticks * step / 8)
        u = k / max(1, repeats - 1)
        st = round(pitch_from_st + (pitch_to_st - pitch_from_st) * u, 3)
        if st != last_pitch:
            # The pitch ramp is monotonic. Only the previous pitch can be reused.
            length = math.ceil((stop - start + 1) * 2 ** (st / 12)) + 256
            grain = pitch_resample(x[:, first:first + length], st)
            last_pitch = st
        g = _dsp.fade(grain[:, :stop - start], .0015, .0015)
        _dsp.place(y, g, start, vel_from + (vel_to - vel_from) * u)
        start = stop
    return _dsp.fade(y, 0, .003)


def reverse_swell(x: np.ndarray, reverb_tail_s: float = 2.5, with_dry: bool = True, ir: str = "hall-large") -> np.ndarray:
    """Reverse reverb swell that ENDS where the sound starts (place with align_end in the arrangement).
    Length = len(x) + reverb_tail_s; rises with a 2.2 power curve and is sucked into the downbeat."""
    from .space import reverb_wet
    x = _dsp.st2(x)
    w = reverb_wet(x, ir, tail_s=reverb_tail_s, predelay_ms=10.0, lowcut=200.0, highcut=9000.0)[:, ::-1] * 0.9
    y = w.copy()
    if with_dry:
        _dsp.place(y, x[:, ::-1] * 0.7, y.shape[1] - x.shape[1])
    n = y.shape[1]
    return _dsp.fade(y * np.linspace(0, 1, n) ** 2.2, 0.0, 0.004)


def echo_throw(x: np.ndarray, bpm: float, repeats: int = 9, feedback: float = 0.58, division: str = "1/8d",
               degrade: bool = True, length_s: float | None = None) -> np.ndarray:
    """Dub "throw": filtered, bouncing L/R, darker (and crunchier with degrade) at every repeat, small plate on top.
    Default length: the throw plus 0.5 s."""
    from .space import convolution_reverb
    if isinstance(repeats, bool) or not isinstance(repeats, (int, np.integer)) or repeats < 0:
        raise RocciaError("echo_throw repeats must be a non-negative integer")
    if not _finite(feedback) or abs(feedback) > 1:
        raise RocciaError("echo_throw feedback must be between -1 and 1")
    if length_s is not None and (not _finite(length_s) or length_s <= 0):
        raise RocciaError("echo_throw length_s must be positive")
    try:
        d = division_s(division, bpm)
    except ValueError as error:
        raise RocciaError(str(error)) from None
    if not isinstance(x, np.ndarray) or x.ndim != 2 or x.shape[0] != 2:
        x = _dsp.st2(x)
    repeats = int(repeats)
    if length_s is None:
        if not _finite(repeats) or not _finite(d * repeats * SR):
            raise RocciaError("echo_throw duration exceeds the sample clock")
        n = x.shape[1] + _dsp.ns(d * repeats + 0.5)
    else:
        n = _dsp.ns(length_s)
    if not 1 <= n < 2**53:
        raise RocciaError("echo_throw duration must cover at least one sample within the sample clock")

    # Each later tap uses a shorter prefix. Both the filters and the sample-and-hold
    # are causal, so the discarded suffix cannot affect the requested output.
    cur = _dsp.hp(_dsp.lp(x[:, :n], 3800), 450)
    if degrade:
        cur = 0.6 * cur + 0.4 * _dsp.bitcrush(cur, 7, 4)
    y = np.zeros((2, n))
    _dsp.place(y, cur, 0)
    for k in range(1, repeats + 1):
        start = _dsp.ns(k * d)
        if start >= n or not feedback or not cur.size:
            break
        cur = _dsp.lp(cur[:, :n - start], max(700.0, 3800 * 0.8 ** k))
        if degrade and k % 2 == 0:
            cur = 0.7 * cur + 0.3 * _dsp.bitcrush(cur, 6, 6)
        p = 0.7 if k % 2 else -0.7
        _dsp.place(y, cur * np.array([[min(1, 1 - p)], [min(1, 1 + p)]]), start, feedback ** k)
    if n > _dsp.ns(.005):  # no wet contribution before the 5 ms pre-delay
        y = convolution_reverb(y, "plate-short", mix=0.25, tail_s=0.5, predelay_ms=5, lowcut=400, highcut=5000)
    return _dsp.fade(y[:, :n], 0, 0.3)


def granular(x: np.ndarray, duration_s: float, from_s: float, to_s: float, semitones: float = 0.0, grain_s: float = 0.12,
             hop_s: float = 0.018, detune_cents: float = 8, pan_width: float = 0.8, seed: int = 1) -> np.ndarray:
    """Cloud of Hann-windowed grains read at random from [from_s, to_s] of x, transposed by `semitones` (+-detune),
    randomly panned. Makes pads/drones out of any sustained part of a sound."""
    if not all(_finite(v) for v in (duration_s, from_s, to_s, semitones, grain_s, hop_s, detune_cents, pan_width)):
        raise RocciaError("granular expects finite times, pitch and stereo controls")
    if from_s < 0 or to_s <= from_s or detune_cents < 0 or not 0 <= pan_width <= 1:
        raise RocciaError("Check the grain region, non-negative detune and pan_width between 0 and 1")
    if abs(semitones) + detune_cents / 100 > 120:
        raise RocciaError("Choose a granular transposition within ten octaves including detune")
    # Slice before resampling. Even the filter's input padding must not contain adjacent material.
    if not isinstance(x, np.ndarray) or x.ndim != 2 or x.shape[0] != 2:
        x = _dsp.st2(x)
    a, b = _dsp.ns(from_s), min(x.shape[1], _dsp.ns(to_s))
    if b <= a:
        raise RocciaError("Select a non-empty source region for granular processing")
    src = x[:, a:b]
    n, size = _dsp.ns(duration_s), _dsp.ns(grain_s)
    if n < 1 or size < 3 or _dsp.ns(hop_s) < 1:
        raise RocciaError("Use positive duration and hop and a grain of at least three samples")
    rng = np.random.default_rng(seed)
    y = np.zeros((2, n))
    win = np.hanning(size)
    # Cache only short, frequently reused selections. For longer recordings read a local
    # window with guard samples, never a separate complete recording for every detune.
    cache = {}
    used = 0
    limit = 16 * 1024**2
    t = 0
    while t < n:
        st = round(semitones + rng.uniform(-detune_cents, detune_cents) / 100, 2)
        r = 2 ** (st / 12)
        hi = src.shape[1] / SR - grain_s * r - .001
        pos = rng.uniform(0., hi) * SR if hi > 0 else 0.
        i = int(pos / r)
        if st in cache:
            samples = cache[st]
        elif not st:
            samples = src
        elif (src.shape[1] / r + 1) * 16 <= limit - used and src.shape[1] <= 2 * SR:
            samples = pitch_resample(src, st)
            cache[st] = samples
            used += samples.nbytes
        else:
            guard = math.ceil(256 * max(1., r))
            first = max(0, int(pos) - guard)
            last = min(src.shape[1], math.ceil(pos + size * r) + guard)
            samples = pitch_resample(src[:, first:last], st)
            i = int((pos - first) / r)
        g = samples[:, i:i + size]
        m = g.shape[1]
        if m:
            # Fit a shorter Hann window inside a short selection instead of borrowing the next sound.
            w = win if m == size else np.hanning(m) if m >= 3 else np.hanning(m + 2)[1:-1]
            p = rng.uniform(-pan_width, pan_width)
            _dsp.place(y, g * w * np.array([[min(1, 1 - p)], [min(1, 1 + p)]]), t)
        t += max(1, _dsp.ns(hop_s * rng.uniform(.7, 1.3)))
    return y


def reverse(x: np.ndarray) -> np.ndarray:
    return x[:, ::-1].copy()
