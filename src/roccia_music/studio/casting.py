"""Private phrase auditions of the current arrangement and unsaved sound casts."""
from __future__ import annotations

import math
import re
import tempfile
import uuid
from contextlib import suppress
from pathlib import Path

import numpy as np

from ..core.audio import SR, save
from ..core.paths import cache_dir
from ..engine.arrangement import bars_to_seconds
from ..lock import heavy_job
from ..measure import BANDS
from ..measure.loudness import SILENCE, integrated_lufs, true_peak_db
from ..measure.spectrum import power_spectrum
from .multiverse import _hash, _require
from .passage import _mix_phrase, _power, _ratio, _verify

KEEP = 3


def _cache(signals):
    """Publish a complete set in one rename. Only retire our numbered cache files."""
    cache = cache_dir() / "cast-previews"
    _require(not cache.is_symlink(), "Use a local audition cache")
    cache.mkdir(mode=0o700, exist_ok=True)
    target = cache / f"cast-{uuid.uuid4().hex}"
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        stage = Path(tmp) / "trials"
        stage.mkdir(mode=0o700)
        for i, signal in enumerate(signals):
            save(signal, str(stage / f"{i}.wav"))
        stage.rename(target)
    others = [p for p in cache.iterdir() if p != target and re.fullmatch("cast-[0-9a-f]{32}", p.name)
              and not p.is_symlink() and p.is_dir()]
    for old in sorted(others, key=lambda p: p.stat().st_mtime_ns, reverse=True)[KEEP-1:]:
        with suppress(OSError):  # A player may still hold a file open.
            for i in range(4):
                (old / f"{i}.wav").unlink(missing_ok=True)
            old.rmdir()
    return [str((target / f"{i}.wav").absolute()) for i in range(len(signals))]


def _match(signals):
    """One reference level across all proposals. Attenuate only and reserve 1 dB true peak."""
    levels = [integrated_lufs(x) for x in signals]
    _require(SILENCE not in levels, "Silent or gated phrase. Select a passage with active notes in every cast.")
    peaks = [true_peak_db(x) for x in signals]
    for unit in ("lufs", "rms_db"):
        if unit == "rms_db":
            levels = [10 * math.log10(_power(x)) for x in signals]
        target = min(level - max(0, peak + 1) for level, peak in zip(levels, peaks, strict=True))
        gains = [target-level for level in levels]
        matched = [x * 10**(db/20) for x, db in zip(signals, gains, strict=True)]
        # A change in the absolute loudness gate can invalidate the comparison.
        if unit == "rms_db" or all(abs(integrated_lufs(x)-target) <= .05 for x in matched):
            return matched, gains, unit, round(target, 2)


def _profile(x):
    """Matched full mix. Measure stereo power before folding down for the mono check."""
    freq, left = power_spectrum(x[0], SR)
    _, right = power_spectrum(x[1], SR)
    stereo = left + right
    bands = np.array([stereo[(freq >= lo) & (freq < hi)].sum() for lo, hi in BANDS])
    power = _power(x)
    mono = _power(x.mean(axis=0)) / power
    crest = float(np.max(np.abs(x)))**2 / power
    return bands, mono, crest


def _comparison(residual, difference_db, original, candidate, start, bar):
    """Locate a cue in the matched audio. No inference about the cause of the residual."""
    if difference_db == -120:
        return {"status": "unchanged"}
    # Highest energy 50 ms interval, including the first and last sample of the phrase.
    size = SR // 20
    cumulative = np.cumsum(np.r_[0., (residual**2).sum(axis=0)], dtype=np.float64)
    offset = int(np.argmax(cumulative[size:] - cumulative[:-size]))
    a, mono_a, crest_a = original
    b, mono_b, crest_b = candidate
    change = dict(status="low_residual" if difference_db < -40 else "changed",
                  listen_bar=round((start + offset) / (SR * bar), 5),
                  crest_delta_db=_ratio(crest_b, crest_a))
    if min(mono_a, mono_b) > 1e-6:
        change["mono_delta_db"] = _ratio(mono_b, mono_a)
    else:
        change["mono_null"] = "both" if max(mono_a, mono_b) <= 1e-6 else "base" if mono_a <= 1e-6 else "proposal"
    # Rank by absolute energy change, so a barely measurable frequency cannot
    # dominate by growing from near zero. Avoid quoting dB against a noise floor.
    i = int(np.argmax(np.abs(b - a)))
    total = max(a.sum(), b.sum())
    if abs(b[i] - a[i]) > total * 1e-4:
        if min(a[i], b[i]) < total * 1e-6:
            change.update(band_hz=list(BANDS[i]), band_change="entered" if b[i] > a[i] else "receded")
        else:
            db = round(10 * math.log10(b[i] / a[i]), 2)
            if abs(db) >= .1:
                change.update(band_hz=list(BANDS[i]), band_delta_db=db)
    return change


def audition(root, base, arr, trials, bars):
    """Use the Studio probe with native processing. No partial mixes, score writes or master files."""
    with heavy_job("studio_variations"):
        signals, clips, stamps = [], [], {}
        for preview_id, score in [(None, arr), *trials]:
            report, signal = _mix_phrase(root, score, bars, None, None, True, stamps)
            signals.append(signal)
            clips.append(dict(preview_id=preview_id, before=report["with_all"]))
        _verify(root, base, _hash(arr), stamps)
        matched, gains, unit, target = _match(signals)
        bar = bars_to_seconds(arr, 1)
        start = round(bars[0] * bar * SR)
        power = _power(matched[0])
        _require(all(_power(x) > 1.e-12 for x in matched), "Silent after matching. Check peaks and levels.")
        original = _profile(matched[0])
        for item, x, gain in zip(clips, matched, gains, strict=True):
            item["trim_db"] = round(gain, 3)
            if item["preview_id"]:
                residual = x - matched[0]
                item["difference_db"] = _ratio(_power(residual), power)
                item["comparison"] = _comparison(residual, item["difference_db"], original, _profile(x), start, bar)
        if all(item["difference_db"] == -120 for item in clips[1:]):
            return dict(bars=bars, status="unchanged", hint="No difference at matched level here. Check the attacks and ranges.")
        paths = _cache(matched)
        for item, path in zip(clips, paths, strict=True):
            item["wav"] = path
        return dict(status="ready", bars=bars, sample_rate=SR, frames=matched[0].shape[1], unit=unit,
                    target=target, clips=clips, scope=report["scope"], cache_sets=KEEP,
                    hint="Compare proposals to clip 0. listen_bar starts the strongest 50 ms residual. "
                         "Deltas cover the full matched mix. Positive means more band energy, "
                         "mono retention or crest. Confirm masking with studio_diagnose and listen before choosing.")
