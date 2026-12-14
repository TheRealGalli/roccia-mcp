"""PhISEM shakers: maraca, cabasa, sekere, tambourine, sleighbells, bamboo chimes, guiro, water drops.

A numpy port of the PhISEM part of the STK `Shakers` class (Physically Informed Stochastic Event Modeling, by Perry
R. Cook). The idea, in our words: a shaker is many small objects (beans, beads, jingles, tubes) colliding at random.
Each shake injects "system energy" that decays exponentially; while there is energy, every sample has a small
probability (number of objects / 1024) of a collision; each collision adds the current energy to a "sound level"
that decays fast; that impulse stream excites a small bank of two-pole resonators (the gourd, the jingles, the
bells) and a fixed 3-tap FIR shapes the overall tilt. Because collisions are random, no two hits are alike: a 16th
pattern never repeats, yet everything is reproducible for a given seed.

What is kept from STK: the per-instrument constants (number of objects, sound decay, system decay, gain, resonance
frequencies / radii / gains, FIR equalisation, decay scaling of the decay control, frequency-vary factors), the
collision rule, the guiro ratchet energy shape, the water-drop rule (random one of three resonances, gain decaying
with the pole radius, centre frequency sweeping upward by 1.0001 per sample).
What changed: everything is vectorised (closed-form energy, FFT convolution with truncated -120 dB impulse
responses instead of per-sample IIR ticking); the constants are rescaled from 44.1 kHz to any sample rate;
the per-collision random retuning of jingles/bells/tubes is realised as a bank of K detuned resonator copies and
each collision is routed to a random copy (which also gives a natural stereo spread: each copy has its own pan);
filters ring out instead of being cut when the energy falls under the floor; water drops are rendered as chirped
damped sines (one drop is guaranteed at every hit, more follow at random while the energy lasts); the guiro scrape
has an explicit duration and tooth rate; a fixed per-instrument output level and a peak guard keep peak <= 1.

Original code: The Synthesis ToolKit in C++ (STK), https://github.com/thestk/stk (src/Shakers.cpp, include/Shakers.h)

    The Synthesis ToolKit in C++ (STK)

    Copyright (c) 1995-2023 Perry R. Cook and Gary P. Scavone

    Permission is hereby granted, free of charge, to any person obtaining
    a copy of this software and associated documentation files (the
    "Software"), to deal in the Software without restriction, including
    without limitation the rights to use, copy, modify, merge, publish,
    distribute, sublicense, and/or sell copies of the Software, and to
    permit persons to whom the Software is furnished to do so, subject to
    the following conditions:

    The above copyright notice and this permission notice shall be
    included in all copies or substantial portions of the Software.

    Any person wishing to distribute modifications to the Software is
    asked to send the modifications to the original developer so that they
    can be incorporated into the canonical version.  This is, however, not
    a binding provision of this license.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
    EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
    MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
    IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR
    ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
    CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
    WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

USE (for an AI):
    from roccia_music.synth.voices import phisem
    x = phisem.shaker("maraca", 16, bpm=140)                       # 16 sixteenths, groove accents, all different
    x = phisem.shaker("tambourine", [1, 3, (3.5, 0.6)], bpm=90)    # hits at beats (beat, velocity)
    x = phisem.render(32, bpm=150, preset="trap_shaker", seed=3)   # a preset; kwargs override it
    phisem.kinds(), phisem.presets()
Times are in beats (1 beat = a quarter note, a 16th = 0.25); for seconds pass bpm=60. Output: float64 stereo
(2, n) at `sr` (default core.audio.SR), peak <= 1, deterministic for a seed, different seeds -> different hits.
"""
from __future__ import annotations

import math

import numpy as np

from ...core.audio import SR
from ...core.errors import RocciaError
from ...fx._dsp import fft_convolve

REF_SR = 44100.0           # STK's constants are per sample at 44.1 kHz
MIN_ENERGY = 0.001         # STK: below this the shaker is silent (no more collisions)
_IR_FLOOR = 1e-6           # resonator / sound-level impulse responses are truncated at -120 dB
_COPIES = 6                # detuned resonator copies per instrument (per-collision retuning + stereo spread)

