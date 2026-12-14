"""Spaces. IRs come from (1) our synthetic IR generator (CC0, always available), (2) CC0/CC BY IRs in the sound
pack (category "ir"), (3) user-registered IRs or any audio file path. Voxengo IRs are NOT shipped
(docs/NOT-INCLUDED.md).

Synthetic IRs: early reflections (rooms, chambers, halls, church) + a diffuse stereo tail whose decay depends on
frequency (lows ring longer, highs die first, like air and walls do), with a build-up time so the tail blooms after
the reflections instead of starting as a flat noise burst. Plates have no discrete reflections and an instant, bright,
dense onset. Everything is deterministic (fixed seeds) and normalised to unit energy, so levels are comparable.
"""
from __future__ import annotations

import os
from functools import lru_cache

import numpy as np

from ..core.audio import SR, load
from ..core.errors import MissingSound
from . import _dsp

SYNTH_IRS = ["plate-short", "plate-medium", "plate-long", "hall-large", "hall-huge", "room-small", "room-medium",
             "chamber", "bottle-hall", "church", "gated-80s"]

# rt60 (s), pre-delay (ms), darkness (Hz above which the decay is faster), early reflections (count, first s, last s),
# build-up time (s), low/high RT ratios, stereo width
PRESETS: dict[str, dict] = {
    "plate-short":  dict(rt60=0.9, pre=0.0, dark=9000, er=None, build=0.002, lo=0.95, hi=0.6, width=1.0),
    "plate-medium": dict(rt60=1.6, pre=0.0, dark=8000, er=None, build=0.003, lo=1.0, hi=0.55, width=1.0),
    "plate-long":   dict(rt60=2.8, pre=0.0, dark=7000, er=None, build=0.004, lo=1.05, hi=0.5, width=1.0),
    "room-small":   dict(rt60=0.45, pre=1.5, dark=7000, er=(14, 0.002, 0.03), build=0.006, lo=1.05, hi=0.55, width=0.8),
    "room-medium":  dict(rt60=0.85, pre=3.0, dark=6500, er=(18, 0.004, 0.055), build=0.012, lo=1.1, hi=0.5, width=0.9),
    "chamber":      dict(rt60=1.3, pre=4.0, dark=6500, er=(24, 0.003, 0.045), build=0.010, lo=1.1, hi=0.55, width=0.95),
    "hall-large":   dict(rt60=2.6, pre=12.0, dark=5500, er=(24, 0.008, 0.09), build=0.035, lo=1.2, hi=0.45, width=1.0),
    "hall-huge":    dict(rt60=5.0, pre=20.0, dark=4500, er=(26, 0.012, 0.14), build=0.07, lo=1.25, hi=0.4, width=1.0),
    "bottle-hall":  dict(rt60=3.6, pre=15.0, dark=3800, er=(22, 0.010, 0.11), build=0.05, lo=1.25, hi=0.45, width=1.0),
    "church":       dict(rt60=4.6, pre=18.0, dark=4000, er=(12, 0.018, 0.16), build=0.09, lo=1.3, hi=0.4, width=1.0),
    "gated-80s":    dict(rt60=2.0, pre=4.0, dark=7500, er=None, build=0.003, lo=1.0, hi=0.6, width=1.0,
                         gate=(0.25, 0.07)),
}


def _bands_decay(noise: np.ndarray, t: np.ndarray, rt_lo: float, rt_mid: float, rt_hi: float, dark: float) -> np.ndarray:
    """Split noise in low (< 250 Hz) / mid / high (> dark) with smooth FFT crossovers; each band decays at its own rate."""
    n = noise.shape[1]
    N = 1 << (n - 1).bit_length()
    F = np.fft.rfft(noise, N)
    f = np.fft.rfftfreq(N, 1 / SR)

    def smooth_step(f0):  # 0 below f0/1.4, 1 above f0*1.4, raised cosine in log frequency
        u = np.clip((np.log2(np.maximum(f, 1)) - np.log2(f0 / 1.4)) / (2 * np.log2(1.4)), 0, 1)
        return 0.5 - 0.5 * np.cos(np.pi * u)

    s_lo, s_hi = smooth_step(250.0), smooth_step(dark)
    out = np.zeros_like(noise)
    for mask, rt in ((1 - s_lo, rt_lo), (s_lo * (1 - s_hi), rt_mid), (s_hi, rt_hi)):
        band = np.fft.irfft(F * mask, N)[:, :n]
        out += band * 10 ** (-3 * t / max(rt, 0.02))
    return out


