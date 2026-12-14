"""Synthesised drums (port of fabbrica_v2_drums.py + the 80s generators of fabbrica_gta6_batteria.py). FALLBACK
generators: by ear our synthesised kicks did not beat good sampled ones, so prefer layering real samples and use
these as layers (sub body, click, noise) or when nothing sampled fits. Deterministic (seed)."""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR
from ..core.notes import midi_to_hz
from ..fx import _dsp


def _t(dur):
    return np.arange(int(dur * SR)) / SR


def _phase(f):
    return 2 * np.pi * np.cumsum(f) / SR


def _rng(seed):
    return np.random.default_rng(2612 + seed)


def _harmonics(ph, f, levels_db):
    """sum of k*f harmonics (k = 1..) with levels in dB; each silenced above 0.45*SR (no aliasing)"""
    y = np.zeros_like(ph)
    for k, d in enumerate(levels_db, 1):
        y += 10 ** (d / 20) * (k * f < 0.45 * SR) * np.sin(k * ph)
    return y


def _band(x, lo=None, hi=None, poles=2):
    from pedalboard import HighpassFilter, LowpassFilter
    fx = []
    for _ in range(poles):
        if lo:
            fx.append(HighpassFilter(float(lo)))
        if hi:
            fx.append(LowpassFilter(float(hi)))
    return _dsp.pb(np.stack([x, x]), *fx)[0]


def _decay(t, t20_ms, hold_ms=0.0, curve=1.0, floor_db=None):
    """envelope falling 20 dB at t20 (after hold). curve > 1 = held longer then steeper. floor_db: a very faint
    tail to the end of the file (like the natural tails of kit one-shots)."""
    u = np.maximum(t - hold_ms / 1000, 0) / max((t20_ms - hold_ms) / 1000, 1e-4)
    e = 10 ** (-(u ** curve))
    if floor_db is not None:
        e = np.maximum(e, 10 ** ((floor_db - 14 * t / t[-1]) / 20) * np.clip((t[-1] - t) / 0.02, 0, 1))
    return e


def _attack(t, ms):
    return np.clip(t / (ms / 1000), 0, 1) if ms > 0 else np.ones_like(t)


def _end_fade(x, ms=8):
    n = min(len(x), int(ms * SR / 1000))
    x = x.copy()
    if n:
        x[-n:] *= np.linspace(1, 0, n)
    return x


