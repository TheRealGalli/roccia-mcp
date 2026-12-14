from __future__ import annotations

import numpy as np

from . import BANDS
from .filters import as2d

NFFT, HOP = 8192, 4096


def power_spectrum(x: np.ndarray, sr: int = 48000, nfft: int = NFFT, hop: int = HOP) -> tuple[np.ndarray, np.ndarray]:
    """Averaged (summed) Hann-window power spectrum of the mono sum -> (freqs, power). Signals shorter than one
    window are zero-padded to one window."""
    m = as2d(x).mean(0)
    if len(m) <= nfft:
        m = np.pad(m, (0, nfft + 1 - len(m)))
    w = np.hanning(nfft)
    starts = np.arange(0, len(m) - nfft, hop)
    P = np.zeros(nfft // 2 + 1)
    for i in range(0, len(starts), 256):   # batches keep memory low on long mixes
        fr = np.stack([m[s:s + nfft] for s in starts[i:i + 256]]) * w
        P += (np.abs(np.fft.rfft(fr, axis=1)) ** 2).sum(0)
    return np.fft.rfftfreq(nfft, 1 / sr), P


def band_balance(x: np.ndarray, bands: list[tuple[float, float]] = BANDS, sr: int = 48000) -> list[float]:
    """dB of each band relative to the total (>= 20 Hz) energy of the mono sum; Hann 8192 / hop 4096 averaged power."""
    f, P = power_spectrum(x, sr)
    tot = P[f >= 20].sum() + 1e-30
    return [float(10 * np.log10(P[(f >= a) & (f < b)].sum() / tot + 1e-12)) for a, b in bands]


def spectral_centroid(x: np.ndarray, sr: int = 48000) -> float:
    """Amplitude-weighted mean frequency (Hz) of the averaged spectrum, above 20 Hz."""
    f, P = power_spectrum(x, sr)
    a = np.sqrt(P) * (f >= 20)
    return float((f * a).sum() / (a.sum() + 1e-30))
