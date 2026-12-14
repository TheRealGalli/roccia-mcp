"""Time-based processors (ports of sounddesign_v12.py, generalised: they work on ANY sound the caller passes)."""
from __future__ import annotations

import re

import numpy as np

from ..core.audio import SR
from ..core.dsp import pitch_resample
from . import _dsp


def division_s(division: str, bpm: float) -> float:
    """"1/16" -> a sixteenth in seconds; suffix "d" = dotted (x1.5), "t" = triplet (x2/3). "1/8d" = 3/16."""
    m = re.fullmatch(r"\s*(\d+)\s*/\s*(\d+)\s*([dt]?)\s*", str(division))
    if not m:
        raise ValueError(f"bad note division {division!r} (use e.g. 1/16, 1/8d, 1/4t)")
    s = 4 * 60.0 / bpm * int(m.group(1)) / int(m.group(2))
    return s * {"d": 1.5, "t": 2 / 3, "": 1.0}[m.group(3)]


def tape_stop(x: np.ndarray, duration_s: float, shape: float = 1.6, start_s: float = 0.0) -> np.ndarray:
    """Tape stopping: from start_s the playback rate goes 1 -> 0 over duration_s (shape > 1 stays fast longer),
    losing highs as it slows, rumble removed, 40 ms fade at the end. Output length = start_s + duration_s."""
    x = _dsp.st2(x)
    i0, n = _dsp.ns(start_s), _dsp.ns(duration_s)
    seg = x[:, i0:]
    if seg.shape[1] < 2:
        seg = np.zeros((2, 2))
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
    x = _dsp.st2(x)
    step = division_s(grid, bpm)
    times, lens = [], []
    t = 0.0
    for k in range(repeats):
        d = step / (2 ** int(4 * k / max(1, repeats))) if accelerate else step
        times.append(t)
        lens.append(d)
        t += d
    y = np.zeros((2, _dsp.ns(t) + 1))
    cache: dict[float, np.ndarray] = {}
    for k, (a, d) in enumerate(zip(times, lens, strict=True)):
        u = k / max(1, repeats - 1)
        st = round(pitch_from_st + (pitch_to_st - pitch_from_st) * u, 3)
        if st not in cache:
            cache[st] = pitch_resample(x[:, _dsp.ns(grain_from_s):_dsp.ns(grain_from_s) + _dsp.ns(4 * d) + 10], st)
        g = _dsp.fade(cache[st][:, :_dsp.ns(d)], 0.0015, 0.0015)
        _dsp.place(y, g, _dsp.ns(a), vel_from + (vel_to - vel_from) * u)
    return _dsp.fade(y, 0, 0.003)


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
    x = _dsp.st2(x)
    d = division_s(division, bpm)
    n = _dsp.ns(length_s) if length_s else x.shape[1] + _dsp.ns(d * repeats + 0.5)
    src = _dsp.hp(_dsp.lp(x, 3800), 450)
    if degrade:
        src = 0.6 * src + 0.4 * _dsp.bitcrush(src, 7, 4)
    y = np.zeros((2, n))
    _dsp.place(y, src, 0)
    cur = src
    for k in range(1, repeats + 1):
        cur = _dsp.lp(cur, max(700.0, 3800 * 0.8 ** k))
        if degrade and k % 2 == 0:
            cur = 0.7 * cur + 0.3 * _dsp.bitcrush(cur, 6, 6)
        p = 0.7 if k % 2 else -0.7
        _dsp.place(y, cur * np.array([[min(1, 1 - p)], [min(1, 1 + p)]]), _dsp.ns(k * d), feedback ** k)
    w = convolution_reverb(y, "plate-short", mix=0.25, tail_s=0.5, predelay_ms=5, lowcut=400, highcut=5000)
    return _dsp.fade(_dsp.fit(w, n), 0, 0.3)


def granular(x: np.ndarray, duration_s: float, from_s: float, to_s: float, semitones: float = 0.0, grain_s: float = 0.12,
             hop_s: float = 0.018, detune_cents: float = 8, pan_width: float = 0.8, seed: int = 1) -> np.ndarray:
    """Cloud of Hann-windowed grains read at random from [from_s, to_s] of x, transposed by `semitones` (+-detune),
    randomly panned. Makes pads/drones out of any sustained part of a sound."""
    x = _dsp.st2(x)
    rng = np.random.default_rng(seed)
    n = _dsp.ns(duration_s)
    y = np.zeros((2, n))
    G = _dsp.ns(grain_s)
    win = np.hanning(G)
    cache: dict[float, np.ndarray] = {}
    t = 0
    to_s = min(to_s, x.shape[1] / SR)
    while t < n:
        st = round(semitones + rng.uniform(-detune_cents, detune_cents) / 100, 2)
        if st not in cache:
            cache[st] = pitch_resample(x, st)
        r = 2 ** (st / 12)
        hi = max(from_s, to_s - grain_s * r - 0.001)
        pos = rng.uniform(from_s, hi) if hi > from_s else from_s
        i = int(pos * SR / r)
        g = cache[st][:, i:i + G]
        if g.shape[1] == G:
            p = rng.uniform(-pan_width, pan_width)
            _dsp.place(y, g * win * np.array([[min(1, 1 - p)], [min(1, 1 + p)]]), t)
        t += max(1, _dsp.ns(hop_s * rng.uniform(0.7, 1.3)))
    return y


def reverse(x: np.ndarray) -> np.ndarray:
    return x[:, ::-1].copy()
