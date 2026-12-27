"""Re-render one strip at a time for a remix, preserving the mix timeline and float headroom."""
from __future__ import annotations

import json
from pathlib import Path

import soundfile as sf

from ..core.audio import SR
from ..core.errors import RocciaError
from ..engine import arrangement as A
from ..engine.mixer import Mixer
from ..engine.render import _end_cut, slow_down, variant_arrangement
from ..studio.multiverse import _hash
from .deliver import safe_name
from .reaper import write_tracks_project


def _write_track(path: Path, arr: dict, track: dict, end: int, tail: int, factor: float, frames: int) -> None:
    mixer = Mixer(arr)
    mixer.add_track(track)
    # No Mixer.run(): sidechains and tape stops act on summed buses.
    audio = _end_cut(mixer.buffer(track["bus"]), end, tail)
    del mixer
    if factor != 1.0:
        audio = slow_down(audio, factor)
    if audio.shape[1] != frames:
        raise RocciaError("mix length differs from the arrangement", hint="render again before exporting individual tracks")
    # core.audio.save clips even FLOAT files. Leave over-0 dBFS samples intact for DAW faders.
    sf.write(path, audio.T, SR, subtype="FLOAT")


def checked_score(arrangement: Path, report: dict) -> dict:
    raw = json.loads(arrangement.read_text(encoding="utf-8"))
    if report.get("arrangement_fingerprint") != _hash(raw):
        raise RocciaError("no matching render for this arrangement", hint="render the saved arrangement again before export")
    return raw


def write_tracks(folder: Path, mix: Path, report: dict, arrangement: Path) -> list[dict]:
    """The caller holds the heavy-job lock, audits licences and stages the output."""
    raw = checked_score(arrangement, report)
    variant = "slowed" if mix.name == "mix-slowed.wav" else "normal"
    if report.get("variant") != variant:
        raise RocciaError("render variant does not match mix", hint="render the saved arrangement again before export")
    project = report.get("project_dir") or A.default_project_dir(str(arrangement))
    arr = A.load(raw, project)
    errors = A.validate(arr, project)["errors"]
    if errors:
        raise RocciaError("the arrangement has errors: " + "; ".join(errors[:8]))
    arr = variant_arrangement(arr, variant)
    factor = float(arr["slowed"]["factor"]) if variant == "slowed" else 1.0
    bpm = arr["bpm"] * factor
    tail = float(arr["end"]["tail_s"])
    end = int(A.bars_to_seconds(arr, arr["end"]["bar"]) * SR + tail * SR)
    info = sf.info(mix)
    if info.samplerate != SR or info.channels != 2:
        raise RocciaError("unexpected mix format", hint="render again before exporting individual tracks")
    folder.mkdir(parents=True)
    rows, muted = [], []
    for index, track in enumerate(arr["tracks"], 1):
        if track.get("mute"):
            muted.append(track["id"])
            continue
        name = f'{index:03d} {safe_name(track["id"])[:48]}.wav'
        _write_track(folder / name, arr, track, end, int(tail * SR), factor, info.frames)
        rows.append({"id": track["id"], "bus": track["bus"], "file": name})
    if not rows:
        raise RocciaError("no unmuted tracks to export")
    write_tracks_project(folder / "Tracks.rpp", bpm, [folder / row["file"] for row in rows], arr.get("sections"))
    manifest = {
        "schema": "roccia.tracks/1", "arrangement_fingerprint": report["arrangement_fingerprint"], "variant": variant,
        "bpm": bpm, "sample_rate": SR, "channels": 2, "format": "WAV/FLOAT", "frames": info.frames, "start_sample": 0,
        "stage": "post_strip_pre_bus", "excluded": ["sidechain", "tape_stops", "bus_processing", "master"],
        "tracks": rows, "muted": muted,
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (folder / "HOW TO OPEN.txt").write_text(
        f"Open Tracks.rpp in REAPER or set your DAW to {bpm:.12g} BPM and import all numbered WAVs at bar 1.\n"
        "The stereo float tracks include each channel's effects and automation. Leave room on the master fader.\n"
        "Bus effects, sidechains, tape stops and mastering are excluded. Use manifest.json to rebuild the groups.\n"
        "Mute any bus stems and the reference mix before playback to avoid doubling.\n"
        "Check each source licence before sharing isolated tracks.\n", encoding="utf-8")
    return rows
