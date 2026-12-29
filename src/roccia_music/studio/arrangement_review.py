"""Bounded dry arrangement checks. A written double or a long release can be intentional."""
from __future__ import annotations

import math
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core.errors import RocciaError
from ..engine import arrangement
from .masking import _clips
from .note_overlap import NoteOverlap

MAX_TRACKS = 96
MAX_EVENTS = 65536
MAX_PAIRS = 96000
SCOPE = ("Scheduled dry parts, zero-based bars. Includes silence inside files. Ignores effects and automation. "
         "Check intentional blends in context. No target track count.")


def _merged(intervals):
    spans = []
    for start, end in sorted(intervals):
        if spans and start <= spans[-1][1]:
            spans[-1] = (spans[-1][0], max(end, spans[-1][1]))
        else:
            spans.append((start, end))
    return spans


def _seconds(spans):
    return sum(b - a for a, b in spans)


def _doubles(pitches, active, bar):
    """Count common time only once, including when two chords share multiple pitches."""
    pairs = defaultdict(list)
    budget = MAX_PAIRS
    for parts in pitches.values():
        for left, right in combinations(sorted(parts), 2):
            a, b = parts[left], parts[right]
            i = j = 0
            while i < len(a) and j < len(b):
                budget -= 1
                if budget < 0:
                    return [], True
                start = max(a[i][0], b[j][0])
                stop = min(a[i][1], b[j][1])
                if stop > start:
                    pairs[left, right].append((start, stop))
                if a[i][1] <= b[j][1]:
                    i += 1
                else:
                    j += 1
    cues = []
    for (a, b), spans in pairs.items():
        union = _merged(spans)
        duration = _seconds(union)
        if duration < .1:
            continue
        lo, hi = max(union, key=lambda span: span[1]-span[0])
        share = duration / min(active[a], active[b])
        cues.append(dict(tracks=[a, b], shared_s=round(duration, 2), shorter_part_pct=round(100*share, 1),
                         listen_bars=[math.floor(lo/bar), math.ceil(hi/bar)]))
    cues.sort(key=lambda c: -c["shared_s"])
    return cues[:5], False


def _gate(path, t, cuts, total, bar):
    """Sample the source just before scheduled note-offs, not the mixer fade or a bus."""
    if not cuts:
        return None
    samples = []
    with sf.SoundFile(path) as f:
        if not (1 <= f.channels <= 2 and 8000 <= f.samplerate <= 192000):
            return None
        for i in np.linspace(0, len(cuts)-1, min(12, len(cuts)), dtype=int):
            start, end, speed = cuts[i]
            last = int((end-start) * speed * f.samplerate)
            frames = min(last, round(.008 * speed * f.samplerate))
            if frames < 1:
                continue
            f.seek(last-frames)
            x = f.read(frames, always_2d=True)
            if len(x) and np.isfinite(x).all():
                samples.append((float(np.mean(x*x)), end))
    if not samples:
        return None
    median = 10*math.log10(max(1e-12, float(np.median([x[0] for x in samples]))))
    if median < -30:
        return None
    return dict(track=t["id"], cuts=len(cuts), notes=total, sampled=len(samples), median_source_dbfs=round(median, 1),
                release_ms=t.get("release_ms", 4), listen_bar=math.floor(max(samples)[1]/bar))


