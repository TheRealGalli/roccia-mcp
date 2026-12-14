"""Pure-numpy linear filtering for measurements (no scipy, no ffmpeg).

An IIR filter is applied as its (long, decayed) impulse response through FFT overlap-add. With a 16384-tap response
the truncation error of the filters used here (K-weighting, first-order 20+ Hz high/low-pass) is far below 1e-20.
First-order filters use the same bilinear design as pedalboard's HighpassFilter/LowpassFilter, so the numbers match
the measurement scripts of the original project.
"""
from __future__ import annotations

import math

import numpy as np

FIR_LEN = 16384


def as2d(x: np.ndarray) -> np.ndarray:
    """(n,) -> (1, n); (n, 2) -> (2, n); (c, n) unchanged. float64."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        return x[None]
    if x.shape[0] > 8 and x.shape[1] <= 8:
        x = x.T
    return x


def fir_from_iir(sections: list[tuple[list[float], list[float]]], n: int = FIR_LEN) -> np.ndarray:
    """Impulse response (length n) of a cascade of IIR sections [(b, a), ...]."""
    w = np.exp(-1j * np.linspace(0, np.pi, n // 2 + 1))
    h = np.ones_like(w)
    for b, a in sections:
        num = sum(c * w ** k for k, c in enumerate(b))
        den = sum(c * w ** k for k, c in enumerate(a))
        h = h * num / den
    return np.fft.irfft(h, n)


def fftfilt(x: np.ndarray, h: np.ndarray, block: int = 1 << 17) -> np.ndarray:
    """Linear convolution of every row of x with h, cut to len(x) (causal, like lfilter)."""
    x = as2d(x)
    n, L = x.shape[1], len(h)
    nfft = 1 << int(math.ceil(math.log2(block + L - 1)))
    H = np.fft.rfft(h, nfft)
    y = np.zeros((x.shape[0], n + L - 1))
    for i in range(0, n, block):
        seg = x[:, i:i + block]
        m = seg.shape[1] + L - 1
        y[:, i:i + m] += np.fft.irfft(np.fft.rfft(seg, nfft) * H, nfft)[:, :m]
    return y[:, :n]


def first_order(kind: str, hz: float, sr: int = 48000) -> tuple[list[float], list[float]]:
    """Bilinear first-order low/high-pass (same response as pedalboard's LowpassFilter/HighpassFilter)."""
    k = math.tan(math.pi * hz / sr)
    a1 = (k - 1) / (k + 1)
    if kind == "lp":
        return [k / (1 + k), k / (1 + k)], [1.0, a1]
    return [1 / (1 + k), -1 / (1 + k)], [1.0, a1]


def filt(x: np.ndarray, sections: list[tuple[list[float], list[float]]]) -> np.ndarray:
    return fftfilt(x, fir_from_iir(sections))


def k_weighting(sr: int = 48000) -> list[tuple[list[float], list[float]]]:
    """ITU-R BS.1770 K-weighting (pre-filter shelf + RLB high-pass) for any sample rate (libebur128 design)."""
    f0, g, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = math.tan(math.pi * f0 / sr)
    vh = 10 ** (g / 20)
    vb = vh ** 0.4996667741545416
    a0 = 1 + k / q + k * k
    shelf = ([(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
             [1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0])
    f0, q = 38.13547087602444, 0.5003270373238773
    k = math.tan(math.pi * f0 / sr)
    d = 1 + k / q + k * k
    hp = ([1.0, -2.0, 1.0], [1.0, 2 * (k * k - 1) / d, (1 - k / q + k * k) / d])
    return [shelf, hp]
