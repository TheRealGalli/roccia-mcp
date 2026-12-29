"""Private phrase auditions of the current arrangement and unsaved sound casts."""
from __future__ import annotations

import math
import re
import tempfile
import uuid
from contextlib import suppress
from pathlib import Path

from ..core.audio import SR, save
from ..core.paths import cache_dir
from ..lock import heavy_job
from ..measure.loudness import SILENCE, integrated_lufs, true_peak_db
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
        for item, x, gain in zip(clips, matched, gains, strict=True):
            item["trim_db"] = round(gain, 3)
            if item["preview_id"]:
                item["difference_db"] = _ratio(_power(x-matched[0]), _power(matched[0]))
        if all(item["difference_db"] == -120 for item in clips[1:]):
            return dict(bars=bars, status="unchanged", hint="No difference at matched level here. Check the attacks and ranges.")
        paths = _cache(matched)
        for item, path in zip(clips, paths, strict=True):
            item["wav"] = path
        return dict(status="ready", bars=bars, sample_rate=SR, frames=matched[0].shape[1], unit=unit,
                    target=target, clips=clips, scope=report["scope"], cache_sets=KEEP,
                    hint="First clip is the base. Compare by preview_id. Difference is residual energy, not a ranking.")
