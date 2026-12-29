"""The written notes of a version, read only, in the form studio_live accepts back. For clients without file access."""
from __future__ import annotations

import json
from pathlib import Path

from ..engine import arrangement
from ..export.midi import StemBudget, _notes_for_track
from .multiverse import _require

LIMIT = 24_000          # characters of notes in one answer. A long song is read by row number or bars


def _short(value):
    """Musically exact, without the float noise that doubles the size of an answer."""
    if isinstance(value, float):
        value = round(value, 4)
        return int(value) if value.is_integer() else value
    return [_short(v) for v in value] if isinstance(value, list) else value


def _part(part: dict, lo: float, hi: float, align_end: bool = False) -> dict | None:
    aligned = part.get("align_end", align_end)
    if "hits" in part:
        def inside(at):
            return lo < at <= hi if aligned else lo <= at < hi
        hits = [_short(h) for h in part["hits"] if inside(h[0] + h[1] / 16)]
        return {**part, "hits": hits} if hits else None
    if aligned and part.get("from") == hi and "pattern16" in part:
        pattern = part["pattern16"]
        first = pattern[0] if isinstance(pattern, list) else pattern
        if part["to"] == hi + 1 and part.get("last"):
            first = part["last"]
        if first and first[0] in arrangement.VELOCITY:
            return dict(part)
    return dict(part) if part.get("from", 0) < hi and part.get("to", 0) > lo else None


def _stem_hits(arr, played):
    """Convert just the requested markers to Studio steps."""
    bar = arrangement.bars_to_seconds(arr, 1)
    out = []
    for t, midi, seconds, velocity in played:
        n = int(t / bar + 1e-6)
        out.append(_short([n, max(0.0, (t / bar - n) * 16), float(velocity), midi, seconds / bar * 16]))
    return out


def notes(root: Path, arr: dict, ids: list[str] | None = None, bars: list[float] | None = None,
          *, written: dict | None = None) -> dict:
    """Track parts plus manifest notes, falling back to the planner's written score on instrument stems."""
    if bars is not None:
        _require(isinstance(bars, list) and len(bars) == 2 and all(type(b) in (int, float) for b in bars)
                 and 0 <= bars[0] < bars[1], "bars is [from, to], zero-based, end exclusive")
    lo, hi = bars or (float("-inf"), float("inf"))
    found, left_out, size = {}, {}, 0
    budget = StemBudget()
    for index, track in enumerate(arr["tracks"]):
        if ids is not None and track["id"] not in ids:
            continue
        row = {k: track[k] for k in ("bus", "sound", "stem", "note", "mute", "align_end") if k in track}
        if "stem" in track:
            row["parts"] = [p for p in track.get("parts") or [] if _part(p, lo, hi)]
            if not row["parts"]:
                continue
            played = []
            if track.get("bus") not in ("voce", "vocals"):
                played, _ = _notes_for_track(arr, track, index, str(root), budget=budget, stem_bars=(lo, hi))
            if played:
                # A five-number JSON row takes at least 11 characters, even without spaces.
                # Avoid formatting thousands of markers only to discard the oversized answer.
                if 11 * len(played) > LIMIT - size:
                    left_out[track["id"]] = len(played)
                    continue
                row["stem_notes"] = _stem_hits(arr, played)
            elif hits := (written or {}).get(track["id"]):
                row["score_notes"] = _short(hits)
        else:
            row["parts"] = [p for part in track.get("parts") or [] if (p := _part(part, lo, hi, track.get("align_end", False)))]
        if not row["parts"]:
            continue
        length = len(json.dumps(row))
        if size + length > LIMIT:
            left_out[track["id"]] = (len(row.get("score_notes") or row.get("stem_notes") or ())
                                      or sum(len(p.get("hits") or ()) for p in row["parts"]) or len(row["parts"]))
            continue
        size += length
        found[track["id"]] = row
    out = {k: arr[k] for k in ("bpm", "key", "sections") if arr.get(k)}
    out["notes"] = found
    out["format"] = ("hits are [bar, step16, velocity, midi, durationSteps]. "
                     + ("Only these bars: do not send these parts back, parts replaces the whole row. Use hits to add." if bars else
                        "To change a row send its complete parts with studio_live.")
                     + (" stem_notes describe rendered audio: write a new sound row to change them."
                        if any("stem_notes" in r for r in found.values()) else "")
                     + (" score_notes are written parts for audition in hits format. Verify against the audio before editing."
                        if any("score_notes" in r for r in found.values()) else ""))
    if left_out:
        out["left_out"] = left_out
        out["next"] = "Too long for one answer. Read left_out with number= and use a shorter bars=[from, to] for dense parts."
    return out
