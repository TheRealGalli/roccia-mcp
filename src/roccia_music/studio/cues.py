"""Read-only section and mix cues from the same Studio snapshot, without opening stems."""
from __future__ import annotations

import math
import re
from bisect import bisect_left, bisect_right

from ..core.audio import SR
from ..engine import arrangement as A
from ..engine.vocal_layers import VOICE, vocal_stem
from .control_score import control_signal, gain_at, mark_sample_time, render_stop_sample
from .masking import _role
from .multiverse import _require, _span

MAX_SECTIONS = 32
MAX_EVENTS = 200_000
TOLERANCE_MS = 30


def _regions(arr, lo, hi):
    """Keep the original start for phrase alignment, even when the user zooms in."""
    sections = arr.get("sections") or {None: [0, arr["bars"]]}
    _require(isinstance(sections, dict), "Check the arrangement sections")
    regions = []
    for key, span in sections.items():
        _require(isinstance(span, list) and len(span) == 2 and
                 all(type(v) in (float, int) and math.isfinite(v) for v in span) and span[0] < span[1], "Invalid section range")
        a, b = span
        if a < hi and lo < b:
            regions.append((max(lo, a), min(hi, b), a, key))
    return sorted(regions)


def _events(arr, t, bar, sound, stop_sample):
    # Reuse pattern alternation, last-bar fills, part levels and microtiming.
    # Pitch is immaterial here. Do not load an external tuning file.
    events = A.track_events(arr, {**t, "tuning": None})
    gain = gain_at(t, sound, bar)
    for i, event in enumerate(events):
        # Decide activity on the mixer clock, keep written offsets for DJ cues.
        mark = mark_sample_time(events, i, stop_sample)
        if mark is not None and gain(mark, event["vel"]):
            at = event["t"] if event["align_end"] else max(0., event["t"])
            yield round(at / bar, 9), event["align_end"]


def _activity(arr, lo, hi, bar):
    hits = {"kick": [], "bass": [], "voice": []}
    placements = {"bass": [], "voice": []}
    stems, reverse, kick_buses = [], set(), set()
    voice_end = lo
    budget = MAX_EVENTS
    stop_sample = render_stop_sample(arr)
    for i, t in enumerate(arr["tracks"]):
        if t.get("mute"):
            continue
        sound = arr["sounds"].get(t.get("sound"), {})
        labels = " ".join(str(x or "") for x in (t.get("bus"), t.get("role"), sound.get("role")))
        vocal = (vocal_stem(t) or t["id"] in ((arr.get("meta") or {}).get("voice_takes") or {})
                 or set(re.findall("[a-z]+", labels.lower())) & (VOICE | {"vox", "voci", "cori"}))
        if "stem" in t:
            A.check_track_clock(t, bar, f"tracks[{i}]", budget)
            role = "voice" if vocal else _role(arr, t)
            # Only placement is known, including any silence inside the file.
            spans = [(max(lo, p["from"]), min(hi, p["to"])) for p in t.get("parts", [])
                     if p["from"] < hi and p["to"] > lo]
            if spans:
                stems.append(t["id"])
                if role in placements:
                    placements[role].extend(spans)
            continue
        # Preserve the conservative voice veto even when a sample has a drum label.
        role = "voice" if vocal else control_signal(t, sound)
        role = {"vox": "voice", "bassNote": "bass"}.get(role, role)
        if role not in hits:
            continue
        budget = A.check_track_clock(t, bar, f"tracks[{i}]", budget)
        for at, aligned in _events(arr, t, bar, sound, stop_sample):
            if aligned:
                if lo < at <= hi or role == "voice" and at > hi:
                    reverse.add(t["id"])
                    if role == "voice":
                        # Without decoding, a reverse voice can extend into the whole lead-in.
                        voice_end = max(voice_end, at)
                continue
            if lo <= at < hi:
                hits[role].append(at)
                if role == "kick":
                    kick_buses.add(t.get("bus"))
    for values in hits.values():
        values.sort()
    stops = []
    for stop in arr.get("tape_stops") or []:
        at, frames, hold = A.tape_stop_frames(stop, bar, SR)
        if at < stop_sample and A.tape_stop_targets(stop, kick_buses):
            stops.append((at, min(stop_sample, at + frames + hold)))
    return hits, placements, stems, sorted(reverse), stops, voice_end


