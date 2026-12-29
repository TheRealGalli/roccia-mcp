from __future__ import annotations

import numpy as np

from . import BANDS
from .filters import as2d

NFFT, HOP = 8192, 4096


def power_spectrum(x: np.ndarray, sr: int = 48000, nfft: int = NFFT, hop: int = HOP) -> tuple[np.ndarray, np.ndarray]:
    """Sum Hann-window powers of the mono fold-down, including both boundaries."""
    return _spectrum(x, sr, nfft, hop, power=True)


def _spectrum(x, sr, nfft, hop, *, power):
    if nfft < 4 or not 1 <= hop < nfft or sr <= 0:
        raise ValueError("Check spectral window, overlap and sample rate")
    channels = as2d(x)
    m = channels[0] if len(channels) == 1 else channels.mean(0)
    if not len(m) or not np.isfinite(m).all():
        raise ValueError("Expected finite, non-empty audio")
    # Include every overlapping window, even if only the first/last sample is in it.
    # Equal power per hop phase prevents a transient from changing level with its position.
    w = np.hanning(nfft + 1)[:-1]
    phase = np.arange(nfft) % hop
    energy = np.bincount(phase, weights=w*w)
    w *= np.sqrt(energy.mean() / energy[phase])
    starts = range(-((nfft - 1) // hop) * hop, len(m), hop)
    spectrum = np.zeros(nfft // 2 + 1)
    for i in range(0, len(starts), 128):
        offsets = starts[i:i+128]
        frames = np.zeros((len(offsets), nfft))
        for row, start in zip(frames, offsets, strict=True):
            left, right = max(0, start), min(len(m), start + nfft)
            row[left-start:right-start] = m[left:right]
        frames *= w
        magnitude = np.abs(np.fft.rfft(frames, axis=1))
        if power:
            np.square(magnitude, out=magnitude)
        spectrum += magnitude.sum(axis=0)
    return np.fft.rfftfreq(nfft, 1 / sr), spectrum


def band_balance(x: np.ndarray, bands: list[tuple[float, float]] = BANDS, sr: int = 48000) -> list[float]:
    """dB of each band relative to the total (>= 20 Hz) energy of the mono sum; Hann 8192 / hop 4096 averaged power."""
    return _balance(*power_spectrum(x, sr), bands)


def _balance(f, P, bands):
    tot = P[f >= 20].sum() + 1e-30
    return [float(10 * np.log10(P[(f >= a) & (f < b)].sum() / tot + 1e-12)) for a, b in bands]


def spectral_centroid(x: np.ndarray, sr: int = 48000) -> float:
    """Amplitude-weighted mean frequency (Hz) of the averaged spectrum, above 20 Hz."""
    # Average magnitudes directly. RMS aggregation exaggerates brief boundary leakage.
    f, magnitude = _spectrum(x, sr, NFFT, HOP, power=False)
    a = magnitude * (f >= 20)
    return float((f * a).sum() / (a.sum() + 1e-30))
