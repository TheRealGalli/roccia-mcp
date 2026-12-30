"""Bounded source and render checks. Only explicit MCP publication writes a short review."""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from ..engine import arrangement
from ..engine.vocal_finish import _diagnostics, _spectra
from ..engine.vocal_layers import printed_layer, vocal_stem
from ..measure.loudness import SILENCE, integrated_lufs, lufs_status, true_peak_db
from ..measure.stereo import correlation
from . import mix_review
from .inspection import _mapping, handoff
from .masking import _clips, context
from .multiverse import _hash, _project, _require, _scope


def _source(root, ref, studio_root=None):
    """Only project audio, Studio loops and registered library references."""
    indexed = ref.startswith(("pack:", "starter:", "user:"))
    loop = arrangement.LOOP_REF.fullmatch(ref)
    if indexed and (".." in Path(ref.split(":", 1)[1]).parts or "\\" in ref):
        return None
    if loop and studio_root is not None and root.parent != studio_root / "progetti":
        return None
    if not indexed and not loop:
        path = (root / Path(ref).expanduser()).resolve()
        if not path.is_relative_to(root):
            return None
    else:
        path = Path(arrangement.resolve_ref(ref, str(root)))
        if path.is_symlink():
            return None
        if ref.startswith("user:"):
            from ..sounds.index import user_folder
            registration = user_folder(ref[5:].split("/", 1)[0])
            if not registration or not path.resolve().is_relative_to(Path(registration["path"]).resolve()):
                return None
    if path.suffix.lower() not in {".wav", ".flac", ".ogg", ".opus", ".mp3", ".aif", ".aiff", ".m4a"}:
        return None
    return path if path.is_file() else None


