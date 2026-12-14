"""Amapiano log drum voice: a pitched, woody, sliding bass-drum-meets-bass (pure numpy).

Our own design (Roccia Music, Apache-2.0, no external code). The classic log drum is a short pitched hit with a
fast downward "pew" into the note, a hollow wooden knock on top and a slide between notes; the famous version is a
modified stock synth patch pushed through a band-pass "tube". This voice rebuilds that idea from scratch:

    pitch  = note (+ linear glide from the previous note) + drop_st * exp(-t / tau)   (tau = drop_ms / 3)
    body   = sine <-> band-limited triangle (tone), continuous phase (no clicks between hits)
    knock  = band-passed noise burst (knock_hz) + an inharmonic partial at 2.7 x the fundamental, both very short
    amp    = 1.5 ms attack -> exponential decay (decay = time to -60 dB) -> release when the note ends
    drive  = tanh soft clip (0 = clean)
    wet    = parallel band-pass "tube" formant(s) mixed with the dry signal (0 = dry, 1 = all tube)

USE (for an AI):
    from roccia_music.synth.voices import logdrum
    notes = [("F1", 0, 0.5, 1.0), ("F1", 0.75, 0.25, 0.8), ("Ab1", 1.5, 0.75, 0.9), ("C2", 2.0, 0.5)]
    x = logdrum.logdrum(notes, bpm=113, preset="tube", glide=0.08)        # float64 (2, n) at SR
A note is (midi_or_name, start_beat, dur_beats[, vel[, slide]]) or a dict with those keys. 1 beat = a quarter note.
vel is 0..1 (values > 1 are read as MIDI 1..127). Mono: a new note cuts the previous one. A note SLIDES (glides
from the previous pitch, no new knock/drop) when it starts while the previous note is still held (overlap > 1 ms)
or when slide=True; with glide_mode="always" every note glides from the previous pitch (and is still re-struck).
"""
from __future__ import annotations

import math

import numpy as np

from ...core.audio import SR
from ...core.errors import RocciaError
from ...core.notes import note_to_midi

DEFAULTS = {
    "drive": 0.35,          # 0..1 tanh soft-clip amount (0 = clean sine-ish, 1 = fat and square-ish)
    "glide": 0.06,          # seconds to slide from the previous pitch (slide notes / glide_mode="always")
    "glide_mode": "legato",  # "legato" (only overlapping or slide=True notes glide) | "always" | "off"
    "decay": 0.45,          # seconds to -60 dB while the note is held
    "release": 0.04,        # seconds, fade after the note ends
    "drop_st": 16.0,        # semitones above the note at the strike (the "pew")
    "drop_ms": 28.0,        # time for the drop to (almost) settle
    "tone": 0.35,           # 0 = pure sine, 1 = triangle
    "knock": 0.35,          # 0..1 level of the noise click
    "knock_hz": 1900.0,     # centre of the click band-pass
    "partial": 0.45,        # 0..1 level of the 2.7x wooden partial
    "partial_ms": 35.0,     # decay time constant of that partial
    "wet": 0.0,             # 0..1 band-pass "tube" mix
    "formant_hz": 720.0,    # tube formant 1
    "formant_q": 2.2,
    "formant2_hz": 1650.0,  # tube formant 2 (0 = off)
    "formant_gain": 3.0,    # make-up gain of the tube path (the band-pass removes most of the low end)
    "level_db": -3.0,       # output gain before the safety ceiling
}

PRESETS = {
    "classic":  {},
    "tube":     {"wet": 0.6, "formant_gain": 6.0, "drive": 0.55, "tone": 0.5, "knock": 0.25, "decay": 0.55,
                 "level_db": -1.0},
    "deep":     {"drive": 0.15, "tone": 0.1, "knock": 0.15, "partial": 0.25, "decay": 0.9, "drop_st": 12.0,
                 "drop_ms": 35.0, "level_db": -2.0},
    "knock":    {"drive": 0.7, "tone": 0.45, "knock": 0.7, "partial": 0.7, "partial_ms": 22.0, "decay": 0.28,
                 "drop_st": 22.0, "drop_ms": 18.0, "knock_hz": 2400.0, "level_db": -3.5},
    "slide":    {"glide": 0.12, "glide_mode": "always", "decay": 0.7, "wet": 0.35, "drive": 0.45,
                 "level_db": -2.5},
}

