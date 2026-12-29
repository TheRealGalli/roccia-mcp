"""Loudness in pure numpy (no ffmpeg needed). Must agree with ffmpeg ebur128 within 0.3 LU / 0.3 dB on the test set."""
from __future__ import annotations

import numpy as np

from ..core.levels import (
    SILENCE,
    _integrated,
    _k_power,
    _lufs,
    _meter_windows,
    _status,
    _window_batches,
    _windows,
    as2d,
    decoded_levels,
    integrated_lufs,
    lufs_status,
)

__all__ = [
    "SILENCE",
    "_integrated",
    "_k_power",
    "_lufs",
    "_meter_windows",
    "_status",
    "_window_batches",
    "_windows",
    "as2d",
    "decoded_levels",
    "integrated_lufs",
    "lufs_status",
    "short_term_lufs",
    "true_peak_db",
    "per_bar_db",
]


def true_peak_db(x: np.ndarray, sr: int = 48000) -> float:
    """True peak (dBTP) with 4x oversampling (soxr, streamed in chunks to keep memory low)."""
    import soxr
    x = as2d(x)
    if not x.size:
        return SILENCE
    peak = 0.
    rs = soxr.ResampleStream(sr, 4 * sr, x.shape[0], dtype="float64", quality="HQ")
    step = 1 << 16
    for i in range(0, x.shape[1], step):
        block = x[:, i:i + step]
        if not np.isfinite(block).all():
            raise ValueError("Non-finite audio cannot be measured")
        peak = max(peak, float(np.max(np.abs(block))))
        y = rs.resample_chunk(np.ascontiguousarray(block.T), last=i + step >= x.shape[1])
        if y.size:
            peak = max(peak, float(np.max(np.abs(y))))
    return float(20 * np.log10(peak)) if peak > 0 else SILENCE


def short_term_lufs(x: np.ndarray, sr: int = 48000, hop_s: float = 0.1) -> np.ndarray:
    """3 s window short-term loudness curve."""
    return _lufs(_meter_windows(x, sr, int(3 * sr), max(1, int(round(hop_s * sr)))))


def per_bar_db(x: np.ndarray, bpm: float, sr: int = 48000, start_bar: int = 0, end_bar: int | None = None,
               speed_factor: float = 1.0) -> list[float]:
    """RMS dB of each bar (10*log10(mean(x^2))), the "volume per bar" used to check that intros grow.
    end_bar is inclusive (as in the original scripts); bars past the end of the audio are skipped.
    speed_factor < 1 for slowed renders (bars last 1/factor longer)."""
    x = as2d(x)
    bar = 240.0 / bpm / speed_factor
    last_full = int(x.shape[1] / sr / bar + 1e-9)
    last = last_full if end_bar is None else min(int(end_bar), last_full)
    out = []
    for b in range(int(start_bar), last + 1):
        s = x[:, int(b * bar * sr):int((b + 1) * bar * sr)]
        if s.size:
            out.append(round(float(10 * np.log10(np.mean(s ** 2) + 1e-12)), 1))
    return out
