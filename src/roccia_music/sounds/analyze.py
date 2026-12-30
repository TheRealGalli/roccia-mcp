"""Analysis of one sound: what the AI needs to choose it without ears (port of the original anatomy script + the
drum-kit measurements: envelope, transient, pitch, distortion, bands, stereo, loudness)."""
from __future__ import annotations

import os

import numpy as np

from ..core.errors import MissingSound, RocciaError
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


def signal_checks(x):
    """Technical cues only. A single loud sample is not evidence of clipping."""
    if not x.size or not np.isfinite(x).all():
        return dict(flags=["empty_or_nonfinite"])
    if not x.any():
        return dict(flags=["silent"])
    flags = []
    mono_db = None
    if len(x) == 2:
        mid = (x[0]+x[1])*.5
        mono_db = round(float(10*np.log10(max(1e-12, np.mean(mid**2, dtype=np.float64) /
                                              max(1e-24, np.mean(x*x, dtype=np.float64))))), 2)
        if mono_db < -4:
            flags.append("check_mono")
    for ch in x:
        high = np.flatnonzero(np.abs(ch) >= .99996)
        if len(high) >= 3 and np.any((high[2:] - high[:-2] == 2) &
                                     (np.abs(ch[high[2:]] + ch[high[1:-1]] + ch[high[:-2]]) >= 2.99988)):
            flags.append("check_full_scale_run")
            break
    return dict(flags=flags, mono_vs_stereo_db=mono_db)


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


def articulation(x, sr, gate_ms, transpose=0):
    """Sample dry energy in source time. Transposition changes playback speed, not gain."""
    speed = 2 ** (transpose / 12)
    samples_ms = sr * speed / 1000
    data = M.as2(x)
    length = data.shape[1]
    end = max(1, round(samples_ms * gate_ms))
    heard = data[:, :end]
    if not heard.size or not np.isfinite(heard).all():
        return {"status": "invalid_source"}
    power = np.mean(heard ** 2, axis=0)
    hop = max(1, round(samples_ms * 10))
    n = len(power) // hop
    frames = power[:n*hop].reshape(n, hop).mean(axis=1) if n else np.array([power.mean()])
    peak = float(frames.max())
    if peak < 1e-12:
        return {"status": "silent_gate"}
    # Report dB against the strongest 10 ms in this note, preserving both channels.
    def relative(block):
        return round(float(10 * np.log10(max(1e-12, float(block.mean()) / peak))), 1)
    result = dict(status="ok", source_ms=round(length/samples_ms, 1), gate_ms=gate_ms,
                  peak_window_ms=round(int(frames.argmax())*hop/samples_ms, 1),
                  source_ends_early_ms=round(max(0, gate_ms-length/samples_ms), 1),
                  scope="Dry sampler, no loop, FX or release fade. Relative to the loudest 10 ms inside the gate.")
    if end < length:
        result["before_cut_db"] = relative(power[-hop:])
    for ms in (100, 300, 600):
        i = round(ms * samples_ms)
        if hop <= i <= len(power):
            result[f"at_{ms}ms_db"] = relative(power[i-hop:i])
    return result


def analyze(ref_or_path: str, bpm: float | None = None, clap: bool = True, *,
            gate_ms: float | None = None, transpose: float = 0, quality: bool = False) -> dict:
    """{"duration_s", "root_midi", "root_note", "pitch_confidence", "lufs", "peak_db", "crest_db",
    "attack_ms", "t20_ms" (time to -20 dB), "t60_ms", "bands": [7], "centroid_hz", "stereo_width",
    "is_loop": bool, "bpm_guess", "key_guess", "clap_tags": [[tag, score], ...]}.
    Ported from the original sound-analysis and drum-measurement code."""
    if gate_ms is not None and not 0 < gate_ms <= 60000:
        raise RocciaError("gate_ms must be positive and at most 60000")
    if not -48 <= transpose <= 48 or (transpose and gate_ms is None):
        raise RocciaError("Use transpose within -48..48 semitones together with gate_ms")
    if quality:
        from .index import resolve
        from .quality import inspect_file
        inspection = inspect_file(resolve(ref_or_path))
        if "nonfinite" in inspection["flags"] or "empty" in inspection["flags"]:
            return {"quality": inspection, "warnings": ["Unusable audio. Other measurements skipped."]}
    x, sr, p = _load(ref_or_path)
    out = {"path": p, **analyze_array(x, sr, bpm)}
    out["signal_checks"] = signal_checks(M.as2(x))
    out["stereo_width"] = out.get("stereo_width_db")
    if gate_ms is not None:
        out["articulation"] = articulation(x, sr, gate_ms, transpose)
    if quality:
        out["quality"] = inspection
        gate = out.get("articulation", {})
        if gate.get("status") == "silent_gate":
            inspection["actions"].append("No audible energy in this gate. Verify the pickup or try a longer note.")
        elif gate.get("before_cut_db", -120) > -12:
            inspection["actions"].append("Strong energy at note-off. Check the release in the phrase before shortening.")
        elif gate.get("source_ends_early_ms", 0) > 50:
            inspection["actions"].append("Source ends before note-off. If sustain is needed, compare a longer sample.")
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
