"""Acid voice in the style of the TB-303: saw/square oscillator -> 303 ladder filter -> accent / slide / decay.

A numpy port (simplified) of the voice of Open303 (rosic::Open303 + rosic::TeeBeeFilter in its TB_303 mode, the
"mystran & kunn" variant). What is kept: the 303 ladder structure and its measured coefficient fits, the feedback
highpass at 150 Hz, the input/output highpass + allpass shaping, the measured env-mod mapping, the accent path
(short 200 ms filter decay, extra filter sweep through a 15 ms smoother, amp boost, 50 ms amp release), the
slide (exponential pitch glide, time constant 0.2 * slide time), the amp de-clicker. What changed: 2x oversampling
instead of 4x, PolyBLEP oscillators instead of mip-mapped wavetables, a soft (tanh) limiter in the feedback path
so resonance 1.0 stays bounded, a gentler accent amp boost, an optional tanh drive, and a step list instead of the built-in sequencer.

Original code: Open303, https://github.com/RobinSchmidt/Open303

    The MIT License

    Copyright (c) 2009 Robin Schmidt (www.rs-met.com)

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
    THE SOFTWARE.

USE (for an AI):
    from roccia_music.synth.voices import acid303
    steps = [("A1", 0, 0.2), ("A2", 0.25, 0.2, True), ("C2", 0.5, 0.25, False, True), ("D2", 0.75, 0.2)]
    x = acid303.render(steps, bpm=140, preset="squelch", automation={"cutoff": [(0, 300), (16, 1500)]})
A step is (note, start_beat, dur_beats[, accent[, slide]]) or a dict with those keys. 1 beat = a quarter note, a
16th = 0.25. slide=True on a step ties it into the NEXT step and glides to its pitch (TB-303 convention: no
retrigger, the gate stays open). Mono: a new note cuts the previous one.
"""
from __future__ import annotations

import math

import numpy as np

from ...core.audio import SR
from ...core.errors import RocciaError
from ...core.notes import note_to_midi

OS = 2                      # oversampling of the oscillator + ladder
FS = OS * SR
_FB_LIMIT = 4.0             # tanh soft limit of the feedback signal (keeps resonance 1.0 bounded)
_CH = 1 << 15               # samples per chunk of the per-sample loops (keeps RAM flat on long renders)

DEFAULTS = {
    "cutoff": 500.0,        # Hz, nominal cutoff (the 303 knob spans ~314..2394 Hz)
    "resonance": 0.75,      # 0..1 (1 = edge of self-oscillation)
    "env_mod": 0.5,         # 0..1 filter envelope depth
    "decay_ms": 600.0,      # filter-envelope decay of normal notes (accented notes always use 200 ms)
    "accent": 0.7,          # 0..1 how much accented steps sweep the filter and boost the level
    "wave": 0.0,            # 0 = saw, 1 = square (blend in between)
    "slide_ms": 60.0,       # glide time of tied notes
    "drive": 1.0,           # 1 = clean; 2..4 = tanh distortion after the filter (acid through a pedal)
    "level_db": -1.0,       # output gain (presets are set so the demo riff peaks near -3 dBFS)
}

PRESETS = {
    "classic":       {},
    "squelch":       {"cutoff": 380.0, "resonance": 0.92, "env_mod": 0.85, "decay_ms": 320.0, "accent": 1.0,
                      "level_db": -3.1},
    "rubber_square": {"cutoff": 330.0, "resonance": 0.62, "env_mod": 0.35, "decay_ms": 900.0, "accent": 0.5,
                      "wave": 1.0, "level_db": -1.3},
    "hardtekk":      {"cutoff": 700.0, "resonance": 0.85, "env_mod": 0.7, "decay_ms": 220.0, "accent": 0.9,
                      "drive": 2.5, "level_db": -1.6},
    "dark_sub":      {"cutoff": 230.0, "resonance": 0.45, "env_mod": 0.2, "decay_ms": 1400.0, "accent": 0.4,
                      "level_db": 2.5},
    "screamer":      {"cutoff": 900.0, "resonance": 0.97, "env_mod": 0.6, "decay_ms": 400.0, "accent": 1.0,
                      "wave": 0.3, "drive": 1.6, "level_db": 6.2},
}

