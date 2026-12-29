from __future__ import annotations

import math
import os

from ..core.errors import MissingSound, RocciaError
from ..core.manifest import read_manifest
from ..engine import arrangement as A
from ..engine.roles import GM_DRUMS, declared_role, role_hint

TPB = 480   # ticks per beat
BEND_RANGE = 2.0     # semitones; set on every channel that carries pitch bend (RPN 0), the General MIDI default
BEND_EPS = 0.005     # semitones (0.5 cent): smaller deviations are written as plain notes


class _Pitch(float):
    """A fractional pitch that remembers the key it was written on."""

    def __new__(cls, value: float, key: int):
        obj = super().__new__(cls, value)
        obj.key = key
        return obj


def drum_role(track: dict, sound: dict) -> str | None:
    """A specific written role takes precedence over the optional GM name fallback."""
    return _drum_hint(track, sound, declared_role(track, sound))


def _drum_hint(track, sound, role):
    if role and role != "perc":
        return role if role in GM_DRUMS else None
    for label in (track.get("id"), track.get("sound")):
        hint = role_hint(label)
        if hint in GM_DRUMS:
            if hint != "perc":
                return hint
            role = hint
    if role:
        return role
    # Match only a final basename, never a parent folder or an explicit role's filename.
    name = str(sound.get("file") or "").replace("\\", "/").rsplit("/", 1)[-1]
    fallback = role_hint(os.path.splitext(name)[0])
    return fallback if fallback in GM_DRUMS else None


class StemBudget:
    """One allowance across all instrument stems in a score, draft or MIDI export."""

    def __init__(self):
        self.remaining = 200_000  # same event ceiling as a timing map
        self.work = 10 * self.remaining  # also bound scans of inaudible, trimmed or sub-sample notes

    def scan(self, count):
        self.work -= count
        if self.work < 0:
            raise RocciaError("Too many stem note comparisons", hint="use fewer repeats or split the stem into shorter parts")

    def add(self):
        if self.remaining <= 0:
            raise RocciaError("Too many expanded stem notes", hint="reduce repeats or read a smaller range of bars")
        self.remaining -= 1


def _stem_markers(notes):
    """Validate once, retaining source order and the full duration for the missing-audio fallback."""
    markers = []
    last = 0.0
    for i, note in enumerate(notes):
        if (not isinstance(note, (list, tuple)) or len(note) < 4
                or not all(type(x) in (float, int) and math.isfinite(x) for x in note[:4])):
            raise RocciaError(f"Expected finite stem note values at index {i}", hint="check [start, midi, duration, velocity]")
        start, key, duration, velocity = note[:4]
        if not math.isfinite(start + duration):
            raise RocciaError(f"Invalid stem note end at index {i}")
        last = max(last, start + duration)
        if duration > 0 and velocity > 0:
            markers.append((start, key, duration, velocity))
    return markers, last


def _placed_notes(arr, track, path, bar, budget, bars):
    from ..core.audio import SR

    manifest = read_manifest(path)
    if manifest is None:
        return []
    if not isinstance(manifest, dict) or (manifest.get("notes") is not None and not isinstance(manifest["notes"], list)):
        raise RocciaError("Invalid stem manifest", hint="use an object with an optional list of notes")
    raw = manifest.get("notes")
    if not raw:
        return []
    budget.scan(len(raw))
    notes, last = _stem_markers(raw)
    if not notes:
        return []
    try:
        import soundfile as sf
        seconds = sf.info(path).duration
    except (OSError, RuntimeError):
        seconds = last
    lo, hi = bars
    out = []
    cached_offset, cached_end = None, 0.0
    for lp in A.iter_stem_loops(arr, track, seconds):
        budget.scan(1)
        offset = lp.get("offset_s", 0)
        origin = lp["t"] - offset
        end = origin + seconds
        if lp["cut_at"] is not None:
            end = min(end, lp["cut_at"])
        if end <= lp["t"] or not lp["gain"] or lp["t"] / bar + 1e-6 >= hi or end / bar + 1e-6 < lo:
            continue
        source_end = end - origin
        if offset != cached_offset or source_end > cached_end:
            # Consecutive loops share their source trim. Leave a sample of slack for rounding
            # and compute the final gate on the absolute mixer clock, including the last partial loop.
            budget.scan(len(notes))
            cached_offset, cached_end = offset, source_end + 1 / SR
            candidates = [n for n in notes if n[0] + n[2] >= offset - 1 / SR and n[0] <= cached_end]
        budget.scan(len(candidates))
        for n0, m, d, v in candidates:
            onset = origin + n0
            start = max(lp["t"], onset)
            if not lo <= start / bar + 1e-6 < hi:
                continue
            stop = min(end, onset + d)
            if round(stop * SR) > round(start * SR):
                budget.add()
                length = d if start == onset and stop == onset + d else stop - start
                out.append((start, m, length, v * lp["gain"]))
    return out


