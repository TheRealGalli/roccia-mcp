"""DSP helpers private to work package B (instruments, synth, fx, drums). Pure numpy + pedalboard built-ins.

Kept here rather than in core (frozen); if another package needs one of these, ask the architect to promote it.
"""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR, to_stereo


def ns(seconds: float) -> int:
    return int(round(seconds * SR))


def st2(x) -> np.ndarray:
    """Anything -> float64 (2, n)."""
    return to_stereo(np.asarray(x, dtype=np.float64))


def pb(x: np.ndarray, *effects) -> np.ndarray:
    """Run pedalboard built-ins in series on (2, n) audio."""
    from pedalboard import Pedalboard
    return Pedalboard(list(effects))(np.ascontiguousarray(st2(x), dtype=np.float32), SR).astype(np.float64)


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
    x = st2(x).astype(np.float32)
    n = x.shape[1]
    fc = np.clip(envelope(cutoff_hz, n), 20.0, 20000.0)
    rs = np.clip(envelope(resonance, n), 0.0, 0.95)
    name = {"lp": "LPF", "hp": "HPF", "bp": "BPF"}[mode] + ("24" if slope >= 24 else "12")
    f = LadderFilter(mode=getattr(LadderFilter.Mode, name), cutoff_hz=float(fc[0]), resonance=float(rs[0]), drive=drive)
    out = np.zeros_like(x)
    for i in range(0, n, block):
        j = min(n, i + block)
        f.cutoff_hz = float(fc[i])
        f.resonance = float(rs[i])
        out[:, i:j] = f.process(x[:, i:j], SR, reset=(i == 0))
    return out.astype(np.float64)


def varispeed(x: np.ndarray, rate: np.ndarray, loop: tuple[int, int] | None = None, start: float = 0.0) -> np.ndarray:
    """Read x at a variable speed (rate per output sample), like tape or a sampler. loop=(a, b) re-reads that span."""
    pos = start + np.concatenate([[0.0], np.cumsum(rate[:-1])])
    if loop:
        a, b = loop
        pos = np.where(pos < b, pos, a + np.mod(pos - a, max(1, b - a)))
    ok = pos < x.shape[1] - 1
    pos = np.clip(pos, 0, x.shape[1] - 2)
    i0 = np.floor(pos).astype(int)
    fr = pos - i0
    return (x[:, i0] * (1 - fr) + x[:, i0 + 1] * fr) * ok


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
def _biquad_response(b, a, w):
    z = np.exp(-1j * w)
    return (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)


_KB1 = (1.53512485958697, -2.69169618940638, 1.19839281085285)
_KA1 = (1.0, -1.69065929318241, 0.73248077421585)
_KB2 = (1.0, -2.0, 1.0)
_KA2 = (1.0, -1.99004745483398, 0.99007225036621)


def k_weight(x: np.ndarray) -> np.ndarray:
    """K-weighting (BS.1770 pre-filter + RLB high-pass, 48 kHz coefficients) applied in the frequency domain."""
    x = np.atleast_2d(x)
    n = x.shape[1]
    pad = SR  # IIR tails die well within 1 s
    N = 1 << (n + pad - 1).bit_length()
    w = 2 * np.pi * np.fft.rfftfreq(N)
    H = _biquad_response(_KB1, _KA1, w) * _biquad_response(_KB2, _KA2, w)
    return np.fft.irfft(np.fft.rfft(x, N) * H, N)[:, :n]


def lufs(x: np.ndarray) -> float:
    """Integrated loudness (LUFS), 400 ms blocks, 75 % overlap, -70 absolute / -10 relative gates. -99 if silent."""
    x = st2(x)
    k = k_weight(x)
    blk, hop = ns(0.4), ns(0.1)
    if k.shape[1] < blk:
        k = np.concatenate([k, np.zeros((2, blk - k.shape[1]))], 1)
    c = np.cumsum(np.concatenate([np.zeros((2, 1)), k ** 2], 1), axis=1)
    starts = np.arange(0, k.shape[1] - blk + 1, hop)
    ms = ((c[:, starts + blk] - c[:, starts]) / blk).sum(0)
    lv = -0.691 + 10 * np.log10(ms + 1e-20)
    ms = ms[lv > -70]
    if not len(ms):
        return -99.0
    rel = -0.691 + 10 * np.log10(ms.mean()) - 10
    ms = ms[-0.691 + 10 * np.log10(ms + 1e-20) > rel]
    return float(-0.691 + 10 * np.log10(ms.mean()))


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
