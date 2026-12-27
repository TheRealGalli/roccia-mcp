"""Measurement reports (what the AI reads to judge a mix objectively)."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from . import BANDS
from .loudness import integrated_lufs, per_bar_db, true_peak_db
from .phone import phone_check
from .rhythm import bounce, tail_after_end
from .spectrum import band_balance
from .stereo import correlation, side_below_db

BOUNCE_TARGET = (16.0, 25.0)


def _r(v, d=2):
    return None if v is None else round(float(v), d)


def _load(path_or_audio) -> np.ndarray:
    if isinstance(path_or_audio, np.ndarray):
        return path_or_audio
    from ..core.audio import load
    return load(str(path_or_audio), cache=False)


def _section(x: np.ndarray, t0: float, t1: float, bpm: float | None) -> dict:
    s = x[:, int(t0 * SR):int(t1 * SR)]
    if s.shape[1] < int(0.5 * SR):
        return {"lufs": None, "bands": None, "bounce": None, "seconds": [_r(t0), _r(t1)], "note": "section too short or outside the audio"}
    return {"lufs": _r(integrated_lufs(s), 1), "bands": [_r(b, 1) for b in band_balance(s)],
            "bounce": _r(bounce(s, bpm), 1) if bpm else None, "seconds": [_r(t0), _r(t1)]}


def measure_array(x: np.ndarray, bpm: float, sections: dict[str, list[float]] | None = None,
                  intro: list[float] | None = None, end_bar: float | None = None, speed_factor: float = 1.0,
                  expected_tail_s: float = 1.5) -> dict:
    """measure_mix on an in-memory (2, n) array at 48 kHz. expected_tail_s: the planned tail after the end bar
    (in output seconds); more than that (+0.1 s) is flagged."""
    bar = 240.0 / bpm / speed_factor
    eff_bpm = bpm * speed_factor
    out: dict = {"total": {"lufs": _r(integrated_lufs(x), 1), "true_peak_db": _r(true_peak_db(x), 2)},
                 "duration_s": _r(x.shape[1] / SR), "bpm": bpm, "speed_factor": speed_factor,
                 "bands_total": [_r(b, 1) for b in band_balance(x)], "bands_hz": [list(b) for b in BANDS], "sections": {}}
    for name, (b0, b1) in (sections or {}).items():
        out["sections"][name] = _section(x, b0 * bar, b1 * bar, eff_bpm)
    out["per_bar_db"] = per_bar_db(x, bpm, end_bar=int(end_bar) if end_bar is not None else None, speed_factor=speed_factor)
    out["intro_per_bar_db"] = (per_bar_db(x, bpm, start_bar=int(intro[0]), end_bar=int(intro[1]), speed_factor=speed_factor)
                               if intro else None)
    out["phone"] = phone_check(x)
    out["correlation"] = _r(correlation(x), 3)
    out["side_below_150_db"] = _r(side_below_db(x), 1)
    out["tail_after_end_s"] = _r(tail_after_end(x, end_bar * bar)) if end_bar is not None else None
    out["flags"] = _flags(out, expected_tail_s)
    return out


def _flags(r: dict, expected_tail_s: float = 1.5) -> list[str]:
    f = []
    mono = r.get("phone", {}).get("mono_vs_stereo_db")
    if mono is not None and mono < -4:
        f.append(f"mono fold-down changes power by {mono:.1f} dB: check phase and stereo widening on small speakers")
    tp = r["total"]["true_peak_db"]
    if tp is not None and tp > -0.95:
        f.append(f"true peak {tp:.1f} dBTP is above -1 dBTP: lower the master ceiling or the push")
    for name, s in r["sections"].items():
        if s.get("bounce") is None or "drop" not in name.lower():
            continue
        lo, hi = BOUNCE_TARGET
        if s["bounce"] < lo:
            f.append(f"{name} bounce {s['bounce']:.1f} dB < {lo:.0f} dB target: the bass does not bounce "
                     "(shorter 808/bass notes, more sidechain, fewer sustained lows)")
        elif s["bounce"] > hi:
            f.append(f"{name} bounce {s['bounce']:.1f} dB > {hi:.0f} dB: the lows are choppy (longer bass notes, less sidechain)")
    if r["correlation"] is not None and r["correlation"] < 0.2:
        f.append(f"L/R correlation {r['correlation']:.2f} is low: phase problems or too much width")
    if r["side_below_150_db"] is not None and r["side_below_150_db"] > -20:
        f.append(f"side below 150 Hz is {r['side_below_150_db']:.1f} dB: put the lows in mono (bus mono_below)")
    t = r.get("tail_after_end_s")
    if t is not None and t > expected_tail_s + 0.1:
        f.append(f"{t:.1f} s of audio after the end bar: the ending is not hard (cut tails, check the end bar)")
    ip = r.get("intro_per_bar_db")
    if ip and len(ip) >= 2 and ip[-1] - ip[0] < 3:
        f.append(f"intro grows only {ip[-1] - ip[0]:.1f} dB from its first to its last bar: start thinner")
    return f


def measure_mix(path: str, bpm: float, sections: dict[str, list[float]] | None = None,
                intro: list[float] | None = None, end_bar: float | None = None, speed_factor: float = 1.0,
                expected_tail_s: float = 1.5) -> dict:
    """Full report of a mix file.
    sections: {"drop1": [bar0, bar1], ...}; intro: [bar0, bar1]; speed_factor: <1 for slowed renders (bars stretch).
    Returns {"total": {"lufs", "true_peak_db"}, "duration_s",
             "sections": {name: {"lufs", "bands": [7 floats], "bounce"}},
             "per_bar_db": [...], "intro_per_bar_db": [...], "correlation", "side_below_150_db",
             "tail_after_end_s", "flags": [plain-language problems, e.g. "drop1 bounce 11 dB < 16 dB target"]}."""
    r = measure_array(_load(path), bpm, sections=sections, intro=intro, end_bar=end_bar, speed_factor=speed_factor,
                      expected_tail_s=expected_tail_s)
    r["path"] = str(path)
    return r


def _summary_one(x: np.ndarray, t0: float | None, t1: float | None, bpm: float | None) -> dict:
    t0 = t0 or 0.0
    t1 = t1 if t1 is not None else x.shape[1] / SR
    s = _section(x, t0, t1, bpm)
    seg = x[:, int(t0 * SR):int(t1 * SR)]
    s["true_peak_db"] = _r(true_peak_db(seg), 2) if seg.size else None
    s["correlation"] = _r(correlation(seg), 3) if seg.size else None
    s["side_below_150_db"] = _r(side_below_db(seg), 1) if seg.size else None
    s["total_lufs"] = _r(integrated_lufs(x), 1)
    return s


def compare(mix_path: str, reference_path: str, bpm: float | None = None,
            mix_section: list[float] | None = None, reference_section_s: list[float] | None = None) -> dict:
    """Same measurements on both (reference sections given in seconds since its bars are unknown); returns both and
    the deltas {"lufs", "bands": [...], "bounce", "correlation"} with a plain-language summary.
    mix_section is in bars (needs bpm); the reference bounce uses the same bpm (same tempo assumed)."""
    x, y = _load(mix_path), _load(reference_path)
    if mix_section and not bpm:
        raise ValueError("mix_section is in bars: pass bpm too")
    bar = 240.0 / bpm if bpm else None
    a = _summary_one(x, mix_section[0] * bar if mix_section else None, mix_section[1] * bar if mix_section else None, bpm)
    rs = reference_section_s or [None, None]
    b = _summary_one(y, rs[0], rs[1], bpm)

    def d(k):
        return _r(a[k] - b[k], 2) if a.get(k) is not None and b.get(k) is not None else None
    deltas = {"lufs": d("lufs"), "true_peak_db": d("true_peak_db"), "bounce": d("bounce"), "correlation": d("correlation"),
              "side_below_150_db": d("side_below_150_db"),
              "bands": [_r(p - q, 1) for p, q in zip(a["bands"], b["bands"], strict=False)] if a["bands"] and b["bands"] else None}
    summary = []
    if deltas["lufs"] is not None and abs(deltas["lufs"]) >= 1:
        summary.append(f"the mix is {abs(deltas['lufs']):.1f} LU {'louder' if deltas['lufs'] > 0 else 'quieter'} than the reference")
    names = [f"{lo}-{hi} Hz" for lo, hi in BANDS]
    for n, v in zip(names, deltas["bands"] or [], strict=False):
        if v is not None and abs(v) >= 2:
            summary.append(f"{n}: {abs(v):.1f} dB {'more' if v > 0 else 'less'} than the reference")
    if deltas["bounce"] is not None and abs(deltas["bounce"]) >= 3:
        summary.append(f"bounce {abs(deltas['bounce']):.1f} dB {'more' if deltas['bounce'] > 0 else 'less'} than the reference")
    if deltas["correlation"] is not None and abs(deltas["correlation"]) >= 0.15:
        summary.append(f"stereo is {'narrower' if deltas['correlation'] > 0 else 'wider'} than the reference")
    if not summary:
        summary.append("close to the reference on loudness, band balance, bounce and stereo")
    return {"mix": a, "reference": b, "deltas": deltas, "summary": summary, "bands_hz": [list(x_) for x_ in BANDS]}


def _drop_sections(report: dict) -> dict:
    secs = {k: v for k, v in (report.get("sections") or {}).items() if v.get("bands")}
    drops = {k: v for k, v in secs.items() if "drop" in k.lower()}
    return drops or secs


def check_targets(report: dict, targets: dict) -> list[str]:
    """Compare a measure_mix report with genre targets (genre template JSON, field "targets", owned by package D):
    {"lufs": [-10, -8], "true_peak_db": -1, "drop_bands": [...7], "band_tolerance_db": 2.5, "bounce": [16, 25],
     "intro_growth_db": 6}. Returns flags (empty = all good). Band and bounce targets apply to sections whose name
    contains "drop" (all measured sections if none does; the whole mix if there are no sections)."""
    flags = []
    tot = report.get("total") or {}
    if targets.get("lufs") is not None and tot.get("lufs") is not None:
        lo, hi = (targets["lufs"], targets["lufs"]) if isinstance(targets["lufs"], (int, float)) else targets["lufs"]
        if not lo - 0.3 <= tot["lufs"] <= hi + 0.3:
            flags.append(f"integrated loudness {tot['lufs']:.1f} LUFS outside the target {lo}..{hi} LUFS")
    if targets.get("true_peak_db") is not None and tot.get("true_peak_db") is not None:
        if tot["true_peak_db"] > targets["true_peak_db"] + 0.05:
            flags.append(f"true peak {tot['true_peak_db']:.2f} dBTP above the target {targets['true_peak_db']} dBTP")
    drops = _drop_sections(report)
    if not drops and report.get("bands_total"):
        drops = {"whole mix": {"bands": report["bands_total"], "bounce": None}}
    tol = targets.get("band_tolerance_db", 2.5)
    names = [f"{lo}-{hi} Hz" for lo, hi in BANDS]
    for sec, s in drops.items():
        if targets.get("drop_bands"):
            for n, v, t in zip(names, s["bands"], targets["drop_bands"], strict=False):
                if v is not None and t is not None and abs(v - t) > tol:
                    flags.append(f"{sec} band {n}: {v:.1f} dB vs target {t:.1f} dB ({'too much' if v > t else 'too little'})")
        if targets.get("bounce") and s.get("bounce") is not None:
            lo, hi = targets["bounce"]
            if not lo <= s["bounce"] <= hi:
                flags.append(f"{sec} bounce {s['bounce']:.1f} dB outside the target {lo}..{hi} dB")
    g = targets.get("intro_growth_db")
    ip = report.get("intro_per_bar_db")
    if g is not None and ip and len(ip) >= 2 and ip[-1] - ip[0] < g:
        flags.append(f"intro grows {ip[-1] - ip[0]:.1f} dB, target at least {g} dB")
    return flags