# STK constants (src/Shakers.cpp). freqs Hz, radii per sample @44.1k, eq = FIR (b0, b1, b2).
KINDS: dict[str, dict] = {
    "maraca": dict(objects=25, sound_decay=0.95, system_decay=0.999, gain=4.0, freqs=[3200], radii=[0.96],
                   gains=[1.0], eq=(1.0, -1.0, 0.0), decay_scale=0.97, vary=0.0,
                   about="gourd with ~25 beans: soft, dry, mid-high 'chk'"),
    "cabasa": dict(objects=512, sound_decay=0.96, system_decay=0.997, gain=8.0, freqs=[3000], radii=[0.7],
                   gains=[1.0], eq=(1.0, -1.0, 0.0), decay_scale=0.97, vary=0.0,
                   about="metal bead chain on a cylinder: dense, smooth hiss 'tsss'"),
    "sekere": dict(objects=64, sound_decay=0.96, system_decay=0.999, gain=4.0, freqs=[5500], radii=[0.6],
                   gains=[1.0], eq=(1.0, 0.0, -1.0), decay_scale=0.94, vary=0.0,
                   about="gourd with a bead net: bright, airy, grainy"),
    "tambourine": dict(objects=32, sound_decay=0.95, system_decay=0.9985, gain=1.0, freqs=[2300, 5600, 8100],
                       radii=[0.96, 0.99, 0.99], gains=[0.1, 0.8, 1.0], eq=(1.0, 0.0, -1.0), decay_scale=0.95,
                       vary=0.05, vary_mask=[False, True, True],
                       about="frame + jingles: metallic ring, the jingles retune at every collision"),
    "sleighbells": dict(objects=32, sound_decay=0.97, system_decay=0.9994, gain=1.0,
                        freqs=[2500, 5300, 6500, 8300, 9800], radii=[0.99] * 5, gains=[1.0, 1.0, 1.0, 0.5, 0.3],
                        eq=(1.0, 0.0, -1.0), decay_scale=0.9, vary=0.03,
                        about="cluster of small bells: bright shimmering jingle"),
    "bamboo": dict(objects=1.2, sound_decay=0.9, system_decay=0.9999, gain=0.4, freqs=[2800, 0.8 * 2800, 1.2 * 2800],
                   radii=[0.995] * 3, gains=[1.0] * 3, eq=(1.0, 0.0, 0.0), decay_scale=0.7, vary=0.2,
                   about="bamboo wind chimes: sparse hollow 'tok' clacks that keep going ~1.5 s after a shake"),
    "guiro": dict(objects=128, sound_decay=0.95, system_decay=None, gain=0.4, freqs=[2500, 4000], radii=[0.97, 0.97],
                  gains=[1.0, 1.0], eq=(1.0, 0.0, -1.0), decay_scale=0.0, vary=0.0,
                  about="scraped ridged gourd: a ratchet 'zzrrip'; one hit = one scrape"),
    "water": dict(objects=10, sound_decay=0.95, system_decay=0.996, gain=1.0, freqs=[450, 600, 750],
                  radii=[0.9985] * 3, gains=[1.0] * 3, eq=(-1.0, 0.0, 1.0), decay_scale=0.8, vary=0.0,
                  about="water drops: rising 'plip/bloop' chirps, 300-900 Hz"),
}

# output level per kind (measured at 48 kHz: one hit at intensity 1 peaks around -7 dBFS, median over seeds)
_LEVEL = {"maraca": 0.292, "cabasa": 0.291, "sekere": 0.362, "tambourine": 0.331, "sleighbells": 0.195,
          "bamboo": 0.878, "guiro": 1.044, "water": 8.5}

PRESETS: dict[str, dict] = {
    "trap_shaker": dict(kind="maraca", step=0.25, intensity=0.85, decay=0.35, groove=(1.0, 0.45, 0.7, 0.5),
                        humanize=0.12, width=0.35,
                        about="tight 16th maraca for trap / hyper: dry, every 16th different"),
    "tamb_backbeat": dict(kind="tambourine", step=0.5, intensity=0.9, decay=0.5, groove=(0.55, 0.8, 0.55, 1.0),
                          humanize=0.08, width=0.5, about="8th tambourine, louder on 2 and 4"),
    "sleigh_run": dict(kind="sleighbells", step=0.25, intensity=0.8, decay=0.6, groove=(1.0, 0.6, 0.8, 0.6),
                       humanize=0.1, width=0.8, about="16th sleighbells, wide shimmer (xmas / hardtekk tops)"),
    "cabasa_hiss": dict(kind="cabasa", step=0.25, intensity=0.8, decay=0.55, groove=(0.9, 0.6, 1.0, 0.6),
                        humanize=0.1, width=0.3, about="smooth 16th cabasa, latin / house hats replacement"),
    "guiro_scrape": dict(kind="guiro", step=1.0, intensity=0.9, scrape_s=0.28, teeth_hz=42.0, groove=(1.0, 0.75),
                         humanize=0.06, width=0.3, about="one scrape per beat, latin / reggaeton"),
    "rain_drops": dict(kind="water", step=0.25, intensity=0.9, decay=0.75, groove=(1.0, 0.6, 0.85, 0.5),
                       humanize=0.2, width=0.9, about="water drops on 16ths: liquid, plinky, wide"),
}