def _moving_mean(x, n):
    c = np.cumsum(np.concatenate([np.zeros(n // 2 + 1), x, np.full(n // 2 + 1, x[-1])]))
    return (c[n:n + len(x)] - c[:len(x)]) / n


def _norm(x):
    return x / (np.abs(x).max() + 1e-12)


def _sat(x, drive, asym=0.0):
    return np.tanh(drive * (x + asym * x * x)) / math.tanh(drive)


def _fall(t, f0, f1, tau_ms):
    return f1 + (f0 - f1) * np.exp(-t / (tau_ms / 1000))


def _click(t, ms=5.0, lo=1000, hi=4000, seed=0, tone=2500.0, tone_mix=0.5):
    """3-8 ms click in 1-4 kHz: filtered noise + half a cycle of tone"""
    n = _norm(_band(_rng(seed).standard_normal(len(t)), lo, hi, 2))
    s = np.sin(2 * np.pi * tone * t)
    e = np.exp(-t / (ms / 1000 / 3)) * (t < ms / 1000 * 1.6)
    return ((1 - tone_mix) * n + tone_mix * s) * e


def _metal(t, scale=1.7):
    """6 inharmonic square waves (808 style): the metallic base of hats and cymbals"""
    y = np.zeros_like(t)
    for fr in (205.3, 304.4, 369.6, 522.7, 540.0, 800.0):
        y += np.sign(np.sin(2 * np.pi * fr * scale * t))
    return y


def kick(note=31, L=170, dur=0.6, f0=250, tau_ms=12, curve=3.0, hold_ms=0, harm=(0, -9, -15, -20), drive=4.0, bias=0.2,
         click_db=-4, click_ms=5, mids=None, seed=1, floor_db=None):
    """Cosine start at ~250 Hz falling onto the note: attack < 2 ms even after clipping. L = ms to -20 dB.
    mids=(gain_db, hz, q, drive, t20_ms): hardstyle "voice", a distorted copy pushed between 250 Hz and 1 kHz."""
    from pedalboard import HighpassFilter, PeakFilter
    t = _t(dur)
    fn = midi_to_hz(note)
    f = _fall(t, f0, fn, tau_ms)
    ph = _phase(f) + np.pi / 2
    body = _sat(_harmonics(ph, f, harm) + bias * np.clip(t / 0.03, 0, 1), drive, 0.12)
    body = body - _moving_mean(body, int(SR / fn))
    if mids:
        g, fc, q, dr, t20m = mids
        m = _sat(_dsp.pb(np.stack([body, body]), PeakFilter(fc, g, q), HighpassFilter(180))[0], dr, 0.25)
        body = _norm(body) + 0.9 * _norm(m) * _decay(t, t20m, 30, 1.6)
    y = _norm(body) * _decay(t, L, hold_ms, curve, floor_db)
    y = _norm(y) + 10 ** (click_db / 20) * _click(t, click_ms, seed=seed)
    return _end_fade(y)


def sub(note=31, L=900, dur=2.0, harm=(0, -3, -6, -10, -14, -18), drive=3.0, floor_db=None, seed=0):
    """sub with strong harmonics (phones hear the 2nd-4th harmonic, not the fundamental)"""
    t = _t(dur)
    f = _fall(t, 60 * midi_to_hz(note) / 49.0, midi_to_hz(note), 12)
    y = _sat(_harmonics(_phase(f) + np.pi / 2, f, list(harm)), drive, 0.1)
    return _end_fade(y * _attack(t, 1.5) * _decay(t, L, 0, 3.0, floor_db), 20)


def b808(note=31, L=700, dur=1.5, seed=3, floor_db=None):
    """808: small pitch fall at the head, then steady on the note (ready for glides), saturated, low-passed"""
    from pedalboard import LowpassFilter
    t = _t(dur)
    fn = midi_to_hz(note)
    ph = _phase(_fall(t, 110 * fn / 49.0, fn, 14)) + np.pi / 2
    y = _sat(np.sin(ph) + 0.3 * np.sin(2 * ph), 5.0, 0.25)
    y = _dsp.pb(np.stack([y, y]), LowpassFilter(2500))[0]
    y = _norm(y * _decay(t, L, 0, 2.2, floor_db)) + 0.2 * _click(t, 4, 800, 3000, seed=seed, tone=1600)
    return _end_fade(y, 30)


def snare(L=120, dur=0.4, seed=4, floor_db=None, tone_hz=215.0):
    t = _t(dur)
    ph = _phase(_fall(t, tone_hz * 340 / 215, tone_hz, 10)) + np.pi / 2
    body = (np.sin(ph) + 0.35 * np.sin(1.6 * ph)) * _decay(t, 0.75 * L, 3, 1.3)
    n = _rng(seed).standard_normal(len(t))
    nb = _norm(_band(n, 1000, 4500, 2)) * _decay(t, L, 4, 1.8, floor_db)
    nh = _norm(_band(n, 4500, 10000, 1)) * _decay(t, 0.6 * L, 2, 1.3)
    return _end_fade(_sat(_norm(body) + 0.8 * nb + 0.25 * nh, 2.0, 0.1))


def clap(L=140, dur=0.4, seed=5, floor_db=None):
    t = _t(dur)
    nb = _norm(_band(_rng(seed).standard_normal(len(t)), 900, 3800, 2))
    e = np.zeros_like(t)
    for dt, g in [(0.0, 1.0), (0.008, 0.9), (0.017, 0.85)]:     # three hands close together
        u = t - dt
        e += g * (u >= 0) * np.exp(-np.maximum(u, 0) / 0.003) * (u < 0.01)
    e = np.maximum(e, 0.8 * (t >= 0.024) * _decay(t, L, 26, 1.8, floor_db))
    body = np.sin(_phase(_fall(t, 300, 235, 8))) * _decay(t, 0.7 * L, 24, 1.3) * (t >= 0.023)
    return _end_fade(_sat(nb * e + 0.5 * body, 2.2, 0.1))


def tok(L=60, dur=0.16, f0=1600, f1=1150, noise=1.6, fm=3.0, seed=6, floor_db=None):
    """wooden tok: 1600 -> 1150 Hz tone with an FM bite + a 2.76x partial, plus 1.5-9 kHz noise"""
    t = _t(dur)
    ph = _phase(_fall(t, f0, f1, 5)) + np.pi / 2
    y = np.sin(ph + fm * np.exp(-t / 0.006) * np.sin(2.0 * ph)) + 0.35 * np.sin(2.76 * ph)
    nb = _norm(_band(_rng(seed).standard_normal(len(t)), 1500, 9000, 2))
    y = _norm(y) * _decay(t, L, 2, 1.6, floor_db) + noise * nb * _decay(t, 0.6 * L, 1, 1.3) \
        + 0.4 * _click(t, 3, 1500, 5000, seed=seed, tone=3200)
    return _end_fade(_band(_sat(y, 2.5, 0.1), 250, None, 1))


def rim(L=40, dur=0.15, seed=7, floor_db=None):
    t = _t(dur)
    nb = _norm(_band(_rng(seed).standard_normal(len(t)), 1200, 5000, 2)) * _decay(t, 0.7 * L, 0.5, 1.3)
    s = np.sin(_phase(_fall(t, 3800, 2200, 2.5)) + np.pi / 2) * _decay(t, L, 1, 1.6, floor_db)
    s += 0.5 * np.sin(_phase(_fall(t, 1500, 1100, 3))) * _decay(t, 0.8 * L, 1, 1.6)
    return _end_fade(_sat(0.6 * nb + 0.7 * s, 2.0, 0.05))


def hat(L=35, dur=0.12, seed=8, floor_db=None):
    t = _t(dur)
    n = _rng(seed).standard_normal(len(t))
    y = (0.6 * _norm(_band(_metal(t), 6500, 11000, 2)) + 0.7 * _norm(_band(n, 5500, 12000, 2))) * _decay(t, L, 1, 1.3, floor_db)
    return _end_fade(_sat(y, 1.5))


def shaker(L=80, dur=0.22, seed=9, floor_db=None):
    t = _t(dur)
    n = _rng(seed).standard_normal(len(t))
    return _end_fade(_sat(_norm(_band(n, 4000, 10000, 2)) * _attack(t, 8) * _decay(t, L, 14, 1.8, floor_db), 1.4))


def cymbal(L=900, dur=2.5, seed=10, bright=1.0):
    """ride/crash: metallic squares + noise, slow decay (crash: L ~ 1500, ride: L ~ 700 with more metal)"""
    t = _t(dur)
    n = _rng(seed).standard_normal(len(t))
    y = 0.5 * _norm(_band(_metal(t, 2.3), 3000, 14000, 1)) + _norm(_band(n, 3500 * bright, 15000, 1))
    y = y * _attack(t, 1.5) * _decay(t, L, 5, 1.0)
    return _end_fade(_sat(y, 1.3), 40)


def tom(note=50, L=220, dur=0.7, seed=11):
    """Linn/Simmons-style tom: falling sine + fifth partial + skin noise"""
    t = _t(dur)
    f0 = midi_to_hz(note)
    f = f0 * (0.78 + 0.5 * np.exp(-t / 0.03))
    y = np.sin(_phase(f)) * _decay(t, L * 2.2, 0, 1.0) + 0.25 * np.sin(_phase(1.5 * f)) * np.exp(-t / 0.07)
    nz = _rng(seed).standard_normal(len(t)) * np.exp(-t / 0.03)
    return _end_fade(y + 0.35 * _band(nz, 800, 7000, 1))


def boom(note=31, L=1400, dur=3.0, seed=11, hold=400, curve=3.0, harm=(0, -7, -13, -19), floor_db=None):
    """sub hit: 220 Hz -> note in ~90 ms, body held 0.4 s, long tail; noise thump and click on top"""
    t = _t(dur)
    f = _fall(t, 220, midi_to_hz(note), 30)
    y = _sat(_harmonics(_phase(f) + np.pi / 2, f, list(harm)), 2.5, 0.15) * _decay(t, L, hold, curve, floor_db)
    nb = _norm(_band(_rng(seed).standard_normal(len(t)), 80, 900, 1)) * _decay(t, 160, 5, 1.0)
    return _end_fade(_norm(y) + 0.35 * nb + 0.3 * _click(t, 6, 800, 3500, seed=seed, tone=1500), 60)


GENERATORS = {
    "kick": lambda note, seed, **p: kick(note=note or 31, seed=seed + 1, **p),
    "kick_hard": lambda note, seed, **p: kick(note=note or 31, seed=seed + 1, **{"L": 260, "f0": 300, "tau_ms": 18,
                                                                                    "mids": (9, 450, 0.8, 4.0, 200), **p}),
    "sub": lambda note, seed, **p: sub(note=note or 31, **p),
    "808": lambda note, seed, **p: b808(note=note or 31, seed=seed + 3, **p),
    "snare": lambda note, seed, **p: snare(seed=seed + 4, **({"tone_hz": midi_to_hz(note)} if note else {}), **p),
    "clap": lambda note, seed, **p: clap(seed=seed + 5, **p),
    "rim": lambda note, seed, **p: rim(seed=seed + 7, **p),
    "perc": lambda note, seed, **p: tok(seed=seed + 6, **({"f0": midi_to_hz(note) * 1.39, "f1": midi_to_hz(note)} if note else {}), **p),
    "hat_closed": lambda note, seed, **p: hat(seed=seed + 8, **p),
    "hat_open": lambda note, seed, **p: hat(seed=seed + 8, **{"L": 260, "dur": 0.6, **p}),
    "shaker": lambda note, seed, **p: shaker(seed=seed + 9, **p),
    "ride": lambda note, seed, **p: cymbal(seed=seed + 10, **{"L": 700, "bright": 1.3, **p}),
    "crash": lambda note, seed, **p: cymbal(seed=seed + 10, **{"L": 1500, **p}),
    "tom": lambda note, seed, **p: tom(note=note or 50, seed=seed + 11, **p),
    "impact": lambda note, seed, **p: boom(note=note or 31, seed=seed + 11, **p),
}


def synth_hit(role: str, note: float | None = None, seed: int = 0, **params) -> np.ndarray:
    """(2, n) synthesised one-shot for a drum role (see GENERATORS). note = pitch for kick/sub/808/tom/perc/impact."""
    from ..core.errors import RocciaError
    if role == "reverse":
        return synth_hit("crash", seed=seed, **params)[:, ::-1].copy()
    if role not in GENERATORS:
        raise RocciaError(f"no synth generator for role {role!r}", hint=f"synth roles: {sorted(GENERATORS) + ['reverse']}")
    y = GENERATORS[role](note, seed, **params)
    return np.stack([y, y])