# a 16-step test riff (A minor), for demos and quick auditions: (note, start, dur, accent, slide)
DEMO_PATTERN = [("A1", 0.0, 0.2, True, False), ("A1", 0.25, 0.2, False, False), ("A2", 0.5, 0.2, False, True),
                ("A1", 0.75, 0.2, False, False), ("C2", 1.0, 0.2, True, False), ("A1", 1.25, 0.2, False, True),
                ("G1", 1.5, 0.2, False, False), ("A1", 1.75, 0.2, False, False), ("E2", 2.0, 0.2, True, True),
                ("D2", 2.25, 0.2, False, False), ("A1", 2.5, 0.2, False, False), ("A2", 2.75, 0.2, True, False),
                ("A1", 3.0, 0.2, False, True), ("C2", 3.25, 0.2, False, False), ("G2", 3.5, 0.2, True, True),
                ("A1", 3.75, 0.2, False, False)]

_ACCENT_DECAY_MS = 200.0
_AMP_DECAY_S = 1.23
_REL_NORMAL_S, _REL_ACCENT_S = 0.001, 0.050
_ACC_AMP = 2.5            # Open303 uses 4.0 (about +11 dB on accents); 2.5 keeps normal steps audible


def presets() -> dict:
    """{name: full parameter dict} for every preset."""
    return {k: DEFAULTS | v for k, v in PRESETS.items()}


# ---------------------------------------------------------------- steps -> control signals (base rate)

def _parse_steps(steps) -> list[tuple]:
    out = []
    for s in steps or []:
        if isinstance(s, dict):
            note, start, dur = s.get("note"), s.get("start", 0.0), s.get("dur", 0.25)
            acc, sl = s.get("accent", False), s.get("slide", False)
        else:
            s = list(s)
            if len(s) < 3:
                raise RocciaError(f"acid303 step needs (note, start, dur[, accent, slide]): {s!r}")
            note, start, dur = s[:3]
            acc = s[3] if len(s) > 3 else False
            sl = s[4] if len(s) > 4 else False
        if note is None or (isinstance(note, str) and note.lower() in ("", "rest", "-")):
            continue
        try:
            m = float(note_to_midi(note))
        except ValueError as e:
            raise RocciaError(str(e)) from e
        if float(dur) <= 0 or float(start) < 0:
            raise RocciaError(f"acid303 step needs start >= 0 and dur > 0: {s!r}")
        out.append((m, float(start), float(dur), bool(acc), bool(sl)))
    out.sort(key=lambda t: t[1])
    return out


def _curve(value, auto, name, beats_per_sample, n, log=False):
    """scalar param, or breakpoints [(beat, value), ...] from automation -> (n,) array"""
    pts = (auto or {}).get(name)
    if not pts:
        return np.full(n, float(value))
    pts = sorted((float(b), float(v)) for b, v in pts)
    xb = np.arange(n) * beats_per_sample
    xs, ys = np.array([p[0] for p in pts]), np.array([p[1] for p in pts])
    if log:
        return np.exp(np.interp(xb, xs, np.log(np.maximum(ys, 1e-3))))
    return np.interp(xb, xs, ys)


