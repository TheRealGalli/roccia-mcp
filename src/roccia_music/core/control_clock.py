"""Common time base for written and measured roccia.timing/1 controls."""
from __future__ import annotations

import math

from .errors import RocciaError

FPS = 60
MAX_SAMPLES = 3_000_000


def select_signals(signals, available):
    """Validate a request and keep canonical order for stable exports."""
    if signals is None:
        return tuple(available)
    if not isinstance(signals, (list, tuple)) or not signals or any(
        not isinstance(key, str) or key not in available for key in signals
    ):
        raise RocciaError("Choose one or more signals from " + ", ".join(available),
                          "Omit signals to include all available curves.")
    return tuple(key for key in available if key in signals)


def frame_count(seconds: float, fps: int, count: int) -> int:
    """Left-closed frames covering the track, excluding a single zero guard.

    Timing files round to nanoseconds. A value within half a nanosecond of a
    frame boundary is that boundary, even after binary conversion.
    """
    exact = seconds * fps
    nearest = round(exact)
    size = nearest if nearest and abs(exact - nearest) <= fps * 5.01e-10 else math.ceil(exact)
    if size < 1 or (size + 1) * count > MAX_SAMPLES:
        raise RocciaError("Control budget exceeds 3M values. Select fewer signals or export events only.")
    return size


def pack_curve(values, fps, digits, *, summary_only, compact=False):
    """Format nonnegative samples, excluding the guard, for preview or exchange.

    Rounding is monotonic. The rounded maximum is the maximum of the
    rounded array. Reduce first to avoid millions of Python floats in preview.
    """
    if summary_only:
        return {"fps": fps, "count": len(values) + 1, "peak": float(values.max().round(digits))}
    if compact:
        # Keep packed float64 until the exchange writer converts one block at a time.
        import numpy as np
        points = np.empty(len(values) + 1, dtype=np.float64)
        values.round(digits, out=points[:-1])
        points[-1] = 0.
        return {"fps": fps, "values": points}
    points = values.round(digits).tolist()
    points.append(0.)
    return {"fps": fps, "values": points}
