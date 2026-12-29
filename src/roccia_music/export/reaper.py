"""Portable REAPER sessions referencing the numbered WAVs beside the project file."""
from __future__ import annotations

import math
import re
import uuid
from pathlib import Path

import mido
import soundfile as sf

from ..core.errors import RocciaError
from ..core.midifile import track_name


def _guid():
    return "{" + str(uuid.uuid4()).upper() + "}"


def _quote(label: str) -> str:
    return '"' + re.sub(r'[\x00-\x1f"]', " ", label).strip() + '"'


def _track(name: str, *, muted=False, folder="0 0"):
    guid = _guid()
    return [f"  <TRACK {guid}", f"    NAME {_quote(name)}", f"    TRACKID {guid}",
            f"    MUTESOLO {int(muted)} 0 0", f"    ISBUS {folder}", "    MAINSEND 1 0"]


def _item(name: str, duration: float):
    return ["    <ITEM", "      POSITION 0", f"      LENGTH {duration:.12g}", "      LOOP 0",
            "      FADEIN 1 0 0 1 0 0 0", "      FADEOUT 1 0 0 1 0 0 0",
            f"      IGUID {_guid()}", f"      NAME {_quote(name)}", f"      GUID {_guid()}"]


def _wave(path: Path, *, muted=False, last=False):
    lines = _track(path.stem, muted=muted, folder="2 -1" if last else "0 0")
    lines += _item(path.stem, sf.info(path).duration)
    return [*lines, "      <SOURCE WAVE", f"        FILE {_quote(path.name)}", "      >", "    >", "  >"]


def _midi_tracks(path: Path, bpm: float, length: float):
    # Reuse the exported MIDI, including the per-channel pitch bend and RPN events.
    # Absolute tick positions are reconstructed before filtering out meta events.
    song = mido.MidiFile(str(path))
    ppq = song.ticks_per_beat
    groups = []
    for track in song.tracks[1:]:
        tick = previous = 0
        events = []
        channels = set()
        for msg in track:
            tick += msg.time
            if msg.is_meta:
                continue
            if msg.type == "note_on":
                channels.add(msg.channel)
            events.append(f"        E {tick - previous} {msg.hex().lower()}")
            previous = tick
        if not events:
            continue
        end = max(tick, math.ceil(length * bpm * ppq / 60))
        name = track_name(track.name)
        item = _item(name, end * 60 / (bpm * ppq))
        # End only the channels used by this item, all on the same tick.
        for channel in sorted(channels):
            events.append(f"        E {end - previous} b{channel:x} 7b 00")
            previous = end
        item += ["      <SOURCE MIDI", f"        HASDATA 1 {ppq} QN", *events,
                 f"        IGNTEMPO 0 {bpm:.12g} 4 4", "      >", "    >"]
        groups.append((name, item))
    if groups:
        yield from [*_track("MIDI", folder="1 1"), "  >"]
        for i, (name, item) in enumerate(groups, 1):
            yield from [*_track(name, muted=True, folder="2 -1" if i == len(groups) else "0 0"), *item, "  >"]


def _header(bpm: float, sample_rate: int, sections):
    if not math.isfinite(bpm) or bpm <= 0:
        raise RocciaError("REAPER export needs a positive tempo")
    lines = ['<REAPER_PROJECT 0.1 "7.0" 0', f"  TEMPO {bpm:.12g} 4 4", f"  SAMPLERATE {sample_rate} 1 0"]
    if isinstance(sections, dict):
        starts = [(bars[0], name) for name, bars in sections.items()
                  if isinstance(bars, list) and bars and isinstance(bars[0], (float, int))
                  and math.isfinite(bars[0]) and bars[0] >= 0]
        for number, (bar, name) in enumerate(sorted(starts), 1):
            lines.append(f"  MARKER {number} {bar * 240 / bpm:.12g} {_quote(name)} 0 0 1 R")
    return lines


def write_tracks_project(path: Path, bpm: float, tracks: list[Path], sections=None) -> None:
    """Keep the individual tracks separate from the bus session to prevent double playback."""
    lines = _header(bpm, sf.info(tracks[0]).samplerate, sections)
    for track in tracks:
        lines += _wave(track)
    path.write_text("\n".join([*lines, ">", ""]), encoding="utf-8")


def write_project(path: str, bpm: float, stems: list[str], reference: str, midi: str | None, sections=None) -> str:
    """Audio folder plays by default. If no stems were rendered, play the mix instead."""
    mix = Path(reference)
    lines = _header(bpm, sf.info(mix).samplerate, sections)
    if stems:
        lines += [*_track("Stems", folder="1 1"), "  >"]
        for i, stem in enumerate(stems, 1):
            lines += _wave(Path(stem), last=i == len(stems))
    lines += _wave(mix, muted=bool(stems))
    if midi:
        lines.extend(_midi_tracks(Path(midi), bpm, sf.info(mix).duration))
    Path(path).write_text("\n".join([*lines, ">", ""]), encoding="utf-8")
    return path