def control(steps, bpm: float = 130.0, *, slide_ms: float = 60.0, decay_ms: float = 600.0, accent: float = 0.7,
            tuning_hz: float = 440.0, tail_s: float = 0.3, length_beats: float | None = None) -> dict:
    """Per-sample control signals at SR (no audio): {"hz", "env", "ampenv", "gate", "acc"} as (n,) arrays.
    Useful to inspect what the voice will do (e.g. the glide curve of a slide)."""
    st = _parse_steps(steps)
    spb = 60.0 / float(bpm)
    end_beats = max([s[1] + s[2] for s in st], default=0.0)
    if length_beats is not None:
        end_beats = max(end_beats, float(length_beats))
    n = max(1, int(round((end_beats * spb + tail_s) * SR)))
    hz = np.zeros(n)
    env = np.zeros(n)
    amp = np.zeros(n)
    gate = np.zeros(n)
    acc = np.zeros(n)
    if not st:
        return {"hz": hz + tuning_hz / 8, "env": env, "ampenv": amp, "gate": gate, "acc": acc, "n": n}
    c_slide = math.exp(-1.0 / (SR * max(1e-4, 0.2 * slide_ms / 1000)))
    c_amp = math.exp(-1.0 / (SR * _AMP_DECAY_S))
    to_hz = lambda m: tuning_hz * 2 ** ((m - 69) / 12)
    f, e, a = to_hz(st[0][0]), 0.0, 0.0
    hz[:] = f
    starts = [min(n, int(round(s[1] * spb * SR))) for s in st]
    for i, (m, _b, dur, is_acc, sl) in enumerate(st):
        n0 = starts[i]
        nxt = starts[i + 1] if i + 1 < len(st) else n
        tied_prev = i > 0 and st[i - 1][4] and starts[i - 1] < n0
        tied_next = sl and i + 1 < len(st) and nxt > n0
        n_off = nxt if tied_next else min(nxt, min(n, n0 + max(1, int(round(dur * spb * SR)))))
        target = to_hz(m)
        if not tied_prev:                       # trigger: pitch jumps, both envelopes restart
            f, e, a = target, 1.0, 1.0
        g_acc = float(accent) if is_acc else 0.0
        c_dec = math.exp(-1.0 / (SR * (_ACCENT_DECAY_MS if is_acc else max(10.0, decay_ms)) / 1000))
        # gate on
        L = n_off - n0
        if L > 0:
            k = np.arange(L)
            hz[n0:n_off] = target + (f - target) * c_slide ** k
            env[n0:n_off] = e * c_dec ** k
            amp[n0:n_off] = a * c_amp ** k
            gate[n0:n_off] = 1.0
            acc[n0:n_off] = g_acc
            f = target + (f - target) * c_slide ** L
            e, a = e * c_dec ** L, a * c_amp ** L
        # gate off -> release until the next note
        R = nxt - n_off
        if R > 0:
            k = np.arange(R)
            c_rel = math.exp(-1.0 / (SR * (_REL_ACCENT_S if is_acc else _REL_NORMAL_S)))
            hz[n_off:nxt] = target + (f - target) * c_slide ** k
            env[n_off:nxt] = e * c_dec ** k
            amp[n_off:nxt] = a * c_rel ** k
            acc[n_off:nxt] = g_acc
            f = target + (f - target) * c_slide ** R
            e, a = e * c_dec ** R, a * c_rel ** R
    return {"hz": hz, "env": env, "ampenv": amp, "gate": gate, "acc": acc, "n": n}


# ---------------------------------------------------------------- small DSP pieces

def _leaky(x: np.ndarray, tau_s: float, fs: float) -> np.ndarray:
    """one-pole smoother with unity DC gain (rosic LeakyIntegrator); chunked so RAM stays flat"""
    c = math.exp(-1.0 / (fs * tau_s))
    y = 0.0
    out = np.empty(len(x))
    for i in range(0, len(x), _CH):
        seg = []
        ap = seg.append
        for v in x[i:i + _CH].tolist():
            y = v + c * (y - v)
            ap(y)
        out[i:i + len(seg)] = seg
    return out


def _declick(x: np.ndarray) -> np.ndarray:
    """amp de-clicker: 12 dB/oct lowpass at 200 Hz (Q 0.707), gain sqrt(0.5)"""
    w = 2 * math.pi * 200.0 / SR
    al = math.sin(w) / (2 * 0.7071067811865476)
    cw = math.cos(w)
    a0 = 1 + al
    b0 = b2 = (1 - cw) / 2 / a0
    b1 = (1 - cw) / a0
    a1, a2 = -2 * cw / a0, (1 - al) / a0
    x1 = x2 = y1 = y2 = 0.0
    out = np.empty(len(x))
    for i in range(0, len(x), _CH):
        seg = []
        ap = seg.append
        for v in x[i:i + _CH].tolist():
            y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2, x1, y2, y1 = x1, v, y1, y
            ap(y)
        out[i:i + len(seg)] = seg
    return out * math.sqrt(0.5)