@lru_cache(maxsize=48)
def _synthetic(kind: str, rt60_s: float | None, predelay_ms: float, darkness_hz: float | None, width: float | None,
               seed: int) -> np.ndarray:
    if kind not in PRESETS:
        raise MissingSound(f"unknown synthetic IR {kind!r}", hint=f"use one of {SYNTH_IRS}, a pack IR id or a file path")
    p = PRESETS[kind]
    rt = float(rt60_s or p["rt60"])
    dark = float(darkness_hz or p["dark"])
    w = p["width"] if width is None else float(width)
    rng = np.random.default_rng(1983 + 7919 * seed + sum(map(ord, kind)))
    n = int((rt * 1.15 + 0.06) * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal((2, n))
    noise[1] = w * noise[1] + (1 - w) * noise[0]
    tail = _bands_decay(noise, t, rt * p["lo"], rt, rt * p["hi"], dark)
    tail *= 1 - np.exp(-t / max(p["build"], 1e-4))          # the diffuse field builds up
    tail = _dsp.hp(tail, 25.0)
    h = tail / (np.sqrt(np.mean(tail[:, :int(0.1 * SR)] ** 2)) + 1e-12)
    if p["er"]:
        count, a, b = p["er"]
        er = np.zeros((2, n))
        for c in range(2):
            times = np.sort(rng.uniform(a, b, count))
            times[0] = a * rng.uniform(0.9, 1.1)
            for k, tt in enumerate(times):
                i = int(tt * SR)
                if i < n:
                    er[c, i] += rng.choice([-1, 1]) * (0.85 ** k) * (a / tt) ** 0.5 * rng.uniform(0.6, 1.0)
        er = _dsp.lp(er, min(dark * 1.6, 16000.0))      # walls absorb highs: reflections are a bit dull
        er = er / (np.sqrt(np.mean(er[:, :int(b * SR) + 1] ** 2)) + 1e-12) * 0.9
        h = h + er
    if "gate" in p:
        hold, rel = p["gate"]
        u = (t - hold) / rel
        h = h * np.where(t > hold, np.where(u < 1, np.cos(np.clip(u, 0, 1) * np.pi / 2) ** 2, 0.0), 1.0)
        n = min(n, int((hold + rel + 0.01) * SR))
        h = h[:, :n]
    f = max(1, int(0.05 * n))
    h[:, n - f:] *= np.cos(np.linspace(0, np.pi / 2, f)) ** 2
    pre = int((p["pre"] + predelay_ms) * SR / 1000)
    h = np.concatenate([np.zeros((2, pre)), h], 1)
    return h / (np.sqrt(np.sum(h ** 2) / 2) + 1e-12)


def synthetic_ir(kind: str = "plate-medium", rt60_s: float | None = None, predelay_ms: float = 0.0,
                 darkness_hz: float | None = None, width: float | None = None, seed: int = 0) -> np.ndarray:
    """Deterministic stereo IR (2, n), unit energy. kind: one of SYNTH_IRS. rt60_s/darkness_hz/width override the
    preset; predelay_ms is added to the preset's own pre-delay. Port (and extension) of the original piastra()."""
    return _synthetic(kind, None if rt60_s is None else float(rt60_s), float(predelay_ms),
                      None if darkness_hz is None else float(darkness_hz), None if width is None else float(width),
                      int(seed)).copy()


def _cap(h: np.ndarray, tail_s: float) -> np.ndarray:
    """Cap an IR to tail_s with a soft cos^2 fade over its last 45 % (never a hard cut); unit energy."""
    n = min(h.shape[1], max(int(0.05 * SR), int(tail_s * SR)))
    cut = n < h.shape[1]
    h = h[:, :n].copy()
    if cut:
        f = int(0.45 * n)
        h[:, n - f:] *= np.cos(np.linspace(0, np.pi / 2, f)) ** 2
    return h / (np.sqrt(np.sum(h ** 2) / 2) + 1e-12)


def load_ir(ir, tail_s: float = 3.0) -> np.ndarray:
    """ir: SYNTH_IRS name | {"kind": ..., **synthetic_ir kwargs} | file path | sound ref ("pack:...", "user:...") |
    an array. Returns a (2, n) unit-energy IR capped at tail_s."""
    if isinstance(ir, dict):
        kw = dict(ir)
        h = synthetic_ir(kw.pop("kind", "plate-medium"), **kw)
    elif isinstance(ir, str) and ir in PRESETS:
        h = synthetic_ir(ir)
    elif isinstance(ir, str) and os.path.exists(os.path.expanduser(ir)):
        h = load(os.path.expanduser(ir))
    elif isinstance(ir, str):
        from ..sounds.index import resolve
        try:
            h = load(resolve(ir))
        except MissingSound:
            raise
        except Exception as e:
            raise MissingSound(f"IR {ir!r} not found ({e})",
                               hint=f"use one of {SYNTH_IRS}, an installed pack IR id or an audio file path") from None
    else:
        h = np.atleast_2d(np.asarray(ir, dtype=np.float64))
        if h.shape[0] == 1:
            h = np.vstack([h, h])
    return _cap(h, tail_s)


def reverb_wet(x: np.ndarray, ir="hall-large", tail_s: float = 3.0, predelay_ms: float = 20.0, lowcut: float = 200.0,
               highcut: float = 8000.0, width: float = 1.0) -> np.ndarray:
    """Wet signal only, length n + tail_s. "True stereo but careful": the IR's L/R are applied to the mid, plus a
    little side, so a mono-ish source gets a wide tail without phasey lows."""
    x = _dsp.st2(x)
    h = load_ir(ir, tail_s)
    n_out = x.shape[1] + int(tail_s * SR)
    pre = int(predelay_ms * SR / 1000)
    m = (x[0] + x[1]) / 2
    s = (x[0] - x[1]) / 2
    wl, wr = _dsp.fft_convolve(np.stack([m, m]), h)
    ws = _dsp.fft_convolve(s[None], ((h[0] + h[1]) / 2)[None])[0]
    c, d = (wl + wr) / 2, (wl - wr) / 2 * width
    w = np.stack([c + d + ws, c - d - ws])
    w = _dsp.fit(np.concatenate([np.zeros((2, pre)), w], 1), n_out)
    if lowcut and lowcut > 20:
        w = _dsp.hp(w, lowcut)
    if highcut and highcut < 20000:
        w = _dsp.lp(w, highcut)
    return w


def convolution_reverb(x: np.ndarray, ir: str = "hall-large", mix: float = 0.2, tail_s: float = 3.0,
                       predelay_ms: float = 20.0, lowcut: float = 200.0, highcut: float = 8000.0) -> np.ndarray:
    """ir: a SYNTH_IRS name, a pack/user sound id of category "ir", or a file path. Output length = n + tail.
    Output = dry + mix * wet (wet band-limited between lowcut and highcut)."""
    x = _dsp.st2(x)
    w = reverb_wet(x, ir, tail_s, predelay_ms, lowcut, highcut)
    return _dsp.fit(x, w.shape[1]) + mix * w


def gated_reverb(x: np.ndarray, rt60_s: float = 1.8, hold_s: float = 0.22, release_s: float = 0.07, wet: float = 0.9,
                 darkness_hz: float = 7000.0, seed: int = 0) -> np.ndarray:
    """The 80s snare: dry + a big plate cut by a gate (hold, then cos^2 release). Port of gated()."""
    x = _dsp.st2(x)
    h = synthetic_ir("plate-medium", rt60_s=rt60_s, predelay_ms=6.0, darkness_hz=darkness_hz, seed=seed)
    m = x.mean(0)
    r = _dsp.fft_convolve(np.stack([m, m]), h)
    r = r * (np.abs(x).max() / (np.abs(r).max() + 1e-12))
    t = np.arange(r.shape[1]) / SR
    u = (t - hold_s) / max(release_s, 1e-3)
    r = r * np.where(t > hold_s, np.where(u < 1, np.cos(np.clip(u, 0, 1) * np.pi / 2) ** 2, 0.0), 1.0)
    n = max(x.shape[1], min(r.shape[1], int((hold_s + release_s + 0.01) * SR)))
    return _dsp.fit(x, n) + wet * _dsp.fit(r, n)


def room(x: np.ndarray, rt60_s: float = 0.5, wet: float = 0.35, darkness_hz: float = 8000.0, seed: int = 3) -> np.ndarray:
    """Small synthetic room (port of stanza()): wet scaled to the dry peak; output n + tail."""
    x = _dsp.st2(x)
    h = synthetic_ir("room-small" if rt60_s < 0.7 else "room-medium", rt60_s=rt60_s, darkness_hz=darkness_hz, seed=seed)
    r = reverb_wet(x, h, tail_s=h.shape[1] / SR, predelay_ms=0.0, lowcut=0, highcut=0)
    r = r * (np.abs(x).max() / (np.abs(r).max() + 1e-12))
    return _dsp.fit(x, r.shape[1]) + wet * r


# ------------------------------------------------------------------ underwater (port of acqua.sottacqua)
def pitch_wobble(x: np.ndarray, depth_cents, rate_hz: float = 0.33, seed: int = 7) -> np.ndarray:
    """Slow pitch wobble by fractional delay: two non-synced LFOs ("current"). depth: number or envelope (cents)."""
    x = _dsp.st2(x)
    n = x.shape[1]
    d = _dsp.envelope(depth_cents, n)
    if not np.any(d):
        return x
    t = np.arange(n) / SR
    ph = np.random.default_rng(seed).uniform(0, 2 * np.pi, 2)
    lfo = 0.7 * np.sin(2 * np.pi * rate_hz * t + ph[0]) + 0.3 * np.sin(2 * np.pi * rate_hz * 2.37 * t + ph[1])
    delay = np.cumsum(1 - 2 ** (d * lfo / 1200))
    delay -= delay.min()
    pos = np.clip(np.arange(n) - delay, 0, n - 1)
    i0 = np.floor(pos).astype(int)
    fr = pos - i0
    i1 = np.minimum(i0 + 1, n - 1)
    return x[:, i0] * (1 - fr) + x[:, i1] * fr


def lows_mono(x: np.ndarray, below_hz: float = 150.0) -> np.ndarray:
    """Side high-passed (four 12 dB/oct stages, 48 dB/oct) at below_hz: everything below is mono. (The original used two
    stages; four keep the side at least ~30 dB down under 60 % of below_hz.)"""
    from pedalboard import HighpassFilter
    m = (x[0] + x[1]) / 2
    s = (x[0] - x[1]) / 2
    s = _dsp.pb(np.stack([s, s]), *[HighpassFilter(below_hz) for _ in range(4)])[0]
    return np.stack([m + s, m - s])


def underwater(x: np.ndarray, amount: float | np.ndarray = 1.0, cutoff_hz: float = 600.0, resonance: float = 0.35,
               wobble: float = 0.25, reverb_mix: float = 0.28, predelay_ms: float = 35.0, tail_s: float = 2.0,
               chorus: float = 0.15, space: str = "bottle-hall", makeup_db: float | None = None,
               mono_below_hz: float = 150.0) -> np.ndarray:
    """Port of acqua.sottacqua: moving ladder low-pass, slow pitch wobble + chorus, convolution space above 150 Hz,
    lows back to mono. `amount` may be an envelope (dive 0->1, surface 1->0), a list, or {"from", "to", "curve"}.
    Output length n + tail_s."""
    from pedalboard import Chorus
    x = _dsp.st2(x)
    n = x.shape[1]
    nt = int(tail_s * SR)
    q = np.clip(_dsp.envelope(amount, n), 0, 1)
    qx = np.concatenate([q, np.full(nt, q[-1])])
    xx = np.concatenate([x, np.zeros((2, nt))], 1)
    # 1. ladder low-pass, cutoff from 18 kHz down to cutoff_hz on a log scale, resonance growing with amount
    fc = np.exp(np.log(18000.0) + (np.log(cutoff_hz) - np.log(18000.0)) * qx ** 0.8)
    y = _dsp.moving_filter(xx, fc, "lp", resonance * qx, slope=24)
    k = np.clip(qx / 0.2, 0, 1)                     # below amount 0.2 crossfade from dry (ladder is not transparent)
    y = xx + k * (y - xx)
    # 2. current: wobble and slow chorus
    if wobble > 0:
        y = pitch_wobble(y, 22.0 * wobble * qx)
    if chorus > 0:
        c = _dsp.pb(y, Chorus(rate_hz=0.25, depth=0.35, centre_delay_ms=9.0, feedback=0.0, mix=1.0))
        y = y + chorus * qx * (c - y)
    # 3. space with pre-delay, above 150 Hz, highs cut
    if reverb_mix > 0 and q.max() > 0:
        w = reverb_wet(y[:, :n] * q, space, tail_s=max(tail_s, 0.5), predelay_ms=predelay_ms, lowcut=150.0, highcut=3200.0)
        y = y + reverb_mix * _dsp.fit(w, n + nt)
    # 4. make-up gain and mono lows
    y = y * 10 ** ((4.0 if makeup_db is None else makeup_db) * qx / 20)
    if mono_below_hz:
        y = lows_mono(y, mono_below_hz)
    return y
