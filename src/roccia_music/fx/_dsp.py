"""DSP helpers private to work package B (instruments, synth, fx, drums). Pure numpy + pedalboard built-ins.

Kept here rather than in core (frozen); if another package needs one of these, ask the architect to promote it.
"""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR, to_stereo
from ..core.dsp import _pb
from ..core.errors import RocciaError


def ns(seconds: float) -> int:
    return int(round(seconds * SR))


def st2(x) -> np.ndarray:
    """Anything -> float64 (2, n)."""
    return to_stereo(np.asarray(x, dtype=np.float64))


def pb(x: np.ndarray, *effects) -> np.ndarray:
    """Run pedalboard built-ins in series on (2, n) audio."""
    from pedalboard import Pedalboard
    return _pb(Pedalboard(list(effects)), st2(x))


def hp(x: np.ndarray, hz: float) -> np.ndarray:
    from pedalboard import HighpassFilter
    return pb(x, HighpassFilter(float(hz)))


def lp(x: np.ndarray, hz: float) -> np.ndarray:
    from pedalboard import LowpassFilter
    return pb(x, LowpassFilter(float(hz)))


def fade(x: np.ndarray, fade_in_s: float = 0.0, fade_out_s: float = 0.0, curve: float = 1.0) -> np.ndarray:
    y = np.array(x, dtype=np.float64, copy=True)
    n = y.shape[-1]
    a, b = min(n, ns(fade_in_s)), min(n, ns(fade_out_s))
    if a:
        y[..., :a] *= np.linspace(0, 1, a) ** curve
    if b:
        y[..., n - b:] *= np.linspace(1, 0, b) ** curve
    return y


def fit(x: np.ndarray, n: int) -> np.ndarray:
    """Cut or zero-pad (2, m) to exactly n samples."""
    if x.shape[1] >= n:
        return x[:, :n].copy()
    return np.concatenate([x, np.zeros((x.shape[0], n - x.shape[1]))], 1)


def place(buf: np.ndarray, x: np.ndarray, at: int, gain: float = 1.0) -> np.ndarray:
    """Add x into buf starting at sample `at` (clipped at both ends). In place; returns buf."""
    if at >= buf.shape[1] or at + x.shape[1] <= 0:
        return buf
    if at < 0:
        x, at = x[:, -at:], 0
    m = min(x.shape[1], buf.shape[1] - at)
    buf[:, at:at + m] += gain * x[:, :m]
    return buf


def normalize_peak(x: np.ndarray, peak_db: float = -1.0) -> np.ndarray:
    p = float(np.max(np.abs(x))) if x.size else 0.0
    return x * (10 ** (peak_db / 20) / p) if p > 0 else x


def envelope(value, n: int) -> np.ndarray:
    """Number | array | list | {"from": a, "to": b, "curve": c} -> (n,) float envelope (stretched if shorter)."""
    if isinstance(value, dict):
        u = np.linspace(0, 1, n) ** float(value.get("curve", 1.0))
        return float(value.get("from", 0.0)) + (float(value.get("to", 1.0)) - float(value.get("from", 0.0))) * u
    if np.isscalar(value):
        return np.full(n, float(value))
    q = np.asarray(value, dtype=np.float64).ravel()
    if len(q) == n:
        return q
    if len(q) == 1:
        return np.full(n, q[0])
    return np.interp(np.linspace(0, len(q) - 1, n), np.arange(len(q)), q)


def exp_curve(n: int, f0: float, f1: float, shape: float = 1.0) -> np.ndarray:
    u = np.linspace(0, 1, n) ** shape
    return f0 * (f1 / f0) ** u