def _post(x: np.ndarray) -> np.ndarray:
    """allpass at 14.008 Hz then highpass at 24.167 Hz (Open303 output shaping), base rate"""
    t = math.tan(math.pi * 14.008 / SR)
    q = (t - 1) / (t + 1)
    h = math.exp(-2 * math.pi * 24.167 / SR)
    hb = 0.5 * (1 + h)
    ax1 = ay1 = hx1 = hy1 = 0.0
    out = np.empty(len(x))
    for i in range(0, len(x), _CH):
        seg = []
        ap = seg.append
        for v in x[i:i + _CH].tolist():
            a = q * v + ax1 - q * ay1
            ax1, ay1 = v, a
            y = hb * (a - hx1) + h * hy1
            hx1, hy1 = a, y
            ap(y)
        out[i:i + len(seg)] = seg
    return out


def _blep(t: np.ndarray, dt: np.ndarray) -> np.ndarray:
    r = np.zeros_like(t)
    m = t < dt
    u = t[m] / dt[m]
    r[m] = u + u - u * u - 1.0
    m = t > 1.0 - dt
    u = (t[m] - 1.0) / dt[m]
    r[m] = u * u + u + u + 1.0
    return r


def _osc(hz_os: np.ndarray, wave: float, phase0: float) -> tuple[np.ndarray, float]:
    """band-limited (PolyBLEP) saw / 50% square blend at FS; hz_os is per sample at FS.
    Returns (signal, phase at the next sample) so consecutive chunks join seamlessly."""
    dt = np.clip(hz_os / FS, 1e-9, 0.45)
    cs = np.cumsum(dt)
    ph = np.mod(phase0 + cs - dt, 1.0)
    y = np.zeros_like(ph)
    if wave < 1.0:
        y += (1.0 - wave) * ((2.0 * ph - 1.0) - _blep(ph, dt))
    if wave > 0.0:
        p2 = np.mod(ph + 0.5, 1.0)
        sq = np.where(ph < 0.5, 1.0, -1.0) + _blep(ph, dt) - _blep(p2, dt)
        y += wave * sq
    return -y, float((phase0 + cs[-1]) % 1.0)   # Open303 inverts the oscillator


def _decimate(x: np.ndarray) -> np.ndarray:
    """FS -> SR: 63-tap Blackman windowed-sinc lowpass at 21 kHz, keep every 2nd sample (zero-phase alignment)"""
    M = 31
    m = np.arange(-M, M + 1)
    fc = 21000.0 / FS
    h = 2 * fc * np.sinc(2 * fc * m) * np.blackman(2 * M + 1)
    h /= h.sum()
    y = np.convolve(x, h)[M:M + len(x)]
    return y[::OS]


def _ladder_coeffs(cut: np.ndarray, res: np.ndarray):
    """Open303 TeeBeeFilter TB_303 mode coefficient fits -> (b0, k, g) arrays"""
    r = (1.0 - np.exp(-3.0 * res)) / (1.0 - math.exp(-3.0))
    wc = 2 * math.pi * cut / FS
    fx = wc * (1 / math.sqrt(2)) / (2 * math.pi)
    b0 = (0.00045522346 + 6.1922189 * fx) / (1.0 + 12.358354 * fx + 4.4156345 * fx * fx)
    k = fx * (fx * (fx * (fx * (fx * (fx + 7198.6997) - 5837.7917) - 476.47308) + 614.95611) + 213.87126) + 16.998792
    g = k / 17.0
    g = ((g - 1.0) * r + 1.0) * (1.0 + r)
    return b0, k * r, g


