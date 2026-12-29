from __future__ import annotations

import numpy as np

from . import BANDS
from .filters import as2d, filtered_blocks, first_order


def _lr(x: np.ndarray) -> np.ndarray:
    x = as2d(x)
    return np.vstack([x, x]) if x.shape[0] == 1 else x[:2]


def correlation(x: np.ndarray) -> float:
    """Pearson L/R correlation (should be > 0). 1.0 for identical or silent channels."""
    x = _lr(x)
    if not x.size:
        raise ValueError("Expected non-empty audio")
    center = x.mean(axis=1, keepdims=True)
    cov = np.zeros((2, 2))
    for start in range(0, x.shape[1], 65536):
        delta = x[:, start:start+65536] - center
        cov += delta @ delta.T
    d = np.sqrt(cov[0, 0] * cov[1, 1])
    if d < 1e-20:
        return 1.0
    return float(np.clip(cov[0, 1] / d, -1., 1.))


def side_below_db(x: np.ndarray, hz: float = 150, sr: int = 48000) -> float:
    """Side/mid energy ratio in dB below `hz` (should be very low: lows in mono). Two first-order low-passes,
    as in the original measurement scripts."""
    lp = first_order("lp", hz, sr)
    x = _lr(x)
    if not x.size:
        raise ValueError("Expected non-empty audio")
    side = mid = 0.
    for left, right in filtered_blocks(x, [lp, lp]):
        side += float(np.sum((left - right) ** 2))
        mid += float(np.sum((left + right) ** 2))
    return float(10 * np.log10(side / (mid + x.shape[1] * 1e-12) + 1e-12))


def width_by_band(x: np.ndarray, sr: int = 48000) -> dict[str, float]:
    """Side/mid energy ratio in dB per band (same BANDS), keys like "20-45"."""
    from .spectrum import power_spectrum
    x = _lr(x)
    f, Pm = power_spectrum((x[0] + x[1]) / 2, sr)
    _, Ps = power_spectrum((x[0] - x[1]) / 2, sr)
    out = {}
    for a, b in BANDS:
        sel = (f >= a) & (f < b)
        out[f"{a}-{b}"] = round(float(10 * np.log10((Ps[sel].sum() + 1e-20) / (Pm[sel].sum() + 1e-20))), 1)
    return out
