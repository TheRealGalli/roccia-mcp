"""Read the notes of a MIDI file: a melody exported from FL Studio or any DAW, played on a keyboard, or made by another
tool. The notes come back in beats (MIDI ticks / ticks per beat), so they keep their place in the bar whatever tempo
they are played at; the file's tempo is the default.

    read("melody.mid")                                  every track merged
    read({"path": "song.mid", "track": "lead", "transpose": -12, "from_beat": 16, "to_beat": 48})
"""
from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass
from pathlib import Path

from .errors import RocciaError

KEYS = ("path", "track", "channel", "transpose", "from_beat", "to_beat")


def _spec(spec) -> dict:
    if isinstance(spec, (str, Path)):
        return {"path": str(spec)}
    if not isinstance(spec, dict) or not spec.get("path"):
        raise RocciaError("midi must be a .mid path or {\"path\": ..., \"track\", \"channel\", \"transpose\", "
                          "\"from_beat\", \"to_beat\"}")
    bad = [k for k in spec if k not in KEYS]
    if bad:
        raise RocciaError(f"unknown midi keys {bad}", hint=f"keys: {list(KEYS)}")
    return dict(spec)


def track_name(name: str) -> str:
    """Mido's default Latin-1 maps each byte to a character. Prefer UTF-8 per track, retaining legacy DAW labels."""
    try:
        return name.encode("latin-1").decode("utf-8")
    except UnicodeError:
        return name


@dataclass
class _PitchSpan:
    """Held notes share this interval until the channel's pitch changes."""
    offset: float | None = 0
    until: float | None = None

    def through(self, end):
        return self.offset if self.until is None or self.until >= end else None


class _Bend:
    """A track-local MIDI channel. Only use an explicitly configured RPN 0 range."""
    def __init__(self):
        self.msb = self.lsb = self.semitones = None
        self.cents = self.wheel = 0
        self.span = _PitchSpan()

    def update(self, msg, beat):
        if msg.type == "pitchwheel":
            self.wheel = msg.pitch
        elif msg.control == 101:
            self.msb = msg.value
            return
        elif msg.control == 100:
            self.lsb = msg.value
            return
        elif msg.control in (98, 99):  # NRPN, subsequent data entry is unrelated
            self.msb = self.lsb = None
            return
        elif msg.control == 121:
            self.msb = self.lsb = self.semitones = None
            self.cents = self.wheel = 0
        elif (self.msb, self.lsb) != (0, 0):
            return
        elif msg.control == 6:
            self.semitones = msg.value
        elif msg.control == 38:
            self.cents = msg.value
        elif msg.control in (96, 97):  # device-specific increment size
            self.semitones = None
        else:
            return

        offset = 0
        if self.wheel:
            offset = None if self.semitones is None else self.wheel * (self.semitones + self.cents / 100) / 8192
        if offset != self.span.offset:
            self.span.until = beat
            self.span = _PitchSpan(offset)


def _track_notes(track, tpb: int) -> tuple[list, dict, str, set]:
    """-> (notes [[start, midi, dur, vel, channel, cc1_or_None, static_bend]] in beats, pedal {ch: [[a, b]]}, name, channels)."""
    t = 0
    on: dict[tuple[int, int], deque] = defaultdict(deque)
    notes, pedal, pedal_on, cc1 = [], {}, {}, {}
    bends = defaultdict(_Bend)
    name, channels = "", set()
    for msg in track:
        t += msg.time
        b = t / tpb
        if msg.type == "track_name" and not name:
            name = track_name(msg.name).strip()
        elif msg.type == "note_on" and msg.velocity > 0:
            on[msg.channel, msg.note].append((b, msg.velocity, cc1.get(msg.channel), bends[msg.channel].span))
            channels.add(msg.channel)
        elif msg.type in ("note_off", "note_on"):
            stack = on.get((msg.channel, msg.note))
            if stack:
                s, v, d, bend = stack.popleft()
                # Preserve real short gates. Only a same-tick release needs a fallback.
                notes.append([s, msg.note, b - s if b > s else 1 / 64, v / 127.0, msg.channel, d, bend.through(b)])
        elif msg.type == "control_change" and msg.control == 64:
            if msg.value >= 64 and msg.channel not in pedal_on:
                pedal_on[msg.channel] = b
            elif msg.value < 64 and msg.channel in pedal_on:
                pedal.setdefault(msg.channel, []).append([pedal_on.pop(msg.channel), b])
        elif msg.type == "control_change" and msg.control == 1:
            cc1[msg.channel] = msg.value / 127.0
        elif msg.type in ("control_change", "pitchwheel"):
            bends[msg.channel].update(msg, b)
    end = t / tpb
    for (ch, n), stack in on.items():           # notes never released: they last until the end of the track
        for s, v, d, bend in stack:
            notes.append([s, n, max(end - s, 0.25), v / 127.0, ch, d, bend.through(end)])
    for ch, a in pedal_on.items():
        pedal.setdefault(ch, []).append([a, max(end, a + 0.25)])
    return notes, pedal, name, channels


