"""Wavetables: build Surge XT `.wt` tables (from single-cycle WAVs or from recipes) and play them as a voice.

Three jobs, all pure numpy, deterministic, float64:
  * build a table  -> np.ndarray (frames, 2048), every frame one band-limited cycle, zero DC, peak 1:
        recipe_table("formant", frames=64)          # recipe sweeps (see RECIPES / list_recipes())
        plaits_bank(1) / plaits_bank(2)              # the two 8x8 additive / "formantish" banks, 64 frames
        cycles_table(wav_paths_or_folder, frames=64) # any single-cycle WAVs (e.g. the AKWF-FREE set, CC0),
                                                     # resampled to 2048, phase-aligned, sorted by spectral centroid
  * save / load the Surge XT format -> write_wt(path, table, fmt="int16"|"float32"), read_wt(path)
  * play it -> render(notes, preset="formant_vox") or render(notes, table=my_table, ...) -> float64 (2, n) at SR

Surge `.wt` layout (little-endian): b"vawt", uint32 samples per frame (power of 2, 2..4096), uint16 frame count
(1..512), uint16 flags (0x04 = int16 data else float32, 0x08 = int16 uses the full range else peak 2**14,
0x10 = a NUL-terminated "<wtmeta>" XML block follows the data), then frames * size samples.

Band-limiting: every recipe is drawn 8x oversampled, then its spectrum is cut at `max_harmonic` (with a short
raised-cosine taper to tame Gibbs ringing) and inverse-FFT'd to 2048 samples, so a frame never holds energy at or
above harmonic 1024 (Nyquist of the frame) nor at DC. bandlimit_check(table) verifies this by FFT. When playing,
each note gets its own copy cut at 0.45*SR / f0 (no aliasing at any pitch).

The recipe formulas of the "Plaits-style" families (sine / quadra / comb / pair / tri_stack / drawbars / trisaw /
sawtri / burst / bandpass_formant / formant / digi_formant / pulse / sine_power and the 8x8 bank layouts) are a
numpy port of plaits/resources/wavetables.py from https://github.com/pichenettes/eurorack (re-read 2026-12-14),
generalised from 128 to 2048 samples, made continuous in their parameter, and band-limited as above. The "sync",
"pwm", "harmonic_sweep", "odd_sweep" recipes and all of the voice / file code are our own (Apache-2.0, Roccia
Industries). Tables this module generates are our output: CC0-1.0. Original notice of the ported file:

    Copyright 2016 Emilie Gillet.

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
    from roccia_music.synth.voices import wavetable as wt
    x = wt.render([(0, "A2", 0.5), (0.5, "C3", 0.5, 0.9)], preset="sync_lead", seed=1)   # (2, n) float64
    t = wt.recipe_table("pwm", frames=32); wt.write_wt("pwm.wt", t)                       # load it in Surge XT
    t = wt.cycles_table("/path/to/AKWF/AKWF_hvoice", frames=64)                           # vowel morph from WAVs
    x = wt.render([(0, 48, 2.0)], table=t, position=(0.0, 1.0), position_time_s=2.0)
A note is (start_s, midi_or_name, dur_s[, vel 0..1]) or a dict with keys start/note/dur/vel.
"""
from __future__ import annotations

import functools
import math
import os
import struct
from pathlib import Path

import numpy as np

from ...core.audio import SR
from ...core.errors import RocciaError
from ...core.notes import midi_to_hz, note_to_midi

CREDIT = "Roccia Music wavetable voice (recipes partly ported from Plaits wavetables.py, MIT, (c) 2016 Emilie Gillet)"
LICENCE = "CC0-1.0"            # the tables and audio this module generates are our own output
NOTICE = ("synth/voices/wavetable.py ports wavetable recipes from plaits/resources/wavetables.py "
          "(https://github.com/pichenettes/eurorack), Copyright 2016 Emilie Gillet, MIT License.")

FRAME = 2048                   # samples per frame (Surge XT's common size)
OS = 8                         # oversampling when drawing a recipe before band-limiting
MAX_HARMONIC = 512             # default band limit of generated frames (harmonic number)
_FLAG_INT16, _FLAG_FULL, _FLAG_META = 0x04, 0x08, 0x10
_PEAK = 10 ** (-0.3 / 20)


# ------------------------------------------------------------------ spectral helpers

def _taper(n_bins: int, max_h: int) -> np.ndarray:
    """gain per rfft bin: 0 at DC, 1 up to 0.8*max_h, raised-cosine down to 0 at max_h, 0 above (and at Nyquist)."""
    k = np.arange(n_bins, dtype=np.float64)
    g = np.ones(n_bins)
    lo = 0.8 * max_h
    mid = (k > lo) & (k <= max_h)
    g[mid] = 0.5 * (1.0 + np.cos(np.pi * (k[mid] - lo) / max(max_h - lo, 1e-9)))
    g[k > max_h] = 0.0
    g[0] = 0.0
    g[-1] = 0.0                                                # Nyquist bin of the target frame
    return g


