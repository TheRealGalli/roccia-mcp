"""Multiband "OTT-style" compressor: three bands, each squashed from above (downward) and lifted from below (upward).

Our own code, Apache-2.0. Crossovers and RMS compression are public textbook DSP, written here from scratch in numpy.

How it works
  1. Split: a linear-phase FFT crossover cuts the signal into low / mid / high. The three magnitude masks are
     raised-cosine slopes on a log-frequency axis and add up to exactly 1 at every bin, so the bands always sum back
     to the input (bit-for-bit up to float rounding). Offline only (the whole clip is transformed at once).
  2. Detect: per band, a stereo-linked RMS detector measured in short blocks (~1 ms), then smoothed with separate
     attack and release time constants (one-pole, in dB). It looks ahead by one attack time, so hits are caught
     instead of spiking 20 dB over the squashed body (offline: no latency).
  3. Gain: above `down_thr_db` the level is reduced by `down_ratio`; below `up_thr_db` it is raised by `up_ratio`
     (capped at `max_up_db`, and faded out under `floor_db` so true silence and dither are not pumped up).
     `downward` / `upward` (0..1) scale the two moves like the sliders of the classic plug-in.
  4. Mix: per band output trim, then `depth` blends processed against dry (depth 0 = untouched), then
     (auto_gain) the result is matched in RMS to the input, then out gain.
     A zero-latency look-ahead peak limiter keeps the output under `ceiling_db` (limit=False: plain scaling).

Use `ott(x, preset="ott")` for the famous over-the-top sound (huge, bright, sustained; tails and reverbs come
forward), `preset="gentle"` for glue on a bus, `preset="bass_glue"` for 808 / bass (lows held tight, highs
lifted so the bass reads on small speakers). Typical moves: `depth=0.3..0.6` on a full beat, `1.0` on a pad or
a vocal chop as an effect.

Input/output: float (2, n) at core.audio.SR (mono is accepted and made stereo). Deterministic, no randomness.
"""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR
from . import _dsp

__all__ = ["PRESETS", "BAND_NAMES", "ott", "split_bands", "band_gains_db", "describe_presets", "depth_fraction"]

BAND_NAMES = ("low", "mid", "high")

# Per-band defaults, merged with each preset's own band dicts.
_BAND_DEFAULT = dict(down_thr_db=-24.0, down_ratio=4.0, up_thr_db=-36.0, up_ratio=3.0, max_up_db=18.0,
                     attack_ms=10.0, release_ms=120.0, gain_db=0.0, knee_db=6.0)

