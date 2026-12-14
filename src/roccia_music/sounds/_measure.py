"""Small numpy-only measurements shared by sounds.analyze, the pack builder, user folders and research.
(Package A's `measure` is the authority for mixes; these helpers exist so C works on any sample rate, without
scipy/ffmpeg, and without waiting for A.)"""
from __future__ import annotations

import math

import numpy as np

BANDS = [(20, 45), (45, 70), (70, 110), (110, 200), (200, 500), (500, 2000), (2000, 20000)]

# ITU-R BS.1770 K-weighting at 48 kHz (pre-filter shelf + RLB high-pass)
_K1 = ([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585])
_K2 = ([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621])


def db(x) -> float:
    return float(20 * np.log10(max(float(x), 1e-12)))


def mono(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    return x if x.ndim == 1 else x.mean(axis=0)


def as2(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        return np.stack([x, x])
    return x if x.shape[0] <= 8 else x.T


def _kweight_response(n_fft: int, sr: int) -> np.ndarray:
    f = np.fft.rfftfreq(n_fft, 1 / sr)
    # the 48 kHz coefficients are mapped by frequency (bilinear prewarp ignored: < 0.1 dB at 44.1 kHz)
    w = 2 * np.pi * f / 48000.0
    z = np.exp(-1j * np.minimum(w, np.pi))
    h = np.ones_like(z)
    for b, a in (_K1, _K2):
        h *= (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)
    return h


def kweight(x: np.ndarray, sr: int) -> np.ndarray:
    """K-weight (channels, n) by FFT filtering (padded 1 s to keep the IIR tail out of the wrap-around)."""
    x = as2(x)
    n = x.shape[1]
    n_fft = 1 << int(math.ceil(math.log2(n + sr)))
    h = _kweight_response(n_fft, sr)
    return np.fft.irfft(np.fft.rfft(x, n_fft, axis=1) * h, n_fft, axis=1)[:, :n]


def integrated_lufs(x: np.ndarray, sr: int) -> float:
    """BS.1770-4 integrated loudness (absolute gate -70, relative gate -10). Short sounds (< 400 ms) use one block."""
    y = kweight(x, sr)
    n = y.shape[1]
    blk, hop = int(0.4 * sr), int(0.1 * sr)
    if n < blk:
        z = (y ** 2).mean(axis=1).sum()
        return round(-0.691 + 10 * math.log10(max(z, 1e-20)), 2)
    p = np.cumsum(np.concatenate([np.zeros((y.shape[0], 1)), y ** 2], axis=1), axis=1)
    starts = np.arange(0, n - blk + 1, hop)
    z = ((p[:, starts + blk] - p[:, starts]) / blk).sum(axis=0)
    lk = -0.691 + 10 * np.log10(np.maximum(z, 1e-20))
    g = z[lk > -70]
    if not len(g):
        return -70.0
    rel = -0.691 + 10 * math.log10(g.mean()) - 10
    g2 = z[(lk > -70) & (lk > rel)]
    return round(-0.691 + 10 * math.log10(max(g2.mean() if len(g2) else g.mean(), 1e-20)), 2)


def band_balance(m: np.ndarray, sr: int, bands=BANDS) -> list[float]:
    """dB of each band relative to the total energy (mono)."""
    if len(m) < 64:
        return [None] * len(bands)
    S = np.abs(np.fft.rfft(m * np.hanning(len(m)))) ** 2
    f = np.fft.rfftfreq(len(m), 1 / sr)
    tot = S[(f >= 20)].sum() + 1e-20
    return [round(float(10 * np.log10(S[(f >= lo) & (f < hi)].sum() / tot + 1e-12)), 1) for lo, hi in bands]


def centroid(m: np.ndarray, sr: int) -> float:
    if len(m) < 64:
        return 0.0
    S = np.abs(np.fft.rfft(m * np.hanning(len(m)))) ** 2
    f = np.fft.rfftfreq(len(m), 1 / sr)
    return float((S * f).sum() / (S.sum() + 1e-20))


def width_db(x: np.ndarray) -> float | None:
    """Side/mid energy in dB (-inf for mono material is reported as None)."""
    x = as2(x)
    if x.shape[0] < 2:
        return None
    mid = (x[0] + x[1]) / 2
    side = (x[0] - x[1]) / 2
    e_s, e_m = float((side ** 2).sum()), float((mid ** 2).sum())
    if e_s < 1e-12 * max(e_m, 1e-12):
        return None
    return round(10 * math.log10(e_s / max(e_m, 1e-20)), 1)


def envelope_db(m: np.ndarray, sr: int, hop_ms: float = 1.0, smooth_ms: float = 20.0) -> tuple[np.ndarray, float]:
    """Power envelope in dB re its max (centred moving average), and the hop in seconds."""
    h = max(1, int(hop_ms * sr / 1000))
    n = len(m) // h
    if n == 0:
        return np.array([0.0]), h / sr
    p = (m[: n * h].reshape(n, h) ** 2).mean(axis=1)
    k = max(1, int(round(smooth_ms / hop_ms)))
    if k > 1 and n > k:
        p = np.convolve(p, np.ones(k) / k, mode="same")
    e = 10 * np.log10(np.maximum(p, 1e-20))
    return e - e.max(), h / sr


def envelope_times(m: np.ndarray, sr: int) -> dict:
    """attack_ms (10 -> 90 % of peak amplitude on a 1 ms RMS envelope), peak_ms, t20_ms / t40_ms / t60_ms (time from
    the peak until the smoothed envelope first falls below -20/-40/-60 dB re peak; None if it never does)."""
    raw, hop = envelope_db(m, sr, 1.0, 1.0)
    amp = 10 ** (raw / 20)
    ip = int(np.argmax(amp))
    a10 = int(np.argmax(amp > 0.1)); a90 = int(np.argmax(amp > 0.9))
    sm, _ = envelope_db(m, sr, 1.0, 20.0)
    ips = int(np.argmax(sm))
    out = {"attack_ms": round(max(0, a90 - a10) * hop * 1000, 2), "peak_ms": round(ip * hop * 1000, 1)}
    for th in (20, 40, 60):
        idx = np.where(sm[ips:] < -th)[0]
        out[f"t{th}_ms"] = round(float(idx[0] * hop * 1000), 1) if len(idx) else None
    return out


def _yin_frame(x: np.ndarray, tau_min: int, tau_max: int) -> tuple[float | None, float]:
    """YIN on one frame: (period in samples, aperiodicity 0..1)."""
    w = len(x) - tau_max
    if w < tau_max:
        return None, 1.0
    # difference function via FFT autocorrelation
    xx = np.concatenate([[0.0], np.cumsum(x * x)])
    n_fft = 1 << int(math.ceil(math.log2(len(x) + w)))
    X = np.fft.rfft(x, n_fft)
    Y = np.fft.rfft(x[:w][::-1], n_fft)
    cc = np.fft.irfft(X * Y, n_fft)[w - 1: w - 1 + tau_max + 1]
    taus = np.arange(tau_max + 1)
    e0 = xx[w] - xx[0]
    et = xx[taus + w] - xx[taus]
    d = e0 + et - 2 * cc
    d[0] = 0
    cm = np.ones_like(d)
    cs = np.cumsum(d[1:])
    cm[1:] = d[1:] * np.arange(1, tau_max + 1) / np.maximum(cs, 1e-20)
    th = 0.15
    cand = np.where(cm[tau_min:] < th)[0]
    if len(cand):
        t = tau_min + int(cand[0])
        while t + 1 <= tau_max and cm[t + 1] < cm[t]:
            t += 1
    else:
        t = tau_min + int(np.argmin(cm[tau_min:]))
    ap = float(cm[t])
    if 1 <= t < tau_max:
        a, b, c = cm[t - 1], cm[t], cm[t + 1]
        den = a - 2 * b + c
        t = t + (0.5 * (a - c) / den if abs(den) > 1e-12 else 0.0)
    return float(t), ap


def pitch_track(m: np.ndarray, sr: int, fmin: float = 30.0, fmax: float = 2000.0, t0: float = 0.0, t1: float | None = None,
                hop_s: float = 0.01) -> list[tuple[float, float | None, float]]:
    """[(t_s, f0_hz or None, aperiodicity)] with YIN frames long enough for fmin."""
    tau_min = max(2, int(sr / fmax))
    tau_max = int(sr / fmin) + 2
    frame = 2 * tau_max + 64
    hop = max(1, int(hop_s * sr))
    end = len(m) if t1 is None else min(len(m), int(t1 * sr))
    out = []
    peak = np.abs(m).max() + 1e-12
    for i in range(int(t0 * sr), end - frame, hop):
        x = m[i:i + frame]
        if np.sqrt((x ** 2).mean()) < peak * 1e-3:
            out.append((i / sr, None, 1.0)); continue
        x = x - x.mean()
        p, ap = _yin_frame(x, tau_min, tau_max)
        out.append((i / sr, (sr / p if p and ap < 0.35 else None), ap))
    return out


def detect_pitch(m: np.ndarray, sr: int, fmin: float = 30.0, fmax: float = 2000.0, max_s: float = 1.5) -> dict:
    """Settled pitch of a sound: {"hz", "midi", "confidence", "start_hz"} (None values if unpitched).
    Uses the voiced frames after the attack peak; the root is the median of the later half (kicks glide down)."""
    m = np.asarray(m, dtype=np.float64)
    ip = int(np.argmax(np.abs(m[: int(min(len(m), 0.5 * sr))]))) if len(m) else 0
    start = ip / sr + 0.01
    tr = pitch_track(m, sr, fmin, fmax, t0=start, t1=start + max_s, hop_s=0.01)
    voiced = [(t, f, a) for t, f, a in tr if f]
    if len(voiced) < 3 or len(voiced) < 0.3 * max(1, len(tr)):
        return {"hz": None, "midi": None, "confidence": 0.0, "start_hz": None}
    late = voiced[len(voiced) // 2:]
    hz = float(np.median([f for _, f, _ in late]))
    conf = float(max(0.0, 1.0 - np.median([a for _, _, a in voiced]) / 0.35))
    midi = 69 + 12 * math.log2(hz / 440.0)
    return {"hz": round(hz, 3), "midi": round(midi, 2), "confidence": round(conf, 2), "start_hz": round(voiced[0][1], 1)}


def stft_mag(m: np.ndarray, n_fft: int, hop: int, dtype=np.float32) -> np.ndarray:
    """|STFT| (frames, bins), computed in chunks to keep memory low."""
    if len(m) < n_fft:
        m = np.pad(m, (0, n_fft - len(m)))
    n = 1 + (len(m) - n_fft) // hop
    win = np.hanning(n_fft).astype(np.float64)
    out = np.empty((n, n_fft // 2 + 1), dtype=dtype)
    step = 2048
    for a in range(0, n, step):
        b = min(n, a + step)
        idx = np.arange(a, b)[:, None] * hop + np.arange(n_fft)[None, :]
        out[a:b] = np.abs(np.fft.rfft(m[idx] * win, axis=1)).astype(dtype)
    return out


KEY_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]


def midi_name(midi: float | None) -> str | None:
    if midi is None:
        return None
    n = int(round(midi))
    return f"{KEY_NAMES[n % 12]}{n // 12 - 1}"
