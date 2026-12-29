"""Audit aligned master excerpts and set listening gains without ranking the profiles."""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from .loudness import SILENCE, integrated_lufs, lufs_status, true_peak_db
from .spectrum import power_spectrum
from .stereo import correlation


def _stereo(x, sr):
    x = np.asarray(x, dtype=np.float64)
    if x.ndim != 2 or x.shape[0] != 2 or x.shape[1] < round(.4 * sr):
        raise RocciaError("Master comparison needs at least 400 ms of stereo audio.")
    if not np.isfinite(x).all() or np.max(np.abs(x)) > 1e6:
        raise RocciaError("Invalid master signal. Check levels and plugin output.")
    return x


def _windows(sections, frames, sr):
    # Clip partial first/last sections. Unlabelled material is checked in 4 s chunks.
    windows = {}
    for key, (start, end) in (sections or {}).items():
        a = max(0, round(start * sr))
        b = min(frames, round(end * sr))
        if b - a >= round(.1 * sr):
            windows[key] = (a, b)
    if not windows:
        for i, a in enumerate(range(0, frames, 4 * sr), 1):
            b = min(a + 4 * sr, frames)
            if b - a >= round(.1 * sr):
                windows[f"window_{i}"] = (a, b)
    return windows


def _levels(x):
    """Broadband stereo RMS and mono power change. Silence has no measurable mono ratio."""
    stereo = float(np.mean(x * x))
    mono = float(np.mean(((x[0] + x[1]) * .5) ** 2))
    return dict(rms_db=round(10 * math.log10(max(1e-12, stereo)), 3),
                mono_vs_stereo_db=round(10 * math.log10(max(1e-12, mono / stereo)), 3) if stereo else None)


def _band_share(x, sr):
    """Fraction of 20 Hz–20 kHz power in broad bands, measured before folding channels."""
    hz, left = power_spectrum(x[0], sr)
    _, right = power_spectrum(x[1], sr)
    power = left + right
    edges = [20, 200, 2000, 5000, 20000]
    total = float(power[(hz >= edges[0]) & (hz < edges[-1])].sum())
    if total < 1e-12:
        return {}
    return {f"{lo}-{hi}": round(100 * float(power[(hz >= lo) & (hz < hi)].sum()) / total, 3)
            for lo, hi in zip(edges, edges[1:], strict=False)}


def _measure(x, windows, sr):
    loudness = integrated_lufs(x, sr)
    peak = true_peak_db(x, sr)
    return dict(lufs=round(loudness, 4), lufs_status=lufs_status(x, loudness, sr), true_peak_db=round(peak, 4),
                plr_db=round(peak - loudness, 3) if loudness > SILENCE else None,
                correlation=round(correlation(x), 4), bands_pct=_band_share(x, sr), **_levels(x),
                sections={name: dict(seconds=[round(a / sr, 4), round(b / sr, 4)], **_levels(x[:, a:b]))
                          for name, (a, b) in windows.items()})


def _rolling_failures(source, candidate, before, row, sr):
    """Check inside long sections and unlabelled gaps, independent of the bar grid."""
    width = round(.5 * sr)
    last = source.shape[1] - width
    if last < 0:
        return [], []
    starts = np.r_[np.arange(0, last, round(.025 * sr)), last]
    # Reduce each signal only once. The last window may be off the normal grid.
    edges = np.union1d(starts, starts + width)
    a, b = np.searchsorted(edges, starts), np.searchsorted(edges, starts + width)

    def power(x):
        sums = np.add.reduceat(x * x, edges[:-1])
        cumulative = np.r_[0., sums.cumsum()]
        return np.maximum(0., (cumulative[b] - cumulative[a]) / width)

    def levels(x):
        stereo = (power(x[0]) + power(x[1])) * .5
        mono = power((x[0] + x[1]) * .5)
        return stereo, np.maximum(1e-12, mono / np.maximum(stereo, 1e-20))

    def intervals(mask):
        merged = []
        for start in starts[mask].tolist():
            if merged and merged[-1][1] >= start:
                merged[-1][1] = start + width
            else:
                merged.append([start, start + width])
        return [[round(lo / sr, 4), round(hi / sr, 4)] for lo, hi in merged]

    old, old_mono = levels(source)
    new, new_mono = levels(candidate)
    active = old >= 10 ** (max(-70, before["rms_db"] - 30) / 10)
    gain = row["lufs"] - before["lufs"]
    lost = active & (new < old * 10 ** ((gain - 15) / 10))
    # A muted passage has no measurable stereo phase, so report it only once.
    cancelled = active & ~lost & (new_mono < 10 ** (-12 / 10)) & (new_mono < old_mono * 10 ** (-6 / 10))
    return intervals(lost), intervals(cancelled)