PRESETS: dict[str, dict] = {
    "ott": dict(
        doc="Classic over-the-top: heavy down + up on all three bands, bright and dense. Use depth 0.3-1.0.",
        xover=(88.3, 2500.0), depth=1.0, upward=1.0, downward=1.0, time=1.0, in_gain_db=0.0, out_gain_db=0.0,
        floor_db=-70.0,
        bands=dict(
            low=dict(down_thr_db=-30.0, down_ratio=66.0, up_thr_db=-40.0, up_ratio=4.2, max_up_db=24.0,
                     attack_ms=12.0, release_ms=282.0, gain_db=5.0),
            mid=dict(down_thr_db=-30.0, down_ratio=66.0, up_thr_db=-41.0, up_ratio=4.2, max_up_db=24.0,
                     attack_ms=6.0, release_ms=282.0, gain_db=0.0),
            high=dict(down_thr_db=-35.0, down_ratio=66.0, up_thr_db=-40.0, up_ratio=4.2, max_up_db=24.0,
                      attack_ms=3.0, release_ms=132.0, gain_db=5.0),
        )),
    "gentle": dict(
        doc="Bus glue: mild 2:1 down, light upward lift of quiet detail. Safe on a full mix at depth 1.",
        xover=(150.0, 3000.0), depth=1.0, upward=0.5, downward=1.0, time=1.0, in_gain_db=0.0, out_gain_db=0.0,
        floor_db=-65.0,
        bands=dict(
            low=dict(down_thr_db=-18.0, down_ratio=2.0, up_thr_db=-42.0, up_ratio=1.5, max_up_db=6.0,
                     attack_ms=30.0, release_ms=250.0),
            mid=dict(down_thr_db=-20.0, down_ratio=2.0, up_thr_db=-44.0, up_ratio=1.5, max_up_db=6.0,
                     attack_ms=15.0, release_ms=180.0),
            high=dict(down_thr_db=-24.0, down_ratio=2.0, up_thr_db=-46.0, up_ratio=1.5, max_up_db=6.0,
                      attack_ms=8.0, release_ms=120.0),
        )),
    "bass_glue": dict(
        doc="808 / bass: lows held steady (slow, 3:1, no upward), mids and highs lifted so the bass speaks on phones.",
        xover=(120.0, 1800.0), depth=1.0, upward=1.0, downward=1.0, time=1.0, in_gain_db=0.0, out_gain_db=0.0,
        floor_db=-60.0,
        bands=dict(
            low=dict(down_thr_db=-20.0, down_ratio=3.0, up_thr_db=-60.0, up_ratio=1.0, max_up_db=0.0,
                     attack_ms=25.0, release_ms=300.0, gain_db=0.0),
            mid=dict(down_thr_db=-24.0, down_ratio=4.0, up_thr_db=-38.0, up_ratio=2.5, max_up_db=12.0,
                     attack_ms=12.0, release_ms=150.0, gain_db=1.5),
            high=dict(down_thr_db=-28.0, down_ratio=4.0, up_thr_db=-42.0, up_ratio=2.5, max_up_db=12.0,
                      attack_ms=6.0, release_ms=100.0, gain_db=2.0),
        )),
    "upward_only": dict(
        doc="Only upward: reverb tails, room and ghost notes come forward, peaks untouched. Great on drum loops.",
        xover=(120.0, 2500.0), depth=1.0, upward=1.0, downward=0.0, time=1.0, in_gain_db=0.0, out_gain_db=0.0,
        floor_db=-65.0,
        bands=dict(low=dict(up_thr_db=-22.0, up_ratio=3.0, max_up_db=12.0, release_ms=200.0),
                   mid=dict(up_thr_db=-24.0, up_ratio=3.0, max_up_db=15.0, release_ms=150.0),
                   high=dict(up_thr_db=-26.0, up_ratio=3.0, max_up_db=15.0, release_ms=100.0))),
    "squash_pad": dict(
        doc="Pads / supersaws / vocal chops: fast and extreme, everything becomes a flat bright wall. Effect use.",
        xover=(200.0, 3500.0), depth=1.0, upward=1.0, downward=1.0, time=0.5, in_gain_db=3.0, out_gain_db=0.0,
        floor_db=-60.0,
        bands=dict(
            low=dict(down_thr_db=-28.0, down_ratio=20.0, up_thr_db=-36.0, up_ratio=5.0, max_up_db=20.0),
            mid=dict(down_thr_db=-30.0, down_ratio=20.0, up_thr_db=-38.0, up_ratio=5.0, max_up_db=20.0),
            high=dict(down_thr_db=-32.0, down_ratio=20.0, up_thr_db=-40.0, up_ratio=5.0, max_up_db=20.0,
                      gain_db=3.0),
        )),
}

_BLOCK = 32          # detector block (samples): 0.67 ms at 48 kHz
_EPS = 1e-12


def describe_presets() -> dict[str, str]:
    """{preset name: one-line description} for listing to a user or an AI."""
    return {k: v["doc"] for k, v in PRESETS.items()}


# ------------------------------------------------------------------ crossover