def moving_filter(x: np.ndarray, cutoff_hz, mode: str = "lp", resonance=0.0, slope: int = 24, block: int = 128,
                  drive: float = 1.0) -> np.ndarray:
    """Ladder filter (pedalboard.LadderFilter) whose cutoff/resonance move over time. The cutoff is updated every
    `block` samples without resetting the filter state, so there are no clicks. mode: lp | hp | bp."""
    from pedalboard import LadderFilter
    if isinstance(block, bool) or not isinstance(block, (int, np.integer)) or block < 1:
        raise RocciaError("filter block must be a positive number of samples")
    out = st2(x)  # private float64 copy, reused for output
    n = out.shape[1]
    if not n:
        return out
    block = min(int(block), n)

    def controls(value, lo, hi):
        # Only the first value in each block is sent to the filter.
        if np.isscalar(value):
            v = np.full((n + block - 1) // block, float(value))
        else:
            v = envelope(value, n)[::block]
        if not np.isfinite(v).all():
            raise RocciaError("filter controls must be finite")
        return np.clip(v, lo, hi)

    fc, rs = controls(cutoff_hz, 20., 20000.), controls(resonance, 0., .95)
    name = {"lp": "LPF", "hp": "HPF", "bp": "BPF"}[mode] + ("24" if slope >= 24 else "12")
    f = LadderFilter(mode=getattr(LadderFilter.Mode, name), cutoff_hz=float(fc[0]), resonance=float(rs[0]), drive=drive)
    if block < 3:
        # Teach Pedalboard the layout once, then reset on the first actual block.
        # Padding individual blocks would feed extra samples through the filter.
        f.process(np.zeros((2, 3), dtype=np.float32), SR)
    for k, i in enumerate(range(0, n, block)):
        j = min(n, i + block)
        f.cutoff_hz = float(fc[k])
        f.resonance = float(rs[k])
        frames = np.ascontiguousarray(out[:, i:j], dtype=np.float32)
        out[:, i:j] = f.process(frames, SR, reset=(i == 0))
    return out


def varispeed(x: np.ndarray, rate: np.ndarray, loop: tuple[int, int] | None = None, start: float = 0.0) -> np.ndarray:
    """Linear sampler. Read before advancing by rate[i]. A forward loop repeats [a, b) after the intro.
    Without a loop, interpolate against silence on either side of the source.
    """
    rate = np.asarray(rate)
    if (rate.ndim != 1 or rate.dtype.kind not in "iuf" or isinstance(start, bool)
            or not isinstance(start, (int, float, np.integer, np.floating)) or not -(2**53) < start < 2**53):
        raise RocciaError("varispeed expects a start within the sample clock and a vector of playback rates")
    size = x.shape[1]
    if loop is not None:
        if (not isinstance(loop, (tuple, list)) or len(loop) != 2
                or not all(isinstance(v, (int, np.integer)) and not isinstance(v, bool) for v in loop)
                or not 0 <= loop[0] < loop[1] <= size):
            raise RocciaError("varispeed loop must satisfy 0 <= start < end <= sample length")
        a, b = map(int, loop)
    if not size:
        return np.zeros((x.shape[0], rate.size))
    out = np.empty((x.shape[0], rate.size))
    block = 65536
    phase = 0.
    for i in range(0, rate.size, block):
        j = min(i + block, rate.size)
        # Carry the previous sum as the first summand so block boundaries never reset phase.
        steps = np.empty(j - i + 1)
        steps[0] = phase
        steps[1:] = rate[i:j]
        with np.errstate(over="ignore", invalid="ignore"):
            np.cumsum(steps, out=steps)
            phase = steps[-1]
            pos = steps[:-1] + start
        if not math.isfinite(phase) or not np.isfinite(pos).all():
            raise RocciaError("varispeed playback positions must be finite")
        if loop is not None:
            wrap = pos >= b
            pos[wrap] = a + np.remainder(pos[wrap] - a, b - a)
        np.clip(pos, -1, size, out=pos)
        left = np.floor(pos).astype(np.intp)
        frac = pos - left
        right = left + 1
        if loop is not None:
            right[right == b] = a  # the neighbour of b-1 is a, never the material after the loop
        # Silence outside the sample. Preserve the final frame, even for one-frame sources.
        weights = (1 - frac) * ((left >= 0) & (left < size))
        frac[right >= size] = 0.
        np.clip(left, 0, size - 1, out=left)
        np.minimum(right, size - 1, out=right)
        for channel in range(x.shape[0]):
            out[channel, i:j] = x[channel, left] * weights + x[channel, right] * frac
    return out


def fft_convolve(x: np.ndarray, h: np.ndarray, block: int = 1 << 17) -> np.ndarray:
    """Linear convolution of (C, n) with (C, m) (or (m,)) by overlap-add FFT. Output (C, n + m - 1).
    Memory stays bounded for long inputs (whole mixes)."""
    x = np.atleast_2d(x)
    h = np.atleast_2d(h)
    if h.shape[0] == 1 and x.shape[0] > 1:
        h = np.repeat(h, x.shape[0], 0)
    n, m = x.shape[1], h.shape[1]
    if n == 0 or m == 0:
        return np.zeros((x.shape[0], max(0, n + m - 1)))
    if n <= block:
        N = 1 << (n + m - 1).bit_length()
        return np.fft.irfft(np.fft.rfft(x, N) * np.fft.rfft(h, N), N)[:, :n + m - 1]
    N = 1 << (block + m - 1).bit_length()
    H = np.fft.rfft(h, N)
    out = np.zeros((x.shape[0], n + m - 1))
    for i in range(0, n, block):
        seg = x[:, i:i + block]
        y = np.fft.irfft(np.fft.rfft(seg, N) * H, N)[:, :seg.shape[1] + m - 1]
        out[:, i:i + y.shape[1]] += y
    return out


def bitcrush(x: np.ndarray, bits: float = 8, decimate: int = 4) -> np.ndarray:
    from pedalboard import Bitcrush
    y = pb(x, Bitcrush(bit_depth=float(bits)))
    if decimate > 1:   # sample & hold: lower sample rate (radio aliasing)
        idx = (np.arange(y.shape[1]) // decimate) * decimate
        y = y[:, idx]
    return y


def sat(x: np.ndarray, drive: float = 2.0) -> np.ndarray:
    """tanh saturation normalised so that full scale stays full scale."""
    return np.tanh(drive * x) / math.tanh(drive)


# ------------------------------------------------------------------ loudness (BS.1770, no scipy)
def k_weight(x: np.ndarray) -> np.ndarray:
    """Apply the same causal K-weighting as the file meter at the engine rate."""
    from ..core.levels import filt, k_weighting
    return filt(x, k_weighting(SR))


def lufs(x: np.ndarray) -> float:
    """Internal gain estimate. For short one-shots, pad power *after* filtering as before."""
    from ..core.levels import _integrated, integrated_lufs
    x = np.asarray(x)
    if x.ndim != 2 or x.shape[0] != 2:
        x = st2(x)
    win = ns(.4)
    if x.shape[1] >= win:
        return integrated_lufs(x, SR)
    k = k_weight(x)
    return _integrated(np.array([np.sum(k * k) / win]))


def normalize_loudness(x: np.ndarray, target_lufs: float = -16.0, peak_db: float = -1.0, max_limit_db: float = 4.0) -> np.ndarray:
    """Original rule: bring to ~target LUFS; if the peak goes over `peak_db`, limit at most `max_limit_db` and turn the
    rest down (so a bass may end below the target rather than being squashed)."""
    from pedalboard import Limiter
    L = lufs(x)
    if L <= -98:
        return x
    y = x * 10 ** ((target_lufs - L) / 20)
    lim = 10 ** (peak_db / 20)
    pk = float(np.max(np.abs(y))) + 1e-12
    if pk > lim:
        over = 20 * np.log10(pk / lim)
        if over > max_limit_db:
            y = y * 10 ** (-(over - max_limit_db) / 20)
        y = pb(y, Limiter(threshold_db=peak_db - 0.3, release_ms=120))
        pk = float(np.max(np.abs(y))) + 1e-12
        if pk > lim:
            y = y * (lim / pk)
        # Some limiter builds add makeup even for a single transient. Trim
        # only an overshoot. Quiet, high-crest sounds retain their headroom.
        measured = lufs(y)
        if measured > target_lufs:
            y = y * 10 ** ((target_lufs - measured) / 20)
    return y


def side_mid_db(x: np.ndarray) -> float:
    """Side/mid energy ratio in dB (width measure)."""
    m = (x[0] + x[1]) / 2
    s = (x[0] - x[1]) / 2
    return 10 * np.log10((np.mean(s ** 2) + 1e-20) / (np.mean(m ** 2) + 1e-20))


def onset(x: np.ndarray, threshold_db: float = -40.0, pre_ms: float = 0.5) -> int:
    """Index of the attack: first sample above threshold (relative to peak), minus pre_ms."""
    a = np.abs(x).max(0)
    if not a.size or a.max() <= 0:
        return 0
    i = int(np.argmax(a > a.max() * 10 ** (threshold_db / 20)))
    return max(0, i - int(pre_ms * SR / 1000))


def trim_tail(x: np.ndarray, below_db: float = -60.0, fade_s: float = 0.005, hop: int = 480) -> np.ndarray:
    """Cut where the (peak-held, per `hop`) envelope stays below `below_db` relative to the peak; short fade."""
    a = np.abs(x).max(0)
    if not a.size or a.max() <= 0:
        return x
    nb = (len(a) + hop - 1) // hop
    env = np.pad(a, (0, nb * hop - len(a))).reshape(nb, hop).max(1)
    ok = np.where(env > a.max() * 10 ** (below_db / 20))[0]
    end = min(x.shape[1], (int(ok[-1]) + 1) * hop) if len(ok) else x.shape[1]
    y = x[:, :end].copy()
    f = min(ns(fade_s), y.shape[1])
    if f:
        y[:, -f:] *= np.linspace(1, 0, f)
    return y
