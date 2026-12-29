"""Measure processor alternatives on the same bounded source, without changing the saved arrangement."""
from __future__ import annotations

import hashlib
import math
import re
import tempfile
from contextlib import suppress
from pathlib import Path, PureWindowsPath

import numpy as np
import soundfile as sf

from ..core.audio import SR, resample, to_stereo
from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from ..engine import arrangement, inserts
from ..engine.project import publish_json
from ..engine.protections import changes_pitch
from ..engine.vocal_layers import printed_layer
from ..lock import heavy_job
from ..measure.loudness import SILENCE, integrated_lufs
from ..measure.spectrum import band_balance
from . import diagnosis, folder, mix_review, producer_tools
from . import masking as aligned
from .config import read_json, write_json_atomic
from .diagnosis import _excerpt, _measure, _source
from .inspection import handoff
from .multiverse import _hash, _project, _require

_SCHEMA = "roccia.audition/1"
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
    return dict(rms_db=round(rms, 3), lufs=stats["lufs"], lufs_status=stats["lufs_status"], true_peak_db=stats["true_peak_db"],
                crest_db=round(stats["sample_peak_dbfs"] - rms, 2), active_spread_db=stats.get("active_spread_db"),
                correlation=stats.get("correlation"), mono_vs_stereo_db=stats["mono_vs_stereo_db"],
                band_share_db={f"{a}-{b}": round(level, 2) for (a, b), level in zip(_BANDS, levels, strict=True)},
                flags=stats["flags"])


def _delta(a, b):
    result = {k: round(b[k]-v, 3) for k, v in a.items() if isinstance(v, (float, int)) and b[k] is not None}
    result["band_share_db"] = {k: round(b["band_share_db"][k]-v, 2) for k, v in a["band_share_db"].items()}
    return result


def _match_monitors(clips):
    """Match the whole listening set in one unit. Never normalize the saved source."""
    def target_for(unit):
        return min(row["measured"][unit] - max(0., row["measured"]["true_peak_db"] + 1.1) for row, _ in clips)

    reason = None
    if any(row["measured"]["lufs"] is None for row, _ in clips):
        reason = "RMS matched for all clips because at least one lacks an integrated loudness reading."
    else:
        target = target_for("lufs")
        for row, x in clips:
            gain = target - row["measured"]["lufs"]
            if gain == 0:
                continue
            # The absolute gate can drop quieter blocks after attenuation. The
            # predicted LUFS may then differ by several dB from what is heard.
            heard = integrated_lufs(x * 10 ** (gain / 20), SR)
            if heard == SILENCE or abs(heard - target) > .1:
                reason = "RMS matched for all clips because the loudness gate changed after attenuation."
                break

    unit = "rms_db" if reason else "lufs"
    target = target_for(unit)
    for i, (row, x) in enumerate(clips):
        gain = target - row["measured"][unit]
        row["monitor_gain_db"] = round(gain, 3)
        clips[i] = (row, x * 10 ** (gain / 20))
    return unit, target, reason


def _checked_pair(root, base, arr, track, finding, apply_bars, seconds):
    """Treat supplied evidence as a pointer only. Resolve it again on both current tracks."""
    _require(isinstance(finding, dict) and isinstance(finding.get("goal"), str)
             and finding["goal"] in aligned.BANDS and not finding.get("hold")
             and not finding.get("holds") and not finding.get("protected"), "Use a current, unblocked studio_diagnose finding")
    ids = [finding.get("focus"), track]
    _require(isinstance(ids[0], str) and ids[0] and ids[0] != track and track == finding.get("competing"),
             "Only audition the competing track against its original focus")
    _require(seconds is None and (apply_bars is None or apply_bars == finding.get("bars")),
             "Masking uses only the detected song bars. Omit source_seconds and any different apply_bars.")
    score = arrangement.load(arr, str(root))
    by_id = {t["id"]: t for t in score["tracks"]}
    _require(all(tid in by_id for tid in ids) and len(by_id) == len(score["tracks"]), "Check the two track IDs")
    paths = {}
    for row in handoff(score, ids)["tracks"]:
        path = _source(root, row["source"])
        _require(path and not path.resolve().is_relative_to(root / "references"), "Choose a project or library source")
        paths[row["id"]] = path
    stamps = {path: _source_stamp(path) for path in paths.values()}
    report = diagnosis.diagnose(root, base, ids)
    context = report["context"]
    _require(report["fingerprint"] == _hash(arr) and not context["partial_tracks"], "Recheck the saved pair and version")
    fields = ("goal", "focus", "competing", "section", "band_hz", "bars", "seconds",
              "focus_dbfs", "competing_dbfs", "overlap_ms", "spectral_overlap")
    current = next((f for f in context["findings"] if all(f.get(k) == finding.get(k) for k in fields)), None)
    _require(current and not current.get("hold") and not current.get("holds"), "Pair changed or on hold. Run studio_diagnose again.")
    # Diagnosis rounds boundaries for display. Never extend a trial past the actual section.
    lo, hi = score.get("sections", {}).get(current["section"], (0, score["end"]["bar"]))
    bars = [max(lo, current["bars"][0]), min(hi, current["bars"][1])]
    _require(current["band_hz"] in [list(pair) for pair in aligned.BANDS[current["goal"]]], "Unsupported masking band")
    producer_tools._window(bars, score["end"]["bar"], score["bpm"])
    a, b = [round(t * SR * 240 / score["bpm"]) for t in bars]
    _require(.09 * SR <= b-a <= 2.01 * SR, "Invalid diagnosis window")
    signals = []
    try:
        for tid in ids:
            path, t = paths[tid], by_id[tid]
            clips = sorted(aligned._clips(score, t, sf.info(path).duration))
            signals.append(aligned._audio(path, t, clips, a/SR, (b-a)/SR, sr=SR).T)
    except (ValueError, RuntimeError, OverflowError, OSError) as exc:
        raise RocciaError("Cannot reproduce the complete pair within the native audio probe.",
                          hint="Check both files. Use a shorter source excerpt for a single-track audition.") from exc
    pair = {k: current[k] for k in fields}
    pair.update(bars=bars, seconds=[a/SR, b/SR])
    return pair, *signals, stamps