def review(root, arr, paths=None, *, audio=True):
    """Return a short report and a private set of active source identities for A/B."""
    from .diagnosis import _source

    root = Path(root).resolve()
    bar = arrangement.bars_to_seconds(arr, 1)
    bars = min(arr["bars"], arr["end"]["bar"])
    if not 0 < bars <= 16384 or not bar > 0:
        return {"status": "unsupported_length"}, set()
    stop = bars*bar
    overlap = NoteOverlap(stop, bar)
    windows = [set() for _ in range(math.ceil(bars/8))]
    changes, gates, skipped, details = [], [], [], {}
    active, sources, shifts = {}, set(), []
    pitches = defaultdict(dict)
    events = attacks = 0
    tracks = [t for t in arr["tracks"] if not t.get("mute") and t.get("parts")
              and (paths is None or t["id"] in paths)]
    truncated = len(tracks) > MAX_TRACKS
    for t in tracks[:MAX_TRACKS]:
        tid = t["id"]
        try:
            ref = t.get("stem") or arr["sounds"][t["sound"]]["file"]
            path = paths[tid] if paths is not None else _source(root, ref)
            if not path:
                skipped.append(tid)
                continue
            info = sf.info(path)
            duration = info.duration
            clips = list(_clips(arr, t, duration, with_pitch=True))
            if events+len(clips) > MAX_EVENTS:
                truncated = True
                break
            events += len(clips)
            overlap.add(root, path, t, clips)
            spans, cuts, notes = [], [], defaultdict(list)
            pitch_shifts = []
            for start, end, _, speed, gain, pitch in clips:
                if gain == 0 or start >= stop or end <= 0:
                    continue
                interval = (max(0., start), min(stop, end))
                spans.append(interval)
                if pitch is not None:
                    notes[round(pitch, 3)].append(interval)
                    pitch_shifts.append((12*math.log2(speed), start))
                if not t.get("stem") and end < stop and (end-start)*speed < duration-.008:
                    cuts.append((start, end, speed))
            if not spans:
                continue
            if pitch_shifts:
                shift, at = max(pitch_shifts, key=lambda a: abs(a[0]))
                if abs(shift) > 12.001:
                    shifts.append(dict(track=tid, semitones=round(shift, 2), listen_bar=math.floor(at/bar),
                                       beyond_octave=sum(abs(s) > 12.001 for s, _ in pitch_shifts)))
            union = _merged(spans)
            active[tid] = _seconds(union)
            if paths is not None and len(paths) <= 8:
                details[tid] = dict(active_s=round(active[tid], 2), placements=len(spans),
                                    median_length_ms=round(1000*float(np.median([b-a for a, b in spans]))))
            sources.add(path)
            if not t.get("stem"):
                attacks += len({round(start, 6) for start, _ in spans})
            for start, end in union:
                changes.extend(((start, 1), (end, -1)))
                for w in range(int(start/(8*bar)), min(len(windows), math.ceil(end/(8*bar)))):
                    windows[w].add(tid)
            for pitch, spans_for_note in notes.items():
                pitches[pitch][tid] = _merged(spans_for_note)
            if audio and cuts:
                gate = _gate(path, t, cuts, len(spans), bar)
                if gate:
                    gates.append(gate)
        except (OSError, RuntimeError, RocciaError, KeyError, ValueError, ArithmeticError, TypeError):
            skipped.append(tid)
    doubles, limited = _doubles(pitches, active, bar)
    peak = current = 0
    for _, delta in sorted(changes):
        current += delta
        peak = max(peak, current)
    busiest = max(range(len(windows)), key=lambda i: len(windows[i]))
    summary = dict(active_tracks=len(active), distinct_sources=len(sources),
                   mean_tracks_per_8_bars=round(sum(map(len, windows))/len(windows), 2),
                   mean_simultaneous=round(sum(active.values())/stop, 2),
                   peak_simultaneous=peak, sound_attacks_per_bar=round(attacks/bars, 2),
                   busiest_span=dict(bars=[busiest*8, min(bars, busiest*8+8)], tracks=len(windows[busiest])))
    measured = overlap.summary()
    if measured:
        summary["note_overlap"] = measured
    result = dict(status="partial" if skipped or truncated or limited else "ok", activity=summary, pitch_doubles=doubles)
    if shifts:
        result["register_checks"] = sorted(shifts, key=lambda row: -abs(row["semitones"]))[:4]
    if details:
        result["parts"] = details
    if skipped:
        result.update(skipped_count=len(skipped), skipped=skipped[:8])
    if limited or truncated:
        result.update(budget_limited=True)
    if audio:
        result["energetic_cuts"] = sorted(gates, key=lambda x: -x["median_source_dbfs"])[:5]
    result["scope"] = SCOPE
    if doubles or gates or shifts:
        result["check"] = ("Compare the same bars at matched level with one part muted. Keep useful blends. "
                           "Check timbre after transposition and note releases before adding layers. "
                           "Cut levels describe the source before fades and gain.")
    return result, sources


def contrast(left, right):
    a, b = left[0], right[0]
    if not (a.get("activity") and b.get("activity")):
        return {"status": "unavailable"}
    return dict(status="ok" if a["status"] == b["status"] == "ok" else "partial",
                base=a["activity"], candidate=b["activity"], shared_source_paths=len(left[1] & right[1]),
                candidate_pitch_doubles=b["pitch_doubles"], scope=SCOPE)
