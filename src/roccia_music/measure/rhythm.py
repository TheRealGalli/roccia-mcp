from __future__ import annotations

import numpy as np

from .filters import as2d, filt, first_order


def bounce(x: np.ndarray, bpm: float, lo_hz: float = 30, hi_hz: float = 110, sr: int = 48000) -> float:
    """Median over beats of (max - min) of the lo..hi band RMS envelope in dB (10 ms windows). Port of rimbalzo():
    mono sum, two first-order high-passes at lo_hz and two first-order low-passes at hi_hz.
    For slowed audio pass the slowed tempo (bpm * factor). Returns 0.0 if shorter than one beat."""
    m = as2d(x).mean(0)
    hp, lp = first_order("hp", lo_hz, sr), first_order("lp", hi_hz, sr)
    y = filt(m, [hp, hp, lp, lp])[0]
    w = int(0.01 * sr)
    n = len(y) // w
    if n == 0:
        return 0.0
    e = 20 * np.log10(np.sqrt((y[:n * w].reshape(n, w) ** 2).mean(1)) + 1e-9)
    per = 60.0 / bpm / 0.01
    v = []
    k = 0
    while (k + 1) * per <= n:
        seg = e[int(k * per):int((k + 1) * per)]
        v.append(seg.max() - seg.min())
        k += 1
    return float(np.median(v)) if v else 0.0


def tail_after_end(x: np.ndarray, end_s: float, threshold_db: float = -50, sr: int = 48000) -> float | None:
    """Seconds of audio above threshold after `end_s` (hard endings should be < ~1.5 s). Negative if the audio
    stops before end_s; None for silence."""
    # A stereo tail can disappear in a mono sum. Check either channel and
    # search backwards to avoid a full list of active sample positions.
    x = as2d(x)
    threshold = 10 ** (threshold_db / 20)
    block = 1 << 16
    for end in range(x.shape[1], 0, -block):
        part = x[:, max(0, end-block):end]
        active = np.any(np.abs(part) > threshold, axis=0)
        if active.any():
            return float((end - 1 - int(np.argmax(active[::-1]))) / sr - end_s)
    return None
