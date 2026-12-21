"""Read-only V6 vocal phrasing and backing automation suggestions, with no transcription."""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core.errors import RocciaError
from . import arrangement as A

# Relative dB, anticipation, release. Times in seconds, converted at the song tempo.
STYLES = {
    "pop": (-2.5, .07, .27), "rap": (-3.5, .035, .14),
    "reggaeton": (-2.8, .045, .18), "intimate": (-1.8, .1, .42),
}
VOICE = {"voce", "vocals", "vocal", "voice"}
MUSIC = {"music", "musica", "synth", "lead", "keys", "pad", "strings", "guitar"}


def _style(style, genre):
    name = style.strip().lower()
    if name == "auto":
        text = str(genre).lower().replace("hip-hop", "rap").replace("hip hop", "rap")
        name = next((k for k in ("reggaeton", "rap", "intimate") if k in text), "pop")
    if name not in STYLES:
        raise RocciaError("Unknown style", hint="Use auto, pop, rap, reggaeton or intimate.")
    return name


def _merge(windows, gap):
    spans = []
    for start, end in sorted(windows):
        if spans and start <= spans[-1][1] + gap:
            spans[-1][1] = max(spans[-1][1], end)
        else:
            spans.append([start, end])
    return spans


def _role(track):
    for text in (track.get("role"), track["id"]):
        label = str(text or "").lower()
        if label in ("lead", "main", "principale", "lead vocal", "lead_vocal"):
            return "lead"
        if re.match(r"^voce-2(?:$|[-_])", label) or re.search(
                r"(?:^|[^a-z])(?:doppi[aeo]?|double[sd]?|ad[ _-]?libs?|back(?:ing)?|bgv|harmon(?:y|ies)|armoni[ae]|cori)(?:$|[^a-z])",
                label):
            return "double"
    return "lead"


