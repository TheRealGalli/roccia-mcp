"""Chop / slice / resample: start from any sound (a loop, a break, a rendered bus, a user sample) and turn it into a
playable kit or instrument.

  * detect_onsets   spectral-flux onset detection (numpy; librosa only as an optional backend if installed)
  * estimate_bpm    tempo from the autocorrelation of the onset envelope, refined on the onset times (numpy)
  * beat_grid       bpm + beat and downbeat times (numpy; Beat This! only as an opt-in backend if installed)
  * slice_audio     cut by onsets / grid (1/4, 1/8, 1/16 ...) / equal parts / transients snapped to the grid, with
                    zero-crossing snapping, short fades and tail trimming (alias: `slice`)
  * tag_pitch       YIN pitch (fx.pitched.detect_pitch) of each pitched slice
  * stretch_*       time-stretch to a project BPM (fx.stretch when available, else pedalboard.time_stretch)
  * kit_from_slices slices -> FLAC/WAV files + SFZ (one key per slice, chromatic from a root) + MIDI pattern that
                    replays the original order
  * resample_instrument  any sound -> multisample across a key range -> SFZ registered as a user instrument

All audio is float64 (2, n) at core.audio.SR unless a function takes `sr`. Everything here is our own code (CC0/Apache
like the rest of the package); the onset / tempo methods are the textbook ones (spectral flux, autocorrelation).
"""
from __future__ import annotations

import math
import os
import re

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError

DIVISIONS = {"1/1": 4.0, "1/2": 2.0, "1/4": 1.0, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125}
MODES = ("onsets", "grid", "equal", "transients+grid")
_NAMES = ["C", "Cs", "D", "Ds", "E", "F", "Fs", "G", "Gs", "A", "As", "B"]