def _band_dbfs(x, band):
    # Same 100 ms stereo-power windows as the diagnosis, measured again at the native sample rate.
    size = SR // 10
    n = round(x.shape[1] / size)
    data = x[:, :n*size]
    data = np.pad(data, ((0, 0), (0, n*size-data.shape[1]))).reshape(2, n, size)
    window = np.hanning(size)
    freq = np.fft.rfftfreq(size, 1 / SR)
    mask = (freq >= band[0]) & (freq < band[1])
    power = np.abs(np.fft.rfft(data * window, axis=2)[:, :, mask]) ** 2
    level = power.sum(axis=(0, 2)).mean() / (size * (window ** 2).sum())
    return round(10 * math.log10(max(1e-12, level)), 3)


def _pair_levels(focus, competing, band):
    left, right = _band_dbfs(focus, band), _band_dbfs(competing, band)
    return dict(focus_dbfs=left, competing_dbfs=right, margin_db=round(left-right, 3))


def _guard_levels(before, after):
    _require(after["true_peak_db"] <= 0 and "possible_clipping" not in after["flags"],
             "Full-scale or intersample peak before matching. Reduce drive or output.")
    _require(after["mono_vs_stereo_db"] >= min(-4, before["mono_vs_stereo_db"]-2), "Excessive extra mono loss")
    _require("low_correlation" not in after["flags"] or "low_correlation" in before["flags"],
             "Stereo correlation fell below 0.2. Check mono before widening.")
    _require(abs(after["rms_db"] - before["rms_db"]) <= 18, "Level changed by over 18 dB. Check the processor.")


def _processor(step):
    return step.get("params", {}).get("name") if step.get("effect") == "plugin" else step.get("effect")


def _trial(root, base, row, steps, dry, bpm, apply_bars, paired):
    from .processor_advisor import available

    _require(isinstance(steps, list) and 1 <= len(steps) <= 4, "Use 1..4 active insert steps per alternative")
    # A native processor can duplicate an internal stage even with a different name.
    aliases = {"ZL Compressor": "compressor", "DeBess": "deess", "ZL Equalizer 2": "eq", "ChowMatrix": "delay"}
    active = {_processor(s["step"]) for s in row["inserts"] if s["enabled"]}
    active = {aliases.get(n, n) for n in active}
    for step in steps:
        _require(isinstance(step, dict) and isinstance(step.get("params", {}), dict)
                 and not step.get("bypass") and step.get("mix", 1) != 0 and "bars" not in step
                 and step.get("effect") != "edit_audio", "Use active processors without bars or audio edits")
        name = _processor(step)
        _require(isinstance(name, str) and available(name), f"Unknown or unavailable processor {name}")
        _require(aliases.get(name, name) not in active, f"{name} already active. Inspect the existing stage before changing it.")
        _require(aliases.get(name, name) not in row["rack"].get("locked", []), "Locked Forma processor")
        if "notes" in row["locks"]:
            _require(not changes_pitch(step), "Notes locked")
        if "eq" in row["locks"]:
            _require(name != "ZL Equalizer 2", "EQ locked")
        if "gain" in row["locks"]:
            _require(name != "vocal_level", "Gain locked")
    # Use the real, read-only chain preview. This also checks Forma ownership, locks, plugin settings and the 32-stage limit.
    planned = [{**step, "bars": apply_bars} for step in steps] if apply_bars else steps
    edits = [{"action": "append", "step": step} for step in planned]
    preview = producer_tools._edit(root, base, [row["id"]], "chain", {"edits": edits}, "", False, None)
    changes = preview["changes"]
    expected = [s["step"] for s in row["inserts"]] + planned
    _require(not preview["saved"] and len(changes) == 1 and changes[0]["id"] == row["id"]
             and changes[0]["after"] == {"inserts": expected}, "Preview differs from the intended insert chain")
    if paired:
        # The isolated pair starts at the cut. Reproduce the renderer's in-window edge fades.
        steps = [{**s, "bars": [0, dry.shape[1] * bpm / (240 * SR)]} for s in steps]
    wet = inserts.chain(steps, bpm, x=dry.copy())
    call = dict(project_dir=str(root), base=base, track=row["id"], edits=edits, save=False)
    return wet, call, {"checked": True, "saved": False, "warnings": preview["warnings"]}


