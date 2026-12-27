"""The written notes of a version, read only, in the form studio_live accepts back. For clients without file access."""
from __future__ import annotations

import json
from pathlib import Path

from ..engine import arrangement
from .multiverse import _require

LIMIT = 24_000          # characters of notes in one answer. A long song is read by row number or bars


def _short(value):
    """Musically exact, without the float noise that doubles the size of an answer."""
    if isinstance(value, float):
        value = round(value, 4)
        return int(value) if value.is_integer() else value
    return [_short(v) for v in value] if isinstance(value, list) else value


def _part(part: dict, lo: float, hi: float) -> dict | None:
    if "hits" in part:
        hits = [_short(h) for h in part["hits"] if lo <= h[0] + h[1] / 16 < hi]
        return {**part, "hits": hits} if hits else None
    return dict(part) if part.get("from", 0) < hi and part.get("to", 0) > lo else None


def _stem_hits(root: Path, arr: dict, track: dict, index: int, lo: float, hi: float) -> list[list]:
    """What a rendered part plays, from its manifest. Recordings have no written notes."""
    from ..export.midi import _notes_for_track
    if track.get("bus") in ("voce", "vocals"):
        return []
    bar = arrangement.bars_to_seconds(arr, 1)
    out = []
    for t, midi, seconds, velocity in _notes_for_track(arr, track, index, str(root))[0]:
        if lo <= t / bar + 1e-6 < hi:
            n = int(t / bar + 1e-6)
            out.append(_short([n, max(0.0, (t / bar - n) * 16), float(velocity), midi, seconds / bar * 16]))
    return out


def notes(root: Path, arr: dict, ids: list[str] | None = None, bars: list[float] | None = None) -> dict:
    """{"bpm", "key", "sections", "notes": {track id: {"sound" | "stem", "parts" | "stem_notes"}}, "left_out"?}."""
    if bars is not None:
        _require(isinstance(bars, list) and len(bars) == 2 and all(type(b) in (int, float) for b in bars)
                 and 0 <= bars[0] < bars[1], "bars is [from, to], zero-based, end exclusive")
    lo, hi = bars or (0, float("inf"))
    found, left_out, size = {}, {}, 0
    for index, track in enumerate(arr["tracks"]):
        if ids is not None and track["id"] not in ids:
            continue
        row = {k: track[k] for k in ("bus", "sound", "stem", "note", "mute") if k in track}
        if "stem" in track:
            row["parts"] = [p for p in track.get("parts") or [] if _part(p, lo, hi)]
            if played := _stem_hits(root, arr, track, index, lo, hi):
                row["stem_notes"] = played
        else:
            row["parts"] = [p for part in track.get("parts") or [] if (p := _part(part, lo, hi))]
        if not row["parts"]:
            continue
        length = len(json.dumps(row))
        if found and size + length > LIMIT:
            left_out[track["id"]] = sum(len(p.get("hits") or ()) for p in row["parts"]) or len(row["parts"])
            continue
        size += length
        found[track["id"]] = row
    out = {k: arr[k] for k in ("bpm", "key", "sections") if arr.get(k)}
    out["notes"] = found
    out["format"] = ("hits are [bar, step16, velocity, midi, durationSteps]. "
                     + ("Only these bars: do not send these parts back, parts replaces the whole row. Use hits to add." if bars else
                        "To change a row send its complete parts with studio_live.")
                     + (" stem_notes describe rendered audio: write a new sound row to change them."
                        if any("stem_notes" in r for r in found.values()) else ""))
    if left_out:
        out["left_out"] = left_out
        out["next"] = "Too long for one answer. Read the rows in left_out with number=, or pass bars=[from, to]."
    return out