def _spectra(block, hop, sr):
    # Per-channel power avoids cancellation of wide or phase-inverted recordings.
    data = block[:len(block) // hop * hop].reshape(-1, hop, block.shape[1])
    power = np.abs(np.fft.rfft(data * np.hanning(hop)[None, :, None], axis=1)) ** 2
    power = power.mean(axis=2)
    hz = np.fft.rfftfreq(hop, 1 / sr)
    bands = [(300, 450), (500, 700), (750, 900), (2000, 5000), (8500, 14000), (100, 15000)]
    bins = [power[:, (hz >= a - 1) & (hz <= b + 1)].sum(axis=1) for a, b in bands]
    return np.column_stack([*bins, power[:, (hz >= 499) & (hz <= 701)]])


def _diagnostics(clips):
    # Analyse only real recorded time. The silence added by track placement
    # and end padding is not evidence of a quiet room.
    report = dict(active_dbfs=None, noise_floor_dbfs=None, noise_detected=False, tail_events=0, tail_detected=False,
                  resonance_hz=None, resonance_db=None, presence_db=None, air_db=None)
    if not clips:
        return report
    levels = np.concatenate([level for level, _ in clips])
    high = max(np.percentile(levels, 95), levels.max() - 12)
    if high < -60:
        return report
    report["active_dbfs"] = round(float(high), 1)
    quiet = levels[(levels > -90) & (levels < high - 14)]
    if len(quiet) >= 12:
        floor = float(np.percentile(quiet, 20))
        stable = np.abs(quiet - floor) < 3
        report.update(noise_floor_dbfs=round(floor, 1), noise_detected=-66 <= floor <= -32 and int(stable.sum()) >= 12)
    floor = report["noise_floor_dbfs"] or -90
    active = []
    for level, bands in clips:
        # Count independent decays crossing the lower part of a phrase.
        # Breath fades can resemble a room tail, so require repeated evidence.
        for i in np.flatnonzero(np.diff((level < high - 12).astype(int)) == 1) + 1:
            tail = level[i:i+8]
            if (len(tail) == 8 and tail.min() > floor + 3 and tail[0] - tail[-1] >= 6
                    and np.count_nonzero(np.diff(tail) < 0) >= 5):
                report["tail_events"] += 1
        active.append(bands[level[:len(bands)] >= high - 15])
    report["tail_detected"] = report["tail_events"] >= 2
    spec = np.concatenate(active)
    if len(spec) < 8:
        return report
    relative = spec / np.maximum(1e-12, spec[:, 5:6])
    for key, index in (("presence_db", 3), ("air_db", 4)):
        report[key] = round(10 * math.log10(max(1e-10, float(relative[:, index].mean()))), 1)
    # Compare energy per Hz to both flanks. A local peak is a candidate,
    # never proof of a room mode. Keep the corrective cut small.
    excess = 10 * np.log10((relative[:, 1] + 1e-10) / ((relative[:, 0] + relative[:, 2]) * 5 / 8 + 1e-10))
    strong = (relative[:, 1] > .04) & (excess > 6)
    if strong.mean() >= .35 and strong.sum() >= 8 and spec.shape[1] >= 11:
        report["resonance_hz"] = 500 + 50 * int(relative[strong, 6:].mean(axis=0).argmax())
        report["resonance_db"] = round(min(48., float(np.median(excess[strong]))), 1)
    return report


def _envelope(f, offset, frames, spectra=None):
    """20 ms RMS, adding stereo powers. Decode at most 256 hops per block."""
    hop = max(1, round(.02 * f.samplerate))
    f.seek(offset)
    levels = []
    peak = 0.
    for block in f.blocks(blocksize=256 * hop, frames=frames, always_2d=True, dtype="float32"):
        peak = max(peak, float(np.max(np.abs(block))))
        power = np.mean(np.square(block, dtype=np.float64), axis=1)
        full = len(power) // hop
        if full and spectra is not None:
            spectra.append(_spectra(block, hop, f.samplerate))
        levels.extend(power[:full * hop].reshape(full, hop).mean(axis=1))
        if full * hop < len(power):
            levels.append(power[full * hop:].mean())
    return np.asarray(levels), hop / f.samplerate, peak


def _segments(arr, track, root, lo, hi, voice, clips=None):
    path = (root / track["stem"]).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise RocciaError(f"Missing or non-project recording on {track['id']}",
                          hint="Use an audio file stored inside the saved project.")
    for part in track.get("parts", []):
        length = part.get("length_bars") or 1
        if not (0 <= part["from"] < part["to"] <= arr["bars"] + 2 and length > 0
                and (part["to"] - part["from"]) / length <= 100000):
            raise RocciaError(f"Invalid stem placement on {track['id']}")
    intervals = []
    peak = 0.
    with sf.SoundFile(path) as f:
        sr = f.samplerate
        duration = len(f) / sr
        analysed = set()
        for clip in A.stem_loops(arr, track, duration):
            start = max(lo, clip["t"])
            skip = clip.get("offset_s", 0)
            end = min(hi, clip["cut_at"] or hi, clip["t"] + duration - skip)
            frames = round((end - start) * sr)
            if frames < 1:
                continue
            offset = round((start - clip["t"] + skip) * sr)
            # Looping one recorded decay must not count as repeated evidence.
            spectra = [] if clips is not None and (offset, frames) not in analysed else None
            power, hop, p = _envelope(f, offset, frames, spectra)
            peak = max(peak, p)
            if not len(power):
                continue
            levels = 10 * np.log10(np.maximum(1e-12, power))
            if spectra:
                analysed.add((offset, frames))
                clips.append((levels, np.concatenate(spectra)))
            # Adapt to room noise but keep sustained phrases and quiet doubles.
            high = max(np.percentile(levels, 95), levels.max() - 12)
            floor = np.percentile(levels, 15)
            threshold = max(-60, high - 22, min(floor + 8, high - 10)) if voice else -60
            active = levels >= threshold
            changes = np.flatnonzero(np.diff(np.r_[False, active, False]))
            for a, b in changes.reshape(-1, 2):
                if not voice or b - a >= 2:
                    intervals.append((start + a * hop, min(end, start + b * hop)))
    merged = _merge(intervals, .22 if voice else .04)
    return [(s, e) for s, e in merged if not voice or e - s >= .1], peak


def _audible(spans, track, bpm):
    """Clip activity to full-wet comp and drop windows. Ignore echo tails and other effects."""
    for step in track.get("inserts") or []:
        if step.get("effect") != "edit_audio" or step.get("bypass") or step.get("mix", 1) != 1:
            continue
        for edit in step["params"]["edits"]:
            if edit["op"] == "keep":
                windows = edit["ranges_s"]
            elif edit["op"] == "drop":
                a, b = edit.get("seconds") or [v * 60 / bpm for v in edit["beats"]]
                windows = [(0, a), (b, math.inf)]
            else:
                continue
            spans = [(max(a, c), min(b, d)) for a, b in spans for c, d in windows if max(a, c) < min(b, d)]
    return spans


def _backing_windows(arr, track, root, lo, hi):
    if "stem" in track:
        return _segments(arr, track, root, lo, hi, False)[0]
    # Only the written rhythm is required. Do not fetch sample packs or tuning files.
    events = A.track_events({**arr, "tuning": None}, {**track, "tuning": None})
    windows = []
    for i, event in enumerate(events):
        if event["vel"] <= 0:
            continue
        length = event["max_s"] or A.bars_to_seconds(arr, .0625)
        start = event["t"] - length if event["align_end"] else event["t"]
        end = start + length
        if event["choke"] and i + 1 < len(events):
            end = min(end, events[i + 1]["t"])
        if start < hi and lo < end:
            windows.append((max(lo, start), min(hi, end)))
    return _merge(windows, 0)


def _curve(windows, bar_s, lo, hi, preset):
    db, attack, release = preset
    points = []
    # One combined curve even when two vocal recordings overlap. Keep the
    # value at both scope edges exactly zero, also for clipped phrases.
    for start, end in _merge(windows, attack + release):
        ramp = min(.03, (end - start) / 4)
        points.extend([
            [max(lo, start - attack), 0],
            [max(lo + ramp, start), db],
            [min(hi - ramp, end), db],
            [min(hi, end + release), 0],
        ])
    return {"type": "volume", "points": [[round(t / bar_s, 8), value] for t, value in points]}


def _overlap(phrases, active):
    """Linear sweep of sorted disjoint intervals. Count each vocal phrase at most once."""
    collisions = []
    seconds = 0.
    i = 0
    for start, stop in phrases:
        while i < len(active) and active[i][1] <= start:
            i += 1
        if i >= len(active) or active[i][0] >= stop:
            continue
        collisions.append((start, stop))
        j = i
        while j < len(active) and active[j][0] < stop:
            a, b = active[j]
            seconds += min(stop, b) - max(start, a)
            j += 1
    return collisions, seconds


def vocal_finish(arrangement_path, style="auto", lyrics=None, voice_ids=None, backing_ids=None, bars=None, *, _planned=None):
    """Analyse recorded energy and propose additive, time-bounded backing level dips."""
    path = Path(arrangement_path).expanduser().resolve()
    root = path.parent.parent
    project = root / "project.json"
    if path.parent.name != "arrangements" or not project.is_file() or project.is_symlink() or path.suffix != ".json":
        raise RocciaError("Choose a saved project arrangement", hint="Use progetti/<name>/arrangements/vN.json.")
    arr = A.load(_planned if _planned is not None else str(path), str(root))
    if arr["_loaded"]["legacy"] or arr["schema"] != A.SCHEMA or not 0 < arr.get("bpm", 0) <= 1000:
        raise RocciaError("Expected a V6 arrangement in roccia.arrangement/1 with a positive tempo")
    end = min(arr["bars"], arr["end"]["bar"])
    if bars is None:
        bars = [0, end]
    if len(bars) != 2 or not (0 <= bars[0] < bars[1] <= end):
        raise RocciaError("Use bars [start, end] within the arrangement. End is exclusive.")
    bar_s = A.bars_to_seconds(arr, 1)
    lo, hi = (b * bar_s for b in bars)
    tracks = {t["id"]: t for t in arr["tracks"]}
    if len(tracks) != len(arr["tracks"]):
        raise RocciaError("Track IDs must be unique.")
    voices = [k for k, t in tracks.items() if t["bus"].lower() in VOICE and "stem" in t and not t.get("mute")]
    selected = voices if voice_ids is None else list(dict.fromkeys(voice_ids))
    if not selected or not set(selected).issubset(voices):
        raise RocciaError("Select an unmuted vocal stem", hint="Record a voice in Tela and save the version first.")
    backing = [k for k, t in tracks.items() if t["bus"].lower() not in VOICE and not t.get("mute")]
    candidates = [k for k in backing if tracks[k]["bus"].lower() in MUSIC] if backing_ids is None else list(dict.fromkeys(backing_ids))
    if not set(candidates).issubset(backing):
        raise RocciaError("A backing ID is missing, muted or belongs to the vocals.")
    genre = arr.get("genre")
    if not genre and style.strip().lower() == "auto":
        try:
            meta = json.loads(project.read_text(encoding="utf-8"))
            genre = meta.get("genre") if isinstance(meta, dict) else None
        except (ValueError, OSError):
            pass
    name = _style(style, genre)
    preset = STYLES[name]
    result = {"read_only": True, "requires_approval": True, "version": path.stem, "bars": bars,
              "bpm": arr["bpm"], "style": name, "depth_db": preset[0],
              "attack_ms": round(preset[1] * 1000), "release_ms": round(preset[2] * 1000),
              "lyrics": {"supplied": lyrics, "transcribed": False, "aligned": False},
              "voices": [], "phrases": [], "backing": [], "proposals": [], "warnings": []}
    spans = []
    for track_id in selected:
        try:
            clips = []
            phrases, peak = _segments(arr, tracks[track_id], root, lo, hi, True, clips)
            phrases = _audible(phrases, tracks[track_id], arr["bpm"])
        except (OSError, sf.LibsndfileError) as error:
            raise RocciaError(f"Cannot read vocal {track_id}", hint="Check the audio file in parts/.") from error
        result["voices"].append({"track": track_id, "phrases": len(phrases),
                                 "role": _role(tracks[track_id]), "analysis": _diagnostics(clips),
                                 "peak_dbfs": round(20 * math.log10(peak), 2) if peak else None})
        if peak >= .999:
            result["warnings"].append(f"{track_id} reaches full scale. Check the original take for clipping.")
        for start, stop in phrases:
            spans.append((start, stop))
            section = next((key for key, (a, b) in arr.get("sections", {}).items() if a <= start / bar_s < b), None)
            result["phrases"].append({"track": track_id, "start_s": round(start, 3), "end_s": round(stop, 3),
                                      "bars": [round(start / bar_s, 5), round(stop / bar_s, 5)], "section": section})
    result["phrases"].sort(key=lambda row: row["start_s"])
    if not spans:
        result["warnings"].append("No sustained voice activity in the requested interval.")
        return result
    union = _merge(spans, 0)
    proposals = []
    for track_id in candidates:
        track = tracks[track_id]
        try:
            active = _audible(_backing_windows(arr, track, root, lo, hi), track, arr["bpm"])
        except (RocciaError, OSError, sf.LibsndfileError) as error:
            result["warnings"].append(f"{track_id} excluded. {error}")
            continue
        collisions, overlap = _overlap(union, active)
        if not collisions:
            continue
        score = {"track": track_id, "overlap_s": round(overlap, 3), "phrases": len(collisions),
                 "basis": "stem_energy" if "stem" in track else "written_rhythm"}
        result["backing"].append(score)
        curve = _curve(collisions, bar_s, lo, hi, preset)
        if curve in (track.get("automation") or []):
            result["warnings"].append(f"{track_id} already has the suggested automation. Do not duplicate it.")
            continue
        proposal = {"track": track_id, "append_automation": curve}
        if track["bus"].lower() in MUSIC:
            # One existing, bounded EQ insert per phrase. The renderer fades
            # the filter inside its window and leaves all other samples alone.
            free = max(0, 32 - len(track.get("inserts") or []))
            ranked = sorted(collisions, key=lambda span: span[1] - span[0], reverse=True)
            windows = sorted(ranked[:free])
            if len(windows) < len(collisions):
                proposal["skipped_eq_windows"] = len(collisions) - len(windows)
            cuts = [{"effect": "eq", "bars": [round(float(a / bar_s), 8), round(float(b / bar_s), 8)],
                     "params": {"hz": 500, "db": round(preset[0] * .45, 2), "q": 1.25}}
                    for a, b in windows if b - a >= .04]
            if cuts:
                proposal["append_inserts"] = cuts
        proposals.append((overlap, proposal))
    proposals.sort(key=lambda pair: pair[0], reverse=True)
    result["proposals"] = [proposal for _, proposal in proposals[:3 if backing_ids is None else None]]
    if not result["backing"] and backing_ids != []:
        result["warnings"].append("No matching backing activity. Choose backing_ids explicitly to include other instruments.")
    if result["proposals"]:
        result["after_approval"] = [
            "Recheck the source version and append only approved curves once to a new working copy.",
            "Run arrangement_validate with the project directory, then loops.py versione and loops.py render.",
        ]
    return result
