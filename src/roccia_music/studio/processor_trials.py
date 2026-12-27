"""Measure processor alternatives on the same bounded source, without changing the saved arrangement."""
from __future__ import annotations

import math
import shutil
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core.audio import SR, resample, to_stereo
from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from ..engine import arrangement, inserts
from ..engine.project import publish_json
from ..engine.vocal_layers import printed_layer
from ..lock import heavy_job
from ..measure.spectrum import band_balance
from . import producer_tools
from .diagnosis import _excerpt, _measure, _source
from .inspection import handoff
from .multiverse import _hash, _project, _read, _require

_BANDS = [(20, 160), (160, 2000), (2000, 6000), (6000, 20000)]


def _read_clip(path, track, arr, seconds):
    if seconds is None:
        excerpt = _excerpt(path, track, arr)
        _require(excerpt is not None, "No readable source excerpt. Check the recording and placement.")
        _, start, x, rate = excerpt
    else:
        _require(isinstance(seconds, list) and len(seconds) == 2
                 and all(type(t) in (float, int) and math.isfinite(t) for t in seconds)
                 and 0 <= seconds[0] < seconds[1] and seconds[1] - seconds[0] <= 10,
                 "Use source_seconds=[start,end] in file seconds, at most 10 seconds")
        with sf.SoundFile(path) as f:
            rate = f.samplerate
            _require(8000 <= rate <= 192000 and 1 <= f.channels <= 2, "Use a mono or stereo file at 8..192 kHz")
            _require(seconds[1] <= len(f) / rate, "Excerpt exceeds the source file")
            a, b = [round(t * rate) for t in seconds]
            if track.get("stem"):
                def placed(p):
                    offset = round(p.get("offset_s", 0) * rate)
                    span = arrangement.bars_to_seconds(arr, p["to"] - p["from"])
                    return offset <= a and b <= offset + round(span * rate)
                _require(any(placed(p) for p in track["parts"]), "Choose a range inside one active source placement")
            f.seek(a)
            x = f.read(b - a, dtype="float64", always_2d=True).T
            _require(x.shape[1] == b - a, "Incomplete excerpt")
            start = a / rate
    _require(x.shape[1] >= rate * .02 and np.isfinite(x).all(), "Need at least 20 ms of finite audio")
    return resample(to_stereo(x), rate), [start, start + x.shape[1] / rate]


def _measurements(x):
    power = float(np.mean(x ** 2))
    _require(np.isfinite(x).all() and math.isfinite(power) and power >= 1e-8, "Silent, invalid or too quiet for comparison")
    stats = _measure((power, 0, x, SR), False)
    rms = 10 * math.log10(power)
    levels = band_balance(x, _BANDS)
    return dict(rms_db=round(rms, 3), lufs=stats["lufs"], true_peak_db=stats["true_peak_db"],
                crest_db=round(stats["sample_peak_dbfs"] - rms, 2), active_spread_db=stats.get("active_spread_db"),
                correlation=stats.get("correlation"), mono_vs_stereo_db=stats["mono_vs_stereo_db"],
                band_share_db={f"{a}-{b}": round(level, 2) for (a, b), level in zip(_BANDS, levels, strict=True)},
                flags=stats["flags"])


def _delta(a, b):
    result = {k: round(b[k]-v, 3) for k, v in a.items() if isinstance(v, (float, int)) and b[k] is not None}
    result["band_share_db"] = {k: round(b["band_share_db"][k]-v, 2) for k, v in a["band_share_db"].items()}
    return result


def _processor(step):
    return step.get("params", {}).get("name") if step.get("effect") == "plugin" else step.get("effect")