def _verify(root, base, digest, stamps):
    _require(hashlib.sha256(mix_review._bytes(root, base)).hexdigest() == digest
             and all(_source_stamp(path) == stamp for path, stamp in stamps.items()),
             "Source changed. Audition the current version again.")


def _publish_latest(root, target, pointer, stamps):
    """Replace only this version's own index, after every referenced file is complete."""
    with folder._io_lock:
        _require(not target.parent.is_symlink() and not target.is_symlink(), "Invalid audition pointer link")
        replace = target.exists()
        if replace:
            previous = read_json(target) if target.is_file() and target.stat().st_size <= 65536 else None
            _require(isinstance(previous, dict) and previous.keys() == pointer.keys()
                     and previous.get("schema") == _SCHEMA and previous.get("base") == pointer["base"]
                     and isinstance(previous.get("folder"), str) and re.fullmatch(r"ab-[a-zA-Z0-9_-]+", previous["folder"]),
                     "The audition pointer belongs to another file. Kept it unchanged.")
        _verify(root, pointer["base"], pointer["source_bytes_sha256"], stamps)
        if replace:
            write_json_atomic(target, pointer)
        else:
            publish_json(target, pointer)


def _publish(root, report, clips, digest, stamps):
    parent = root / "auditions"
    _require(not parent.is_symlink() and (not parent.exists() or parent.is_dir()), "Use a local project auditions directory")
    track = report["track"]
    _require(not Path(track).is_absolute() and not PureWindowsPath(track).is_absolute(), "Expected a track ID, not a path")
    parent.mkdir(exist_ok=True)
    directory = Path(tempfile.mkdtemp(dir=parent, prefix="ab-"))
    base = report["base"]
    pointer = dict(schema=_SCHEMA, base=base, source_bytes_sha256=digest, track=track, folder=directory.name,
                   scope="pair" if "masking" in report else "source", clips=[])
    created = []
    try:
        # Fixed file IDs only. Never use user-supplied labels or track names as paths.
        for item, x in clips:
            path = directory / (item["id"] + ".wav")
            with path.open("xb") as f:
                created.append(path)
                sf.write(f, x.T, SR, subtype="PCM_24", format="WAV")
            item["wav"] = str(path)
            label = item.get("label", "Originale").strip()
            if "/" in label or "\\" in label or not label.isprintable():
                label = item["id"]
            pointer["clips"].append(dict(id=item["id"], label=label, sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
        report.update(published=True, directory=str(directory))
        publish_json(directory / "audition.json", report)
        created.append(directory / "audition.json")
        _publish_latest(root, parent / f"latest-{base}.json", pointer, stamps)
    except Exception:
        # Never traverse or recursively remove a project tree on a failed publication.
        if not parent.is_symlink() and not directory.is_symlink():
            for path in created:
                with suppress(OSError):
                    path.unlink()
            with suppress(OSError):
                directory.rmdir()
        raise


def _source_stamp(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


def audition(project_dir, base, track, candidates, source_seconds=None, publish=False, apply_bars=None, masking=None):
    root = _project(project_dir)
    arr, digest = mix_review.snapshot(root, base)
    source_hash = _hash(arr)
    _require(type(publish) is bool, "Use a boolean publish flag")
    _require(isinstance(candidates, list) and 1 <= len(candidates) <= 3, "Use 1..3 labelled alternatives")
    if apply_bars is not None and masking is None:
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
    _require(isinstance(row["locks"], list) and isinstance(row["rack"], dict)
             and isinstance(row["rack"].get("locked", []), list), "Check the saved track and rack locks")
    _require("inserts" not in row["locks"], "Inserts locked on this track")
    _require(not (state["baked_tracks"] or row.get("stale_forma") or printed_layer(rows[0])),
             "Inspect existing baked processing before planning another insert")
    with heavy_job("studio_audition"):
        pair = None
        if masking is not None:
            pair, focus, isolated, stamps = _checked_pair(root, base, arr, track, masking, apply_bars, source_seconds)
            window, apply_bars = None, pair["bars"]
            dry = focus + isolated
        else:
            source = _source(root, row["source"])
            _require(source and not source.resolve().is_relative_to(root / "references"), "Choose a project or library source")
            stamps = {source: _source_stamp(source)}
            dry, window = _read_clip(source, rows[0], arr, source_seconds)
            isolated = dry
        reference = _measurements(dry)
        isolated_stats = _measurements(isolated) if pair else reference
        _require(not ({"possible_clipping", "intersample_peak", "mono_loss", "low_correlation"} & set(isolated_stats["flags"])),
                 "Check clipping and mono compatibility on the source first")
        baseline = {"id": "A", "measured": reference}
        if pair:
            baseline["competing_measured"] = isolated_stats
            baseline["band"] = _pair_levels(focus, isolated, pair["band_hz"])
        clips = [(baseline, dry)]
        results = []
        for i, candidate in enumerate(candidates, 1):
            item = {"id": f"B{i}", "label": candidate["label"], "status": "rejected"}
            results.append(item)
            try:
                changed, call, preview = _trial(root, base, row, candidate["steps"], isolated, arr["bpm"], apply_bars, bool(pair))
                wet = changed if pair is None else focus + changed
                stats = _measurements(wet)
                item.update(measured=stats, delta=_delta(reference, stats))
                if pair:
                    levels = _pair_levels(focus, changed, pair["band_hz"])
                    margin_delta = round(levels["margin_db"] - baseline["band"]["margin_db"], 3)
                    item.update(band=levels, margin_delta_db=margin_delta)
                    _require(margin_delta >= .1, "The competing band did not fall by at least 0.1 dB against the fixed focus")
                    competitor = _measurements(changed)
                    item["competing_delta"] = _delta(isolated_stats, competitor)
                    _guard_levels(isolated_stats, competitor)
                _guard_levels(reference, stats)
                # Gain alone must not win a listening comparison.
                power = np.mean(isolated**2)
                matched = changed * math.sqrt(power / np.mean(changed**2))
                _require(np.mean((matched-isolated)**2) > 1e-8 * power, "Equivalent after gain matching")
                item.update(status="comparable", studio_chain=call, preview=preview)
                clips.append((item, wet))
            except (RocciaError, ValueError, RuntimeError, TypeError, OSError) as exc:
                item["reason"] = str(exc)[:500]

        unit, target, reason = _match_monitors(clips)
    _verify(root, base, digest, stamps)
    scope = "the specified bars" if apply_bars else "the whole track"
    report = dict(base=base, fingerprint=source_hash, track=track, source_seconds=window, apply_bars=apply_bars, published=False,
                  scope="Source only, before notes, track gain, existing processing and mix. Tails stop at the excerpt end.",
                  reference=baseline, candidates=results, comparable=len(clips)-1, matching=unit, target=round(target, 3),
                  next_step=f"Listen at matched level. Preview the chosen studio_chain on {scope}. "
                            "Monitor gain is for comparison only. Recheck in context before saving a version.")
    if reason:
        report["matching_note"] = reason
    if pair:
        report.update(masking=pair, scope="Aligned dry pair with score timing, pitch, fades, gain and pan. Only the competitor changes. "
                      "Before track automation, buses, sidechains and master. Positive margin_delta_db means less competing "
                      "energy in the measured band. Listen to both parts before drawing a musical conclusion.")
    if len(clips) == 1:
        report["next_step"] = "Review the rejection reasons before another trial. No comparable alternatives."
    if publish and len(clips) > 1:
        _publish(root, report, clips, digest, stamps)
    return report


def register(server):
    @server.tool()
    def studio_audition(project_dir: str, base: str, track: str, candidates: list[dict],
                        source_seconds: list[float] | None = None, publish: bool = False,
                        apply_bars: list[float] | None = None, masking: dict | None = None) -> dict:
        """A/B test 1..3 processor settings on the same active source in saved vN. Pass studio_processors candidates or
        [{"label":"Gentle","steps":[{"effect":"compressor","params":{"ratio":2}}]}]. Up to 4 steps each, no bars.
        Optional source_seconds=[start,end] is in file seconds (20 ms..10 s), default is a strong excerpt up to 2 s.
        Returns measured deltas and checked studio_chain preview arguments. Default source-only, apply_bars scopes the plan.
        For overlap pass masking=one current studio_diagnose context.findings item and track=its competing ID.
        Omit source_seconds. Tests both dry parts together and limits the chain proposal to those bars.
        publish=true writes level-matched WAVs in a new project auditions folder. Never edits the song. Requires Node.js 22.12+."""
        return tool_result(audition, project_dir, base, track, candidates, source_seconds, publish, apply_bars, masking)