def _notes_for_track(arr: dict, t: dict, idx: int, project_dir: str | None, *,
                     budget: StemBudget | None = None, stem_bars=(-math.inf, math.inf),
                     warnings: list | None = None) -> tuple[list[tuple], bool]:
    """[(t_s, midi, dur_s, vel)], is_drum."""
    from ..core.audio import SR

    bar = A.bars_to_seconds(arr, 1)
    step = bar / 16
    if "stem" in t:
        try:
            path = A.resolve_ref(t["stem"], project_dir)
        except MissingSound:
            return [], False
        return _placed_notes(arr, t, path, bar, budget or StemBudget(), stem_bars), False
    sound = (arr.get("sounds") or {}).get(t.get("sound"), {})
    declared = declared_role(t, sound)
    role = _drum_hint(t, sound, declared)
    ev = A.track_events(arr, t)
    out = []
    pitched = declared in {"tonal", "voice", "bass"}
    is_drum = not pitched and sound.get("root_midi") is None
    trigger_only = False
    for j, e in enumerate(ev):
        if not math.isfinite(e["vel"]):
            raise RocciaError("Expected a finite note velocity")
        # Export the written score, including notes beyond a render-only cutoff.
        # MIDI can represent the magnitude of an inverted hit, not its polarity.
        duration = A.written_gate(ev, j, SR)
        if not e["vel"] or (duration is not None and duration <= 0):
            continue
        if e["note"] is not None:   # may be fractional (microtuning / explicit cents): written as pitch bend
            note, is_drum = float(e["note"]), False
            if abs(note - round(note)) < BEND_EPS:
                note = int(round(note))
            elif e.get("key") is not None and abs(note - float(e["key"])) <= BEND_RANGE - 0.01:
                note = _Pitch(note, int(round(e["key"])))     # keep the written key (E4 bent down, not Eb4 bent up)
        elif sound.get("root_midi") is not None:
            note = int(round(sound["root_midi"]))
        else:
            note = GM_DRUMS[role] if role else 36 + idx % 24
            trigger_only = pitched
        d = duration if duration is not None else step
        tt = e["t"] - (d if e["align_end"] else 0.0)
        out.append((max(0.0, tt), note, d, min(1.0, abs(e["vel"]))))
    if trigger_only and warnings is not None:
        warnings.append(f"{t.get('id')}: unpitched sample triggers use key {36 + idx % 24} on a melodic channel. "
                        "Set root_midi or write the notes for pitched playback.")
    return out, is_drum


def bend_value(semitones: float, bend_range: float = BEND_RANGE) -> int:
    """Pitch-bend value (-8192..8191, mido's signed form) for a deviation in semitones at +-bend_range."""
    return max(-8192, min(8191, int(round(semitones / bend_range * 8192))))


def _bend_events(rows: list[tuple], pool: list[int]) -> tuple[list[tuple], int, list[str]]:
    """Microtonal notes -> events with per-note pitch bend. Simple voice allocation over the channels in `pool`:
    a note goes to a channel already at its bend whose notes do not use the same key (no bend message needed),
    else to a free channel (a pitchwheel message just before the note-on). If every channel is busy with another bend
    or the same key, prefer a matching bend and warn about the voice conflict. Each used channel first
    gets RPN 0 = +-BEND_RANGE semitones. Event tuples: (tick, order, kind, channel, a, b);
    order: 0 note_off, 1 setup/bend, 2 note_on. Returns (events, channels used, warnings)."""
    # Only the last release per key/channel matters for allocation. This stays bounded
    # by 128 keys even when many overlapping notes are forced onto the same channel.
    state: list[dict] = []
    evs: list[tuple] = []
    warns: list[str] = []
    for on, off, key, b, vel in sorted(rows, key=lambda r: (r[0], r[2])):
        bv = bend_value(b) if abs(b) >= BEND_EPS else 0
        pick = next((st for st in state if st["bend"] == bv and st["keys"].get(key, on) <= on), None)
        if pick is None:
            pick = next((st for st in state if st["until"] <= on), None)
            if pick is None and len(state) < len(pool):
                c = pool[len(state)]
                pick = {"ch": c, "bend": 0, "until": on, "keys": {}}
                state.append(pick)
                evs += [(0, 1, "control_change", c, 101, 0), (0, 1, "control_change", c, 100, 0),
                        (0, 1, "control_change", c, 6, int(BEND_RANGE)), (0, 1, "control_change", c, 38, 0),
                        (0, 1, "control_change", c, 101, 127), (0, 1, "control_change", c, 100, 127)]
            if pick is None:
                # Prefer a duplicate key over retuning a different sustained voice.
                pick = min(state, key=lambda st: (st["bend"] != bv, st["until"]))
                if len(warns) < 5:
                    problem = (f"key {key} overlaps itself and may release early" if pick["bend"] == bv
                               else "a pitch change also affects a held note")
                    warns.append(f"tick {on}, MIDI channel {pick['ch'] + 1}: {problem}. Reduce overlapping voices.")
            if pick["bend"] != bv:
                evs.append((on, 1, "pitchwheel", pick["ch"], bv, 0))
                pick["bend"] = bv
        pick["keys"][key] = max(pick["keys"].get(key, off), off)
        pick["until"] = max(pick["until"], off)
        evs.append((on, 2, "note_on", pick["ch"], key, vel))
        evs.append((off, 0, "note_off", pick["ch"], key, 0))
    return evs, max(1, len(state)), warns