def _ladder(x: np.ndarray, b0: np.ndarray, k: np.ndarray, g: np.ndarray, drive: float,
            state: tuple | None = None) -> tuple[np.ndarray, tuple]:
    """per-sample loop at FS: pre-highpass 44.486 Hz -> 303 ladder with highpassed (150 Hz), tanh-limited feedback
    -> optional tanh distortion (drive > 1), level-compensated for small signals. Returns (output, state) so a long
    render can be processed chunk by chunk."""
    hc = math.exp(-2 * math.pi * 44.486 / FS)
    hb = 0.5 * (1 + hc)
    fc = math.exp(-2 * math.pi * 150.0 / FS)
    fb_ = 0.5 * (1 + fc)
    L = _FB_LIMIT
    ds = max(0.0, drive - 1.0)
    ids = 1.0 / ds if ds else 0.0
    iL = 1.0 / L
    th = math.tanh
    hx1, hy1, fx1, fy1, y1, y2, y3, y4 = state or (0.0,) * 8
    out = []
    ap = out.append
    for v, bb, kk, gg in zip(x.tolist(), b0.tolist(), k.tolist(), g.tolist(), strict=True):
        h = hb * (v - hx1) + hc * hy1
        hx1, hy1 = v, h
        fv = kk * y4
        fb = fb_ * (fv - fx1) + fc * fy1
        fx1, fy1 = fv, fb
        y0 = h - L * th(fb * iL)
        y1 += 2 * bb * (y0 - y1 + y2)
        y2 += bb * (y1 - 2 * y2 + y3)
        y3 += bb * (y2 - 2 * y3 + y4)
        y4 += bb * (y3 - 2 * y4)
        o = 2 * gg * y4
        ap(th(ds * o) * ids if ds else o)
    return np.array(out), (hx1, hy1, fx1, fy1, y1, y2, y3, y4)


# ---------------------------------------------------------------- public API