def kinds() -> dict[str, str]:
    """{kind: one-line description} of the available shaker models."""
    return {k: v["about"] for k, v in KINDS.items()}


def presets() -> dict[str, dict]:
    """Preset name -> its parameters (kind, step, intensity, decay, groove, ...)."""
    return {k: dict(v) for k, v in PRESETS.items()}


# ---------------------------------------------------------------- helpers

def resonator_coeffs(freq: float, radius: float, sr: float = REF_SR) -> tuple[float, float]:
    """STK two-pole resonance coefficients (a1, a2) = (-2 r cos(2 pi f / sr), r^2); the pole angle is the pitch."""
    return -2.0 * radius * math.cos(2 * math.pi * freq / sr), radius * radius


def _resonator_ir(freq: float, radius: float, sr: float) -> np.ndarray:
    """impulse response of y = x - a1 y[-1] - a2 y[-2], truncated at -120 dB: r^n sin((n+1) w) / sin w"""
    w = 2 * math.pi * freq / sr
    m = int(min(math.ceil(math.log(_IR_FLOOR) / math.log(radius)), sr)) + 1
    n = np.arange(m)
    return radius ** n * np.sin((n + 1) * w) / math.sin(w)


def _one_pole_ir(d: float, sr: float) -> np.ndarray:
    m = int(min(math.ceil(math.log(_IR_FLOOR) / math.log(d)), sr)) + 1
    return d ** np.arange(m)


def _parse_hits(hits, step: float, groove) -> list[tuple[float, float]]:
    if isinstance(hits, (int, np.integer)) and not isinstance(hits, bool):
        if hits < 0:
            raise RocciaError("hits must be >= 0")
        g = list(groove) if groove else [1.0]
        return [(i * step, float(g[i % len(g)])) for i in range(int(hits))]
    out = []
    try:
        for h in hits:
            if isinstance(h, dict):
                out.append((float(h["beat"]), float(h.get("velocity", 1.0))))
            elif isinstance(h, (tuple, list)):
                out.append((float(h[0]), float(h[1]) if len(h) > 1 else 1.0))
            else:
                out.append((float(h), 1.0))
    except (TypeError, ValueError, KeyError) as e:
        raise RocciaError(f"phisem hits must be an int or a list of beats / (beat, velocity): {hits!r}") from e
    if any(b < 0 or not 0 <= v <= 4 for b, v in out):
        raise RocciaError("phisem hits need beat >= 0 and 0 <= velocity <= 4")
    return sorted(out)


def _energy(onsets: np.ndarray, amps: np.ndarray, sysd: float, n: int) -> np.ndarray:
    """System energy: +amp at each onset (clamped to 1, as STK's MAX_SHAKE), exponential decay in between."""
    e = np.zeros(n)
    level, last = 0.0, 0
    bounds = list(onsets) + [n]
    for i, s in enumerate(onsets):
        level = min(1.0, level * sysd ** (s - last) + amps[i])
        last = s
        seg = np.arange(bounds[i + 1] - s)
        e[s:bounds[i + 1]] = level * sysd ** seg
    e[e < MIN_ENERGY] = 0.0
    return e


def _guiro_energy(onsets, amps, ends, teeth_hz: float, sr: float, n: int) -> tuple[np.ndarray, np.ndarray]:
    """STK ratchet shape: inside each tooth the energy falls from 1 to 0 as (1 + r) e^(-a t) - r (dE = -0.002 E - delta
    per sample); teeth repeat at teeth_hz for the scrape duration, under a soft rise/fall of the whole scrape.
    As in STK the tooth energy does not depend on the hit strength (the excitation is ~E^3, so scaling E by the
    velocity would make the guiro respond cubically); the velocity is returned as a separate linear gain."""
    e = np.zeros(n)
    g = np.zeros(n)
    tooth = max(4.0, sr / teeth_hz)
    r = 0.05
    a = math.log((1 + r) / r) / tooth
    for s, amp, end in zip(onsets, amps, ends, strict=True):
        m = max(1, min(end, n) - s)
        t = np.arange(m)
        tt = np.mod(t, tooth)
        shape = np.sin(np.pi * np.minimum(1.0, (t + 0.5) / m)) ** 0.5
        e[s:s + m] = np.maximum(e[s:s + m], shape * np.clip((1 + r) * np.exp(-a * tt) - r, 0.0, 1.0))
        g[s:s + m] = np.maximum(g[s:s + m], min(1.0, amp))
    return np.minimum(e, 1.0), g