def _protect_bends(tracks, channels):
    """Repair channel wraparound in type 1 files. A merged MIDI receiver shares the wheel across tracks."""
    lanes = {}
    for i, track in enumerate(tracks):
        wheel = {}
        for msg in track:
            if msg.type == "pitchwheel":
                wheel[msg.channel] = msg.pitch
            elif msg.type == "note_on" and msg.channel != 9:
                index = (i, msg.channel)
                if index not in lanes:
                    lanes[index] = [set(), 0]
                lane = lanes[index]
                lane[0].add(wheel.get(msg.channel, 0))
                lane[1] |= 1 << msg.note

    # Empty tracks can wrap the channel counter without causing an actual collision.
    if len({c for _, c in lanes}) == len(lanes):
        return []

    # Reserve one channel per constant bend first. Changing bends need a private channel.
    # A track using several channels must never have two of them merged.
    primary, extra, seen = [], [], set()
    for (i, source), (values, keys) in lanes.items():
        bend = next(iter(values)) if len(values) == 1 else None
        row = (i, source, bend, keys)
        (extra if bend is not None and bend in seen else primary).append(row)
        seen.add(bend)
    # Keep plain notes apart from wheels even if the full set of bends will not fit.
    primary.sort(key=lambda row: row[2] != 0)
    assigned = {}
    bends, keys_used, counts = {}, {}, {}
    conflicts, duplicates = set(), set()
    for i, source, bend, keys in primary + extra:
        remap = assigned.setdefault(i, {})
        available = [c for c in channels if c not in remap.values()]
        free = [c for c in available if c not in bends]
        same = [c for c in available if bend is not None and bends.get(c) == bend]
        if free:
            target = source if source in free else free[0]
        elif same:
            target = min(same, key=lambda c: (bool(keys & keys_used[c]), counts[c], c != source))
            if keys & keys_used[target]:
                duplicates.add(target + 1)
        else:
            target = min(available, key=lambda c: (bends[c] == 0, counts[c], c != source))
            conflicts.add(target + 1)
        remap[source] = target
        bends[target] = bend if target not in bends or bends[target] == bend else None
        keys_used[target] = keys_used.get(target, 0) | keys
        counts[target] = counts.get(target, 0) + 1

    for i, remap in assigned.items():
        for msg in tracks[i]:
            if not msg.is_meta and msg.channel in remap:
                msg.channel = remap[msg.channel]
    warnings = []
    if conflicts:
        warnings.append(f"Pitch bends share MIDI channels {sorted(conflicts)} across tracks. "
                        "Use separate instrument instances per track to prevent unintended pitch changes.")
    if duplicates:
        warnings.append(f"Repeated keys share MIDI channels {sorted(duplicates)} across tracks. "
                        "Use separate instrument instances if overlapping notes release early.")
    return warnings