def cue_map(arr, bars=None):
    """Quantify the score's pulse. Do not infer BPM, stem onsets or harmonic compatibility."""
    arr = {"sounds": {}, **arr}
    _, end, _, bar = A.score_clock(arr)
    _require(0 < end <= 1_000_000 and 0 < arr.get("bpm", 0) < 1000, "Check tempo and end bar")
    _require(bars is None or isinstance(bars, list) and len(bars) == 2, "Use bars=[from,to]")
    lo, hi = bars or [0, end]
    _span(lo, hi, end)
    regions = _regions(arr, lo, hi)
    hits, placements, stems, reverse, stops, voice_end = _activity(arr, lo, hi, bar)

    def first(role, a, b):
        seq = hits[role]
        i = bisect_left(seq, a)
        onset = seq[i] if i < len(seq) and seq[i] < b else b
        for start, stop in placements.get(role, ()):
            if start < b and stop > a:
                onset = min(onset, max(start, a))
        return round(onset, 6) if onset < b else None

    def occupied(a, b):
        result = {}
        for role in ("kick", "bass", "voice"):
            pos = first(role, a, b)
            if pos is not None:
                result[role + "_at"] = pos
        first_sample, last_sample = round(a * bar * SR), round(b * bar * SR)
        if any(start < last_sample and stop > first_sample for start, stop in stops):
            result["stop"] = True
        return result

    # Distinct quarter notes only. Several layers on one beat cannot fill another.
    offsets = {}
    for at in hits["kick"]:
        beat = round(at * 4)
        ms = (at - beat / 4) * bar * 1000
        if abs(ms) <= TOLERANCE_MS + 1e-6 and abs(ms) < abs(offsets.get(beat, math.inf)):
            offsets[beat] = ms
    scene = (arr.get("meta") or {}).get("roccia_scene") or {}
    result = dict(basis="score_4_4", bpm=arr["bpm"], bar_s=round(bar, 6), bars=[lo, hi], key=arr.get("key"),
                  sections=[], windows=[], stems=stems, tolerance_ms=TOLERANCE_MS)
    if reverse:
        result["end_aligned"] = reverse
    if voice_end > lo:
        result["possible_voice_until"] = voice_end
    if len(regions) > MAX_SECTIONS:
        result["omitted_sections"] = len(regions) - MAX_SECTIONS
    boundaries = sorted({v for a, b, _, _ in regions for v in (a, b)})
    starts = sorted(k // 4 for k in offsets if k % 4 == 0)
    first_in = last_out = None
    for i, (a, b, origin, key) in enumerate(regions):
        if i < MAX_SECTIONS:
            entry = dict(id=key, bars=[a, b], at_s=round(a * bar, 3), **occupied(a, b))
            label = scene.get(key) if isinstance(scene, dict) else None
            if isinstance(label, dict) and isinstance(label.get("title"), str):
                entry["title"] = label["title"][:64]
            entry["kick_count"] = bisect_left(hits["kick"], b) - bisect_left(hits["kick"], a)
            result["sections"].append(entry)
        # Only make suggestions on full section-aligned blocks. Do not move
        # a fractional marker to a nearby downbeat or bridge a labelled break.
        if origin % 1 or not offsets:
            continue
        for j in range(bisect_left(starts, a), bisect_right(starts, b - 4)):
            x = starts[j]
            if x < voice_end or (x - origin) % 4:
                continue
            edge = boundaries[bisect_right(boundaries, x)]
            for length in (8, 4):
                y = x + length
                if y > edge or not all(k in offsets for k in range(4 * x, 4 * y)):
                    continue
                evidence = occupied(x, y)
                if "voice_at" in evidence or "stop" in evidence:
                    continue
                peak = max(abs(offsets[k]) for k in range(4 * x, 4 * y))
                window = dict(section=key, bars=[x, y], seconds=[round(x * bar, 3), round(y * bar, 3)],
                              start_offset_ms=round(offsets[4 * x], 2), max_offset_ms=round(peak, 2))
                if "bass_at" in evidence:
                    window.update(bass_at=evidence["bass_at"], bass_after_s=round((evidence["bass_at"] - x) * bar, 3))
                if first_in is None or x < first_in["bars"][0]:
                    first_in = window
                if last_out is None or y > last_out["bars"][1] or y == last_out["bars"][1] and x < last_out["bars"][0]:
                    last_out = window
                break
    if first_in:
        result["windows"] = [first_in] if first_in["bars"] == last_out["bars"] else [first_in, last_out]
    result["read"] = ("Zero-based bars, end exclusive. First/last 4 or 8 bars with quarter kicks, no marked voice or kick stop. "
                      "*_at = first attack or stem coverage in bars. Check bass, tails and stems by ear. "
                      "Normal score only. No audio, drift or slowed-render analysis.")
    return result