def _excerpt(path, track, arr):
    """Compare up to three windows of the longest placement, avoiding artificial joins."""
    with sf.SoundFile(path) as f:
        sr = f.samplerate
        if not (8000 <= sr <= 192000 and 1 <= f.channels <= 2):
            return None
        end = arr.get("end") or {}
        cutoff = (arrangement.bars_to_seconds(arr, end.get("bar", arr["bars"]))
                  + end.get("tail_s", arrangement.DEFAULT_TAIL_S))
        spans = []
        if track.get("stem"):
            for part in track["parts"]:
                skip = round(part.get("offset_s", 0) * sr)
                onset = arrangement.bars_to_seconds(arr, part["from"])
                duration = min(cutoff - onset, arrangement.bars_to_seconds(arr, part["to"] - part["from"]))
                spans.append((min(len(f) - skip, round(duration * sr)), skip))
        else:
            # One-shots always begin at frame zero. The longest actually
            # played prefix covers the others, including transposed notes.
            for onset, stop, _, speed, _ in _clips(arr, track, len(f) / sr):
                duration = (min(cutoff, stop) - onset) * speed
                spans.append((min(len(f), round(duration * sr)), 0))
        length, start = max(spans, default=(0, 0))
        if length <= 0 or start < 0:
            return None
        size = min(length, sr * 2)
        best = None
        for offset in sorted({start, start + (length - size) // 2, start + length - size}):
            f.seek(offset)
            x = f.read(size, dtype="float64", always_2d=True).T
            if not x.size or not np.isfinite(x).all():
                return None
            power = np.mean(x * x)
            if best is None or power > best[0]:
                best = (power, offset / sr, x, sr)
        return best


def _stereo_flags(stats):
    flags = []
    if stats.get("mono_vs_stereo_db") is not None and stats["mono_vs_stereo_db"] < -4:
        flags.append("mono_loss")
    if stats.get("correlation") is not None and stats["correlation"] < .2:
        flags.append("low_correlation")
    return flags


def _measure(excerpt, voice):
    power, offset, x, sr = excerpt
    stats = dict(start_s=round(offset, 4), duration_s=round(x.shape[1] / sr, 4), channels=len(x))
    if power < 1e-10:
        return dict(status="quiet_excerpt", **stats)
    peak = np.max(np.abs(x), axis=0)
    lufs = integrated_lufs(x, sr) if len(peak) >= round(.4 * sr) else SILENCE
    stats["lufs_status"] = lufs_status(x, lufs, sr)
    stats.update(sample_peak_dbfs=round(20 * math.log10(float(peak.max())), 2),
                 full_scale_frames=int(np.count_nonzero(peak >= .99996)),
                 true_peak_db=round(true_peak_db(x, sr), 2), lufs=None if lufs == SILENCE else round(lufs, 1))
    if len(x) == 2:
        ratio = np.mean(x.mean(axis=0) ** 2) / power
        stats["mono_vs_stereo_db"] = round(10 * math.log10(max(1e-12, ratio)), 2)
        if np.min(x.var(axis=1)) > 1e-12:
            stats["correlation"] = round(correlation(x), 3)
    flags = _stereo_flags(stats)
    if stats["full_scale_frames"] >= 3 or peak.max() > 1:
        flags.append("possible_clipping")
    elif stats["true_peak_db"] > .05:
        flags.append("intersample_peak")
    # 100 ms RMS spread across active blocks. Exclude pauses and short one-shots.
    hop = round(.1 * sr)
    n = len(peak) // hop
    if n >= 8:
        blocks = x[:, :n * hop].reshape(len(x), n, hop)
        levels = 10 * np.log10(np.maximum(1e-12, (blocks ** 2).mean(axis=(0, 2))))
        active = levels[levels >= max(-50, levels.max() - 30)]
        if len(active) >= 8:
            lo, hi = np.percentile(active, [10, 90])
            stats["active_spread_db"] = round(float(hi - lo), 1)
            if voice and stats["active_spread_db"] > 12:
                flags.append("vocal_level_range")
    if voice and len(peak) >= round(.4 * sr):
        hop = round(.02 * sr)
        blocks = x[:, :len(peak) // hop * hop].reshape(len(x), -1, hop)
        levels = 10 * np.log10(np.maximum(1e-12, (blocks ** 2).mean(axis=(0, 2))))
        detail = _diagnostics([(levels, _spectra(x.T, hop, sr))])
        if detail["resonance_hz"] is not None:
            stats.update(resonance_hz=detail["resonance_hz"], resonance_db=detail["resonance_db"])
            flags.append("possible_resonance")
    return dict(status="measured", flags=flags, **stats)


def _layers(arr):
    """Same source and written parts can be intentional (parallel processing or doubles)."""
    groups = {}
    for t in arr["tracks"]:
        if not t.get("mute") and t.get("parts"):
            ref = t.get("stem") or arr["sounds"][t["sound"]]["file"]
            key = _hash([ref, t["parts"], t.get("note"), t.get("tuning"), t.get("align_end")])
            groups.setdefault(key, []).append(t["id"])
    return {tid: group for group in groups.values() if len(group) > 1 for tid in group}


def _audition(goal, role, stats, bpm):
    from .processor_advisor import recommend

    advice = recommend(goal=goal, role=role, evidence=stats, bpm=bpm, limit=1)
    if advice.get("hold"):
        return dict(hold=advice["hold"])
    if not advice["recommendations"]:
        return {}
    # A track-wide chain would be inappropriate for a local overlap. Return a listening test only.
    proposal = advice["recommendations"][0]
    return dict(audition={k: proposal[k] for k in ("processor", "native", "reason", "pitfall")})


def _review(track, row, state, stats, layered, bpm, advise):
    """At most one listening test for an untreated vocal. Never generate an insert chain."""
    tid = row["id"]
    rack = _mapping(row["rack"])
    bus = _mapping(state["buses"].get(row["bus"]))
    if row["locks"] or rack.get("locked"):
        return dict(hold="locked")
    if state["auto_incorporated"] or state["monitor"].get("auto"):
        return dict(hold="auto")
    if tid in state["baked_tracks"] or printed_layer(track) or row.get("stale_forma"):
        return dict(hold="printed_or_edited")
    if layered:
        return dict(hold="check_parallel_layers")
    if any(row["bus"] in (sc.get("to") or []) for sc in state["sidechain"]):
        return dict(hold="review_existing_sidechain")
    if row["inserts"] or row["automation"] or row["eq"] or state["master"].get("inserts") or any(
        bus.get(key) for key in ("ott", "compressor", "eq", "hp", "lp")
    ):
        return dict(hold="review_existing_processing")
    flags = stats.get("flags", [])
    if set(flags) & {"possible_clipping", "intersample_peak", "mono_loss", "low_correlation"}:
        return dict(hold="check_source_first")
    if not advise:
        return {}
    if "vocal_level_range" in flags:
        return _audition("dynamics", "vocal", stats, bpm)
    if "possible_resonance" in flags:
        return _audition("resonance", "vocal", stats, bpm)
    return {}


def _context(arr, paths, rows, advise):
    result = context(arr, paths, rows)
    if not advise:
        return result
    proposed = {r["id"] for r in rows if r.get("audition")}
    for finding in result["findings"]:
        target = finding["competing"]
        if finding.get("holds"):
            continue
        if target in proposed:
            finding["hold"] = "compare_first_audition_before_stacking"
            continue
        goal = finding["goal"]
        finding.update(_audition(goal, "bass" if goal == "kick_bass" else "backing", finding, arr["bpm"]))
        if "audition" in finding:
            finding["audition"]["target"] = target
            finding["audition"]["scope"] = "Listen in the flagged bars. Test only on this passage if masking is audible."
            proposed.add(target)
    return result


def _number(value):
    return value if type(value) in (float, int) and math.isfinite(value) else None


def _report(directory, fingerprint, master, sources):
    path = directory / "report.json"
    mix = directory / "mix.wav"
    try:
        if directory.is_symlink() or path.is_symlink() or mix.is_symlink() or (directory / ".studio-render").exists():
            return dict(status="unverified")
        if not path.is_file():
            return dict(status="missing")
        if path.stat().st_size > 16 * 1024 * 1024:
            return dict(status="invalid")
        report = _mapping(json.loads(path.read_text(encoding="utf-8")))
        if report.get("schema") != "roccia.render/1" or report.get("variant") != "normal":
            return dict(status="invalid")
        if not report.get("arrangement_fingerprint"):
            return dict(status="unverified")
        if report["arrangement_fingerprint"] != fingerprint:
            return dict(status="stale_score")
        if any(f and f.exists() and f.stat().st_mtime_ns > path.stat().st_mtime_ns for f in [mix, *sources]):
            return dict(status="newer_audio")
        final = _mapping(report.get("master"))
        lufs, peak = _number(final.get("lufs")), _number(final.get("true_peak_db"))
        if lufs is None or peak is None:
            return dict(status="invalid")
        meas = _mapping(report.get("measurements"))
        stats = dict(lufs=lufs, target_lufs=master["lufs"], true_peak_db=peak, ceiling_db=master["ceiling_db"],
                     mono_vs_stereo_db=_number(_mapping(meas.get("phone")).get("mono_vs_stereo_db")),
                     correlation=_number(meas.get("correlation")), side_below_150_db=_number(meas.get("side_below_150_db")))
        flags = _stereo_flags(stats)
        if lufs == SILENCE:
            # Older reports used one number for silence, short clips and gated blocks.
            status = final.get("lufs_status") or _mapping(meas.get("total")).get("lufs_status")
            stats["lufs_status"] = status if status in ("silent", "too_short", "below_gate") else "unavailable"
            flags.append("gated_or_silent")
        elif abs(lufs - master["lufs"]) > .5:
            flags.append("off_target_lufs")
        if peak > master["ceiling_db"] + .05:
            flags.append("above_ceiling")
        if stats["side_below_150_db"] is not None and stats["side_below_150_db"] > -20:
            flags.append("wide_lows")
        return dict(status="matched_score", flags=flags, **stats)
    except (OSError, ValueError, OverflowError, RecursionError):
        return dict(status="invalid")


def _location(arr, track, path, stats):
    """Only mark a passage if the full measured excerpt occurs in a single placement."""
    try:
        bar = arrangement.bars_to_seconds(arr, 1)
        clips = sorted(_clips(arr, track, sf.info(path).duration))
        for start, stop, skip, speed, _gain in clips:
            a = start + (stats["start_s"] - skip) / speed
            b = a + stats["duration_s"] / speed
            if b - a > .0001 * max(bar, 1) and a >= start - .0001 and b <= min(stop, arr["end"]["bar"] * bar) + .0001:
                return dict(seconds=[round(max(0, v), 4) for v in (a, b)], bars=[round(max(0, v) / bar, 4) for v in (a, b)])
    except (OSError, ValueError, RuntimeError, RocciaError, OverflowError):
        return None


def diagnose(project_dir, version, tracks=None, publish=False, *, expected_sha256=None, studio_root=None,
             bars=None, without=None, post_bus=False):
    _require(type(post_bus) is bool, "Use post_bus=true or false")
    if bars is not None or without is not None or post_bus:
        _require(bars is not None and publish is False and expected_sha256 is None and studio_root is None,
                 "Pass bars for a read-only phrase check. Publication requires a full saved version.")
        from .passage import probe
        return probe(project_dir, version, bars, tracks, without, post_bus)
    _require(type(publish) is bool and not (publish and tracks is not None), "To publish a full review, omit tracks and set publish=true")
    root = _project(project_dir)
    advise = studio_root is None
    raw, digest = mix_review.snapshot(root, version, expected_sha256)
    fingerprint = _hash(raw)
    arr = arrangement.load(raw, str(root))
    _scope(tracks)
    by_id = {t["id"]: t for t in arr["tracks"]}
    _require(not tracks or set(tracks) <= by_id.keys(), "Unknown track ID")
    state = handoff(arr, tracks)
    layers = _layers(arr)
    rows, sources, paths = [], [], {}
    for row in state["tracks"]:
        tid = row["id"]
        track = by_id[tid]
        if row["muted"] or not track.get("parts"):
            rows.append(dict(id=tid, status="muted" if row["muted"] else "empty"))
            continue
        try:
            path = _source(root, row["source"], studio_root)
            sources.append(path)
            excerpt = _excerpt(path, track, arr) if path else None
            stats = _measure(excerpt, vocal_stem(track)) if excerpt else dict(status="unavailable")
            if excerpt:
                paths[tid] = path
                if stats.get("flags"):
                    stats["location"] = _location(arr, track, path, stats)
        except (OSError, RocciaError, RuntimeError, ValueError, OverflowError):
            stats = dict(status="unavailable")
        review = _review(track, row, state, stats, tid in layers, arr["bpm"], advise)
        if tid in layers:
            review["same_source_and_parts"] = [other for other in layers[tid] if other != tid]
        rows.append(dict(id=tid, **stats, **review))
    report = _report(root / "renders" / version, fingerprint, state["master"], sources)
    result = dict(version=version, fingerprint=fingerprint, sources=rows, render=report, context=_context(arr, paths, rows, advise),
                scope="One high-energy source excerpt per active track before mix processing. "
                      "Render values describe the stored full mix report only. The fingerprint covers the score, not audio bytes.",
                guidance="Check full-scale peaks on the original and fold stereo to mono before changing width. "
                         "Respect holds and compare one change at matched volume. Verify the final WAV with measure_mix.")
    from .arrangement_review import review as examine
    result["arrangement_review"] = examine(root, arr, paths)[0]
    review = result["review"] = mix_review.summarize(result, digest)
    result["published"] = publish
    if publish:
        result["review_file"] = mix_review.publish_review(root, review)
    elif expected_sha256 is not None:
        mix_review.verify(root, review)
    return result


def register(server):
    @server.tool()
    def studio_diagnose(project_dir: str, version: str, tracks: list[str] | None = None, publish: bool = False,
                        bars: list[float] | None = None, without: list[str] | None = None, post_bus: bool = False) -> dict:
        """After studio_inspect, check saved vN source excerpts for peaks, mono cancellation and dynamics.
        Locate possible kick/bass and voice/backing masking by section. Include both track IDs for a scoped comparison.
        Check pitch doubles and note releases. Scope to 1–8 active tracks for duration and placement details.
        Reads a matching mix report. No audio edits, plugin loading or render. Read only by default.
        For folder mode, omit tracks and set publish=true to atomically save only .studio/diagnosi/vN.json in the project.

        For a short phrase in vN or live, pass zero-based bars=[start,end) spanning 0.4–8 seconds.
        Use tracks for the focus and without to simulate a mute (1–8 distinct active IDs per group).
        With a focus and no mute, mute_trials identifies up to three tracks sharing energy in the same
        bands and 50 ms frames before shared buses. Check listen_bar, then try one track in without.
        Compare track sums, level-matched residual and competing energy during focus activity.
        Check matched.unit for LUFS or the RMS fallback if attenuation changes the loudness gate.
        Negative backing_change_db means less backing in the focus bands after muting. If focus_silent,
        check the passage. Default excludes inserts and buses. Set post_bus=true for an estimated pre-master
        including native inserts, sends, sidechain and bus effects with up to 4 s of history. Unsupported effects
        return an error. Never publish a phrase or infer artistic quality."""
        return tool_result(diagnose, project_dir, version, tracks, publish, bars=bars, without=without, post_bus=post_bus)