# a 2-bar amapiano-style log drum line in F minor (beats), for demos and auditions: (note, start, dur, vel)
DEMO_PATTERN = [("F1", 0.0, 0.5, 1.0), ("F1", 0.75, 0.25, 0.7), ("Ab1", 1.5, 0.5, 0.9), ("F1", 2.5, 0.25, 0.75),
                ("C2", 3.0, 0.5, 0.95), ("Eb2", 3.5, 0.75, 0.8, True), ("F1", 4.0, 0.5, 1.0),
                ("F1", 4.75, 0.25, 0.7), ("Db2", 5.5, 0.5, 0.9), ("C2", 6.25, 0.25, 0.8), ("Ab1", 6.5, 0.5, 0.85),
                ("Bb1", 7.0, 0.75, 0.9)]

_ATTACK_S = 0.0015
_SLIDE_ATTACK_S = 0.006
_OVERLAP_S = 0.001


def presets() -> dict:
    """{name: full parameter dict} for every preset."""
    return {k: DEFAULTS | v for k, v in PRESETS.items()}


def _params(preset, overrides: dict) -> dict:
    if preset is None:
        p = dict(DEFAULTS)
    elif isinstance(preset, dict):
        p = DEFAULTS | preset
    elif preset in PRESETS:
        p = DEFAULTS | PRESETS[preset]
    else:
        raise RocciaError(f"logdrum preset {preset!r} unknown; use one of {sorted(PRESETS)}")
    for k, v in overrides.items():
        if k not in DEFAULTS:
            raise RocciaError(f"logdrum has no parameter {k!r}; parameters: {sorted(DEFAULTS)}")
        if v is not None:
            p[k] = v
    if p["glide_mode"] not in ("legato", "always", "off"):
        raise RocciaError("logdrum glide_mode must be 'legato', 'always' or 'off'")
    for k in ("drive", "tone", "knock", "partial", "wet"):
        p[k] = float(min(1.0, max(0.0, float(p[k]))))
    return p


def _parse_notes(notes) -> list[tuple]:
    out = []
    for s in notes or []:
        if isinstance(s, dict):
            note, start, dur = s.get("note", s.get("midi")), s.get("start", 0.0), s.get("dur", 0.5)
            vel, sl = s.get("vel", 1.0), s.get("slide", False)
        else:
            s = list(s)
            if len(s) < 3:
                raise RocciaError(f"logdrum note needs (midi, start, dur[, vel, slide]): {s!r}")
            note, start, dur = s[:3]
            vel = s[3] if len(s) > 3 else 1.0
            sl = s[4] if len(s) > 4 else False
        if note is None or (isinstance(note, str) and note.lower() in ("", "rest", "-")):
            continue
        try:
            m = float(note_to_midi(note))
        except ValueError as e:
            raise RocciaError(str(e)) from e
        if float(dur) <= 0 or float(start) < 0:
            raise RocciaError(f"logdrum note needs start >= 0 and dur > 0: {s!r}")
        v = float(vel if vel is not None else 1.0)
        v = v / 127.0 if v > 1.0 else v
        out.append((m, float(start), float(dur), min(1.0, max(0.0, v)), bool(sl)))
    out.sort(key=lambda t: t[1])
    return out