def _check(before, row, ceiling):
    warnings, blocked = set(), set()
    if row["true_peak_db"] > min(0, ceiling + .05):
        blocked.add("above_ceiling")
    if row["lufs"] == SILENCE:
        blocked.add(row["lufs_status"])
        return warnings, blocked
    if row["correlation"] < .2:
        warnings.add("low_correlation")
    if row["mono_vs_stereo_db"] < -4:
        warnings.add("mono_loss")
    if row["plr_db"] < before["plr_db"] - 4:
        warnings.add("peak_reduction")
    if row["mono_vs_stereo_db"] < -12 and row["mono_vs_stereo_db"] < before["mono_vs_stereo_db"] - 6:
        blocked.add("mono_cancellation")

    if before["bands_pct"] and row["bands_pct"]:
        # Half the L1 distance: how many percentage points changed bands in net.
        shift = sum(abs(v - before["bands_pct"][k]) for k, v in row["bands_pct"].items()) / 2
        row["tonal_shift_pp"] = round(shift, 2)
        if shift > 20:
            warnings.add("tonal_shift")

    # Compare local levels after removing the global gain difference. Ignore
    # very quiet tails and gaps when looking for dropouts or phase problems.
    gain = row["lufs"] - before["lufs"]
    for name, part in row["sections"].items():
        original = before["sections"][name]
        if original["rms_db"] < max(-70, before["rms_db"] - 30):
            continue
        change = round(part["rms_db"] - original["rms_db"] - gain, 3)
        part["relative_gain_db"] = change
        flags = []
        if abs(change) > 2.5:
            flags.append("section_balance")
            warnings.add("section_balance")
        if change < -15:
            flags.append("section_dropout")
            blocked.add("section_dropout")
        mono = part["mono_vs_stereo_db"]
        if mono is not None and mono < -4 and mono < original["mono_vs_stereo_db"] - 2:
            flags.append("section_mono")
            warnings.add("section_mono")
            if mono < -12 and mono < original["mono_vs_stereo_db"] - 6:
                flags.append("mono_cancellation")
                blocked.add("mono_cancellation")
        if flags:
            part["flags"] = flags
    return warnings, blocked


def audit_masters(premaster, previews, *, sections=None, ceilings=None, sr=SR):
    """Compare untrimmed stereo masters, ready for audition WAVs scaled by 10**(trim_db/20).

    previews and ceilings map profile IDs to (2, n) arrays and dBTP limits respectively.
    sections contains [start, end] in seconds relative to the excerpt. Signals are read only.
    All candidates use the same moment in the song. Approval requires an empty blocked list.
    """
    if type(sr) is not int or sr < 8000:
        raise RocciaError("Invalid sample rate for master comparisons.")
    if not previews:
        raise RocciaError("No master previews to compare.")
    source = _stereo(premaster, sr)
    windows = _windows(sections, source.shape[1], sr)
    before = _measure(source, windows, sr)
    if before["lufs_status"] == "below_gate":
        raise RocciaError("Premaster has audio but no complete 400 ms block above the gate. Choose a sustained passage.")
    if before["lufs"] == SILENCE:
        raise RocciaError("The chosen premaster excerpt is silent. Choose a louder passage.")
    candidates = {}
    for key, audio in previews.items():
        x = _stereo(audio, sr)
        if x.shape != source.shape:
            raise RocciaError("Use the exact same start and duration for every master preview.")
        ceiling = float((ceilings or {}).get(key, -1.0))
        if not math.isfinite(ceiling):
            raise RocciaError("Invalid master ceiling.")
        row = _measure(x, windows, sr)
        warnings, blocked = _check(before, row, ceiling)
        if row["lufs"] != SILENCE:
            gaps, cancellations = _rolling_failures(source, x, before, row, sr)
            if gaps:
                blocked.add("section_dropout")
                row["dropout_intervals_s"] = gaps
            if cancellations:
                blocked.add("mono_cancellation")
                row["mono_cancellation_intervals_s"] = cancellations
        candidates[key] = {**row, "ceiling_db": ceiling, "warnings": sorted(warnings), "blocked": sorted(blocked)}

    # Never boost quieter candidates or let an invalid one set all the gains.
    # Preserve at least 1 dB of true-peak headroom for the audition files.
    target = min([-14.0] + [r["lufs"] + min(0, -1.0 - r["true_peak_db"]) for r in candidates.values() if not r["blocked"]])
    for key, row in candidates.items():
        trim = round(min(0.0, target - row["lufs"], -1.0 - row["true_peak_db"]), 4)
        matched = np.asarray(previews[key], dtype=np.float64) * 10 ** (trim / 20)
        # Re-measure rather than assume the absolute LUFS gate retained the same blocks.
        heard = integrated_lufs(matched, sr)
        row.update(trim_db=trim, matched_lufs=round(heard, 3), matched_lufs_status=lufs_status(matched, heard, sr),
                   matched_true_peak_db=round(row["true_peak_db"] + trim, 4))
        if not row["blocked"] and abs(heard - target) > .3:
            row["warnings"].append("match_drift")
    return dict(before=before, candidates=candidates, target_lufs=round(target, 4))
