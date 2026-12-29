"""Shared I/O for work package B tools: load a sound (ref or path) with its licence sources, write audio + manifest,
convert note lists. Only `sounds.index.resolve/info` are used from package C (the agreed contract)."""
from __future__ import annotations

import json
import os
import re

import numpy as np

from ..core.audio import SR, db, load, save_with_stats, saved_blocks
from ..core.errors import MissingSound, RocciaError
from ..core.levels import METER_BLOCK, decoded_levels
from ..core.manifest import read_manifest, write_manifest
from ..core.notes import note_to_midi

REF = re.compile(r"^(pack|starter|user):")

OURS = {"id": "roccia:synthesis", "licence": "CC0-1.0", "credit": "", "redistributable": True,
        "note": "synthesised by Roccia MCP from noise/oscillators (no samples)"}


def is_ref(s) -> bool:
    return isinstance(s, str) and bool(REF.match(s))


def source_of(ref_or_path: str) -> tuple[str, list[dict]]:
    """-> (absolute path, sources). Refs go through sounds.index.resolve/info; files bring their manifest's sources."""
    if is_ref(ref_or_path):
        from ..sounds import index
        path = index.resolve(ref_or_path)
        try:
            row = index.info(ref_or_path)
            src = {"id": ref_or_path, "licence": row.get("licence", "unknown"), "credit": row.get("credit") or "",
                   "redistributable": bool(row.get("redistributable", False))}
            if row.get("music_use"):
                src["music_use"] = row["music_use"]
        except Exception:
            src = {"id": ref_or_path, "licence": "unknown", "credit": "", "redistributable": False}
        return path, [src]
    path = os.path.abspath(os.path.expanduser(str(ref_or_path)))
    if not os.path.exists(path):
        raise MissingSound(f"file not found: {ref_or_path}",
                           hint="pass an absolute path, a path relative to the working dir, or a sound ref (pack:/starter:/user:)")
    m = read_manifest(path)
    if m is not None:
        return path, list(m.get("sources") or [])
    return path, [{"file": path, "licence": "unknown", "credit": "", "redistributable": False}]


def load_sound(ref_or_path: str) -> tuple[np.ndarray, list[dict]]:
    path, sources = source_of(ref_or_path)
    return load(path), sources


def dedupe(sources: list[dict]) -> list[dict]:
    seen, out = set(), []
    for s in sources:
        k = json.dumps(s, sort_keys=True, default=str)
        if k not in seen:
            seen.add(k)
            out.append(s)
    return out


def jsonable(v):
    if isinstance(v, np.ndarray):
        return v.tolist()
    if isinstance(v, (np.floating, np.integer)):
        return v.item()
    if isinstance(v, dict):
        return {k: jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [jsonable(x) for x in v]
    return v


def write_part(x: np.ndarray, out_path: str, generator: str, params: dict, sources: list[dict], notes=None,
               **extra) -> dict:
    """Save (2, n) audio (format from extension) + its .roccia.json manifest. Returns the common result dict."""
    if not out_path:
        raise RocciaError("out_path is required", hint="give a .wav path (or .flac/.mp3)")
    path, clipped, input_peak = save_with_stats(x, out_path)
    peak, frames, level, status = decoded_levels(saved_blocks(path, METER_BLOCK), SR)
    man = write_manifest(path, generator, params=jsonable(params), sources=dedupe(sources),
                         notes=None if notes is None else [[float(a) for a in n] for n in notes], **jsonable(extra))
    result = {"path": path, "manifest": man, "duration_s": round(frames / SR, 4),
              "peak_db": round(float(db(peak)), 2), "lufs": round(level, 2), "lufs_status": status,
              "clipped_samples": clipped}
    if clipped:
        result["pre_clip_peak_db"] = round(float(db(input_peak)), 2)
    return result


def note_velocity(n) -> float:
    """Velocity zero is a rest. CC1/dynamics zero is still a valid layer selection."""
    v = float(n[3]) if len(n) > 3 and n[3] is not None else 0.8
    if not np.isfinite(v):
        raise RocciaError("note velocity must be finite", hint="use 0..1 or a MIDI velocity 0..127")
    return max(0.0, min(1.0, v / 127.0 if v > 1.0 else v))


def to_notes(notes: list, time_unit: str = "seconds", bpm: float | None = None, keep_dyn: bool = False) -> list[tuple]:
    """[[start, midi|"G2", dur, vel 0..1(, dyn 0..1)], ...] -> [(t_s, midi, dur_s, vel)]. time_unit "beats" needs bpm.
    Velocities > 1 are read as MIDI velocities (0..127) and scaled. With keep_dyn, a 5th element (dynamics, i.e. the
    mod wheel CC1 that crossfades layers in SFZ libraries; > 1 read as 0..127) is kept: (t_s, midi, dur_s, vel, dyn)."""
    if time_unit not in ("seconds", "beats"):
        raise RocciaError(f"time_unit must be 'seconds' or 'beats', not {time_unit!r}")
    if time_unit == "beats" and not bpm:
        raise RocciaError("time_unit='beats' needs bpm", hint="pass bpm or use seconds")
    k = 60.0 / bpm if time_unit == "beats" else 1.0
    out = []
    for n in notes:
        if len(n) < 3:
            raise RocciaError(f"bad note {n!r}", hint="each note is [start, midi, duration, velocity 0..1]")
        vel = note_velocity(n)
        if not vel:
            continue
        note = (float(n[0]) * k, float(note_to_midi(n[1])), float(n[2]) * k, vel)
        if keep_dyn and len(n) > 4 and n[4] is not None:
            dyn = float(n[4])
            note += (max(0.0, min(1.0, dyn / 127.0 if dyn > 1.0 else dyn)),)
        out.append(note)
    return out
