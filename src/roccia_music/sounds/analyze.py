"""Analysis of one sound: what the AI needs to choose it without ears (port of the original anatomy script + the
drum-kit measurements: envelope, transient, pitch, distortion, bands, stereo, loudness)."""
from __future__ import annotations

import os

import numpy as np

from ..core.errors import MissingSound
from . import _measure as M

CLAP_TAGS = ["kick drum", "snare drum", "clap", "closed hi-hat", "open hi-hat", "crash cymbal", "808 bass", "sub bass",
             "reese bass", "distorted bass", "piano", "electric piano", "organ", "guitar", "strings", "brass", "choir",
             "vocal chop", "synth lead", "synth pad", "pluck", "bell", "whistle", "riser", "downlifter", "impact",
             "reverse cymbal", "noise sweep", "ambience", "field recording", "water", "percussion", "orchestral hit",
             "laser", "cheap toy sound", "high quality studio recording"]


def _load(ref_or_path: str) -> tuple[np.ndarray, int, str]:
    from .index import resolve
    p = resolve(ref_or_path)
    if os.path.isdir(p) or p.lower().endswith(".sfz"):
        raise MissingSound(f"{ref_or_path} is an instrument/folder, not one audio file",
                           hint="analyse one of its samples, or render a note with instrument_render first")
    try:
        import soundfile as sf
        x, sr = sf.read(p, dtype="float64", always_2d=True)
        return x.T, int(sr), p
    except Exception:
        from ..core.audio import SR, load
        return load(p), SR, p


def analyze_array(x: np.ndarray, sr: int, bpm: float | None = None) -> dict:
    """Same as analyze() on a (channels, n) array."""
    x = M.as2(x)
    m = x.mean(axis=0)
    n = len(m)
    dur = n / sr
    pk = float(np.abs(x).max()) if n else 0.0
    out: dict = {"duration_s": round(dur, 3), "sample_rate": sr, "channels": int(x.shape[0]),
                 "peak_db": round(M.db(pk), 2)}
    if n == 0 or pk < 1e-9:
        out["silent"] = True
        return out
    out["lufs"] = M.integrated_lufs(x[:2], sr)
    head = m[: int(0.2 * sr)]
    out["crest_db"] = round(M.db(pk) - M.db(np.sqrt((head ** 2).mean() + 1e-20)), 1)
    out.update(M.envelope_times(m, sr))
    seg = m[: int(min(n, 10 * sr))]
    out["bands"] = M.band_balance(seg, sr)
    out["band_edges_hz"] = M.BANDS
    out["centroid_hz"] = round(M.centroid(seg, sr))
    out["stereo_width_db"] = M.width_db(x[:2, : int(min(n, 10 * sr))]) if x.shape[0] > 1 else None
    out["clipped_samples"] = int((np.abs(x) > 0.999).sum())
    p = M.detect_pitch(m, sr)
    out["root_midi"] = p["midi"] if p["confidence"] >= 0.4 else None
    out["root_note"] = M.midi_name(out["root_midi"])
    out["root_hz"] = p["hz"] if out["root_midi"] is not None else None
    out["pitch_start_hz"] = p["start_hz"]
    out["pitch_confidence"] = p["confidence"]
    if out["root_midi"] is not None:
        out["cents_off"] = round((p["midi"] - round(p["midi"])) * 100, 1)
        out["harmonics_db"] = _harmonics(m, sr, p["hz"])
    # loop / tempo / key guesses for longer material
    out["is_loop"] = False
    out["bpm_guess"] = None
    out["key_guess"] = None
    if dur >= 1.5:
        from ..research import analyze as R
        try:
            t = R.tempo_array(m, sr)
            out["bpm_guess"] = t["bpm"]
            b = bpm or t["bpm"]
            beats = dur * b / 60
            whole = round(beats)
            tail = m[-int(0.05 * sr):]
            body = np.sqrt(np.mean(m ** 2)) + 1e-12
            sustained_end = np.sqrt(np.mean(tail ** 2)) / body > 0.25
            out["is_loop"] = bool(whole >= 4 and abs(beats - whole) < 0.03 * max(1, whole / 4) and sustained_end
                                  and t["confidence"] > 0.3)
            if out["is_loop"]:
                out["bars"] = round(beats / 4, 2)
        except Exception:
            pass
        try:
            k = R.key_array(m, sr)
            if k["confidence"] > 0.5:
                out["key_guess"] = k["key"]
        except Exception:
            pass
    return out


def _harmonics(m: np.ndarray, sr: int, f0: float | None) -> list[float] | None:
    """Level of harmonics 2..8 re the fundamental in the sustained part (distortion/brightness of a tone)."""
    if not f0:
        return None
    y = m[int(0.1 * sr): int(0.6 * sr)]
    if len(y) < 4096:
        return None
    nfft = 1 << 16
    S = np.abs(np.fft.rfft(y * np.hanning(len(y)), nfft))
    f = np.fft.rfftfreq(nfft, 1 / sr)

    def amp(k):
        sel = (f > k * f0 * 0.97) & (f < k * f0 * 1.03)
        return S[sel].max(initial=1e-12)
    a1 = amp(1)
    return [round(M.db(amp(k) / a1), 1) for k in range(2, 9) if k * f0 < sr / 2]


def analyze(ref_or_path: str, bpm: float | None = None, clap: bool = True) -> dict:
    """{"duration_s", "root_midi", "root_note", "pitch_confidence", "lufs", "peak_db", "crest_db",
    "attack_ms", "t20_ms" (time to -20 dB), "t60_ms", "bands": [7], "centroid_hz", "stereo_width",
    "is_loop": bool, "bpm_guess", "key_guess", "clap_tags": [[tag, score], ...]}.
    Ported from the original sound-analysis and drum-measurement code."""
    x, sr, p = _load(ref_or_path)
    out = {"path": p, **analyze_array(x, sr, bpm)}
    out["stereo_width"] = out.get("stereo_width_db")
    out["clap_tags"] = None
    if clap:
        from . import ear
        if ear.available():
            try:
                sims = ear.similarity([p], texts=CLAP_TAGS)[0]["texts"]
                out["clap_tags"] = sorted(([t, round(s, 3)] for t, s in sims.items()), key=lambda z: -z[1])[:6]
            except Exception as e:
                out["clap_note"] = f"CLAP failed: {e}"
        else:
            out["clap_note"] = "CLAP tags skipped: torch/transformers failed to import (reinstall the package: pip install -e .)"
    return out
