"""Measure documented note overlap without inferring pitches from audio."""
from __future__ import annotations

import json
import math
from pathlib import Path

from ..core.manifest import manifest_path


class NoteOverlap:
    def __init__(self, stop, bar, budget=65536):
        self.stop = stop
        self.bar = bar
        self.remaining = budget
        self.edges = []
        self.tracks = self.unknown = 0

    def add(self, root, path, track, clips):
        if track.get("bus") in ("fx", "drums"):
            return
        spans = []
        try:
            if "stem" in track:
                side = Path(manifest_path(str(path)))
                if (side.is_symlink() or not side.resolve().is_relative_to(Path(root).resolve())
                        or not side.is_file() or side.stat().st_size > 2_000_000):
                    self.unknown += 1
                    return
                meta = json.loads(side.read_text(encoding="utf-8"))
                notes = meta.get("notes") if isinstance(meta, dict) and meta.get("schema") == "roccia.part/1" else None
                if not isinstance(notes, list) or not notes or len(notes)*len(clips) > self.remaining:
                    self.unknown += 1
                    return
                self.remaining -= len(notes)*len(clips)
                for start, end, skip, speed, gain, _ in clips:
                    if gain <= 0 or start >= self.stop or end <= 0:
                        continue
                    for row in notes:
                        if not isinstance(row, list) or len(row) < 3 or not all(
                            type(v) in (float, int) and math.isfinite(v) for v in row[:4]
                        ) or row[2] <= 0 or not 0 <= row[1] <= 127:
                            raise ValueError("Invalid note metadata")
                        if len(row) > 3 and row[3] <= 0:
                            continue
                        t = start + (row[0] - skip)/speed
                        spans.append((max(start, t), min(end, t + row[2]/speed)))
            else:
                spans = [(a, b) for a, b, _, _, gain, pitch in clips if gain != 0 and pitch is not None]
        except (OSError, RuntimeError, TypeError, ArithmeticError, ValueError):
            self.unknown += 1
            return
        before = len(self.edges)
        for a, b in spans:
            a, b = max(0., a), min(self.stop, b)
            if b > a:
                self.edges.extend(((a, 1), (b, -1)))
        if len(self.edges) > before:
            self.tracks += 1

    def summary(self):
        if not self.edges:
            return None
        count = peak = 0
        area = last = first = 0.
        for t, delta in sorted(self.edges):
            area += (t-last)*count
            last = t
            count += delta
            if count > peak:
                peak, first = count, t
        return dict(tracks=self.tracks, unavailable_stems=self.unknown, mean=round(area/self.stop, 2),
                    peak=peak, first_peak_bar=int(first/self.bar),
                    scope="Pitched events and documented stem notes only. Excludes drums and FX buses. "
                          "Zero-based bars. Compare the phrase by ear before thinning chords or doubling.")