def read(spec, bpm: float | None = None, *, static_bends: bool = True) -> dict:
    """-> {"notes": [[start_beat, midi, dur_beats, vel 0..1(, dyn 0..1)], ...], "pedal": [[start, end], ...] in beats,
    "bpm": the bpm to play at (bpm, else the file's tempo, else 120), "info": what was read}.
    track: index (0 = first track of the file) or part of its name; channel: 1..16. dyn = the mod wheel (CC1) at the
    note start, only when the file has CC1. Native voices can use an unchanged bend with a known
    sensitivity. A moving wheel or an unknown range leaves the written key intact."""
    import mido
    sp = _spec(spec)
    p = Path(sp["path"]).expanduser()
    if not p.is_file():
        raise RocciaError(f"MIDI file not found: {p}")
    try:
        mid = mido.MidiFile(str(p))
    except Exception as e:
        raise RocciaError(f"cannot read the MIDI file {p.name}: {e}", hint="export it again as a standard .mid") from e
    if mid.ticks_per_beat <= 0:
        raise RocciaError("MIDI import requires a positive ticks-per-beat clock",
                          hint="export the file with a beat grid instead of SMPTE timing")
    tempo = None
    first = None
    for tr in mid.tracks:
        t = 0
        for msg in tr:
            t += msg.time
            if msg.type == "set_tempo" and (first is None or t < first):
                first, tempo = t, msg.tempo
    bpm_file = round(mido.tempo2bpm(tempo), 3) if tempo else None
    tracks, all_notes, all_pedal = [], [], []
    for i, tr in enumerate(mid.tracks):
        ns, ped, name, chans = _track_notes(tr, mid.ticks_per_beat)
        tracks.append({"index": i, "name": name, "notes": len(ns), "channels": sorted(c + 1 for c in chans)})
        all_notes.append(ns)
        all_pedal.append(ped)
    with_notes = [t for t in tracks if t["notes"]]
    if not with_notes:
        raise RocciaError(f"{p.name} has no notes")
    want = sp.get("track")
    if want is None:
        used = [t["index"] for t in with_notes]
    elif isinstance(want, int) or (isinstance(want, str) and want.isdigit()):
        i = int(want)
        if not 0 <= i < len(tracks) or not tracks[i]["notes"]:
            raise RocciaError(f"track {i} has no notes", hint=f"tracks with notes: {with_notes}")
        used = [i]
    else:
        used = [t["index"] for t in with_notes if str(want).lower() in t["name"].lower()]
        if not used:
            raise RocciaError(f"no track named like {want!r}", hint=f"tracks with notes: {with_notes}")
    ch = sp.get("channel")
    if ch is not None and not 1 <= int(ch) <= 16:
        raise RocciaError("channel is 1..16")
    notes, pedal = [], []
    for i in used:
        for n in all_notes[i]:
            if ch is None or n[4] == int(ch) - 1:
                notes.append(n)
        for c, iv in all_pedal[i].items():
            if ch is None or c == int(ch) - 1:
                pedal.extend(iv)
    tr_st = int(sp.get("transpose", 0) or 0)
    a = float(sp.get("from_beat", 0) or 0)
    b = sp.get("to_beat")
    b = float(b) if b is not None else None
    notes = [n for n in notes if n[0] >= a - 1e-9 and (b is None or n[0] < b - 1e-9)]
    if not notes:
        raise RocciaError("no notes in the chosen track, channel and beats", hint=f"tracks with notes: {with_notes}")
    has_dyn = any(n[5] is not None for n in notes)
    out = []
    applied = kept = 0
    for s, m, d, v, _c, dyn, bend in sorted(notes, key=lambda n: (n[0], n[1])):
        if b is not None:
            d = min(d, b - s)
        m2 = m + tr_st
        if not 0 <= m2 <= 127:
            raise RocciaError(f"transpose {tr_st} takes note {m} out of the MIDI range")
        if bend != 0:
            if static_bends and bend is not None and 0 <= m2 + bend <= 127:
                m2 += bend
                applied += 1
            else:
                kept += 1
        row = [round(s - a, 6), m2, round(d, 6), round(v, 4)]
        if has_dyn:
            row.append(round(dyn if dyn is not None else v, 4))
        out.append(row)
    ped = [[max(0.0, x - a), (y if b is None else min(y, b)) - a] for x, y in sorted(pedal)
           if y > a and (b is None or x < b)]
    play_bpm = float(bpm) if bpm else (bpm_file or 120.0)
    info = {"file": str(p), "bpm_file": bpm_file, "bpm_used": play_bpm, "tracks": tracks, "used_tracks": used,
            "channel": ch, "transpose": tr_st, "from_beat": a, "to_beat": b, "notes": len(out),
            "length_beats": round(max(r[0] + r[2] for r in out), 4), "pedal": len(ped), "mod_wheel": has_dyn}
    if applied or kept:
        info["pitch_bends"] = {"static_applied": applied, "kept_written_key": kept}
    return {"notes": out, "pedal": ped, "bpm": play_bpm, "info": info}