def _masks(nfreq: int, n_fft: int, xover: tuple[float, float], width_oct: float = 1.0) -> np.ndarray:
    """(3, nfreq) magnitude masks low/mid/high that sum to exactly 1 at every bin.

    Each crossover is a raised-cosine step on log2(f), `width_oct` octaves wide, centred on the cutoff
    (-6 dB at the cutoff, like a Linkwitz-Riley point). The mid band is what is left between the two steps.
    """
    f1, f2 = float(xover[0]), float(xover[1])
    if not (10.0 <= f1 < f2 < SR / 2):
        raise ValueError(f"xover must be (low, high) Hz with 10 <= low < high < {SR // 2}, got {xover}")
    f = np.fft.rfftfreq(n_fft, 1.0 / SR)[:nfreq]
    lf = np.log2(np.maximum(f, 1e-3))

    # keep the two transitions from overlapping when the cutoffs are close
    w = min(width_oct, max(0.1, math.log2(f2 / f1)))

    def step(fc: float) -> np.ndarray:      # 1 below fc, 0 above, smooth across w octaves
        u = np.clip((lf - math.log2(fc)) / w + 0.5, 0.0, 1.0)
        return 0.5 * (1.0 + np.cos(np.pi * u))

    lo = step(f1)
    lo_or_mid = step(f2)
    lo_or_mid = np.maximum(lo_or_mid, lo)    # monotone: anything "low" is also "below f2"
    return np.stack([lo, lo_or_mid - lo, 1.0 - lo_or_mid])