def _highpass(y: np.ndarray, fc: float, sr: float, order: int = 2) -> np.ndarray:
    """`order` cascaded one-pole high-passes (x - one-pole low-pass of x), done by FFT convolution."""
    a = math.exp(-2 * math.pi * fc / sr)
    lp = (1.0 - a) * _one_pole_ir(a, sr)
    n = y.shape[-1]
    for _ in range(order):
        y = y - fft_convolve(y, lp)[:, :n]
    return y


def _pans(rng, k: int, width: float):
    p = np.linspace(-1.0, 1.0, k) * float(np.clip(width, 0.0, 1.0)) if k > 1 else np.zeros(1)
    p = rng.permutation(p)
    ang = (p + 1.0) * math.pi / 4
    return np.cos(ang) * math.sqrt(2), np.sin(ang) * math.sqrt(2)


# ---------------------------------------------------------------- the model

def shaker(kind: str = "maraca", hits=1, *, bpm: float = 120.0, step: float = 0.25, intensity: float = 0.8,
           decay: float = 0.5, tune: float = 0.0, objects: float | None = None, vary: float | None = None,
           width: float = 0.5, groove=(1.0, 0.55, 0.8, 0.6), humanize: float = 0.08, swing: float = 0.0,
           scrape_s: float = 0.25, teeth_hz: float = 42.0, tail_s: float | None = None,
           length_s: float | None = None, sr: int = SR, seed: int = 0) -> np.ndarray:
    """Render a PhISEM shaker part. Returns float64 stereo (2, n) at `sr`, peak <= 1.

    kind: "maraca" | "cabasa" | "sekere" | "tambourine" | "sleighbells" | "bamboo" | "guiro" | "water" (see kinds()).
    hits: an int N -> N hits every `step` beats with `groove` velocities cycling (e.g. 16 sixteenths), or a list of
        beats / (beat, velocity) / {"beat", "velocity"} (velocity 0..1; up to 4 is accepted, the shake energy
        saturates at 1 as in STK, so > 1 only helps when intensity < 1).
    bpm: tempo (1 beat = a quarter note). For times in seconds pass bpm=60.
    step: grid for an int `hits` (0.25 = 16ths, 0.5 = 8ths). swing: 0..1, delays every 2nd step by swing * step / 2.
    intensity: 0..1 shake energy (loudness; quieter hits also die sooner).
    decay: 0..1, 0.5 = original STK; higher = longer shake (energy decays slower). Water: longer drops.
    tune: semitones applied to every resonance (+12 = an octave brighter/smaller instrument).
    objects: number of beans/beads/bells (default STK value; more = denser, smoother). vary: jingle/tube detune.
    width: 0..1 stereo spread (each collision lands on a randomly panned resonator copy).
    humanize: random velocity variation per hit (fraction, 0.08 = +-8%).
    scrape_s / teeth_hz: guiro only - scrape length (clipped to 90% of the gap to the next hit) and tooth rate.
    tail_s: time after the last hit (default: until the sound has died, <= 8 s). length_s: force total length.
    seed: same seed -> identical audio; another seed -> different collisions everywhere.
    """
    if kind not in KINDS:
        raise RocciaError(f"unknown phisem kind {kind!r}; choose from {sorted(KINDS)}",
                          hint="phisem.kinds() lists them; presets via phisem.render(preset=...)")
    if bpm <= 0 or step <= 0 or sr < 8000:
        raise RocciaError("bpm and step must be > 0 and sr >= 8000")
    if kind == "guiro" and (scrape_s <= 0 or teeth_hz <= 0):
        raise RocciaError("guiro needs scrape_s > 0 and teeth_hz > 0")
    P = KINDS[kind]
    k = REF_SR / sr                                   # 44.1k-per-sample constants -> this rate
    rng = np.random.default_rng([0x5EED, int(seed) & 0xFFFFFFFF, sorted(KINDS).index(kind)])
    spb = 60.0 / bpm
    hl = _parse_hits(hits, step, groove)
    if isinstance(hits, (int, np.integer)) and swing:
        hl = [(b + (swing * step / 2 if round(b / step) % 2 else 0.0), v) for b, v in hl]
    if not hl:
        n = int(round((length_s or 0.0) * sr))
        return np.zeros((2, n))
    onsets = np.array([int(round(b * spb * sr)) for b, _ in hl])
    amps = np.array([v for _, v in hl]) * float(np.clip(intensity, 0.0, 1.0))
    amps_top = np.clip(amps * (1.0 + abs(float(humanize))), 0.0, 4.0)      # length must not depend on the seed
    amps = np.clip(amps * (1.0 + float(humanize) * rng.uniform(-1, 1, len(amps))), 0.0, 4.0)

    decay = float(np.clip(decay, 0.0, 1.0))
    freqs = np.minimum(np.array(P["freqs"], float) * 2.0 ** (tune / 12.0), 0.45 * sr)
    radii = np.array(P["radii"], float) ** k
    nobj = float(objects) if objects is not None else float(P["objects"])
    nobj = max(nobj, 0.05)
    cgain = math.log(max(nobj, 1.0001)) * P["gain"] / nobj        # STK currentGain_
    sndd = P["sound_decay"] ** k

    # ---- length
    ring = max(len(_resonator_ir(f, r, sr)) for f, r in zip(freqs, radii, strict=True)) / sr
    if kind == "guiro":
        sysd = None
        gaps = np.diff(np.append(onsets, onsets[-1] + int(10 * sr)))
        ends = onsets + np.minimum(int(scrape_s * sr), (0.9 * gaps).astype(int))
        live = scrape_s + ring
    else:
        base = P["system_decay"]
        sysd = (base + 2.0 * (decay - 0.5) * P["decay_scale"] * (1.0 - base)) ** k
        sysd = min(sysd, 0.999999)
        top, last = 0.0, 0                            # worst-case energy left after the last hit (hits pile up)
        for s, a in zip(onsets, amps_top, strict=True):
            top, last = min(1.0, top * sysd ** (s - last) + a), s
        live = math.log(MIN_ENERGY / max(top, MIN_ENERGY * 1.01)) / math.log(sysd) / sr + ring
        if kind == "water":
            live += 0.25
    tail = min(8.0, live) if tail_s is None else max(0.0, float(tail_s))
    cut = tail_s is not None or length_s is not None or live > 8.0
    n = int(onsets[-1] + round(tail * sr)) + 1 if length_s is None else int(round(length_s * sr))
    n = max(n, 1)
    keep = onsets < n
    onsets, amps = onsets[keep], amps[keep]

    if kind == "water":
        y = _water(P, onsets, amps, sysd, freqs, nobj, decay, width, k, sr, n, rng)
    else:
        # ---- excitation (impulse stream)
        if kind == "guiro":
            e, gvel = _guiro_energy(onsets, amps, ends[keep], teeth_hz, sr, n)
        else:
            e = _energy(onsets, amps, sysd, n)
        p = min(1.0, nobj / 1024.0 * k)
        coll = (rng.random(n) < p) & (e > 0)
        if kind == "guiro":
            drive = coll * e * e
            snd = fft_convolve(drive, _one_pole_ir(sndd, sr))[0, :n] * sndd
            prev = np.concatenate(([0.0], snd[:-1]))
            x = (prev + drive) * rng.uniform(-1.0, 1.0, n) * e * gvel
        else:
            drive = coll * e
            snd = fft_convolve(drive, _one_pole_ir(sndd, sr))[0, :n] * sndd
            prev = np.concatenate(([0.0], snd[:-1]))
            x = coll * (prev + e)
        # ---- route every event to one of K randomly panned, (detuned) resonator copies
        vf = P["vary"] if vary is None else float(vary)
        mask = np.array(P.get("vary_mask", [True] * len(freqs)), bool)
        route = rng.integers(0, _COPIES, n)
        gl, gr = _pans(rng, _COPIES, width)
        det = rng.uniform(-1.0, 1.0, (_COPIES, len(freqs)))
        eq = np.array(P["eq"], float)
        y = np.zeros((2, n))
        for c in range(_COPIES):
            xc = np.where(route == c, x, 0.0)
            if not xc.any():
                continue
            h = None
            for i, (f, r, g) in enumerate(zip(freqs, radii, P["gains"], strict=True)):
                fi = min(f * (1.0 + vf * det[c, i]) if mask[i] else f, 0.45 * sr)
                ir = g * cgain * _resonator_ir(fi, r, sr)
                if h is None:
                    h = ir
                else:
                    m = max(len(h), len(ir))
                    h = np.pad(h, (0, m - len(h))) + np.pad(ir, (0, m - len(ir)))
            h = np.convolve(h, eq)
            yc = fft_convolve(xc, h)[0, :n]
            y[0] += gl[c] * yc
            y[1] += gr[c] * yc

    if abs(sum(P["eq"])) > 1e-9:                     # EQ without a zero at DC (bamboo): remove the thump/DC that
        y = _highpass(y, 400.0, sr)                   # the all-positive collision impulses leave below the tubes
    y *= _LEVEL[kind]
    if cut:                                           # truncated ring: 10 ms fade, no click
        f = min(n, int(0.01 * sr))
        y[:, n - f:] *= np.linspace(1.0, 0.0, f)
    y[np.abs(y) < 1e-25] = 0.0                       # no denormals
    pk = float(np.max(np.abs(y))) if y.size else 0.0
    if pk > 0.99:                                     # peak guard (only on big pile-ups)
        y *= 0.99 / pk
    return y


