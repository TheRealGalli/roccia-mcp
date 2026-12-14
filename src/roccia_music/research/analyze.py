"""Reference analysis: tempo, key, form, drum patterns and a full report. numpy only (soxr for resampling); Demucs
separation is optional (research.separate). Local files only; references are for analysis, never for the music."""
from __future__ import annotations

import math
import os

import numpy as np

from ..sounds import _measure as M

FPS_SR = 16000      # analysis sample rate for onset / chroma work
HOP = 160           # 10 ms frames -> 100 fps
N_FFT = 1024

MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])   # Krumhansl-Kessler
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def _load(path: str, sr: int | None = None) -> tuple[np.ndarray, int]:
    """(channels, n) float64 at the file's rate (or resampled to sr)."""
    p = os.path.abspath(os.path.expanduser(path))
    if p.startswith(("pack:", "starter:", "user:")) or not os.path.exists(p):
        from ..sounds.index import resolve
        p = resolve(path)
    try:
        import soundfile as sf
        x, fsr = sf.read(p, dtype="float64", always_2d=True)
        x = x.T
    except Exception:
        from ..core.audio import SR, load
        x, fsr = load(p), SR
    if sr and fsr != sr:
        x = _resample(x, fsr, sr)
        fsr = sr
    return x, int(fsr)


def _resample(x: np.ndarray, sr_in: int, sr_out: int) -> np.ndarray:
    import soxr
    x = np.atleast_2d(x)
    return soxr.resample(np.ascontiguousarray(x.T), sr_in, sr_out, quality="HQ").T.astype(np.float64)


def _mono16(m: np.ndarray, sr: int) -> np.ndarray:
    m = np.asarray(m, dtype=np.float64)
    return m if sr == FPS_SR else _resample(m[None, :], sr, FPS_SR)[0]


def onset_envelope(m: np.ndarray, sr: int, lo_hz: float = 0, hi_hz: float = 8000) -> np.ndarray:
    """Log-magnitude spectral flux (half-wave rectified), 100 frames/s, mean-removed and normalised."""
    y = _mono16(m, sr)
    S = M.stft_mag(y, N_FFT, HOP)
    f = np.fft.rfftfreq(N_FFT, 1 / FPS_SR)
    sel = (f >= lo_hz) & (f <= hi_hz)
    L = np.log1p(1000 * S[:, sel].astype(np.float64))
    flux = np.maximum(0, np.diff(L, axis=0)).sum(axis=1)
    flux = np.concatenate([[0.0], flux])
    k = 50
    if len(flux) > k:
        flux = flux - np.convolve(flux, np.ones(k) / k, mode="same")
    flux = np.maximum(flux, 0)
    return flux / (flux.std() + 1e-12)


def _ac(env: np.ndarray) -> np.ndarray:
    n = len(env)
    nf = 1 << int(math.ceil(math.log2(2 * n)))
    F = np.fft.rfft(env - env.mean(), nf)
    ac = np.fft.irfft(np.abs(F) ** 2, nf)[:n]
    ac /= ac[0] + 1e-12
    return ac / (1 - np.arange(n) / n + 1e-3)   # unbias (finite length)


def _interp(a: np.ndarray, x: float) -> float:
    i = int(x)
    if i + 1 >= len(a) or i < 0:
        return 0.0
    t = x - i
    return float(a[i] * (1 - t) + a[i + 1] * t)


def _score(ac: np.ndarray, bpm: float, fps: float, k_max: int) -> float:
    L = 60 * fps / bpm
    ks = [k for k in range(1, k_max + 1) if k * L < len(ac) - 2]
    if not ks:
        return 0.0
    # peak picking tolerance: max over +-1 frame around each multiple
    return float(np.mean([max(_interp(ac, k * L + d) for d in (-0.5, 0, 0.5)) for k in ks]))