def control(notes, bpm: float = 113.0, sr: int = SR, *, preset: str | dict | None = "classic",
            tuning_hz: float = 440.0, tail_s: float | None = None, length_beats: float | None = None,
            **params) -> dict:
    """Per-sample control signals (no audio): {"hz", "amp", "partial", "strikes": [(sample, vel)], "n"}.
    Useful to inspect the pitch drop and the glide. Same note format and parameters as logdrum()."""
    p = _params(preset, params)
    st = _parse_notes(notes)
    spb = 60.0 / float(bpm)
    rel = max(1e-4, float(p["release"]))
    if tail_s is None:
        tail_s = rel * 3 + 0.05
    end_beats = max([s[1] + s[2] for s in st], default=0.0)
    if length_beats is not None:
        end_beats = max(end_beats, float(length_beats))
    n = max(1, int(round((end_beats * spb + float(tail_s)) * sr)))
    semi = np.zeros(n)
    amp = np.zeros(n)
    part = np.zeros(n)
    strikes: list[tuple[int, float]] = []
    if not st:
        return {"hz": np.full(n, tuning_hz / 8), "amp": amp, "partial": part, "strikes": strikes, "n": n}
    tau_drop = max(1e-4, float(p["drop_ms"]) / 3000.0) * sr
    c_dec = math.exp(-math.log(1000.0) / (max(0.01, float(p["decay"])) * sr))
    c_rel = math.exp(-1.0 / (rel / 3.0 * sr))
    c_part = math.exp(-1.0 / (max(1.0, float(p["partial_ms"])) / 1000.0 * sr))
    g_len = max(0, int(round(float(p["glide"]) * sr)))
    starts = [min(n, int(round(s[1] * spb * sr))) for s in st]
    ends = [min(n, int(round((s[1] + s[2]) * spb * sr))) for s in st]
    base, off, a, pa = st[0][0], 0.0, 0.0, 0.0
    semi[:] = base
    for i, (m, _b, _d, vel, sl) in enumerate(st):
        n0 = starts[i]
        nxt = starts[i + 1] if i + 1 < len(st) else n
        if nxt <= n0:
            continue                                            # same start as the next note: the later one wins
        legato = i > 0 and (sl or ends[i - 1] > n0 + int(_OVERLAP_S * sr)) and p["glide_mode"] != "off"
        glides = i > 0 and g_len > 0 and (legato or p["glide_mode"] == "always")
        held_next = i + 1 < len(st) and (st[i + 1][4] or ends[i] > nxt + int(_OVERLAP_S * sr))
        n_off = nxt if held_next else max(n0 + 1, min(nxt, ends[i]))
        L = nxt - n0
        k = np.arange(L)
        # pitch: base glide (linear in semitones) + drop offset
        if glides:
            g = np.minimum(k / g_len, 1.0)
            b = base + (m - base) * g
        else:
            b = np.full(L, m)
        if not legato:                                          # strike
            off = float(p["drop_st"]) * (0.6 + 0.4 * vel)
            peak, att = vel, max(1, int(_ATTACK_S * sr))
            pa_prev, pa = pa, float(p["partial"]) * vel
            strikes.append((n0, vel))
        else:
            peak, att = max(0.85 * vel, a), max(1, int(_SLIDE_ATTACK_S * sr))
            pa_prev = pa
        semi[n0:nxt] = b + off * np.exp(-k / tau_drop)
        off *= math.exp(-L / tau_drop)
        base = float(b[-1])
        # amp: ramp from the current level to the peak, decay while held, release after the note ends
        H = n_off - n0
        e = np.empty(L)
        kh = np.arange(H)
        e[:H] = np.where(kh < att, a + (peak - a) * kh / att, peak * c_dec ** np.maximum(kh - att, 0))
        if L > H:
            e[H:] = e[H - 1] * c_rel ** np.arange(1, L - H + 1)
        amp[n0:nxt] = e
        a = float(e[-1]) * (c_rel if L > H else c_dec)
        pe = pa * c_part ** k
        ka = min(L, max(1, int(_ATTACK_S * sr)))            # the 2.7x partial gets the same short attack (no step)
        pe[:ka] = (pa_prev * c_part ** k[:ka]) * (1 - k[:ka] / ka) + pe[:ka] * (k[:ka] / ka)
        part[n0:nxt] = pe
        pa *= c_part ** L
    hz = tuning_hz * 2.0 ** ((semi - 69.0) / 12.0)
    return {"hz": hz, "amp": amp, "partial": part, "strikes": strikes, "n": n}


def _bandpass(x: np.ndarray, hz: float, q: float, sr: int, pad_s: float = 0.25) -> np.ndarray:
    """RBJ band-pass (0 dB at centre), applied as its exact frequency response via FFT (causal, zero-padded)."""
    n = x.shape[-1]
    hz = min(float(hz), 0.45 * sr)
    w0 = 2 * math.pi * hz / sr
    al = math.sin(w0) / (2 * max(0.1, float(q)))
    nfft = 1 << int(math.ceil(math.log2(n + int(pad_s * sr) + 1)))
    z1 = np.exp(-1j * 2 * math.pi * np.fft.rfftfreq(nfft))
    h = (al - al * z1 * z1) / ((1 + al) - 2 * math.cos(w0) * z1 + (1 - al) * z1 * z1)
    return np.fft.irfft(np.fft.rfft(x, nfft) * h, nfft)[:n]