def arrangement_to_midi(arr_path: str | dict, out_path: str, project_dir: str | None = None, *,
                        playback_bpm: float | None = None) -> dict:
    """Standard MIDI file (type 1) from an arrangement, for finishing in FL Studio / Ableton / any DAW:
      * one MIDI track per arrangement track; "sound" tracks -> note = track/part note (or 36+index for unpitched drums,
        GM drum map when the sound role is kick/snare/hat/clap/perc);
      * "stem" tracks -> the notes from the stem's .roccia.json manifest (if present), offset to each loop position;
      * tempo + time signature meta events; track names = track ids.
    Track 0 holds the tempo map; then exactly one track per arrangement track (muted tracks included, empty).
    Unpitched drums go on channel 10 (index 9); pitched tracks on channels 1-9, 11-16 in turn.
    Microtonal notes (arrangement/track "tuning", or fractional notes) become the nearest key plus a pitch-bend message
    before the note (bend range +-2 semitones, set with RPN 0 on each channel used). Notes that sound together with
    different bends go on extra channels. The warnings describe conflicts when independent voices do not fit.
    Returns {"midi": out_path, "tracks": n, "notes": n, "warnings": [...]}."""
    import mido
    arr = A.load(arr_path, project_dir)
    pdir = A.project_dir_of(arr, project_dir)
    bpm = float(arr["bpm"])
    # A slowed delivery changes the playback clock, never the positions of
    # notes or stem markers on the original beat grid.
    sec_per_tick = 60.0 / bpm / TPB
    mf = mido.MidiFile(type=1, ticks_per_beat=TPB, charset="utf-8")  # Studio reads UTF-8 titles and stable track IDs
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("track_name", name=str(arr.get("title") or "roccia"), time=0))
    meta.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm if playback_bpm is None else playback_bpm), time=0))
    meta.append(mido.MetaMessage("time_signature", numerator=4, denominator=4, time=0))
    if arr.get("key"):
        try:
            from ..core.notes import parse_key
            tonic, mode, _ = parse_key(arr["key"])
            names = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
            if mode in ("major", "minor"):
                meta.append(mido.MetaMessage("key_signature", key=names[tonic] + ("m" if mode == "minor" else ""), time=0))
        except Exception:  # unusual key names: the key signature is optional
            pass
    meta.append(mido.MetaMessage("end_of_track", time=0))
    mf.tracks.append(meta)
    total = 0
    chans = [c for c in range(16) if c != 9]
    ci = 0
    has_bends = False
    warnings = []
    budget = StemBudget()
    for idx, t in enumerate(arr["tracks"]):
        tr = mido.MidiTrack()
        tr.append(mido.MetaMessage("track_name", name=str(t.get("id", f"track{idx}")), time=0))
        notes, is_drum = ([], False) if t.get("mute") else _notes_for_track(
            arr, t, idx, pdir, budget=budget, warnings=warnings)
        if "stem" in t and not notes and not t.get("mute"):
            warnings.append(f"{t.get('id')}: no playable stem markers in this range (empty MIDI track)")
        ch = 9 if is_drum else chans[ci % len(chans)]
        if not is_drum:
            ci += 1
        rows = []
        for ts, m, d, v in notes:
            key = getattr(m, "key", None)
            if key is None:
                key = int(math.floor(m + 0.5))
            if not 0 <= key <= 127:
                continue
            on = int(round(ts / sec_per_tick))
            off = max(on + 1, int(round((ts + d) / sec_per_tick)))
            vel = max(1, min(127, int(round(v * 127))))
            rows.append((on, off, key, float(m) - key, vel))
        bent = (not is_drum) and any(abs(b) >= BEND_EPS for *_, b, _ in rows)
        if bent:
            has_bends = True
            pool = [ch] + [chans[(ci + k) % len(chans)] for k in range(len(chans) - 1)]
            evs, used, w = _bend_events(rows, pool)
            ci += used - 1
            warnings += [f"{t.get('id')}: {x}" for x in w]
        else:
            evs = []
            for on, off, key, _b, vel in rows:
                evs.append((on, 2, "note_on", ch, key, vel))
                evs.append((off, 0, "note_off", ch, key, 0))
        evs.sort(key=lambda e: (e[0], e[1]))
        now = 0
        for tick, _order, kind, c, a, b in evs:
            if kind == "pitchwheel":
                tr.append(mido.Message("pitchwheel", channel=c, pitch=a, time=tick - now))
            elif kind == "control_change":
                tr.append(mido.Message("control_change", channel=c, control=a, value=b, time=tick - now))
            else:
                tr.append(mido.Message(kind, note=a, velocity=b, channel=c, time=tick - now))
            now = tick
        tr.append(mido.MetaMessage("end_of_track", time=0))
        mf.tracks.append(tr)
        total += len(rows)
    if has_bends and ci > len(chans):
        warnings.extend(_protect_bends(mf.tracks, chans))
    out_path = os.path.abspath(os.path.expanduser(out_path))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    mf.save(out_path)
    return {"midi": out_path, "tracks": len(arr["tracks"]), "notes": total, "warnings": warnings}