def tempo_array(m: np.ndarray, sr: int, bpm_range: tuple[float, float] = (60, 200)) -> dict:
    env = onset_envelope(m, sr)
    fps = FPS_SR / HOP
    if len(env) < 2 * fps:
        return {"bpm": None, "confidence": 0.0, "alternatives": [], "beat_times_s": [], "downbeat_offset_s": 0.0}
    ac = _ac(env)
    lo, hi = bpm_range
    grid = np.arange(lo, hi + 1e-9, 0.5)
    sc = np.array([_score(ac, b, fps, 4) for b in grid])
    prior = np.exp(-0.5 * (np.log2(grid / 120.0) / 0.9) ** 2)     # mild preference for 120-ish (octave errors)
    best = float(grid[int(np.argmax(sc * (0.75 + 0.25 * prior)))])
    fine = np.arange(best - 1.5, best + 1.5 + 1e-9, 0.02)
    k_max = int(max(4, min(32, (len(env) / fps) / (60 / best) / 2)))
    fs = np.array([_score(ac, b, fps, k_max) for b in fine])
    bpm = float(fine[int(np.argmax(fs))])
    conf = float(np.clip(np.max(sc), 0, 1))
    # beat phase: offset maximising onset energy on the grid
    period = 60 * fps / bpm
    phases = np.arange(0, period, 0.5)
    tot = [sum(_interp(env, ph + i * period) for i in range(int((len(env) - ph) / period))) for ph in phases]
    ph = float(phases[int(np.argmax(tot))])
    beats = [round((ph + i * period) / fps, 4) for i in range(int((len(env) - ph) / period))]
    # downbeat: of the 4 beat positions, the one with the strongest low-frequency onsets
    low = onset_envelope(m, sr, 0, 150)
    acc = [np.mean([_interp(low, ph + (j + 4 * i) * period) for i in range(max(1, len(beats) // 4))]) for j in range(4)]
    db_idx = int(np.argmax(acc))
    alts = [round(b, 2) for b in (bpm / 2, bpm * 2) if bpm_range[0] / 1.5 <= b <= bpm_range[1] * 1.5]
    return {"bpm": round(bpm, 2), "confidence": round(conf, 3), "alternatives": alts, "beat_times_s": beats[:64],
            "downbeat_offset_s": round(beats[db_idx] if beats and db_idx < len(beats) else 0.0, 4)}


def tempo(path: str, bpm_range: tuple[float, float] = (60, 200)) -> dict:
    """{"bpm", "confidence", "alternatives": [half/double], "beat_times_s": [...first 64], "downbeat_offset_s"}
    (onset-strength autocorrelation + comb; numpy only)."""
    x, sr = _load(path)
    return tempo_array(x.mean(axis=0), sr, bpm_range)


def chroma(m: np.ndarray, sr: int) -> np.ndarray:
    """12-bin pitch-class profile (C..B) of the whole signal, 55 Hz - 2 kHz, per-frame normalised."""
    y = _mono16(m, sr)
    n_fft, hop = 8192, 2048
    S = M.stft_mag(y, n_fft, hop).astype(np.float64)
    f = np.fft.rfftfreq(n_fft, 1 / FPS_SR)
    sel = (f >= 55) & (f <= 2000)
    midi = 69 + 12 * np.log2(f[sel] / 440.0)
    pc = np.mod(np.round(midi), 12).astype(int)
    w = np.exp(-0.5 * ((midi - np.round(midi)) / 0.25) ** 2)   # bins near a semitone centre count more
    P = S[:, sel] ** 2 * w
    frames = np.zeros((S.shape[0], 12))
    for k in range(12):
        frames[:, k] = P[:, pc == k].sum(axis=1)
    e = frames.sum(axis=1, keepdims=True)
    keep = e[:, 0] > 1e-6 * e.max()
    frames = frames[keep] / e[keep]
    c = frames.mean(axis=0) if len(frames) else np.zeros(12)
    return c


def key_array(m: np.ndarray, sr: int) -> dict:
    c = chroma(m, sr)
    if c.sum() <= 0:
        return {"key": None, "confidence": 0.0, "alternatives": []}
    scores = []
    for mode, prof in (("major", MAJOR), ("minor", MINOR)):
        for t in range(12):
            r = np.corrcoef(c, np.roll(prof, t))[0, 1]
            scores.append((float(r), f"{M.KEY_NAMES[t]} {mode}"))
    scores.sort(reverse=True)
    best, second = scores[0], scores[1]
    conf = float(np.clip(best[0], 0, 1))
    return {"key": best[1], "confidence": round(conf, 3), "margin": round(best[0] - second[0], 3),
            "alternatives": [k for _, k in scores[1:4]], "chroma": [round(float(v), 4) for v in c]}


def key(path: str) -> dict:
    """{"key": "G minor", "confidence", "alternatives": [...]} (chroma + Krumhansl/Temperley profiles)."""
    x, sr = _load(path)
    return key_array(x.mean(axis=0), sr)


def _bar_features(x: np.ndarray, sr: int, bar_s: float, offset_s: float = 0.0) -> tuple[np.ndarray, np.ndarray, list]:
    m = x.mean(axis=0)
    n_bars = int((len(m) / sr - offset_s) // bar_s)
    loud, bands, edges = [], [], []
    for b in range(n_bars):
        a = int((offset_s + b * bar_s) * sr)
        z = int((offset_s + (b + 1) * bar_s) * sr)
        seg = m[a:z]
        loud.append(M.db(np.sqrt(np.mean(seg ** 2) + 1e-20)))
        bb = M.band_balance(seg, sr)
        bands.append([v if v is not None else -60 for v in bb])
        edges.append((a / sr, z / sr))
    return np.array(loud), np.array(bands), edges


def _segments(loud: np.ndarray, bands: np.ndarray, min_bars: int = 2, jump_db: float = 3.0) -> list[int]:
    """Boundaries (bar indices) where the mean of the next w bars differs from the previous w bars."""
    n = len(loud)
    if n < 2 * min_bars:
        return []
    feat = np.column_stack([loud, bands * 0.5])
    nov = np.zeros(n)
    for b in range(min_bars, n - min_bars + 1):
        w = min(4, b, n - b)
        before = feat[b - w:b].mean(axis=0)
        after = feat[b:b + w].mean(axis=0)
        d_loud = abs(after[0] - before[0])
        d_band = float(np.sqrt(np.mean((after[1:] - before[1:]) ** 2)))
        nov[b] = max(d_loud / jump_db, d_band / (jump_db * 0.5))
    peaks = [b for b in range(1, n) if nov[b] >= 1.0 and nov[b] >= nov[b - 1] and (b + 1 >= n or nov[b] >= nov[b + 1])]
    cuts = []
    for b in sorted(peaks, key=lambda b: -nov[b]):
        if all(abs(b - c) >= min_bars for c in cuts):
            cuts.append(int(b))
    cuts.sort()
    # merge neighbours that ended up alike (gradual changes split twice)
    merged = []
    bounds = [0] + cuts + [n]
    for i, c in enumerate(cuts):
        a, z = bounds[i], bounds[i + 2]
        left, right = feat[a:c].mean(axis=0), feat[c:z].mean(axis=0)
        if abs(left[0] - right[0]) >= jump_db * 0.66 or np.sqrt(np.mean((left[1:] - right[1:]) ** 2)) >= jump_db * 0.4:
            merged.append(c)
    return merged


def form_array(x: np.ndarray, sr: int, bpm: float | None = None, offset_s: float = 0.0) -> dict:
    x = M.as2(x)
    m = x.mean(axis=0)
    if not bpm:
        t = tempo_array(m, sr)
        bpm = t["bpm"] or 120.0
        offset_s = t["downbeat_offset_s"] if offset_s == 0.0 else offset_s
    bar_s = 4 * 60.0 / bpm
    loud, bands, edges = _bar_features(x, sr, bar_s, offset_s)
    n = len(loud)
    if n == 0:
        return {"bpm": bpm, "bar_s": bar_s, "sections": [], "per_bar_db": []}
    cuts = _segments(loud, bands)
    bounds = [0] + cuts + [n]
    secs = []
    for a, b in zip(bounds[:-1], bounds[1:], strict=True):
        s0, s1 = edges[a][0], edges[b - 1][1]
        seg = x[:, int(s0 * sr):int(s1 * sr)]
        secs.append({"start_s": round(s0, 3), "end_s": round(s1, 3), "start_bar": a, "bars": b - a,
                     "lufs": M.integrated_lufs(seg[:2], sr), "rms_db": round(float(np.mean(loud[a:b])), 2),
                     "bands": [round(float(v), 1) for v in bands[a:b].mean(axis=0)]})
    top = max(s["rms_db"] for s in secs)
    for i, s in enumerate(secs):
        if s["rms_db"] >= top - 2.0:
            s["label"] = "drop"
        elif i == 0:
            s["label"] = "intro"
        elif i == len(secs) - 1:
            s["label"] = "outro"
        elif secs[i + 1]["rms_db"] >= top - 2.0 and s["rms_db"] > secs[i - 1]["rms_db"] + 1:
            s["label"] = "build"
        else:
            s["label"] = "break"
    return {"bpm": bpm, "bar_s": round(bar_s, 4), "offset_s": offset_s, "sections": secs,
            "per_bar_db": [round(float(v), 2) for v in loud]}


def form(path: str, bpm: float | None = None) -> dict:
    """Sections from self-similarity novelty + loudness: [{"start_s", "end_s", "start_bar", "bars", "label": "intro"|"drop"|
    "break"|"outro"|..., "lufs", "bands"}], plus the per-bar loudness curve."""
    x, sr = _load(path)
    return form_array(x, sr, bpm)


BANDS_DRUM = {"kick": (30, 120), "snare": (150, 2500), "hat": (6000, 11000)}


def drum_pattern_array(x: np.ndarray, sr: int, bpm: float, bars: list[int] | None = None, offset_s: float = 0.0) -> dict:
    m = M.as2(x).mean(axis=0)
    y = m if sr == 22050 else _resample(m[None, :], sr, 22050)[0]
    fsr = 22050
    n_fft, hop = 1024, 110      # ~5 ms
    S = M.stft_mag(y, n_fft, hop).astype(np.float64)
    f = np.fft.rfftfreq(n_fft, 1 / fsr)
    fps = fsr / hop
    step_s = 60.0 / bpm / 4
    n_bars = int((len(y) / fsr - offset_s) // (16 * step_s))
    bars = [b for b in (bars if bars is not None else range(min(n_bars, 8))) if 0 <= b < n_bars]
    out: dict = {"bpm": bpm, "offset_s": offset_s, "bars": bars}
    confs = []
    for name, (lo, hi) in BANDS_DRUM.items():
        e = np.log1p(1000 * S[:, (f >= lo) & (f < hi)].sum(axis=1))
        on = np.maximum(0, np.diff(e, prepend=float(e.min())))
        ref = np.percentile(on, 99.5) + 1e-9
        pats = []
        strengths = []
        for b in bars:
            p = ""
            for s in range(16):
                t = offset_s + (b * 16 + s) * step_s
                i0, i1 = int((t - step_s / 3) * fps), int((t + step_s / 3) * fps) + 1
                v = on[max(0, i0):max(0, i1)].max(initial=0) / ref
                strengths.append(v)
                p += "x" if v > 0.6 else "o" if v > 0.38 else "g" if v > 0.22 else "."
            pats.append(p)
        out[name] = pats
        if strengths:
            sv = np.array(strengths)
            hit = sv[sv > 0.22]
            miss = sv[sv <= 0.22]
            confs.append(float(np.clip((hit.mean() if len(hit) else 0) - (miss.mean() if len(miss) else 0), 0, 1)))
    out["confidence"] = round(float(np.mean(confs)) if confs else 0.0, 3)
    return out


def drum_pattern(path: str, bpm: float, bars: list[int] | None = None, offset_s: float | None = None) -> dict:
    """pattern16 guesses per band (kick <120 Hz, snare/clap 150-2.5k transient, hats >6k) for the given bars:
    {"kick": ["x...x...", ...], "snare": [...], "hat": [...], "confidence"}. Best on Demucs drum stems.
    offset_s = time of bar 0's downbeat (default: estimated from the beat grid)."""
    x, sr = _load(path)
    if offset_s is None:
        t = tempo_array(x.mean(axis=0), sr)
        offset_s = t["downbeat_offset_s"] if t["bpm"] else 0.0
        # the beat grid of the estimate may be off by whole beats from bar 0: keep the offset inside the first bar
        offset_s = offset_s % (4 * 60.0 / bpm)
    return drum_pattern_array(x, sr, bpm, bars, offset_s)


def reference_report(path: str, separate: bool = False, out_dir: str | None = None) -> dict:
    """tempo + key + form + per-section measurements (measure.report) + drum patterns; with separate=True also
    Demucs stems (research.separate) and per-stem band/loudness, saved to out_dir. Heavy parts use the lock."""
    import json
    x, sr = _load(path)
    m = x.mean(axis=0)
    t = tempo_array(m, sr)
    k = key_array(m, sr)
    bpm = t["bpm"] or 120.0
    fm = form_array(x, sr, bpm, t["downbeat_offset_s"])
    rep: dict = {"path": os.path.abspath(path), "duration_s": round(x.shape[1] / sr, 2), "tempo": t, "key": k,
                 "form": fm, "lufs": M.integrated_lufs(x[:2], sr), "peak_db": round(M.db(np.abs(x).max()), 2),
                 "band_edges_hz": M.BANDS}
    # drum patterns: 4 bars from the loudest section
    drops = [s for s in fm["sections"] if s.get("label") == "drop"] or fm["sections"]
    if drops:
        s0 = drops[0]["start_bar"]
        rep["drums"] = drum_pattern_array(x, sr, bpm, list(range(s0, s0 + min(4, drops[0]["bars"]))), fm.get("offset_s", 0.0))
    try:  # package A's mix report, when available, adds bounce / per-bar / stereo measurements
        from ..measure import report as A
        secs = {f"{s['label']}{i}": [s["start_bar"], s["start_bar"] + s["bars"]] for i, s in enumerate(fm["sections"])}
        rep["measure"] = A.measure_mix(os.path.abspath(path), bpm, sections=secs)
    except Exception as e:
        rep["measure_note"] = f"detailed mix measurements unavailable: {type(e).__name__}"
    if separate:
        from . import separate as SEP
        od = out_dir or os.path.join(os.path.dirname(os.path.abspath(path)), "stems")
        sp = SEP.separate(path, od)
        rep["stems"] = sp["stems"]
        per = {}
        for name, p in sp["stems"].items():
            xs, ssr = _load(p)
            per[name] = {"lufs": M.integrated_lufs(xs[:2], ssr), "bands": M.band_balance(xs.mean(axis=0)[: ssr * 60], ssr)}
        rep["stem_measurements"] = per
        if "drums" in sp["stems"] and drops:
            xs, ssr = _load(sp["stems"]["drums"])
            s0 = drops[0]["start_bar"]
            rep["drums"] = drum_pattern_array(xs, ssr, bpm, list(range(s0, s0 + min(4, drops[0]["bars"]))),
                                              fm.get("offset_s", 0.0))
            rep["drums"]["from"] = "demucs drums stem"
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, "reference_report.json"), "w", encoding="utf-8") as f:
            json.dump(rep, f, indent=1)
        rep["report_path"] = os.path.join(out_dir, "reference_report.json")
    return rep