def render(steps, bpm: float = 130.0, preset: str | dict | None = "classic", *, cutoff: float | None = None,
           resonance: float | None = None, env_mod: float | None = None, decay_ms: float | None = None,
           accent: float | None = None, wave: float | None = None, slide_ms: float | None = None,
           drive: float | None = None, level_db: float | None = None, automation: dict | None = None,
           tail_s: float = 0.3, length_beats: float | None = None, tuning_hz: float = 440.0, seed: int = 0,
           normalize: bool = False) -> np.ndarray:
    """Render an acid line. Returns float64 stereo (2, n) at SR (mono content on both channels), peak <= 0.98.

    steps: list of (note, start_beat, dur_beats[, accent[, slide]]) or dicts {"note","start","dur","accent","slide"}.
      note: MIDI number or name ("A1" = 33; typical 303 range A0..A3). slide=True: tie into the NEXT step and glide.
    bpm: tempo (beat = quarter note). preset: name in PRESETS (or a dict of params); explicit kwargs override it.
    cutoff (Hz, 200..5000 useful; ~250 dark, ~500 classic, ~1500 open), resonance 0..1, env_mod 0..1,
    decay_ms 100..3000 (filter env of normal notes), accent 0..1, wave 0 saw..1 square, slide_ms (60 = 303),
    drive 1 clean .. 4 distorted, level_db.
    automation: {"cutoff"|"resonance"|"env_mod": [(beat, value), ...]} linear ramps (cutoff ramps in log
      frequency); outside the points the first/last value holds. This is the "knob turning" of acid.
    tail_s: extra time after the last beat; length_beats: force at least this length (e.g. 16 for 4 bars).
    seed: start phase of the oscillator (output is deterministic for a given seed).
    normalize: scale the peak to -1 dBFS.
    """
    if isinstance(preset, dict):
        p = DEFAULTS | preset
    elif preset in (None, ""):
        p = dict(DEFAULTS)
    else:
        if preset not in PRESETS:
            raise RocciaError(f"unknown acid303 preset {preset!r}; choose from {sorted(PRESETS)}")
        p = DEFAULTS | PRESETS[preset]
    for name, v in (("cutoff", cutoff), ("resonance", resonance), ("env_mod", env_mod), ("decay_ms", decay_ms),
                    ("accent", accent), ("wave", wave), ("slide_ms", slide_ms), ("drive", drive),
                    ("level_db", level_db)):
        if v is not None:
            p[name] = float(v)
    if bpm <= 0:
        raise RocciaError("bpm must be > 0")
    if automation:
        bad = set(automation) - {"cutoff", "resonance", "env_mod"}
        if bad:
            raise RocciaError(f"acid303 automation supports cutoff, resonance, env_mod (not {sorted(bad)})")
    acc_amt = min(max(p["accent"], 0.0), 1.0)
    c = control(steps, bpm, slide_ms=p["slide_ms"], decay_ms=p["decay_ms"], accent=acc_amt, tuning_hz=tuning_hz,
                tail_s=tail_s, length_beats=length_beats)
    n = c["n"]
    bps = bpm / 60.0 / SR
    cut0 = _curve(p["cutoff"], automation, "cutoff", bps, n, log=True)
    res = np.clip(_curve(p["resonance"], automation, "resonance", bps, n), 0.0, 1.0)
    em = np.clip(_curve(p["env_mod"], automation, "env_mod", bps, n), 0.0, 1.0)

    env, acc = c["env"], c["acc"]
    sweep = acc * _leaky(np.where(acc > 0, env, 0.0), 0.015, SR)
    amp = _declick(c["ampenv"] + c["gate"] * (0.45 * env + _ACC_AMP * acc * env))
    phase = float(np.random.default_rng(303 + int(seed)).random())
    wave_, drive_ = min(max(p["wave"], 0.0), 1.0), max(1.0, p["drive"])
    y_os = np.empty(n * OS)
    state = None
    for a in range(0, n, _CH):                  # filter coefficients, oscillator + ladder chunk by chunk (flat RAM)
        sl = slice(a, min(n, a + _CH))
        c0, em_ = cut0[sl], em[sl]
        # measured env-mod mapping of Open303 (calculateEnvModScalerAndOffset)
        cc = np.log(np.maximum(c0, 1.0) / 313.8152786059267) / math.log(2394.411986817546 / 313.8152786059267)
        scaler = (1 - cc) * (3.773996325111173 * em_ + 0.736965594166206) + cc * (4.194548788411135 * em_
                                                                                 + 0.864344900642434)
        offset = 0.048292930943553 * cc + 0.294391201442418
        cut = np.clip(c0 * np.exp2(scaler * (env[sl] - offset) + sweep[sl]), 200.0, 20000.0)
        b0, k, g = _ladder_coeffs(cut, res[sl])
        x, phase = _osc(np.repeat(c["hz"][sl], OS), wave_, phase)
        y_os[a * OS:sl.stop * OS], state = _ladder(x, np.repeat(b0, OS), np.repeat(k, OS), np.repeat(g, OS),
                                                   drive_, state)
    y = _post(_decimate(y_os)) * amp * (10 ** (p["level_db"] / 20) * 0.5)
    y[~np.isfinite(y)] = 0.0
    y[np.abs(y) < 1e-25] = 0.0
    if n > 64:                                   # 1 ms fade-out at the very end
        y[-48:] *= np.linspace(1.0, 0.0, 48)
    pk = float(np.max(np.abs(y))) if n else 0.0
    if normalize and pk > 0:
        y *= 10 ** (-1 / 20) / pk
    elif pk > 0.98:
        y *= 0.98 / pk
    return np.stack([y, y])


def render_bars(bars: int = 1, bpm: float = 130.0, pattern=None, **kw) -> np.ndarray:
    """Loop a one-bar (4-beat) pattern `bars` times (default DEMO_PATTERN); kwargs go to render(). Exactly
    bars * 4 beats long plus tail_s."""
    pat = _parse_steps(pattern if pattern is not None else DEMO_PATTERN)
    steps = [(m, s + 4.0 * b, d, a, sl) for b in range(int(bars)) for (m, s, d, a, sl) in pat]
    return render(steps, bpm, length_beats=4.0 * bars, **kw)
