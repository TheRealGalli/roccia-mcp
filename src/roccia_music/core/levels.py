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
METER_BLOCK = (1 << 16) - FIR_LEN + 1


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


def _blocks(x, h, block):
    n = x.shape[1]
    if not n:
        return
    step = min(block, n)
    if step < 1:
        raise ValueError("Expected a positive block")
    parts = (x[:, i:i + step] for i in range(0, n, step))
    yield from filter_chunks(parts, h, step)


def filter_chunks(parts, h, block=METER_BLOCK):
    """Causal overlap-add over channel-first chunks. Keep the entire tail even on short reads."""
    if block < 1 or len(h) < 1:
        raise ValueError("Expected a positive block and a non-empty impulse response")
    tail = len(h) - 1
    nfft = 1 << (block + tail - 1).bit_length()
    response = np.fft.rfft(h, nfft)
    carry = None
    for seg in parts:
        if carry is None:
            carry = np.zeros((seg.shape[0], tail))
        if seg.shape[0] != carry.shape[0] or seg.shape[1] > block:
            raise ValueError("Invalid filter chunk shape")
        if not np.isfinite(seg).all():
            raise ValueError("Non-finite audio cannot be filtered")
        size = seg.shape[1]
        spec = np.fft.rfft(seg, nfft)
        spec *= response
        y = np.fft.irfft(spec, nfft)
        y[:, :tail] += carry
        carry[:] = y[:, size:size+tail]
        yield y[:, :size]


def filtered_blocks(x, sections):
    """Bounded temporary storage for meters. Fit one FFT, including the filter tail."""
    h = fir_from_iir(sections)
    yield from _blocks(as2d(x), h, METER_BLOCK)


def fftfilt(x: np.ndarray, h: np.ndarray, block: int = 1 << 17) -> np.ndarray:
    """Linear convolution of every row of x with h, cut to len(x) (causal, like lfilter)."""
    x = as2d(x)
    y = np.empty_like(x)
    for i, part in enumerate(_blocks(x, h, block)):
        y[:, i*block:i*block+part.shape[1]] = part
    return y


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


SILENCE = -99.0


def _k_power(x: np.ndarray, sr: int) -> np.ndarray:
    """Per-sample K-weighted power summed over channels (L/R weights 1)."""
    y = filt(as2d(x), k_weighting(sr))
    return (y * y).sum(0)


def _windows(p: np.ndarray, win: int, hop: int) -> np.ndarray:
    if len(p) < win:
        return np.zeros(0)
    c = np.concatenate([[0.0], np.cumsum(p)])
    s = np.arange(0, len(p) - win + 1, hop)
    return (c[s + win] - c[s]) / win


def _meter_windows(x, sr, win, hop):
    """Keep the unresolved suffix between blocks, including fractional-rate hops."""
    x = as2d(x)
    if win < 1 or hop < 1:
        raise ValueError("Invalid loudness window")
    n = x.shape[1]
    if n < win:
        if not np.isfinite(x).all():
            raise ValueError("Non-finite audio cannot be measured")
        return np.empty(0)
    out = np.empty((n - win) // hop + 1)
    used = 0
    for values in _window_batches(filtered_blocks(x, k_weighting(sr)), win, hop):
        out[used:used+len(values)] = values
        used += len(values)
    if used != len(out):
        raise RuntimeError("Incomplete loudness windows")
    return out


def _window_batches(filtered, win, hop):
    pending = np.empty(0)
    offset = 0
    for part in filtered:
        power = np.einsum("ij,ij->j", part, part)
        if offset >= len(power):
            offset -= len(power)
            continue
        chunk = np.concatenate((pending, power[offset:]))
        values = _windows(chunk, win, hop)
        if len(values):
            yield values
        next_start = len(values) * hop
        pending = chunk[next_start:].copy()
        offset = max(0, next_start - len(chunk))


def _lufs(z):
    return -0.691 + 10 * np.log10(np.maximum(z, 1e-30))


def lufs_status(x: np.ndarray, loudness: float, sr: int = 48000) -> str:
    """Explain the historic numeric sentinel without inventing a loudness reading."""
    frames = as2d(x).shape[1] if x.size else 0
    return _status(frames, loudness != SILENCE or np.any(x), loudness, sr)


def _status(frames, audible, loudness, sr):
    if not frames:
        return "outside_audio"
    if loudness != SILENCE:
        return "ok"
    if not audible:
        return "silent"
    return "too_short" if frames < round(.4 * sr) else "below_gate"


def integrated_lufs(x: np.ndarray, sr: int = 48000) -> float:
    """ITU-R BS.1770-4 integrated loudness (K-weighting biquads, 400 ms blocks, 75 % overlap, -70 abs / -10 rel gates).
    Returns -99.0 for silence."""
    z = _meter_windows(x, sr, int(round(0.4 * sr)), int(round(0.1 * sr)))
    return _integrated(z)


def _integrated(z):
    z = z[_lufs(z) > -70]
    if not len(z):
        return SILENCE
    rel = _lufs(np.mean(z)) - 10
    z = z[_lufs(z) > rel]
    return float(_lufs(np.mean(z))) if len(z) else SILENCE


def decoded_levels(blocks, sr: int = 48000):
    """Sample peak, frame count and gated loudness from one pass over decoded stereo blocks."""
    peak, frames = 0., 0

    def counted():
        nonlocal peak, frames
        for part in blocks:
            peak = max(peak, float(np.max(np.abs(part), initial=0.)))
            frames += part.shape[1]
            yield part

    win, hop = round(.4 * sr), round(.1 * sr)
    filtered = filter_chunks(counted(), fir_from_iir(k_weighting(sr)))
    batches = list(_window_batches(filtered, win, hop))
    level = _integrated(np.concatenate(batches)) if batches else SILENCE
    status = _status(frames, peak > 0, level, sr)
    return peak, frames, level, status