def _water(P, onsets, amps, sysd, freqs, nobj, decay, width, k, sr, n, rng) -> np.ndarray:
    """Drops: chirped damped sines. Envelope = STK filter radius x gain decay (0.9985^2 per sample @44.1k),
    lengthened/shortened by `decay`; frequency rises by 1.0001 per sample @44.1k."""
    e = _energy(onsets, amps, sysd, n)
    p = min(1.0, nobj / 32767.0 * k)
    drops = np.flatnonzero((rng.random(n) < p) & (e > 0))
    t_drop = np.concatenate((onsets, drops))
    a_drop = np.concatenate((amps.clip(0, 1), e[drops]))
    order = np.argsort(t_drop, kind="stable")
    t_drop, a_drop = t_drop[order], a_drop[order]
    tau = 1.0 / (2.0 * (1.0 - P["radii"][0]) * REF_SR) * 2.0 ** (4.0 * (decay - 0.5)) * 1.6
    sweep = math.log(1.0001) * REF_SR                 # per second
    m = int(min(tau * math.log(1e4), 0.5) * sr)
    t = np.arange(m) / sr
    env = np.exp(-t / tau) * (1.0 - np.exp(-t / 0.0006))
    y = np.zeros((2, n))
    mid = float(freqs[1])                             # STK: all drops are centred on the 2nd resonance
    for s, a in zip(t_drop, a_drop, strict=True):
        j = rng.integers(0, 3)
        f0 = mid * ((0.75, 1.0, 1.25)[j] + 0.25 * rng.uniform(-1, 1))
        ph = 2 * np.pi * f0 * (np.expm1(sweep * t) / sweep)
        fi = f0 * np.exp(sweep * t)                   # instantaneous frequency: stop the chirp before Nyquist
        g = a * abs(rng.uniform(-1, 1)) ** 0.5 * env * np.sin(ph) * (fi < 0.45 * sr)
        pan = rng.uniform(-1, 1) * float(np.clip(width, 0, 1))
        ang = (pan + 1) * math.pi / 4
        L = min(m, n - s)
        y[0, s:s + L] += math.sqrt(2) * math.cos(ang) * g[:L]
        y[1, s:s + L] += math.sqrt(2) * math.sin(ang) * g[:L]
    eq = np.array(P["eq"], float)
    y = np.stack([np.convolve(ch, -eq)[:n] for ch in y]) * 0.5   # STK EQ (-1, 0, 1), sign flipped, ~unity
    return y


def render(hits=16, bpm: float = 120.0, preset: str | dict | None = "trap_shaker", *, seed: int = 0,
           sr: int = SR, **overrides) -> np.ndarray:
    """Render a preset (see PRESETS / presets()); any shaker() keyword overrides it. Returns (2, n) float64.

    Example: render(32, bpm=150, preset="sleigh_run", decay=0.7, seed=4)
    """
    if isinstance(preset, dict):
        p = dict(preset)
    elif preset is None:
        p = {}
    elif preset in PRESETS:
        p = dict(PRESETS[preset])
    else:
        raise RocciaError(f"unknown phisem preset {preset!r}; choose from {sorted(PRESETS)}")
    p.pop("about", None)
    p.update(overrides)
    kind = p.pop("kind", "maraca")
    return shaker(kind, hits, bpm=bpm, sr=sr, seed=seed, **p)
