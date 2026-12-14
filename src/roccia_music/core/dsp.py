"""Small DSP building blocks shared by engine (A) and fx/drums (B). Ported from the original engine and sound-design code.
FROZEN like the rest of core: add new DSP inside your own package; ask the architect to promote it here if shared."""
from __future__ import annotations

import math

import numpy as np

from .audio import SR


def _pb(fx, x: np.ndarray, sr: int = SR) -> np.ndarray:
    return fx(np.ascontiguousarray(x, dtype=np.float32), sr).astype(np.float64)


def highpass(x: np.ndarray, hz: float, sr: int = SR) -> np.ndarray:
    from pedalboard import HighpassFilter
    return _pb(HighpassFilter(hz), x, sr)


def lowpass(x: np.ndarray, hz: float, sr: int = SR) -> np.ndarray:
    from pedalboard import LowpassFilter
    return _pb(LowpassFilter(hz), x, sr)


def pitch_resample(x: np.ndarray, semitones: float) -> np.ndarray:
    """Sampler-style transposition (pitch and length change together). Uses soxr; +12 st = half length."""
    if abs(semitones) < 1e-3:
        return x
    import soxr
    r = 2 ** (semitones / 12)
    return soxr.resample(np.ascontiguousarray(x.T), SR * r, SR, quality="VHQ").T.astype(np.float64)


def fade(x: np.ndarray, fade_in_s: float = 0.0, fade_out_s: float = 0.0, curve: float = 1.0) -> np.ndarray:
    y = x.copy()
    n = y.shape[-1]
    a, b = min(n, int(fade_in_s * SR)), min(n, int(fade_out_s * SR))
    if a:
        y[..., :a] *= np.linspace(0, 1, a) ** curve
    if b:
        y[..., -b:] *= np.linspace(1, 0, b) ** curve
    return y


def saturate(x: np.ndarray, drive: float) -> np.ndarray:
    """tanh drive with RMS restored (1 = off, 1.5-2.5 = colour)."""
    if drive <= 1:
        return x
    r0 = np.sqrt(np.mean(x ** 2)) + 1e-12
    y = np.tanh(drive * x) / drive
    return y * r0 / (np.sqrt(np.mean(y ** 2)) + 1e-12)


def mono_below(x: np.ndarray, hz: float = 150.0) -> np.ndarray:
    """Collapse everything below `hz` to mono (keeps the stereo image above)."""
    m = x.mean(0)
    lo = lowpass(np.stack([m, m]), hz)
    return x - lowpass(x, hz) + lo


def widen(x: np.ndarray, db: float = 3.0, above_hz: float = 1500.0) -> np.ndarray:
    """+db on the side signal above `above_hz` only (widens highs, leaves lows alone)."""
    M, S = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2
    Sh = highpass(np.stack([S, S]), above_hz)[0]
    S = S + (10 ** (db / 20) - 1) * Sh
    return np.stack([M + S, M - S])


def pan(x: np.ndarray, p: float) -> np.ndarray:
    """-1 = left, +1 = right (balance law used by the original engine)."""
    if not p:
        return x
    return x * np.array([[min(1, 1 - p)], [min(1, 1 + p)]])


def svf_automated(x: np.ndarray, mode: str, points: list[tuple[float, float]], q: float = 0.8) -> np.ndarray:
    """State-variable (TPT) low/high-pass with automated cutoff. points = [(t_s, hz), ...], log-interpolated.
    Outside the points the audio is untouched (plus a 0.3 s settle after the last point). mode: "lp" | "hp"."""
    t0, t1 = points[0][0], points[-1][0]
    i0, i1 = int(t0 * SR), min(x.shape[1], int(t1 * SR) + int(0.3 * SR))
    if i1 <= i0:
        return x
    tt = np.arange(i0, i1) / SR
    f = np.exp(np.interp(tt, [p[0] for p in points], [math.log(p[1]) for p in points]))
    f = np.clip(f, 20, 0.45 * SR)
    g = np.tan(np.pi * f / SR)
    k = 1 / q
    a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2
    y = x.copy()
    for c in range(x.shape[0]):
        v = x[c, i0:i1]
        out = np.empty_like(v)
        ic1 = ic2 = 0.0
        for n in range(len(v)):  # TODO(A): vectorise or numba-free block processing if this is a bottleneck
            v3 = v[n] - ic2
            v1 = a1[n] * ic1 + a2[n] * v3
            v2 = ic2 + a2[n] * ic1 + a3[n] * v3
            ic1 = 2 * v1 - ic1
            ic2 = 2 * v2 - ic2
            out[n] = v2 if mode == "lp" else v[n] - k * v1 - v2
        y[c, i0:i1] = out
    return y


def varispeed_stop(x: np.ndarray, start: int, n: int, shape: float = 1.6) -> np.ndarray:
    """Tape stop on x[:, start:start+n]: playback rate goes 1 -> 0 (curve `shape`), 30 ms fade at the end,
    high-pass 28 Hz. Returns the full array with the segment replaced (silence is NOT added after; caller decides)."""
    n = min(n, x.shape[1] - start)
    if n <= 0:
        return x
    u = np.linspace(0, 1, n)
    rate = np.clip(1 - u ** shape, 0, 1)
    pos = start + np.concatenate([[0.0], np.cumsum(rate[:-1])])
    p0 = np.floor(pos).astype(int); fr = pos - p0
    env = np.ones(n); f = min(n, int(0.03 * SR)); env[-f:] = np.linspace(1, 0, f)
    y = (x[:, p0] * (1 - fr) + x[:, np.minimum(p0 + 1, x.shape[1] - 1)] * fr) * env
    out = x.copy()
    out[:, start:start + n] = highpass(y, 28)
    return out