# ----------------------------------------------------------------------------------------------- helpers
def _mono(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    return x if x.ndim == 1 else x.mean(axis=0)


def _st2(x) -> np.ndarray:
    from ..core.audio import to_stereo
    return to_stereo(np.asarray(x, dtype=np.float64))


def _note_midi(v) -> float:
    from ..core.notes import note_to_midi
    try:
        return float(note_to_midi(v))
    except Exception as e:
        raise RocciaError(f"not a note: {v!r}", hint='use a name like "C1", "F#3" or a MIDI number (C4 = 60)') from e


def note_file_name(midi: int) -> str:
    """MIDI -> file-safe note name with "s" for sharps (C4 = 60, 61 = Cs4), readable by sfz.note_value."""
    midi = int(midi)
    return f"{_NAMES[midi % 12]}{midi // 12 - 1}"


def _division_beats(div) -> float:
    """"1/16" -> 0.25 beats; "1/8t" (triplet) -> 1/3; "1/8." (dotted) -> 0.75; a number = beats."""
    if isinstance(div, (int, float)):
        return float(div)
    s = str(div).strip().lower()
    mul = 1.0
    if s.endswith("t"):
        s, mul = s[:-1], 2.0 / 3.0
    elif s.endswith("."):
        s, mul = s[:-1], 1.5
    if s in ("bar", "1"):
        s = "1/1"
    if s not in DIVISIONS:
        raise RocciaError(f"unknown division {div!r}", hint=f"use one of {list(DIVISIONS)} (add t for triplets, . for dotted)")
    return DIVISIONS[s] * mul


# ----------------------------------------------------------------------------------------------- onsets
def onset_envelope(x: np.ndarray, sr: int = SR, n_fft: int = 1024, hop: int = 256) -> tuple[np.ndarray, np.ndarray, float]:
    """Spectral flux of the log-magnitude spectrum (half-wave rectified). -> (flux, low-band flux < 150 Hz, frames/s).
    Frame t is centred on sample t * hop."""
    m = _mono(x)
    pk = float(np.max(np.abs(m))) if m.size else 0.0
    if pk <= 0:
        return np.zeros(1), np.zeros(1), sr / hop
    m = np.pad(np.pad(m / pk, (0, n_fft // 2), mode="reflect" if len(m) > n_fft // 2 else "constant"), (n_fft // 2, 0))
    nfr = 1 + max(0, (len(m) - n_fft) // hop)
    win = np.hanning(n_fft).astype(np.float32)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    low = freqs < 150
    flux = np.zeros(nfr)
    lflux = np.zeros(nfr)
    prev = np.zeros(len(freqs), dtype=np.float32)
    block = 2048
    for i0 in range(0, nfr, block):
        idx = np.arange(i0, min(nfr, i0 + block))
        fr = np.lib.stride_tricks.as_strided(m[idx[0] * hop:], shape=(len(idx), n_fft), strides=(hop * m.strides[0], m.strides[0]))
        L = np.log1p(100.0 * np.abs(np.fft.rfft(fr.astype(np.float32) * win, axis=1))).astype(np.float32)
        D = np.diff(np.vstack([prev[None, :], L]), axis=0)
        D = np.maximum(D, 0)
        flux[idx] = D.sum(axis=1)
        lflux[idx] = D[:, low].sum(axis=1)
        prev = L[-1]
    return flux, lflux, sr / hop


def _refine(m: np.ndarray, c: int, lo: int, hi: int, sr: int) -> int:
    """Sample position of the transient near frame centre c: the 1.3 ms block in [lo, hi) whose level (of the
    pre-emphasised signal, so bass and pads do not mask the hit) rises most above the mean of the 8 blocks before it,
    then the first sample a quarter of the way from that level to the local peak, minus 0.5 ms."""
    b = max(16, int(0.0013 * sr))
    H = 8
    lo, hi = max(0, lo), min(len(m), hi)
    if hi - lo < 2 * b:
        return max(0, min(c, len(m) - 1))
    nb = (hi - lo) // b
    s0 = lo - H * b
    seg = np.abs(np.diff(m[max(0, s0 - 1):lo + nb * b], prepend=0.0 if s0 <= 0 else m[s0 - 1]))
    if s0 > 0:
        seg = seg[1:]
    else:
        seg = np.concatenate([np.zeros(-s0), seg])
    E = np.sqrt(np.mean(seg.reshape(H + nb, b) ** 2, axis=1))
    cs = np.concatenate([[0.0], np.cumsum(E)])
    before = (cs[H:H + nb] - cs[0:nb]) / H
    floor = 1e-3 * (E.max() + 1e-12)
    k = int(np.argmax(E[H:] / (before + floor)))
    lev = before[k]
    a = lo + max(0, k - 1) * b
    sub = seg[H * b + max(0, k - 1) * b: H * b + min(nb, k + 3) * b]
    peak = float(sub.max()) if len(sub) else 0.0
    above = np.nonzero(sub > lev + 0.25 * (peak - lev))[0]
    i = a + int(above[0]) if len(above) else lo + k * b
    return max(0, i - int(0.0005 * sr))


def detect_onsets(x: np.ndarray, sr: int = SR, sensitivity: float = 0.5, min_gap_s: float = 0.03,
                  backend: str = "numpy") -> np.ndarray:
    """Onset sample indices (sorted ints) of a sound. sensitivity 0..1: higher finds softer hits (ghost notes, hats),
    lower keeps only the strong ones. min_gap_s: closest allowed onsets. backend "numpy" (default, own spectral flux),
    "librosa" (only if librosa is installed) or "auto" (librosa if installed, else numpy). Positions are refined to
    the start of the transient (sample accurate to ~1 ms)."""
    s = float(np.clip(sensitivity, 0.0, 1.0))
    m = _mono(x)
    if m.size == 0 or np.max(np.abs(m)) <= 0:
        return np.zeros(0, dtype=int)
    if backend in ("auto", "librosa"):
        try:
            import librosa  # optional backend, never required
            fr = librosa.onset.onset_detect(y=m.astype(np.float32), sr=sr, hop_length=256, backtrack=True,
                                            delta=0.02 + 0.3 * (1 - s), units="samples")
            return np.unique(np.asarray(fr, dtype=int))
        except ImportError:
            if backend == "librosa":
                raise RocciaError("librosa is not installed", hint='use backend="numpy" (default)') from None
    elif backend != "numpy":
        raise RocciaError(f"unknown onset backend {backend!r}", hint='"numpy", "librosa" or "auto"')
    hop, n_fft = 256, 1024
    flux, _, fps = onset_envelope(m, sr, n_fft, hop)
    if flux.max() <= 0:
        return np.zeros(0, dtype=int)
    env = flux / flux.max()
    w = max(1, int(math.ceil(0.03 * fps)))
    a = max(1, int(0.1 * fps))
    pad = np.pad(env, (w, w), mode="constant")
    local_max = np.lib.stride_tricks.sliding_window_view(pad, 2 * w + 1).max(axis=1)
    cs = np.concatenate([[0.0], np.cumsum(np.pad(env, (a, a), mode="edge"))])
    mean = (cs[2 * a + 1:] - cs[:-2 * a - 1]) / (2 * a + 1)
    delta = 0.005 + 0.2 * (1.0 - s) ** 2
    peaks = np.nonzero((env >= local_max) & (env >= mean + delta) & (env > 0))[0]
    out: list[int] = []
    gap = int(min_gap_s * sr)
    for t in peaks:
        c = int(t) * hop
        lo = c - 3 * n_fft // 4 if not out else max(c - 3 * n_fft // 4, out[-1] + gap)
        i = _refine(m, c, lo, c + n_fft // 2, sr)
        if out and i - out[-1] < gap:
            continue
        out.append(i)
    head = int(0.02 * sr)
    pk = float(np.abs(m).max())
    if (not out or out[0] > head) and np.abs(m[:head]).max() > 0.1 * pk:
        out.insert(0, _refine(m, 0, 0, min(head, out[0] - gap) if out else head, sr))   # the sound starts on a hit
    return np.asarray(out, dtype=int)


# ----------------------------------------------------------------------------------------------- tempo
def _acf(e: np.ndarray) -> np.ndarray:
    e = e - e.mean()
    n = len(e)
    N = 1 << (2 * n - 1).bit_length()
    F = np.fft.rfft(e, N)
    r = np.fft.irfft(F * np.conj(F), N)[:n]
    return r / r[0] if r[0] > 0 else r


def _interp(r: np.ndarray, lag: np.ndarray) -> np.ndarray:
    return np.interp(lag, np.arange(len(r)), r, right=0.0)


def _fit_period(times: np.ndarray, period: float) -> float | None:
    """Least-squares period from onset times lying near an eighth-note grid of `period` (s). None if too few."""
    if len(times) < 3:
        return None
    best = None
    for anchor in times[:4]:
        sub = period / 2
        k = np.round((times - anchor) / sub)
        r = (times - anchor) - k * sub
        ok = np.abs(r) < 0.12 * sub
        if ok.sum() >= 3 and np.ptp(k[ok]) * sub >= 1.5 * period and (best is None or ok.sum() > best[0]):
            kk, tt = k[ok], times[ok]
            a0, b = np.polyfit(kk, tt, 1)[::-1]
            res = np.abs(tt - (a0 + b * kk))
            good = res <= max(0.002, 3 * float(np.median(res)))     # drop off-grid hits (flams, late notes), refit
            if good.sum() >= 3 and np.ptp(kk[good]) * sub >= 1.5 * period:
                b = np.polyfit(kk[good], tt[good], 1)[0]
            best = (int(ok.sum()), 2 * b)
    if best is None:
        return None
    p = best[1]
    return p if abs(p / period - 1) < 0.03 else None


def estimate_bpm(x: np.ndarray, sr: int = SR, lo: float = 60.0, hi: float = 200.0, onsets: np.ndarray | None = None) -> dict:
    """Tempo of a loop/break. -> {"bpm", "confidence" 0..1, "raw_bpm"}. Autocorrelation of the spectral-flux envelope
    scored on a comb of lag multiples with a gentle prior around 120 bpm (octave errors are possible: hardtekk at
    170 may read as 85, then pass bpm yourself), refined by a least-squares fit on the onset times; snapped to an
    integer when within 0.15 bpm."""
    flux, _, fps = onset_envelope(x, sr)
    if len(flux) < int(2 * fps) or flux.max() <= 0:
        return {"bpm": None, "confidence": 0.0, "raw_bpm": None}
    r = _acf(flux)
    bpms = np.arange(lo, hi + 1e-9, 0.05)
    lags = 60.0 * fps / bpms
    score = sum(_interp(r, k * lags) / k for k in (1, 2, 3, 4))
    score = score * np.exp(-0.5 * (np.log2(bpms / 120.0) / 1.0) ** 2)
    i = int(np.argmax(score))
    bpm = float(bpms[i])
    conf = float(np.clip(_interp(r, np.array([lags[i]]))[0], 0, 1))
    if onsets is None:
        onsets = detect_onsets(x, sr)
    p = _fit_period(np.asarray(onsets) / sr, 60.0 / bpm)
    if p:
        bpm = 60.0 / p
    raw = bpm
    if abs(bpm - round(bpm)) < 0.15:
        bpm = float(round(bpm))
    return {"bpm": round(float(bpm), 2), "confidence": round(conf, 3), "raw_bpm": round(float(raw), 3)}


def beat_grid(x: np.ndarray, sr: int = SR, bpm: float | None = None, beats_per_bar: int = 4, backend: str = "numpy") -> dict:
    """Bar/beat grid. -> {"bpm", "beats_s", "downbeats_s", "first_downbeat_s", "confidence", "backend"}.
    numpy: phase = where the onset envelope lines up best with the beat period; downbeat = the beat phase with the
    most low-band (kick) onset energy. backend "beat_this" uses Beat This! (MIT) only if it is already installed
    (it may download its weights on first use); "auto" = beat_this if installed, else numpy."""
    if backend in ("auto", "beat_this"):
        try:
            from beat_this.inference import Audio2Beats  # optional, never required
            a2b = Audio2Beats(checkpoint_path="final0", device="cpu", dbn=False)
            beats, downs = a2b(_mono(x).astype(np.float32), sr)
            beats, downs = np.asarray(beats, float), np.asarray(downs, float)
            b = bpm or (60.0 / float(np.median(np.diff(beats))) if len(beats) > 1 else None)
            return {"bpm": round(b, 2) if b else None, "beats_s": [round(t, 4) for t in beats],
                    "downbeats_s": [round(t, 4) for t in downs], "first_downbeat_s": round(float(downs[0]), 4) if len(downs) else None,
                    "confidence": None, "backend": "beat_this"}
        except ImportError:
            if backend == "beat_this":
                raise RocciaError("Beat This! is not installed", hint='use backend="numpy" (default)') from None
    flux, lflux, fps = onset_envelope(x, sr)
    conf = None
    if bpm is None:
        est = estimate_bpm(x, sr)
        bpm, conf = est["bpm"], est["confidence"]
    if not bpm:
        return {"bpm": None, "beats_s": [], "downbeats_s": [], "first_downbeat_s": None, "confidence": 0.0, "backend": "numpy"}
    P = 60.0 / bpm * fps
    t = np.arange(len(flux))
    phases = np.arange(0, P, 0.5)
    sc = [float(np.interp(np.arange(ph, len(flux), P), t, flux).sum()) for ph in phases]
    ph = float(phases[int(np.argmax(sc))])
    beats = np.arange(ph, len(flux) - 1, P)
    lows = [float(np.interp(beats[k::beats_per_bar], t, lflux).sum()) for k in range(min(beats_per_bar, len(beats)))]
    k0 = int(np.argmax(lows)) if lows else 0
    beats_s = beats / fps
    downs = beats_s[k0::beats_per_bar]
    dur = len(_mono(x)) / sr
    return {"bpm": bpm, "beats_s": [round(float(b), 4) for b in beats_s if b < dur],
            "downbeats_s": [round(float(b), 4) for b in downs if b < dur],
            "first_downbeat_s": round(float(downs[0]), 4) if len(downs) else None, "confidence": conf, "backend": "numpy"}


# ----------------------------------------------------------------------------------------------- slicing
def _zero_cross_before(m: np.ndarray, i: int, max_back: int) -> int:
    """Nearest zero crossing at or before i (within max_back samples), else i."""
    if i <= 0 or i >= len(m):
        return max(0, min(i, len(m)))
    a = max(1, i - max_back)
    seg = m[a - 1:i + 1]
    zc = np.nonzero((np.sign(seg[:-1]) != np.sign(seg[1:])) | (seg[1:] == 0))[0]
    if not len(zc):
        return i
    j = a + int(zc[-1])
    return j if abs(m[j]) <= abs(m[j - 1]) else j - 1


def _finish(x: np.ndarray, m: np.ndarray, a: int, b: int, *, sr: int, snap_zero: bool, fade_in_ms: float,
            fade_out_ms: float, trim_db: float | None, global_peak: float) -> dict:
    if snap_zero:
        a = _zero_cross_before(m, a, int(0.001 * sr))
        bb = _zero_cross_before(m, b, int(0.001 * sr))
        b = bb if bb > a else b
    seg = x[:, a:b].copy()
    n = seg.shape[1]
    pk = float(np.abs(seg).max()) if n else 0.0
    if trim_db is not None and n and pk > 0:
        hop = max(1, int(0.001 * sr))
        e = np.abs(seg).max(axis=0)
        nb = (n + hop - 1) // hop
        env = np.pad(e, (0, nb * hop - n)).reshape(nb, hop).max(axis=1)
        ok = np.nonzero(env > pk * 10 ** (trim_db / 20))[0]
        end = min(n, (int(ok[-1]) + 1) * hop + int(fade_out_ms * sr / 1000)) if len(ok) else n
        seg = seg[:, :max(end, min(n, int(0.01 * sr)))]
        n = seg.shape[1]
    fi = min(n // 4, int(fade_in_ms * sr / 1000))
    fo = min(n // 4, int(fade_out_ms * sr / 1000))
    if fi > 0:
        seg[:, :fi] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(fi) / fi)
    if fo > 0:
        seg[:, n - fo:] *= 0.5 + 0.5 * np.cos(np.pi * (np.arange(fo) + 1) / fo)
    silent = pk <= max(1e-4, global_peak * 10 ** (-50 / 20))
    return {"start": int(a), "end": int(b), "start_s": round(a / sr, 5), "end_s": round(b / sr, 5),
            "dur_s": round(n / sr, 5), "peak_db": round(20 * math.log10(max(pk, 1e-12)), 2), "silent": bool(silent),
            "audio": seg}


def slice_audio(x: np.ndarray, mode: str = "onsets", sr: int = SR, bpm: float | None = None, division="1/16",
                n: int = 8, sensitivity: float = 0.5, offset_s: float | None = None, fade_in_ms: float = 1.0,
                fade_out_ms: float = 5.0, snap_zero: bool = True, trim_db: float | None = -60.0,
                min_len_s: float = 0.03, onsets: np.ndarray | None = None) -> list[dict]:
    """Cut a sound into slices. Each slice: {"index", "start", "end" (source samples of its slot), "start_s", "end_s",
    "dur_s" (length of the kept audio after tail trimming), "peak_db", "silent", "audio" (2, m)}.
    mode:
      "onsets"           one slice per detected hit (sensitivity 0..1); audio before the first hit becomes a slice
                         only if it is loud (a loop cut in the middle of a sound);
      "grid"             fixed steps of `division` ("1/4", "1/8", "1/16", "1/8t"...) at `bpm` (estimated if None),
                         starting at offset_s (default: the first hit if it falls in the first quarter of a step,
                         else 0); silent steps are kept and flagged so indices match grid positions;
      "equal"            n equal parts of the whole sound;
      "transients+grid"  grid lines moved to the nearest hit within a quarter step (max 35 ms): musical slots with
                         sample-accurate starts.
    Every slice starts on a zero crossing (looked for up to 1 ms earlier), gets a raised-cosine fade in/out and its
    trailing silence (below trim_db re. its peak) trimmed; trim_db=None keeps the full slot."""
    if mode not in MODES:
        raise RocciaError(f"unknown slice mode {mode!r}", hint=f"modes: {MODES}")
    x = _st2(x)
    m = x.mean(axis=0)
    N = x.shape[1]
    if N == 0:
        return []
    gp = float(np.abs(x).max())
    if mode != "equal" and onsets is None:
        onsets = detect_onsets(x, sr, sensitivity)
    min_len = int(min_len_s * sr)
    bounds: list[int]
    if mode == "equal":
        n = max(1, int(n))
        bounds = [int(round(k * N / n)) for k in range(n)]
    elif mode == "onsets":
        bounds = [int(i) for i in onsets]
        if not bounds:
            bounds = [0]
        elif bounds[0] > min_len and np.abs(x[:, :bounds[0]]).max() > 0.1 * gp:
            bounds = [0] + bounds
        merged = [bounds[0]]
        for b in bounds[1:]:
            if b - merged[-1] >= min_len:
                merged.append(b)
        bounds = merged
    else:
        if bpm is None:
            bpm = estimate_bpm(x, sr, onsets=onsets)["bpm"]
            if not bpm:
                raise RocciaError("cannot estimate the bpm of this sound", hint="pass bpm (or use mode='equal')")
        step = 60.0 / float(bpm) * _division_beats(division) * sr
        if offset_s is None:
            off = 0.0
            if len(onsets):
                ph = float(onsets[0]) % step
                off = ph if ph < 0.25 * step else 0.0
        else:
            off = float(offset_s) * sr
        bounds = []
        k = 0
        while off + k * step < N - min_len:
            bounds.append(int(round(off + k * step)))
            k += 1
        if mode == "transients+grid" and len(onsets):
            tol = min(0.25 * step, 0.035 * sr)
            on = np.asarray(onsets)
            snapped = []
            for g in bounds:
                j = int(np.argmin(np.abs(on - g)))
                snapped.append(int(on[j]) if abs(int(on[j]) - g) <= tol else g)
            bounds = sorted(set(snapped))
    ends = bounds[1:] + [N]
    out = []
    for i, (a, b) in enumerate(zip(bounds, ends, strict=True)):
        if b - a <= 0:
            continue
        s = _finish(x, m, a, b, sr=sr, snap_zero=snap_zero, fade_in_ms=fade_in_ms, fade_out_ms=fade_out_ms,
                    trim_db=trim_db, global_peak=gp)
        s["index"] = i
        out.append(s)
    return out


slice = slice_audio  # noqa: A001  (the name used in the plan; `slice_audio` avoids shadowing the builtin in user code)


def tag_pitch(slices: list[dict], min_dur_s: float = 0.06) -> list[dict]:
    """Add "pitch_midi" (float), "pitch_note" and "cents" to each pitched slice (YIN, fx.pitched.detect_pitch);
    unpitched slices (hats, noise, most snares) get pitch_midi None. In place; returns the list."""
    from ..core.notes import midi_to_note
    from ..fx.pitched import detect_pitch
    for s in slices:
        s["pitch_midi"] = None
        if s.get("silent") or s["audio"].shape[1] < int(min_dur_s * SR):
            continue
        try:
            p = detect_pitch(s["audio"], fmin=30, fmax=2000)
        except Exception:
            p = None
        if p is not None:
            s["pitch_midi"] = round(p, 2)
            s["pitch_note"] = midi_to_note(round(p))
            s["cents"] = round((p - round(p)) * 100, 1)
    return slices


# ----------------------------------------------------------------------------------------------- stretching
def stretch_to_bpm(x: np.ndarray, from_bpm: float, to_bpm: float, sr: int = SR) -> tuple[np.ndarray, str | None]:
    """Time-stretch (pitch kept) so material at from_bpm plays at to_bpm. Uses fx.stretch.stretch_to_bpm when
    present; else pedalboard.time_stretch; else plain resampling (pitch changes too: a warning says so).
    -> (audio, warning or None)."""
    x = _st2(x)
    if not from_bpm or not to_bpm or abs(from_bpm - to_bpm) < 1e-6:
        return x, None
    try:
        from ..fx import stretch as S
        return _st2(S.stretch_to_bpm(x, from_bpm, to_bpm, sr=sr)), None
    except (ImportError, AttributeError):
        pass
    try:
        from pedalboard import time_stretch
        y = time_stretch(np.ascontiguousarray(x, dtype=np.float32), float(sr), stretch_factor=float(to_bpm) / float(from_bpm),
                         transient_mode="crisp", high_quality=True)
        return _st2(np.asarray(y, dtype=np.float64)), None
    except Exception:
        import soxr
        y = soxr.resample(np.ascontiguousarray(x.T), sr * to_bpm / from_bpm, sr, quality="VHQ").T
        return _st2(y), "fx.stretch and pedalboard.time_stretch unavailable: resampled (the pitch moved with the tempo)"


def stretch_slices(slices: list[dict], from_bpm: float, to_bpm: float, sr: int = SR, fade_in_ms: float = 1.0,
                   fade_out_ms: float = 5.0) -> list[str]:
    """Slice-wise tempo change (ReCycle style): each slice is time-stretched on its own (pitch kept) and its position
    scaled by from_bpm / to_bpm, so every hit stays exactly on its new grid position (stretching a whole drum loop
    smears the timing of its hits). Fades are applied again. In place; returns warnings."""
    k = from_bpm / to_bpm
    warns = []
    for s in slices:
        a, w = stretch_to_bpm(s["audio"], from_bpm, to_bpm, sr)
        if w:
            warns.append(w)
        n = a.shape[1]
        fi, fo = min(n // 4, int(fade_in_ms * sr / 1000)), min(n // 4, int(fade_out_ms * sr / 1000))
        if fi > 0:
            a[:, :fi] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(fi) / fi)
        if fo > 0:
            a[:, n - fo:] *= 0.5 + 0.5 * np.cos(np.pi * (np.arange(fo) + 1) / fo)
        s["audio"] = a
        s["start"], s["end"] = int(round(s["start"] * k)), int(round(s["end"] * k))
        s["start_s"], s["end_s"] = round(s["start"] / sr, 5), round(s["end"] / sr, 5)
        s["dur_s"] = round(n / sr, 5)
        s["peak_db"] = round(20 * math.log10(max(float(np.abs(a).max()) if n else 0.0, 1e-12)), 2)
    return list(dict.fromkeys(warns))


# ----------------------------------------------------------------------------------------------- kit / SFZ / MIDI
def _slug(s: str) -> str:
    s = re.sub(r"[^a-z0-9_\-]+", "-", str(s).lower()).strip("-")
    return s or "chop"


def write_pattern_midi(pattern: list, path: str, bpm: float | None, time_unit: str) -> str:
    """[[start, midi, dur, vel 0..1], ...] -> type-0 MIDI file (tempo = bpm, or 120 when unknown)."""
    import mido
    tpb = 480
    tempo_bpm = float(bpm) if bpm else 120.0
    k = tpb if time_unit == "beats" else tpb * tempo_bpm / 60.0
    mf = mido.MidiFile(type=0, ticks_per_beat=tpb)
    tr = mido.MidiTrack()
    tr.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(tempo_bpm), time=0))
    evs = []
    for st, n, d, v in pattern:
        on = int(round(st * k))
        evs.append((on, 1, int(n), max(1, min(127, int(round(v * 127))))))
        evs.append((max(on + 1, int(round((st + d) * k))), 0, int(n), 0))
    evs.sort(key=lambda e: (e[0], e[1]))
    now = 0
    for tick, on, n, v in evs:
        tr.append(mido.Message("note_on" if on else "note_off", note=n, velocity=v, time=tick - now))
        now = tick
    tr.append(mido.MetaMessage("end_of_track", time=0))
    mf.tracks.append(tr)
    path = os.path.abspath(os.path.expanduser(path))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    mf.save(path)
    return path


def kit_from_slices(slices: list[dict], out_dir: str, name: str = "chop", root="C1", fmt: str = "flac",
                    bpm: float | None = None, sources: list[dict] | None = None, write_midi: bool = True,
                    skip_silent: bool = True, one_shot: bool = True, source_label: str = "") -> dict:
    """Write slices as audio files (+ .roccia.json manifests carrying the source licences) and an SFZ mapping one
    slice per key, chromatically up from `root` (default "C1" = MIDI 24; convention C4 = 60).
    The MIDI pattern replays the slices in their original order and timing (beats when bpm is known, else
    seconds), so the AI can play it back with instrument_render(instrument=<sfz>, notes=pattern, ...) or re-sequence
    it. -> {"sfz", "samples_dir", "slices": [...], "pattern", "pattern_time_unit", "midi", "root_midi"}."""
    from ..fx import _io
    if fmt not in ("flac", "wav"):
        raise RocciaError(f"unsupported format {fmt!r}", hint='"flac" or "wav"')
    name = _slug(name)
    root_midi = int(round(_note_midi(root)))
    keep = [s for s in slices if not (skip_silent and s.get("silent"))]
    if not keep:
        raise RocciaError("no audible slice to write", hint="raise sensitivity, change mode, or check the input level")
    if root_midi + len(keep) - 1 > 127:
        raise RocciaError(f"{len(keep)} slices do not fit from {root} to the top of the keyboard",
                          hint="use a lower root, a coarser division or fewer slices")
    out_dir = os.path.abspath(os.path.expanduser(out_dir))
    sdir = os.path.join(out_dir, f"{name}_samples")
    os.makedirs(sdir, exist_ok=True)
    rows, pattern = [], []
    k = (float(bpm) / 60.0) if bpm else 1.0
    unit = "beats" if bpm else "seconds"
    lines = ["// Generated by Roccia Music (instruments.chop.kit_from_slices). The licence follows the source sound"
             + (f" ({source_label})" if source_label else "") + "; see the .roccia.json manifests.",
             f"// {len(keep)} slices, one key each from {note_file_name(root_midi)} ({root_midi}); "
             f"original order = {name}_pattern.mid",
             "<control>", f"default_path={name}_samples/", "", "<global>"]
    if one_shot:
        lines.append("loop_mode=one_shot")
    lines.append("")
    for j, s in enumerate(keep):
        key = root_midi + j
        fn = f"{name}_{j + 1:02d}.{fmt}"
        params = {"slice_index": s["index"], "start_s": s["start_s"], "end_s": s["end_s"], "of": source_label}
        r = _io.write_part(s["audio"], os.path.join(sdir, fn), "instruments.chop", params, sources or [])
        row = {"index": s["index"], "key": key, "key_name": note_file_name(key), "file": r["path"],
               "start_s": s["start_s"], "end_s": s["end_s"], "dur_s": s["dur_s"], "peak_db": s["peak_db"]}
        if s.get("pitch_midi") is not None:
            row.update(pitch_midi=s["pitch_midi"], pitch_note=s.get("pitch_note"), cents=s.get("cents"))
        rows.append(row)
        slot = max(s["end_s"] - s["start_s"], 0.01)
        pattern.append([round(s["start_s"] * k, 4), key, round(slot * k, 4), 1.0])
        lines.append(f"<region> sample={fn} lokey={key} hikey={key} pitch_keycenter={key}")
    sfz = os.path.join(out_dir, f"{name}.sfz")
    with open(sfz, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    midi = write_pattern_midi(pattern, os.path.join(out_dir, f"{name}_pattern.mid"), bpm, unit) if write_midi else None
    return {"sfz": sfz, "samples_dir": sdir, "slices": rows, "pattern": pattern, "pattern_time_unit": unit,
            "midi": midi, "root_midi": root_midi}


# ----------------------------------------------------------------------------------------------- pipelines
def _load_region(input: str, start_s: float = 0.0, end_s: float | None = None) -> tuple[np.ndarray, list[dict], str]:
    from ..fx import _io
    path, sources = _io.source_of(input)
    from ..core.audio import load
    x = load(path)
    a = int(max(0.0, float(start_s or 0.0)) * SR)
    b = int(float(end_s) * SR) if end_s else x.shape[1]
    x = x[:, a:b]
    if x.shape[1] < int(0.02 * SR):
        raise RocciaError("the selected audio is shorter than 20 ms", hint="check start_s / end_s")
    label = input if _io.is_ref(input) else os.path.basename(path)
    return np.ascontiguousarray(x), sources, label


def chop_sound(input: str, out_dir: str, mode: str = "onsets", bpm: float | None = None, divisions=None,
               sensitivity: float = 0.5, to_bpm: float | None = None, root="C1", name: str | None = None,
               fmt: str = "flac", start_s: float = 0.0, end_s: float | None = None, register_as: str | None = None,
               tag_key: bool = True) -> dict:
    """Full chop pipeline (see instruments.mcp_tools.sample_chop for the contract)."""
    x, sources, label = _load_region(input, start_s, end_s)
    warnings: list[str] = []
    onsets = detect_onsets(x, SR, sensitivity)
    est = estimate_bpm(x, SR, onsets=onsets)
    src_bpm = float(bpm) if bpm else est["bpm"]
    bpm_source = "given" if bpm else ("estimated" if est["bpm"] else None)
    if mode in ("grid", "transients+grid") and not src_bpm:
        raise RocciaError("cannot estimate the bpm of this sound", hint="pass bpm (or use mode='onsets' / 'equal')")
    if bpm is None and est["bpm"] and est["confidence"] < 0.3:
        warnings.append(f"bpm estimate {est['bpm']} is uncertain (confidence {est['confidence']}): pass bpm if you know it")
    if to_bpm and not src_bpm:
        raise RocciaError("to_bpm needs the source bpm", hint="pass bpm (the tempo of the input)")
    division = divisions if divisions is not None else (8 if mode == "equal" else "1/16")
    kw = {"n": int(division)} if mode == "equal" else {"division": division}
    slices = slice_audio(x, mode, SR, bpm=src_bpm, sensitivity=sensitivity, onsets=onsets, **kw)
    tag_pitch(slices)
    play_bpm = src_bpm
    if to_bpm and abs(float(to_bpm) - src_bpm) > 1e-6:
        warnings += stretch_slices(slices, src_bpm, float(to_bpm))
        onsets = np.round(onsets * src_bpm / float(to_bpm)).astype(int)
        play_bpm = float(to_bpm)
    nm = _slug(name or os.path.splitext(os.path.basename(label.split(":")[-1]))[0] + "-chop")
    kit = kit_from_slices(slices, out_dir, nm, root=root, fmt=fmt, bpm=play_bpm, sources=sources, source_label=label)
    key = None
    if tag_key:
        try:
            from ..research.analyze import key_array
            k = key_array(x.mean(axis=0), SR)
            if k.get("key"):
                key = {"key": k["key"], "confidence": k["confidence"]}
        except Exception:
            key = None
    from ..core.manifest import write_manifest
    from ..fx._io import dedupe, jsonable
    params = {"input": label, "mode": mode, "bpm": bpm, "divisions": divisions, "sensitivity": sensitivity,
              "to_bpm": to_bpm, "root": root, "start_s": start_s, "end_s": end_s}
    write_manifest(kit["sfz"], "instruments.chop", params=jsonable(params), sources=dedupe(sources),
                   notes=[[float(v) for v in n] for n in kit["pattern"]], bpm=play_bpm, time_unit=kit["pattern_time_unit"])
    instrument = None
    if register_as:
        from . import catalog
        iid = _slug(register_as)
        lic = _licence_of(sources)
        catalog.register_user(iid, kit["sfz"], family="chop", licence=lic[0], credit=lic[1], release_s=0.02,
                              threshold_db=-60, notes=f"chop kit of {label}: one slice per key from {note_file_name(kit['root_midi'])}")
        instrument = iid
    n_silent = sum(1 for s in slices if s.get("silent"))
    if n_silent:
        warnings.append(f"{n_silent} silent slice(s) skipped (not mapped to keys; the pattern leaves them out)")
    return {"sfz": kit["sfz"], "instrument": instrument, "midi": kit["midi"], "slices": kit["slices"],
            "pattern": kit["pattern"], "pattern_time_unit": kit["pattern_time_unit"], "bpm": play_bpm,
            "source_bpm": src_bpm, "bpm_source": bpm_source, "bpm_confidence": est["confidence"], "key": key,
            "onsets_s": [round(i / SR, 4) for i in onsets], "mode": mode, "root_midi": kit["root_midi"],
            "warnings": warnings,
            "play_with": {"tool": "instrument_render", "instrument": instrument or kit["sfz"], "notes": "pattern",
                          "bpm": play_bpm, "time_unit": kit["pattern_time_unit"]}}


def _licence_of(sources: list[dict]) -> tuple[str, str]:
    """(licence, credit) for a registered instrument made from `sources`; unknown stays visibly unknown."""
    lics = list(dict.fromkeys(str(s.get("licence", "unknown")) for s in sources)) or ["unknown"]
    credits = "; ".join(dict.fromkeys(str(s.get("credit")) for s in sources if s.get("credit")))
    lic = lics[0] if len(lics) == 1 else "mixed:" + "+".join(lics)
    return ("user-declared:unknown" if lic == "unknown" else lic), credits


def resample_instrument(x: np.ndarray, out_dir: str, name: str, low="C1", high="C6", step_st: int = 3,
                        root_midi: float | None = None, sources: list[dict] | None = None, fmt: str = "flac",
                        max_len_s: float = 12.0, register: bool = True, source_label: str = "") -> dict:
    """Any sound -> a playable multisampled SFZ instrument: the sound is retuned (sampler-style resampling,
    fx.pitched.multisample) to every `step_st` semitones from low to high, written as <id>_<note>.<fmt>, mapped by
    instruments.sfz.write_sfz_from_names, and registered as a user instrument (Instrument(id) / instrument_render).
    root_midi: the note the sound plays (YIN-detected when None; unpitched sounds need it given, any value works).
    -> {"instrument", "sfz", "root_midi", "notes", "files", "warnings"}."""
    from ..core.audio import save
    from ..core.notes import midi_to_note
    from ..fx import _dsp
    from ..fx.pitched import detect_pitch, multisample
    from . import catalog
    from .sfz import write_sfz_from_names
    x = _st2(x)
    warnings: list[str] = []
    i0 = _dsp.onset(x, -50.0, 1.0)
    x = _dsp.trim_tail(x[:, i0:], -70.0)
    if x.shape[1] > int(max_len_s * SR):
        x = _dsp.fade(x[:, :int(max_len_s * SR)], 0, 0.05)
        warnings.append(f"sound cut to {max_len_s:g} s before multisampling")
    if root_midi is None:
        root_midi = detect_pitch(x)
        if root_midi is None:
            raise RocciaError("no stable pitch found in this sound",
                              hint="pass root (the note it plays); for unpitched sounds any root works, e.g. root='C4'")
    root_midi = float(root_midi)
    lo, hi = int(round(_note_midi(low))), int(round(_note_midi(high)))
    if hi < lo:
        lo, hi = hi, lo
    step = max(1, int(step_st))
    notes = list(range(lo, hi + 1, step))
    if notes[-1] != hi:
        notes.append(hi)
    if max(abs(n - root_midi) for n in notes) > 36:
        warnings.append("notes more than 3 octaves from the root sound very different (sampler-style resampling)")
    iid = _slug(name)
    out_dir = os.path.abspath(os.path.expanduser(out_dir))
    sdir = os.path.join(out_dir, f"{iid}_samples")
    os.makedirs(sdir, exist_ok=True)
    files = []
    for n in notes:
        y = multisample(x, root_midi, [float(n)])[float(n)]       # one note at a time: low RAM on long sounds
        pk = float(np.abs(y).max()) if y.size else 0.0
        if pk > 0.999:
            y = y * (0.98 / pk)
        files.append(save(y, os.path.join(sdir, f"{iid}_{note_file_name(n)}.{fmt}")))
    sfz = write_sfz_from_names(sdir, r"_(?P<n>[A-G]s?-?\d+)\.(?:flac|wav)$", os.path.join(out_dir, f"{iid}.sfz"))
    from ..core.manifest import write_manifest
    from ..fx._io import dedupe
    write_manifest(sfz, "instruments.chop.resample", params={"input": source_label, "low": low, "high": high,
                   "step_st": step, "root_midi": root_midi}, sources=dedupe(sources or []))
    lic, credit = _licence_of(sources or [])
    if register:
        catalog.register_user(iid, sfz, family="resampled", licence=lic, credit=credit,
                              range=[midi_to_note(lo), midi_to_note(hi)],
                              max_st=math.ceil(step / 2), release_s=0.2,
                              notes=f"resampled from {source_label or 'a sound'} (root {root_midi:.2f}), every {step} st")
    return {"instrument": iid if register else None, "sfz": sfz, "root_midi": round(root_midi, 3), "notes": notes,
            "files": files, "licence": lic, "warnings": warnings}


def resample_sound(input: str, out_dir: str, name: str, low="C1", high="C6", step_st: int = 3, root=None,
                   start_s: float = 0.0, end_s: float | None = None, fmt: str = "flac", max_len_s: float = 12.0) -> dict:
    """Pipeline behind the sample_resample tool: load (path or sound ref), cut start_s..end_s, resample_instrument."""
    x, sources, label = _load_region(input, start_s, end_s)
    rm = None if root in (None, "", "auto") else _note_midi(root)
    return resample_instrument(x, out_dir, name, low, high, step_st, rm, sources, fmt, max_len_s, True, label)