def _triangle(phi: np.ndarray, hz: np.ndarray, sr: int) -> np.ndarray:
    """band-limited triangle (odd harmonics 1..15, each dropped above 0.45 * sr); phi in cycles"""
    out = np.zeros_like(phi)
    for h in range(1, 16, 2):
        mask = (h * hz < 0.45 * sr)
        if not mask.any():
            break
        sign = 1.0 if (h // 2) % 2 == 0 else -1.0
        out += mask * sign * np.sin(2 * math.pi * h * phi) / (h * h)
    return out * (8 / math.pi ** 2)


def logdrum(notes, bpm: float = 113.0, sr: int = SR, drive: float | None = None, glide: float | None = None,
            decay: float | None = None, *, preset: str | dict | None = "classic", seed: int = 0,
            tuning_hz: float = 440.0, tail_s: float | None = None, length_beats: float | None = None,
            **params) -> np.ndarray:
    """Render an Amapiano log drum line. Returns float64 stereo (2, n) at `sr` (default core.audio.SR), peak <= 1.

    notes: list of (midi_or_name, start_beat, dur_beats[, vel 0..1[, slide]]) or dicts {note, start, dur, vel, slide}.
    bpm: tempo used to turn beats into seconds (amapiano sits at 110-115).
    drive: 0..1 soft-clip saturation. glide: seconds of pitch slide. decay: seconds to -60 dB while held.
    preset: one of PRESETS ("classic", "tube", "deep", "knock", "slide"), a dict, or None (= DEFAULTS).
    params: any other key of DEFAULTS, e.g. wet=0.6 (the band-pass "tube"), drop_st=20, knock=0.5, tone=0.2.
    length_beats: render at least this many beats (e.g. 8 for a 2-bar loop). tail_s: silence/tail after the
    last note end (default: 3x release). seed: varies the noise of the knock only (deterministic for a seed).
    """
    p = _params(preset, params | {"drive": drive, "glide": glide, "decay": decay})
    c = control(notes, bpm, sr, preset=p, tuning_hz=tuning_hz, tail_s=tail_s, length_beats=length_beats)
    n, hz = c["n"], c["hz"]
    if not c["strikes"]:
        return np.zeros((2, n))
    phi = np.cumsum(hz) / sr
    phi -= phi[0] - hz[0] / sr                                  # start at phase 0 (sine starts from silence)
    body = (1.0 - p["tone"]) * np.sin(2 * math.pi * phi) + p["tone"] * _triangle(phi, hz, sr)
    x = c["amp"] * body
    if p["partial"] > 0:
        x += c["partial"] * (2.7 * hz < 0.45 * sr) * np.sin(2 * math.pi * 2.7 * phi + 0.5)
    if p["knock"] > 0:
        rng = np.random.default_rng(7019 + int(seed))
        nb = max(8, int(0.03 * sr))
        burst_env = np.exp(-np.arange(nb) / (0.0035 * sr))
        clicks = np.zeros(n)
        for s0, vel in c["strikes"]:
            m = min(nb, n - s0)
            clicks[s0:s0 + m] += (rng.standard_normal(nb) * burst_env)[:m] * vel
        x += p["knock"] * 0.9 * _bandpass(clicks, p["knock_hz"], 1.4, sr)
    dr = p["drive"]
    if dr > 0:
        g = 1.0 + 6.0 * dr
        x = np.tanh(g * x) / math.tanh(g)
    if p["wet"] > 0:
        t = _bandpass(x, p["formant_hz"], p["formant_q"], sr)
        if p["formant2_hz"]:
            t = t + 0.6 * _bandpass(x, p["formant2_hz"], p["formant_q"] * 1.3, sr)
        t = np.tanh(float(p["formant_gain"]) * t)               # the tube is driven too
        x = (1.0 - p["wet"]) * x + p["wet"] * t
    x *= 10 ** (float(p["level_db"]) / 20)
    pk = float(np.max(np.abs(x)))
    if pk > 0.98:
        x *= 0.98 / pk
    x[np.abs(x) < 1e-25] = 0.0
    return np.vstack([x, x])


render = logdrum        # same entry-point name as the other voices