def _trial(root, base, row, steps, dry, bpm, apply_bars):
    from .processor_advisor import available

    _require(isinstance(steps, list) and 1 <= len(steps) <= 4, "Use 1..4 active insert steps per alternative")
    active = {_processor(s["step"]) for s in row["inserts"] if s["enabled"]}
    for step in steps:
        _require(isinstance(step, dict) and isinstance(step.get("params", {}), dict)
                 and not step.get("bypass") and step.get("mix", 1) != 0 and "bars" not in step
                 and step.get("effect") != "edit_audio", "Use active processors without bars or audio edits")
        name = _processor(step)
        _require(isinstance(name, str) and available(name), f"Unknown or unavailable processor {name}")
        _require(name not in active, f"{name} already active. Inspect the existing stage before changing it.")
        if "notes" in row["locks"]:
            _require(name not in ("pitch_correct", "harmony", "Quackapella", "Signalsmith Stretch"), "Notes locked")
        if "eq" in row["locks"]:
            _require(name != "ZL Equalizer 2", "EQ locked")
        if "gain" in row["locks"]:
            _require(name != "vocal_level", "Gain locked")
    # Use the real, read-only chain preview. This also checks Forma ownership, locks, plugin settings and the 32-stage limit.
    planned = [{**step, "bars": apply_bars} for step in steps] if apply_bars else steps
    edits = [{"action": "append", "step": step} for step in planned]
    producer_tools._edit(root, base, [row["id"]], "chain", {"edits": edits}, "", False, None)
    wet = inserts.chain(steps, bpm, x=dry.copy())
    call = dict(project_dir=str(root), base=base, track=row["id"], edits=edits, save=False)
    return wet, call


def _publish(root, report, clips):
    parent = root / "auditions"
    _require(not parent.is_symlink() and (not parent.exists() or parent.is_dir()), "Use a local project auditions directory")
    parent.mkdir(exist_ok=True)
    directory = Path(tempfile.mkdtemp(dir=parent, prefix="ab-"))
    try:
        # Fixed file IDs only. Never use user-supplied labels or track names as paths.
        for item, x in clips:
            path = directory / (item["id"] + ".wav")
            with path.open("xb") as f:
                sf.write(f, x.T, SR, subtype="PCM_24", format="WAV")
            item["wav"] = str(path)
        report.update(published=True, directory=str(directory))
        publish_json(directory / "audition.json", report)
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise


def _source_stamp(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


def audition(project_dir, base, track, candidates, source_seconds=None, publish=False, apply_bars=None):
    root = _project(project_dir)
    arr = _read(root, base)
    source_hash = _hash(arr)
    _require(type(publish) is bool, "Use a boolean publish flag")
    _require(isinstance(candidates, list) and 1 <= len(candidates) <= 3, "Use 1..3 labelled alternatives")
    if apply_bars is not None:
        end = min(arr["bars"], (arr.get("end") or {}).get("bar", arr["bars"]))
        producer_tools._window(apply_bars, end, arr["bpm"])
    labels = set()
    for c in candidates:
        _require(isinstance(c, dict) and set(c) == {"label", "steps"} and isinstance(c["label"], str)
                 and 0 < len(c["label"].strip()) <= 80 and c["label"].strip() not in labels, "Use distinct labels and steps")
        labels.add(c["label"].strip())
    rows = [r for r in arr["tracks"] if r.get("id") == track]
    _require(len(rows) == 1 and not rows[0].get("mute") and rows[0].get("parts"), "Choose one active track ID")
    state = handoff(arr, [track])
    row = state["tracks"][0]
    _require(not (state["auto_incorporated"] or state["monitor"].get("auto")), "Reconcile Auto first in studio_inspect")
    _require("inserts" not in row["locks"], "Inserts locked on this track")
    _require(not (state["baked_tracks"] or row.get("stale_forma") or printed_layer(rows[0])),
             "Inspect existing baked processing before planning another insert")
    source = _source(root, row["source"])
    _require(source and not source.resolve().is_relative_to(root / "references"), "Choose a project or library source")
    stamp = _source_stamp(source)
    dry, window = _read_clip(source, rows[0], arr, source_seconds)
    reference = _measurements(dry)
    baseline = {"id": "A", "measured": reference}
    clips = [(baseline, dry)]
    results = []
    with heavy_job("studio_audition"):
        for i, candidate in enumerate(candidates, 1):
            item = {"id": f"B{i}", "label": candidate["label"], "status": "rejected"}
            results.append(item)
            try:
                wet, call = _trial(root, base, row, candidate["steps"], dry, arr["bpm"], apply_bars)
                stats = _measurements(wet)
                item.update(measured=stats, delta=_delta(reference, stats))
                _require(stats["true_peak_db"] <= 0 and "possible_clipping" not in stats["flags"],
                         "Full-scale or intersample peak before matching. Reduce drive or output.")
                _require(stats["mono_vs_stereo_db"] >= min(-4, reference["mono_vs_stereo_db"]-2),
                         "Excessive extra mono loss")
                _require(abs(item["delta"]["rms_db"]) <= 18, "Level changed by over 18 dB. Check the processor.")
                # Gain alone must not win a listening comparison.
                matched = wet * 10 ** (-item["delta"]["rms_db"] / 20)
                _require(np.mean((matched-dry)**2) > 1e-8 * np.mean(dry**2), "Equivalent after gain matching")
                item.update(status="comparable", studio_chain=call)
                clips.append((item, wet))
            except (RocciaError, ValueError, RuntimeError, TypeError, OSError) as exc:
                item["reason"] = str(exc)[:500]

    # One common target, including headroom for the largest intersample peak. Do not boost quiet alternatives.
    unit = "lufs" if all(item["measured"]["lufs"] is not None for item, _ in clips) else "rms_db"
    target = min(item["measured"][unit] - max(0, item["measured"]["true_peak_db"] + 1.1) for item, _ in clips)
    for i, (item, x) in enumerate(clips):
        gain = target - item["measured"][unit]
        item["monitor_gain_db"] = round(gain, 3)
        clips[i] = (item, x * 10 ** (gain / 20))
    _require(_source_stamp(source) == stamp and _hash(_read(root, base)) == source_hash,
             "Source changed. Audition the current version again.")
    scope = "the specified bars" if apply_bars else "the whole track"
    report = dict(base=base, fingerprint=source_hash, track=track, source_seconds=window, apply_bars=apply_bars, published=False,
                  scope="Source only, before notes, track gain, existing processing and mix. Tails stop at the excerpt end.",
                  reference=baseline, candidates=results, comparable=len(clips)-1, matching=unit, target=round(target, 3),
                  next_step=f"Listen at matched level. Preview the chosen studio_chain on {scope}. "
                            "Monitor gain is for comparison only. Recheck in context before saving a version.")
    if len(clips) == 1:
        report["next_step"] = "Review the rejection reasons before another trial. No comparable alternatives."
    if publish and len(clips) > 1:
        _publish(root, report, clips)
    return report


def register(server):
    @server.tool()
    def studio_audition(project_dir: str, base: str, track: str, candidates: list[dict],
                        source_seconds: list[float] | None = None, publish: bool = False,
                        apply_bars: list[float] | None = None) -> dict:
        """A/B test 1..3 processor settings on the same active source in saved vN. Pass studio_processors candidates or
        [{"label":"Gentle","steps":[{"effect":"compressor","params":{"ratio":2}}]}]. Up to 4 steps each, no bars.
        Optional source_seconds=[start,end] is in file seconds (20 ms..10 s), default is a strong excerpt up to 2 s.
        Returns measured deltas, rejected trials and studio_chain preview arguments. Source only, before mix processing.
        For a local issue pass apply_bars=[from,to) in zero-based song bars. It scopes only the returned chain plan.
        publish=true writes level-matched WAVs in a new project auditions folder. Never edits the song. Requires Node.js 22.12+."""
        return tool_result(audition, project_dir, base, track, candidates, source_seconds, publish, apply_bars)
