"""Sound-design generators (ports of sounddesign_v12.py, generalised). They build from noise and oscillators, or from
a `source` sound the caller passes (e.g. the track's main sound: a riser made from it ties the transition to the
track). Lengths are exact in bars at `bpm`, so things that end "on the bar line" (riser, reverse) can be placed with
align_end. Deterministic (fixed seeds)."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.dsp import mono_below, pitch_resample, widen
from ..core.errors import RocciaError
from ..core.notes import midi_to_hz
from . import _dsp
from .space import convolution_reverb, reverb_wet
from .time import granular


def bar_s(bpm: float) -> float:
    return 4 * 60.0 / bpm


def _len(bpm: float, bars: float) -> int:
    return _dsp.ns(bars * bar_s(bpm))


def _sustain_span(x: np.ndarray) -> tuple[int, int]:
    """The steadiest loud part of a sound (for looping/granulating): 400 ms around the loudest 50 ms after the attack."""
    if not x.shape[1]:
        raise RocciaError("Choose a non-empty sound for the sustain loop")
    m = np.abs(x).max(0)
    h = _dsp.ns(0.05)
    nb = max(1, len(m) // h)
    env = m[:nb * h].reshape(nb, h).mean(1) if nb * h <= len(m) and nb else np.array([m.mean()])
    k = int(np.argmax(env[1:])) + 1 if len(env) > 2 else 0
    a = min(max(k * h, _dsp.ns(0.03)), max(0, x.shape[1] - _dsp.ns(0.1)))
    return a, min(x.shape[1], a + _dsp.ns(0.4))


def _tone(n: int, hz, partials=(0, -6, -12, -18, -24), noise: float = 0.06, seed: int = 0) -> np.ndarray:
    """Soft additive tone (slightly inharmonic, two detuned voices, a breath of noise): a neutral, non-buzzy raw
    material for sweeps and drones. hz: number or per-sample array."""
    rng = np.random.default_rng(seed)
    f = np.broadcast_to(np.asarray(hz, dtype=np.float64), (n,))
    out = np.zeros((2, n))
    for c, det in enumerate((-0.0035, 0.0035)):
        ph = 2 * np.pi * np.cumsum(f * (1 + det)) / SR + rng.uniform(0, 6.28)
        for k, d in enumerate(partials, 1):
            out[c] += 10 ** (d / 20) * np.sin(k * (1 + 0.0007 * k * k) * ph) * (k * f < 0.45 * SR)
    out /= np.abs(out).max() + 1e-12
    nz = rng.standard_normal((2, n))
    return out + noise * _dsp.lp(nz, 6000)


def riser(bpm: float, bars: float = 4, note: float | None = None, source: np.ndarray | None = None, seed: int = 1) -> np.ndarray:
    """Noise + pitched sweep (optionally the `source` sound rolled and stretched upward) that peaks exactly at the end."""
    rng = np.random.default_rng(seed)
    n = _len(bpm, bars)
    u = np.linspace(0, 1, n)
    beat = 60.0 / bpm
    y = np.zeros((2, n))
    if source is not None:
        src = _dsp.st2(source)
        rev = src[:, ::-1]
        # A) reversed roll that accelerates (1/4 -> 1/8 -> 1/16 -> 1/32) and climbs from -12 to +12
        plan = [(0, 4, beat), (1, 8, beat / 2), (2, 16, beat / 4), (3, 8, beat / 4), (3.5, 16, beat / 8)]
        plan = [(b0 * bars / 4, k, d * bars / 4 if bars < 4 else d) for b0, k, d in plan]
        for b0, k, d in plan:
            for j in range(k):
                a = b0 * bar_s(bpm) + j * d
                uu = a / (bars * bar_s(bpm))
                if uu >= 1:
                    continue
                g = pitch_resample(rev, -12 + 24 * uu)
                g = g[:, -_dsp.ns(d):] if g.shape[1] > _dsp.ns(d) else g
                _dsp.place(y, _dsp.fade(g, 0.002, 0.002), _dsp.ns(a), 0.35 + 0.65 * uu ** 1.5)
        # B) veil: the sustained part of the source, sped up 2.5 octaves, inside a long hall
        rate = 2 ** (-1.0 + 2.5 * u ** 1.3)
        veil = _dsp.varispeed(src, rate, loop=_sustain_span(src))
    else:
        f0 = midi_to_hz(note if note is not None else 55)
        veil = _tone(n, f0 * 2 ** (-1.0 + 2.0 * u ** 1.3), seed=seed)
        bp = _dsp.moving_filter(rng.standard_normal((2, n)), _dsp.exp_curve(n, 300, 6000, 1.3), "bp", 0.55, slope=12)
        y = y + 0.5 * bp / (np.abs(bp).max() + 1e-12)
    veil = veil * (0.2 + 0.8 * u)
    veil = 0.3 * veil + 0.8 * _dsp.fit(reverb_wet(veil, "hall-huge", tail_s=2.0, predelay_ms=20, lowcut=250, highcut=12000), n)
    # C) noise whose high-pass climbs
    r = _dsp.moving_filter(rng.standard_normal((2, n)), _dsp.exp_curve(n, 250, 7000, 1.4), "hp", 0.1, slope=12) * 0.18 * u ** 2
    y = y + 0.55 * veil + r
    y = _dsp.moving_filter(y, _dsp.exp_curve(n, 500, 18000, 1.8), "lp", 0.15, slope=12)
    y = _dsp.sat(y * 1.4, 1.6)
    y = widen(y, 3, 2000)
    y *= 0.12 + 0.88 * u ** 1.8
    return _dsp.normalize_peak(_dsp.fade(y, 0.05, 0.003))


def downlifter(bpm: float, bars: float = 2, seed: int = 2, source: np.ndarray | None = None, note: float | None = None) -> np.ndarray:
    """A hit whose tail falls more than two octaves while the noise closes down: the end of a drop."""
    rng = np.random.default_rng(seed)
    n = _len(bpm, bars)
    u = np.linspace(0, 1, n)
    y = np.zeros((2, n))
    rate = _dsp.exp_curve(n, 1.0, 0.22, 0.6)
    if source is not None:
        src = _dsp.st2(source)
        _dsp.place(y, _dsp.fade(src, 0.001, 0.003), 0, 0.9)
        _dsp.place(y, _dsp.fade(pitch_resample(src, -12), 0.001, 0.003), 0, 0.6)
        tail = _dsp.varispeed(src, rate, loop=_sustain_span(src))
    else:
        f0 = midi_to_hz(note if note is not None else 67)
        tail = _tone(n, f0 * rate, seed=seed)
        hit = rng.standard_normal((2, _dsp.ns(0.25))) * np.exp(-np.arange(_dsp.ns(0.25)) / SR / 0.05)
        _dsp.place(y, _dsp.hp(hit, 800), 0, 0.7)
    tail = _dsp.moving_filter(tail, _dsp.exp_curve(n, 6000, 220, 0.7), "lp", 0.3, slope=12)
    tail = _dsp.sat(tail * 2.5, 2.2)
    r = _dsp.moving_filter(rng.standard_normal((2, n)), _dsp.exp_curve(n, 9000, 300, 0.8), "lp", 0.2, slope=12) * 0.15
    y = y + (tail * 0.45 + r) * np.exp(-u * 3.2)
    y = _dsp.fit(convolution_reverb(y, "hall-large", mix=0.55, tail_s=1.0, predelay_ms=10, lowcut=150, highcut=8000), n)
    y *= np.exp(-u * 1.2)
    return _dsp.normalize_peak(_dsp.fade(y, 0, 0.25))


def impact(bpm: float, bars: float = 2, sub: bool = True, note: float = 31, seed: int = 3,
           source: np.ndarray | None = None) -> np.ndarray:
    """Drop hit: sub thump falling onto `note`, noise burst, a saturated transient (from `source` if given) and a
    long dark space. sub=False high-passes everything at 140 Hz (for when the 808/kick already owns the lows)."""
    rng = np.random.default_rng(seed)
    n = _len(bpm, bars)
    t = np.arange(n) / SR
    y = np.zeros((2, n))
    if sub:
        f1 = midi_to_hz(note)
        f = f1 + (170 - f1) * np.exp(-t / 0.028)
        s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.38) * (1 - np.exp(-t / 0.002))
        y += 0.9 * _dsp.sat(np.stack([s, s]) * 1.3, 1.3)
    r = _dsp.hp(rng.standard_normal((2, n)) * np.exp(-t / 0.07), 1600) * 0.5
    hit = np.zeros((2, n))
    if source is not None:
        src = _dsp.st2(source)
        _dsp.place(hit, _dsp.fade(src[:, :_dsp.ns(0.09)], 0.001, 0.001), 0, 0.9)
        _dsp.place(hit, _dsp.fade(pitch_resample(src, -12)[:, :_dsp.ns(0.18)], 0.001, 0.001), 0, 0.7)
    else:
        k = _dsp.ns(0.2)
        tt = t[:k]
        body = np.sin(2 * np.pi * np.cumsum(90 + 260 * np.exp(-tt / 0.012)) / SR) * np.exp(-tt / 0.06)
        crack = _dsp.lp(_dsp.hp(rng.standard_normal((2, k)), 400), 5000)[0] * np.exp(-tt / 0.02)
        _dsp.place(hit, np.stack([body + 0.6 * crack] * 2), 0, 0.9)
    hit = _dsp.sat(hit * 2, 2)
    tail = reverb_wet(hit * 0.6 + r, "church", tail_s=bars * bar_s(bpm), predelay_ms=5, lowcut=350, highcut=9000)
    y += hit + r + 0.5 * _dsp.fit(tail, n) * np.exp(-t / 1.4)
    if not sub:
        y = _dsp.hp(y, 140)
    y = mono_below(y, 150)
    return _dsp.normalize_peak(_dsp.fade(y, 0, 0.3))


def sub_drop(bpm: float, bars: float = 2, note: float = 31) -> np.ndarray:
    """Sine starting an octave above `note` and falling onto it, a little saturation so phones hear it too."""
    n = _len(bpm, bars)
    t = np.arange(n) / SR
    f = midi_to_hz(note) * 2 ** (1.0 * np.exp(-t / 0.22))
    s = np.sin(2 * np.pi * np.cumsum(f) / SR)
    env = (1 - np.exp(-t / 0.004)) * np.exp(-t / 1.1)
    s = _dsp.sat(s * env * 1.6, 1.4)
    return _dsp.normalize_peak(_dsp.fade(np.stack([s, s]), 0, 0.2))


def drone(bpm: float, bars: float, note: float = 43, source: np.ndarray | None = None, seed: int = 4) -> np.ndarray:
    """Granular drone in the key: grains of `source` (retuned to `note`, +12, +24) or of a soft additive tone, a sub
    rumble an octave below, a low-pass that opens in the middle and closes again, a huge space, lows mono."""
    from .pitched import detect_pitch
    n = _len(bpm, bars)
    u = np.linspace(0, 1, n)
    dur = n / SR
    if source is not None:
        src = _dsp.st2(source)
        a, b = _sustain_span(src)
        root = detect_pitch(src[:, a:b], 40, 2000)
        fix = (note - root) if root is not None else 0.0
    else:
        src = _tone(_dsp.ns(2.0), midi_to_hz(note), partials=(0, -4, -9, -14, -18, -24, -28), noise=0.04, seed=seed)
        a, b, fix = _dsp.ns(0.2), _dsp.ns(1.8), 0.0
    g_mid = granular(src, dur, a / SR, b / SR, fix + 12, seed=seed)
    g_low = granular(src, dur, a / SR, b / SR, fix, grain_s=0.2, hop_s=0.03, seed=seed + 1)
    g_top = granular(src, dur, a / SR, b / SR, fix + 24, grain_s=0.08, hop_s=0.04, seed=seed + 2)
    y = 0.8 * g_mid + 0.55 * g_low + 0.15 * g_top
    y = _dsp.moving_filter(y, 350 * (1500 / 350) ** np.sin(np.pi * u) ** 1.5, "lp", 0.2, slope=12)
    y = 0.6 * y + 0.7 * _dsp.fit(reverb_wet(y, "hall-huge", tail_s=3.0, predelay_ms=40, lowcut=120, highcut=5000), n)
    t = np.arange(n) / SR
    rumble = np.sin(2 * np.pi * midi_to_hz(note - 12) * t) * (0.5 + 0.5 * np.sin(np.pi * u))
    y = y / (np.abs(y).max() + 1e-12) + 0.45 * np.stack([rumble, rumble])
    y = mono_below(_dsp.hp(y, 28), 120)
    return _dsp.normalize_peak(_dsp.fade(y, 1.2 if bars > 4 else 0.6, 0.4))


def radio(x: np.ndarray, degrade: bool = True, static: float = 0.0, seed: int = 5) -> np.ndarray:
    """Telephone/radio band-pass + optional bitcrush, optional breathing static (0..1)."""
    x = _dsp.st2(x)
    y = _dsp.hp(_dsp.lp(x, 3200), 550)
    if degrade:
        y = 0.55 * y + 0.45 * _dsp.bitcrush(y, 8, 3)
    if static > 0:
        rng = np.random.default_rng(seed)
        n = y.shape[1]
        r = _dsp.hp(_dsp.lp(rng.standard_normal((2, n)), 2800), 700)
        lfo = 0.55 + 0.45 * np.sin(2 * np.pi * np.cumsum(0.25 + 0.2 * np.sin(np.arange(n) / SR * 0.7)) / SR + 1.3)
        y = y + static * 0.12 * r * lfo * (np.abs(y).max() + 1e-3)
    return y