def band_limit(x: np.ndarray, max_harmonic: int = MAX_HARMONIC, size: int = FRAME, normalize: bool = True) -> np.ndarray:
    """One period (any length, last axis) -> `size` samples holding only harmonics 1..max_harmonic (tapered), no DC.
    Works on (n,) or (frames, n). normalize=True scales every frame to peak 1."""
    x = np.asarray(x, dtype=np.float64)
    max_h = int(min(max(1, max_harmonic), size // 2 - 1))
    X = np.fft.rfft(x, axis=-1) * (size / x.shape[-1])
    nb = size // 2 + 1
    Y = np.zeros(x.shape[:-1] + (nb,), dtype=np.complex128)
    m = min(nb, X.shape[-1])
    Y[..., :m] = X[..., :m]
    y = np.fft.irfft(Y * _taper(nb, max_h), n=size, axis=-1)
    if normalize:
        pk = np.max(np.abs(y), axis=-1, keepdims=True)
        y = y / np.where(pk > 1e-12, pk, 1.0)
    y[np.abs(y) < 1e-15] = 0.0
    return y


def spectral_centroid(frame: np.ndarray) -> float:
    """Brightness of one cycle, in harmonic numbers (power-weighted mean harmonic, DC ignored)."""
    S = np.abs(np.fft.rfft(np.asarray(frame, dtype=np.float64)))[1:] ** 2
    k = np.arange(1, S.shape[0] + 1)
    return float(np.sum(k * S) / max(float(np.sum(S)), 1e-30))


def bandlimit_check(table: np.ndarray, max_harmonic: int | None = None) -> dict:
    """FFT check of a table (frames, size): {"ok", "max_dc", "nyquist", "above_ratio", "highest_harmonic"}.
    ok = no DC, nothing at the frame's Nyquist bin, and (if max_harmonic given) < -100 dB of energy above it."""
    t = np.atleast_2d(np.asarray(table, dtype=np.float64))
    X = np.abs(np.fft.rfft(t, axis=-1)) / t.shape[-1]
    P = X ** 2
    tot = np.maximum(P[:, 1:].sum(axis=1), 1e-30)
    above = 0.0 if max_harmonic is None else float(np.max(P[:, int(max_harmonic) + 1:].sum(axis=1) / tot))
    nz = np.nonzero((X > 1e-7).any(axis=0))[0]
    out = {"max_dc": float(np.max(np.abs(t.mean(axis=1)))), "nyquist": float(np.max(X[:, -1])),
           "above_ratio": above, "highest_harmonic": int(nz[-1]) if nz.size else 0}
    out["ok"] = bool(out["max_dc"] < 1e-6 and out["nyquist"] < 1e-6 and above < 1e-10)
    return out


# ------------------------------------------------------------------ recipes (drawn at FRAME * OS samples)

_N = FRAME * OS
_T = np.arange(_N, dtype=np.float64) / _N


def _sine(f: float, hmax: float) -> np.ndarray:
    """Plaits `sine`: sin(2 pi f t) over one frame; silent if f >= hmax (the band limit)."""
    return np.zeros(_N) if f >= hmax else np.sin(2 * np.pi * _T * f)


def _saw(n: int, f: float, hmax: float) -> np.ndarray:
    return sum((_sine((i + 1) * f, hmax) / (i + 1) for i in range(int(n))), np.zeros(_N))


def _tri(n: int, f: float, hmax: float) -> np.ndarray:
    return sum((_sine((2 * i + 1) * f, hmax) / (2 * i + 1) ** 2 for i in range(int(n))), np.zeros(_N))


def _pulse(duty: float) -> np.ndarray:
    return np.where(_T < duty, 1.0, -1.0)


def _formant(index: float, hmax: float, digital: bool = False) -> np.ndarray:
    f1 = 3.9 * (index + 1) / 8.0
    f2 = f1 * (1.0 - math.cos(f1 * math.pi * 0.8))
    a1 = (1.0 - _T) ** 0.2 * np.exp(-4.0 * _T)
    a2 = (1.0 - _T) ** 0.2 * np.exp(-2.0 * _T)
    d = (lambda s: np.arctan(s * 8.0) / np.pi) if digital else (lambda s: s)
    m = (3.2, 4.1, 2.9, 0.7, 0.7) if digital else (3.0, 4.0, 2.8, 1.5, 1.7)
    y = d(_sine(1 + m[0] * f1, hmax)) * a1 + d(_sine(1 + m[1] * f2, hmax)) * a2 * m[3] \
        + d(_sine(1 + m[2] * (f1 + f2), hmax)) * a2 * m[4]
    return y - (y.max() + y.min()) / 2.0


def _drawbars(bars: str, hmax: float) -> np.ndarray:
    pipes = (1.0, 3.0, 2.0, 4.0, 6.0, 8.0, 10.0, 12.0, 16.0)
    return sum((int(b) / 8.0 * _sine(f, hmax) for b, f in zip(bars, pipes, strict=True)), np.zeros(_N))


def _sync(ratio: float) -> np.ndarray:
    """hard sync: a slave saw at `ratio` x the master, reset at each master cycle (our recipe)."""
    ph = (_T * ratio) % 1.0
    return 1.0 - 2.0 * ph


def _dup_gain(p: float) -> float:
    """Plaits uses 0.25 when the 2nd component sits on harmonic 1 and 1.0 otherwise; ramp 1 -> 1.5 so a continuous
    sweep has no jump between frames (bank values 1, 1.5, 2... are unchanged)."""
    return 0.25 + 0.75 * min(1.0, max(0.0, (p - 1.0) / 0.5))


def _wave(kind: str, p: float, hmax: float) -> np.ndarray:
    """one cycle of family `kind` at continuous parameter p (meaning per family, see RECIPES)."""
    if kind == "harmonic_sweep":                 # sine -> full saw: p = number of harmonics (fractional fades in)
        n = int(p)
        return _saw(n, 1, hmax) + (p - n) * _sine(n + 1, hmax) / (n + 1)
    if kind == "odd_sweep":                      # sine -> square
        n = int(p)
        sq = sum((_sine(2 * i + 1, hmax) / (2 * i + 1) for i in range(n)), np.zeros(_N))
        return sq + (p - n) * _sine(2 * n + 1, hmax) / (2 * n + 1)
    if kind == "sync":
        return _sync(p)
    if kind == "pwm":
        return _pulse(p)
    if kind == "formant":
        return _formant(p, hmax)
    if kind == "digi_formant":
        return _formant(p, hmax, digital=True)
    if kind == "burst":                          # Plaits burst(duty)
        return np.where(_T < p ** 0.5, 1.0, 0.0) * _sine(1.0 / p, hmax)
    if kind == "bandpass_formant":
        return _sine(p * 1.5, hmax) * (1.0 - _T) * 0.5
    if kind == "trisaw":
        return _tri(80, 1, hmax) + _saw(80, p, hmax) * _dup_gain(p) * 0.5
    if kind == "sine_power":
        x = _sine(1, hmax) + _saw(16, 1, hmax)
        return np.sign(x) * np.abs(x) ** (2.0 ** p)
    if kind == "sine":
        return _sine(p, hmax)
    if kind == "quadra":
        n = int(p)
        return sum((_sine(2 * n + 2 * h + 1, hmax) * a for h, a in enumerate((1, 0.5, 1, 0.5))), np.zeros(_N))
    if kind == "comb":
        return sum((_sine(i + 1, hmax) for i in range(int(p))), np.zeros(_N))
    if kind == "pair":
        n = int(p)
        return sum(((_sine(i + 1, hmax) + 0.5 * _sine((i + 1) * 4, hmax)) * (i + 0.5) / (n - 1.0) for i in range(n)),
                   np.zeros(_N))
    if kind == "tri_stack":
        n = int(p)
        return sum((_tri(15 + 5 * n, i + n / 3, hmax) for i in range(n)), np.zeros(_N))
    if kind == "sawtri":
        return _saw(80, 1, hmax) * 0.5 + _tri(80, p, hmax) * _dup_gain(p)
    if kind == "square_pulse":
        return _pulse(p)
    raise RocciaError(f"unknown wave family {kind!r}")


# recipe id -> (family, p_start, p_end, curve, description). curve "lin" or "log" (geometric) sweep over frames.
RECIPES: dict[str, tuple] = {
    "harmonic_sweep": ("harmonic_sweep", 1.0, 64.0, "log", "sine -> bright saw, adding harmonics one by one"),
    "odd_sweep": ("odd_sweep", 1.0, 40.0, "log", "sine -> hollow square (odd harmonics only)"),
    "sync": ("sync", 1.0, 8.0, "log", "hard-sync saw, slave 1x -> 8x: the classic tearing sync lead sweep"),
    "pwm": ("pwm", 0.5, 0.03, "lin", "pulse width 50% (square) -> 3% (thin, nasal): PWM"),
    "formant": ("formant", 0.0, 7.0, "lin", "vowel-like formant waves, dark 'oo' -> open 'ah/ee'"),
    "digi_formant": ("digi_formant", 0.0, 7.0, "lin", "saturated, buzzy digital formants (gritty vocal)"),
    "burst": ("burst", 0.5, 1 / 32.0, "log", "sine bursts in a gate: hollow -> whistling resonant peak"),
    "bandpass_formant": ("bandpass_formant", 2.0, 16.0, "log", "decaying sine at 3x..24x: band-pass resonance sweep"),
    "trisaw": ("trisaw", 1.0, 8.0, "lin", "triangle + saw at a rising harmonic: soft -> metallic"),
    "sine_power": ("sine_power", 0.0, 7.0, "lin", "sine+saw bent by a power curve: round -> spiky, thin"),
}

# Plaits bank layouts: 8 families x 8 waves each (in order), wavetable index = family * 8 + wave.
_BANKS = {
    1: [("sine", [1, 2, 3, 4, 5, 6, 7, 8]), ("sine", [2, 3, 4, 6, 8, 12, 16, 24]),
        ("quadra", [2, 3, 4, 6, 8, 12, 16, 24]), ("comb", [2, 3, 5, 8, 13, 21, 34, 55]),
        ("pair", [2, 4, 6, 8, 10, 12, 14, 16]), ("tri_stack", [2, 4, 6, 8, 10, 12, 14, 16]),
        ("drawbars", ["688600000", "686040000", "666806000", "655550600", "665560060", "688500888", "660000888",
                      "060000046"]),
        ("drawbars", ["867000006", "888876788", "668744354", "448644054", "327645222", "204675300", "002478500",
                      "002050321"])],
    2: [("trisaw", [1, 1.5, 2, 3, 4, 4.5, 5, 8]), ("sawtri", [1, 1.5, 2, 3, 4, 4.5, 5, 8]),
        ("burst", [0.5, 0.4, 1 / 3.0, 0.25, 0.2, 0.125, 1 / 16.0, 1 / 32.0]),
        ("bandpass_formant", [2.0, 3.0, 4.0, 6.0, 8.0, 9.0, 10.0, 16.0]), ("formant", list(range(8))),
        ("digi_formant", list(range(8))), ("square_pulse", [0.5, 0.4, 1 / 3.0, 0.25, 0.2, 0.125, 1 / 16.0, 1 / 32.0]),
        ("sine_power", list(range(8)))],
}


def list_recipes() -> list[dict]:
    """[{"id", "notes"}] for every recipe usable in recipe_table() (plus "plaits_bank1" / "plaits_bank2")."""
    out = [{"id": k, "notes": v[4]} for k, v in RECIPES.items()]
    out += [{"id": "plaits_bank1", "notes": "64 frames, 8 additive families x 8: harmonics, quadra, comb, pairs, "
                                            "triangle stacks, 16 organ drawbar settings"},
            {"id": "plaits_bank2", "notes": "64 frames, 8 'formantish' families x 8: tri/saw mixes, bursts, "
                                            "band-pass formants, vowel formants, digital formants, pulses, sine powers"}]
    return out


def _check_frames(frames: int) -> int:
    frames = int(frames)
    if not 1 <= frames <= 512:
        raise RocciaError("frames must be 1..512 (Surge XT limit); 16-256 is the useful range")
    return frames


def recipe_table(recipe: str, frames: int = 64, max_harmonic: int = MAX_HARMONIC) -> np.ndarray:
    """Build a morphing table (frames, 2048) from a recipe id (see list_recipes()). Frame 0 = start of the sweep,
    last frame = end. Band-limited to `max_harmonic`, zero DC, each frame peak 1. Deterministic (no randomness)."""
    if recipe in ("plaits_bank1", "plaits_bank2"):
        return plaits_bank(int(recipe[-1]), max_harmonic)
    if recipe not in RECIPES:
        raise RocciaError(f"unknown wavetable recipe {recipe!r}; choose one of {[r['id'] for r in list_recipes()]}")
    fam, a, b, curve, _ = RECIPES[recipe]
    frames = _check_frames(frames)
    u = np.linspace(0.0, 1.0, frames) if frames > 1 else np.zeros(1)
    ps = a * (b / a) ** u if curve == "log" else a + (b - a) * u
    hmax = float(min(max_harmonic, FRAME // 2 - 1) + 1)
    raw = np.stack([_wave(fam, float(p), hmax) for p in ps])
    return band_limit(raw, max_harmonic)


@functools.lru_cache(maxsize=24)
def _cached_recipe(recipe: str, frames: int, max_harmonic: int) -> np.ndarray:
    t = recipe_table(recipe, frames=frames, max_harmonic=max_harmonic)
    t.flags.writeable = False
    return t


def plaits_bank(bank: int = 1, max_harmonic: int = MAX_HARMONIC) -> np.ndarray:
    """The 64-frame Plaits-style bank 1 (additive) or 2 (formantish), (64, 2048), in the original order."""
    if bank not in _BANKS:
        raise RocciaError("bank must be 1 or 2")
    hmax = float(min(max_harmonic, FRAME // 2 - 1) + 1)
    raw = []
    for fam, args in _BANKS[bank]:
        for p in args:
            raw.append(_drawbars(p, hmax) if fam == "drawbars" else _wave(fam, float(p), hmax))
    raw = np.stack(raw)
    raw -= raw.mean(axis=1, keepdims=True)
    return band_limit(raw, max_harmonic)


# ------------------------------------------------------------------ tables from single-cycle WAVs (e.g. AKWF)

def _align(frames: np.ndarray) -> np.ndarray:
    """rotate every frame so its fundamental starts like a sine (phase -pi/2): smooth morphs between frames."""
    X = np.fft.rfft(frames, axis=-1)
    k = np.arange(X.shape[-1])
    for i in range(X.shape[0]):
        a1 = abs(X[i, 1])
        if a1 > 0.01 * np.max(np.abs(X[i, 1:])):
            d = np.angle(X[i, 1]) + np.pi / 2
            X[i] *= np.exp(-1j * k * d)
    return np.fft.irfft(X, n=frames.shape[-1], axis=-1)


def _resize(t: np.ndarray, frames: int) -> np.ndarray:
    """pick (or linearly interpolate) `frames` frames evenly along the existing order."""
    pos = np.linspace(0, t.shape[0] - 1, frames)
    i0 = np.floor(pos).astype(int)
    i1 = np.minimum(i0 + 1, t.shape[0] - 1)
    fr = (pos - i0)[:, None]
    if t.shape[0] >= frames:                      # enough material: take the nearest real frames, no blends
        return t[np.round(pos).astype(int)]
    return (1 - fr) * t[i0] + fr * t[i1]


def cycles_table(source, frames: int = 64, max_harmonic: int = MAX_HARMONIC, sort: str = "centroid",
                 align: bool = True, dedupe: float = 0.999, limit: int = 2000) -> tuple[np.ndarray, dict]:
    """Table from single-cycle WAV files: a folder (all *.wav inside, recursively), one file, or a list of files.

    Each file is read whole as ONE cycle (any length, e.g. AKWF's 600 samples), mixed to mono, resampled to 2048 by
    FFT (exactly periodic), band-limited to max_harmonic, DC removed, peak 1. align=True rotates every cycle so its
    fundamental phase matches (smooth morphing); near-duplicates (correlation > dedupe) are dropped; then the cycles
    are sorted by spectral centroid (sort="centroid", dark -> bright, the morph order) or kept in file-name order
    (sort="name"), and `frames` are picked evenly along that order (interpolated if there are fewer cycles).
    Returns (table (frames, 2048), info {"files": [...used, in table order...], "centroids": [...], "skipped": n})."""
    import soundfile as sf
    frames = _check_frames(frames)
    if isinstance(source, (str, os.PathLike)):
        p = Path(source)
        files = sorted(p.rglob("*.wav")) if p.is_dir() else [p]
    else:
        files = [Path(f) for f in source]
    files = [f for f in files if f.suffix.lower() == ".wav"][: int(limit)]
    if not files:
        raise RocciaError(f"no .wav files in {source!r}")
    cyc, names, skipped = [], [], 0
    for f in files:                                       # one small file at a time
        try:
            x, _ = sf.read(str(f), dtype="float64", always_2d=True)
        except Exception:
            skipped += 1
            continue
        x = x.mean(axis=1)
        if x.shape[0] < 16 or not np.isfinite(x).all() or np.max(np.abs(x - x.mean())) < 1e-4:
            skipped += 1
            continue
        cyc.append(band_limit(x, max_harmonic))
        names.append(f.name)
    if not cyc:
        raise RocciaError("no usable single-cycle WAVs")
    t = np.stack(cyc)
    if align:
        t = band_limit(_align(t), max_harmonic)
    keep = []                                             # drop near-duplicates (polarity-insensitive)
    nrm = t / np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-12)
    for i in range(t.shape[0]):
        if not keep or np.max(np.abs(nrm[keep] @ nrm[i])) < dedupe:
            keep.append(i)
    skipped += t.shape[0] - len(keep)
    t, names = t[keep], [names[i] for i in keep]
    cents = np.array([spectral_centroid(f) for f in t])
    order = np.argsort(cents, kind="stable") if sort == "centroid" else np.arange(t.shape[0])
    t, names, cents = t[order], [names[i] for i in order], cents[order]
    pick = np.round(np.linspace(0, t.shape[0] - 1, frames)).astype(int) if t.shape[0] >= frames else None
    out = band_limit(_resize(t, frames), max_harmonic)
    used = [names[i] for i in pick] if pick is not None else names
    return out, {"files": used, "centroids": [round(float(c), 3) for c in (cents[pick] if pick is not None else cents)],
                 "skipped": skipped}


# ------------------------------------------------------------------ Surge XT .wt file I/O

def write_wt(path, table: np.ndarray, fmt: str = "int16", metadata: str | None = None) -> str:
    """Write a Surge XT wavetable. table: (frames, size) with size a power of 2 in 2..4096, frames 1..512.
    fmt "int16" (full 16-bit range, frames scaled together so the loudest sample hits 32767) or "float32".
    metadata: optional XML body put inside <wtmeta>...</wtmeta>. Returns the path."""
    t = np.atleast_2d(np.asarray(table, dtype=np.float64))
    nf, size = t.shape
    if size < 2 or size > 4096 or size & (size - 1):
        raise RocciaError("frame size must be a power of 2 between 2 and 4096")
    _check_frames(nf)
    if not np.isfinite(t).all():
        raise RocciaError("table has NaN/inf")
    flags = 0
    if fmt == "int16":
        flags |= _FLAG_INT16 | _FLAG_FULL
        pk = max(float(np.max(np.abs(t))), 1e-12)
        data = np.round(t / pk * 32767.0).astype("<i2").tobytes()
    elif fmt == "float32":
        data = t.astype("<f4").tobytes()
    else:
        raise RocciaError("fmt must be 'int16' or 'float32'")
    meta = b""
    if metadata is not None:
        flags |= _FLAG_META
        meta = f"<wtmeta>{metadata}</wtmeta>".encode() + b"\x00"
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(b"vawt" + struct.pack("<IHH", size, nf, flags) + data + meta)
    return str(path)


def read_wt(path) -> tuple[np.ndarray, dict]:
    """Read a Surge XT .wt -> (table float64 (frames, size) in -1..1, {"size", "frames", "flags", "format",
    "metadata"}). int16 without the full-range flag is scaled from 2**14 = 1.0 (Surge convention)."""
    b = Path(path).read_bytes()
    if len(b) < 12 or b[:4] != b"vawt":
        raise RocciaError(f"{path}: not a Surge .wt file (no 'vawt' tag)")
    size, nf, flags = struct.unpack("<IHH", b[4:12])
    w = 2 if flags & _FLAG_INT16 else 4
    n = size * nf * w
    if len(b) < 12 + n:
        raise RocciaError(f"{path}: truncated ({len(b)} bytes, need {12 + n})")
    if flags & _FLAG_INT16:
        t = np.frombuffer(b[12:12 + n], dtype="<i2").astype(np.float64) / (32767.0 if flags & _FLAG_FULL else 16384.0)
    else:
        t = np.frombuffer(b[12:12 + n], dtype="<f4").astype(np.float64)
    meta = b[12 + n:].split(b"\x00")[0].decode("utf-8", "replace") if flags & _FLAG_META else None
    return t.reshape(nf, size), {"size": size, "frames": nf, "flags": flags,
                                 "format": "int16" if flags & _FLAG_INT16 else "float32", "metadata": meta}


# ------------------------------------------------------------------ the voice

# position: (start, end) 0..1 across the table; position_time_s: glide time start -> end (exponential-ish);
# lfo_hz / lfo_depth: sine LFO on position; unison / detune_cents / width: stacked voices spread in stereo.
PRESETS: dict[str, dict] = {
    "formant_vox": {"recipe": "formant", "position": (0.05, 0.6), "position_time_s": 1.2, "lfo_hz": 0.0,
                    "lfo_depth": 0.0, "unison": 3, "detune_cents": 9.0, "width": 0.6,
                    "adsr": (0.04, 0.3, 0.8, 0.35), "range": [36, 84],
                    "notes": "talking vowel pad/lead: the formant opens 'oo' -> 'ah' over 1.2 s; hyper/trance vox"},
    "sync_lead": {"recipe": "sync", "position": (0.75, 0.15), "position_time_s": 0.35, "lfo_hz": 0.0,
                  "lfo_depth": 0.0, "unison": 2, "detune_cents": 7.0, "width": 0.5,
                  "adsr": (0.003, 0.25, 0.85, 0.12), "range": [40, 88],
                  "notes": "aggressive hard-sync lead: each note starts screaming and settles down; hardtekk / rave"},
    "pwm_pad": {"recipe": "pwm", "position": (0.2, 0.2), "position_time_s": 0.0, "lfo_hz": 0.35,
                "lfo_depth": 0.35, "unison": 4, "detune_cents": 12.0, "width": 0.9,
                "adsr": (0.35, 0.5, 0.8, 1.0), "range": [36, 84],
                "notes": "warm moving PWM pad (slow LFO on pulse width, 4 voices, wide); chords and beds"},
    "organ_bank": {"recipe": "plaits_bank1", "position": (0.9, 0.9), "position_time_s": 0.0, "lfo_hz": 0.0,
                   "lfo_depth": 0.0, "unison": 1, "detune_cents": 0.0, "width": 0.0,
                   "adsr": (0.005, 0.1, 1.0, 0.08), "range": [36, 96],
                   "notes": "clean drawbar organ (Plaits-style bank 1, drawbar row); stabs, bounce chords"},
    "harmonic_pluck": {"recipe": "harmonic_sweep", "position": (1.0, 0.1), "position_time_s": 0.25, "lfo_hz": 0.0,
                       "lfo_depth": 0.0, "unison": 2, "detune_cents": 5.0, "width": 0.5,
                       "adsr": (0.002, 0.35, 0.0, 0.2), "range": [36, 96],
                       "notes": "bright pluck closing to a sine (harmonics fade out like a filter); arps, melodies"},
    "digital_grit": {"recipe": "digi_formant", "position": (0.0, 1.0), "position_time_s": 2.0, "lfo_hz": 3.0,
                     "lfo_depth": 0.08, "unison": 2, "detune_cents": 10.0, "width": 0.7,
                     "adsr": (0.01, 0.4, 0.7, 0.3), "range": [28, 72],
                     "notes": "buzzy digital formant bass/lead sweeping its vowel; growly, video-game-ish"},
}


def list_presets() -> list[dict]:
    """[{"id", "recipe", "notes", "range"}] for every preset."""
    return [{"id": k, "recipe": v["recipe"], "notes": v["notes"], "range": v["range"]} for k, v in PRESETS.items()]


def _parse_notes(notes) -> list[tuple]:
    ns = []
    for i, nt in enumerate(notes or []):
        if isinstance(nt, dict):
            nt = (nt.get("start", nt.get("t", 0.0)), nt.get("note", nt.get("midi")), nt.get("dur", nt.get("d")),
                  nt.get("vel", 0.8))
        try:
            t, m, d = float(nt[0]), float(note_to_midi(nt[1])), float(nt[2])
            v = float(nt[3]) if len(nt) > 3 and nt[3] is not None else 0.8
        except (TypeError, ValueError, IndexError) as e:
            raise RocciaError(f"note {i}: expected (start_s, note, dur_s[, vel]) - {e}") from None
        if d <= 0 or t < 0 or not (0 <= m <= 135):
            raise RocciaError(f"note {i}: start must be >= 0, duration > 0, note in MIDI range")
        ns.append((t, m, d, min(1.0, max(0.0, v))))
    return ns


def _adsr(n: int, on: int, a: int, d: int, s: float, r: int) -> np.ndarray:
    i = np.arange(n, dtype=np.float64)
    e = np.where(i < a, i / max(a, 1), s + (1 - s) * np.exp(-np.maximum(i - a, 0) / max(d / 4.0, 1.0)))
    if a == 0:
        e = s + (1 - s) * np.exp(-i / max(d / 4.0, 1.0))
    lvl = float(e[min(on, n) - 1]) if on > 0 else 0.0
    rel = i >= on
    e[rel] = lvl * np.maximum(1.0 - (i[rel] - on) / max(r, 1), 0.0) ** 2
    return e


def _frame_index(nf: int, size: int, pos: np.ndarray) -> tuple:
    """frame part of the 2-D lookup (shared by all unison voices of a note): flat row offsets + blend."""
    fpos = np.clip(pos, 0.0, 1.0) * (nf - 1)
    i0 = np.minimum(fpos.astype(np.int64), nf - 1)
    i1 = np.minimum(i0 + 1, nf - 1)
    return i0 * size, i1 * size, fpos - i0


def _osc(tb: np.ndarray, phase: np.ndarray, pos) -> np.ndarray:
    """2-D linear interpolation: phase 0..1 within the cycle, pos 0..1 across frames (or a _frame_index tuple)."""
    nf, size = tb.shape
    r0, r1, b = _frame_index(nf, size, pos) if not isinstance(pos, tuple) else pos
    x = (phase % 1.0) * size
    j0 = x.astype(np.int64)
    a = x - j0
    j0 %= size
    j1 = j0 + 1
    j1[j1 == size] = 0
    flat = tb.reshape(-1)
    s0 = flat.take(r0 + j0)
    s0 += a * (flat.take(r0 + j1) - s0)
    s1 = flat.take(r1 + j0)
    s1 += a * (flat.take(r1 + j1) - s1)
    s1 -= s0
    s1 *= b
    s0 += s1
    return s0


def _mip(tb: np.ndarray, hmax: int) -> np.ndarray:
    """table cut at `hmax` harmonics and FFT-upsampled (x2/x4 when hmax is high) so the linear interpolation in _osc
    keeps its images > ~30 dB further down: low notes of bright tables stay alias-free too."""
    size = tb.shape[1]
    up = 1
    while up < 4 and size * up < 8 * hmax:
        up *= 2
    return band_limit(tb, hmax, size=size * up, normalize=False)


def _hmax_for(f_top: float, size: int) -> int:
    """highest harmonic allowed for a top frequency f_top, floored to a 1/6-octave grid (few mips, never above)."""
    h = int(max(1, min(size // 2 - 1, 0.45 * SR / f_top)))
    if h > 16:
        h = int(2 ** (math.floor(math.log2(h) * 6) / 6))
    return h


def render(notes, preset: str | None = "formant_vox", *, table: np.ndarray | str | None = None, seed: int = 0,
           position: tuple | float | None = None, position_time_s: float | None = None, lfo_hz: float | None = None,
           lfo_depth: float | None = None, unison: int | None = None, detune_cents: float | None = None,
           width: float | None = None, adsr: tuple | None = None, tail_s: float | None = None,
           gain_db: float = -6.0) -> np.ndarray:
    """Play notes on a wavetable -> float64 (2, n) at SR, peak <= -0.3 dBFS (scaled down only if needed).

    notes: [(start_s, midi_or_name, dur_s[, vel 0..1]), ...]. preset: one of PRESETS (gives table + defaults);
    table: override with a (frames, size) array or a path to a .wt file (then preset only gives defaults; preset=None
    uses neutral defaults). position: frame position 0..1, a number or (start, end) swept in position_time_s per
    note. lfo_hz / lfo_depth: sine LFO on position. unison 1..8 voices detuned +-detune_cents, spread by width 0..1.
    adsr: (attack_s, decay_s, sustain 0..1, release_s); tail_s: extra time after the last note (default: the release
    time; if shorter, notes cut by the end get a 5 ms fade, never a click). Deterministic for a given seed (start phases, detune jitter).
    Every note uses a copy of the table band-limited to 0.45*SR / its highest frequency: alias-free at any pitch."""
    if preset and preset not in PRESETS:
        raise RocciaError(f"unknown wavetable preset {preset!r}; choose one of {sorted(PRESETS)}")
    p = dict(PRESETS[preset]) if preset else {"position": (0.0, 0.0), "position_time_s": 0.0, "lfo_hz": 0.0,
                                              "lfo_depth": 0.0, "unison": 1, "detune_cents": 0.0, "width": 0.0,
                                              "adsr": (0.005, 0.2, 0.8, 0.1)}
    if table is None:
        if not preset:
            raise RocciaError("give a preset or a table")
        tb = _cached_recipe(p["recipe"], 64, FRAME // 2 - 1)
    elif isinstance(table, (str, os.PathLike)):
        tb = read_wt(table)[0]
    else:
        tb = np.atleast_2d(np.asarray(table, dtype=np.float64))
    if not np.isfinite(tb).all():
        raise RocciaError("table has NaN/inf")
    pos = p["position"] if position is None else position
    p0, p1 = (float(pos), float(pos)) if np.isscalar(pos) else (float(pos[0]), float(pos[1]))
    pt = p["position_time_s"] if position_time_s is None else max(0.0, float(position_time_s))
    lf = p["lfo_hz"] if lfo_hz is None else float(lfo_hz)
    ld = p["lfo_depth"] if lfo_depth is None else float(lfo_depth)
    uni = int(min(8, max(1, p["unison"] if unison is None else unison)))
    det = p["detune_cents"] if detune_cents is None else float(detune_cents)
    wid = float(np.clip(p["width"] if width is None else width, 0.0, 1.0))
    A, D, S, R = p["adsr"] if adsr is None else adsr
    ns = _parse_notes(notes)
    tail = float(R) if tail_s is None else max(0.0, float(tail_s))
    end = max((t + d for t, _, d, _ in ns), default=0.0) + tail
    out = np.zeros((2, int(round(end * SR)) + 1))
    rng = np.random.default_rng([90210, int(seed)])
    spread = np.linspace(-1.0, 1.0, uni) if uni > 1 else np.zeros(1)
    mips: dict[int, np.ndarray] = {}
    for t, m, d, v in ns:
        j = int(round(t * SR))
        on, r = int(round(d * SR)), int(round(max(R, 0.002) * SR))
        n = min(on + r, out.shape[1] - j)
        if n <= 0:
            continue
        f0 = midi_to_hz(m)
        hmax = _hmax_for(f0 * 2 ** (abs(det) * 1.1 / 1200.0 + 0.01), tb.shape[1])
        if hmax not in mips:
            mips[hmax] = _mip(tb, hmax)
        mt = mips[hmax]
        i = np.arange(n, dtype=np.float64)
        sweep = p1 + (p0 - p1) * np.exp(-i / (pt * SR / 4.0)) if pt > 0 else np.full(n, p1)
        lfo_ph = float(rng.uniform(0, 2 * np.pi))
        posn = sweep + ld * np.sin(2 * np.pi * lf * i / SR + lfo_ph) if ld else sweep
        fidx = _frame_index(mt.shape[0], mt.shape[1], posn)
        env = _adsr(n, min(on, n), int(round(A * SR)), int(round(max(D, 0.001) * SR)), float(S), r) * v ** 1.2
        if n < on + r:                                    # cut by the end of the buffer: short fade, no click
            k = min(n, int(0.005 * SR))
            env[n - k:] *= np.linspace(1.0, 0.0, k)
        for s in spread:
            cents = s * det + float(rng.uniform(-1.0, 1.0)) * det * 0.1
            ph = float(rng.uniform(0, 1)) + i * (f0 * 2 ** (cents / 1200.0) / SR)
            y = _osc(mt, ph, fidx) * env / math.sqrt(uni)
            pan = 0.5 + 0.5 * s * wid                     # equal-power pan, exactly 1/1 in the centre
            gl, gr = (1.0, 1.0) if pan == 0.5 else (math.cos(pan * math.pi / 2) * math.sqrt(2),
                                                    math.sin(pan * math.pi / 2) * math.sqrt(2))
            out[0, j:j + n] += y * gl
            out[1, j:j + n] += y * gr
    out *= 10 ** (gain_db / 20)
    pk = float(np.max(np.abs(out))) if out.size else 0.0
    if pk > _PEAK:
        out *= _PEAK / pk
    out[np.abs(out) < 1e-15] = 0.0                        # no denormals downstream
    return out