def split_bands(x, xover: tuple[float, float] = (120.0, 2500.0)) -> np.ndarray:
    """Split (2, n) audio into (3, 2, n) bands low/mid/high with a linear-phase FFT crossover.

    The bands sum back to the input exactly (masks are complementary). Zero latency (linear phase, offline).
    """
    x = _dsp.st2(x)
    n = x.shape[1]
    if n == 0:
        return np.zeros((3, 2, 0))
    pad = min(SR // 2, max(4096, n // 8))        # room for the filters' ringing, avoids circular wrap
    n_fft = 1 << int(math.ceil(math.log2(n + 2 * pad)))
    X = np.fft.rfft(x, n_fft, axis=1)
    m = _masks(X.shape[1], n_fft, xover)
    out = np.empty((3, 2, n))
    for b in range(3):
        out[b] = np.fft.irfft(X * m[b], n_fft, axis=1)[:, :n]
    # residual from wrap / rounding goes to the mid band so the sum stays exact
    out[1] += x - out.sum(0)
    return out


# ------------------------------------------------------------------ detector + gain computer

def _smooth_db(level_db: np.ndarray, attack_ms: float, release_ms: float) -> np.ndarray:
    """One-pole attack/release smoothing of a block-rate dB curve (attack when rising)."""
    bs = _BLOCK / SR
    a_att = math.exp(-bs / max(attack_ms * 1e-3, 1e-5))
    a_rel = math.exp(-bs / max(release_ms * 1e-3, 1e-5))
    out = np.empty_like(level_db)
    s = float(level_db[0]) if level_db.size else 0.0
    for i, v in enumerate(level_db.tolist()):
        a = a_att if v > s else a_rel
        s = v + a * (s - v)
        out[i] = s
    return out


def _soft_over(over: np.ndarray, knee: float) -> np.ndarray:
    """Amount over a threshold with a quadratic soft knee of width `knee` dB."""
    if knee <= 0:
        return np.maximum(over, 0.0)
    h = knee / 2
    return np.where(over <= -h, 0.0, np.where(over >= h, over, (over + h) ** 2 / (2 * knee)))


def _gain_db(level_db: np.ndarray, p: dict, upward: float, downward: float, floor_db: float) -> np.ndarray:
    knee = float(p["knee_db"])
    over = _soft_over(level_db - p["down_thr_db"], knee)
    g_down = -over * (1.0 - 1.0 / max(p["down_ratio"], 1.0))
    under = _soft_over(p["up_thr_db"] - level_db, knee)
    g_up = np.minimum(under * (1.0 - 1.0 / max(p["up_ratio"], 1.0)), max(p["max_up_db"], 0.0))
    # fade the upward lift out over 12 dB above floor_db, so silence / noise floor is not pumped
    g_up *= np.clip((level_db - floor_db) / 12.0, 0.0, 1.0)
    return downward * g_down + upward * g_up


def band_gains_db(band: np.ndarray, params: dict, upward: float = 1.0, downward: float = 1.0,
                  time: float = 1.0, floor_db: float = -70.0) -> np.ndarray:
    """Per-sample gain curve in dB (n,) that the compressor applies to one (2, n) band."""
    p = {**_BAND_DEFAULT, **params}
    n = band.shape[1]
    nb = max(1, -(-n // _BLOCK))
    pw = np.zeros(nb * _BLOCK)
    pw[:n] = np.mean(band * band, axis=0)                     # stereo-linked power
    blk = pw.reshape(nb, _BLOCK).mean(1)
    raw = 10.0 * np.log10(blk + _EPS) + 3.0                   # +3 dB: RMS of a full-scale sine reads 0 dBFS
    # Downward detector looks ahead by one attack time (offline, so free): the squash has reached ~2/3 of its
    # depth when a hit lands. Without it a snare's highs pass 20+ dB over the squashed body and the output
    # limiter has to pull ~9 dB, pumping the whole beat. Some punch still gets through (smooth attack).
    look = int(round(p["attack_ms"] * time * 1e-3 * SR / _BLOCK))
    if look > 0:
        padded = np.concatenate([raw, np.full(look, raw[-1])])
        ahead_dn = np.lib.stride_tricks.sliding_window_view(padded, look + 1).max(axis=1)
    else:
        ahead_dn = raw
    lvl = _smooth_db(ahead_dn, p["attack_ms"] * time, p["release_ms"] * time)
    # The upward lift must let go before a hit arrives (else the hit's onset is boosted by the full lift and
    # clicks): its detector peeks two blocks ahead (the per-sample gain is interpolated between block centres, so
    # one block is not enough) and rises almost instantly, releasing like the main one.
    ahead = np.maximum.reduce([raw, np.append(raw[1:], raw[-1:]), np.append(raw[2:], np.repeat(raw[-1:], 2))[:nb]])
    lvl_up = np.maximum(lvl, _smooth_db(ahead, min(0.2, p["attack_ms"] * time), p["release_ms"] * time))
    g = _gain_db(lvl, p, 0.0, downward, floor_db) + _gain_db(lvl_up, p, upward, 0.0, floor_db)
    centres = (np.arange(nb) + 0.5) * _BLOCK
    return np.interp(np.arange(n), centres, g)


# ------------------------------------------------------------------ public

def depth_fraction(v) -> float:
    """An OTT depth as a fraction 0..1. Values above 1 are read as percent (the Xfer OTT plug-in's own unit), so 0.3
    and 30 mean the same depth wherever a depth is written (bus key "ott", recipe {"vst": "OTT", "param": {"depth"}})."""
    d = float(v)
    return max(0.0, min(1.0, d / 100.0 if d > 1.0 else d))


def ott(x, preset: str = "ott", *, depth: float | None = None, upward: float | None = None,
        downward: float | None = None, time: float | None = None, in_gain_db: float | None = None,
        out_gain_db: float | None = None, xover: tuple[float, float] | None = None,
        bands: dict | None = None, ceiling_db: float = -0.3, limit: bool = True,
        auto_gain: bool = True) -> np.ndarray:
    """OTT-style 3-band upward + downward compressor. Returns float (2, n) at SR, same length as the input.

    Args:
        x: audio, (2, n) or (n,) float at core.audio.SR.
        preset: one of PRESETS ("ott", "gentle", "bass_glue", "upward_only", "squash_pad").
        depth: dry/wet 0..1 (0 = bypass, exact input times in/out gain). Classic OTT is used at 0.3-0.6.
        upward / downward: 0..1 scale of the upward lift and downward squash (like the plug-in sliders).
        time: multiplies all attack/release times (0.3 = fast and pumpy, 3 = slow and smooth).
        in_gain_db / out_gain_db: gain before the compressor and after the mix.
        xover: (low/mid Hz, mid/high Hz) crossover points.
        bands: per-band overrides, e.g. {"low": {"gain_db": 3, "up_ratio": 1}, "high": {"down_thr_db": -30}}.
            Keys per band: down_thr_db, down_ratio, up_thr_db, up_ratio, max_up_db, attack_ms, release_ms,
            gain_db (band output trim), knee_db.
        auto_gain: True = after the mix the result is matched in RMS to the (input-gained) dry signal, so
            A/B is fair and the denser sound comes out louder-feeling at the same level; then out_gain_db.
        ceiling_db: output peak ceiling in dBFS.
        limit: True = a transparent look-ahead peak limiter holds the peaks at `ceiling_db` (like putting a
            limiter after OTT); False = the whole clip is scaled down only if it would exceed the ceiling.
    """
    if preset not in PRESETS:
        raise ValueError(f"unknown preset {preset!r}; choose from {sorted(PRESETS)}")
    P = PRESETS[preset]
    depth = float(np.clip(P["depth"] if depth is None else depth, 0.0, 1.0))
    upward = float(np.clip(P["upward"] if upward is None else upward, 0.0, 1.0))
    downward = float(np.clip(P["downward"] if downward is None else downward, 0.0, 1.0))
    time = float(np.clip(P["time"] if time is None else time, 0.05, 20.0))
    gin = 10 ** ((P["in_gain_db"] if in_gain_db is None else in_gain_db) / 20)
    gout = 10 ** ((P["out_gain_db"] if out_gain_db is None else out_gain_db) / 20)
    xo = tuple(P["xover"] if xover is None else xover)
    if bands:
        unknown = set(bands) - set(BAND_NAMES)
        if unknown:
            raise ValueError(f"unknown band(s) {sorted(unknown)}; use {BAND_NAMES}")

    dry = _dsp.st2(x) * gin
    dry = np.nan_to_num(dry, nan=0.0, posinf=0.0, neginf=0.0)
    if dry.shape[1] == 0:
        return dry
    if depth <= 0.0:
        y = dry * gout
    else:
        split = split_bands(dry, xo)
        wet = np.zeros_like(dry)
        for b, name in enumerate(BAND_NAMES):
            prm = {**_BAND_DEFAULT, **P["bands"].get(name, {}), **((bands or {}).get(name, {}))}
            g = band_gains_db(split[b], prm, upward, downward, time, P["floor_db"]) + prm["gain_db"]
            wet += split[b] * (10.0 ** (g / 20.0))
        y = (1.0 - depth) * dry + depth * wet
        if auto_gain:                                          # loudness-matched to the input (RMS)
            e_in, e_out = float(np.mean(dry * dry)), float(np.mean(y * y))
            if e_in > _EPS and e_out > _EPS:
                y *= math.sqrt(e_in / e_out)
        y *= gout
    y[np.abs(y) < 1e-30] = 0.0                                 # flush denormals
    ceil = 10 ** (ceiling_db / 20)
    if limit:
        y = _limit(y, ceil)
    peak = float(np.max(np.abs(y)))
    if peak > ceil:                                            # last resort, never clip
        y *= ceil / peak
    return y


def _limit(y: np.ndarray, ceil: float, release_ms: float = 80.0) -> np.ndarray:
    """Zero-latency look-ahead peak limiter (offline): block gains with one block of look-ahead and look-behind,
    instant attack, smooth release in dB. Never lets a sample exceed `ceil`."""
    n = y.shape[1]
    nb = max(1, -(-n // _BLOCK))
    pk = np.zeros(nb * _BLOCK)
    pk[:n] = np.max(np.abs(y), axis=0)
    blk = pk.reshape(nb, _BLOCK).max(1)
    if float(blk.max()) <= ceil:
        return y
    req = np.minimum(1.0, ceil / np.maximum(blk, _EPS))
    req = np.minimum(req, np.minimum(np.append(req[1:], req[-1]), np.insert(req[:-1], 0, req[0])))
    req_db = 20.0 * np.log10(req)
    g_db = -_smooth_db(-req_db, 0.0, release_ms)                # attack = instant on gain reduction
    g_db = np.minimum(g_db, req_db)
    centres = (np.arange(nb) + 0.5) * _BLOCK
    g = 10.0 ** (np.interp(np.arange(n), centres, g_db) / 20.0)
    step = np.repeat(req, _BLOCK)[:n]                          # per-sample bound that is always safe
    return y * np.minimum(g, step)
