from __future__ import annotations

import math
import os
import re

from ..core.errors import MissingSound
from ..core.manifest import read_manifest
from ..engine import arrangement as A

TPB = 480   # ticks per beat
BEND_RANGE = 2.0     # semitones; set on every channel that carries pitch bend (RPN 0), the General MIDI default
BEND_EPS = 0.005     # semitones (0.5 cent): smaller deviations are written as plain notes
GM_DRUMS = {"kick": 36, "snare": 38, "rim": 37, "clap": 39, "hat_closed": 42, "hat": 42, "hat_open": 46, "tom": 45,
            "crash": 49, "ride": 51, "cymbal": 49, "perc": 39, "shaker": 70, "cowbell": 56, "tambourine": 54}
_WORDS = [("hat", "hat"), ("hh", "hat"), ("kick", "kick"), ("bd", "kick"), ("snare", "snare"),
          ("sn", "snare"), ("clap", "clap"), ("rim", "rim"), ("tom", "tom"), ("crash", "crash"), ("ride", "ride"),
          ("cymbal", "cymbal"), ("shaker", "shaker"), ("cowbell", "cowbell"), ("tamb", "tambourine"), ("perc", "perc")]


class _Pitch(float):
    """A fractional pitch that remembers the key it was written on."""

    def __new__(cls, value: float, key: int):
        obj = super().__new__(cls, value)
        obj.key = key
        return obj


def drum_role(track: dict, sound: dict) -> str | None:
    """GM drum role from the sound's/track's "role", else from words in the track id / sound file name."""
    for r in (sound.get("role"), track.get("role")):
        if r in GM_DRUMS:
            return r
    text = f"{track.get('id', '')} {track.get('sound', '')} {os.path.basename(str(sound.get('file', '')))}".lower()
    # Match instrument tokens, including numbered takes and familiar compounds.
    # A filename prefix such as "prima" must never turn a texture into a rimshot.
    words = set(re.findall(r"[^\W\d_]+", text))
    aliases = {"rimshot": "rim", "rimshots": "rim", "hihat": "hat", "closedhat": "hat", "kickdrum": "kick",
               "snaredrum": "snare", "tambourine": "tamb", "percussion": "perc", "hats": "hat"}
    words.update(aliases[w] for w in words.copy() if w in aliases)
    if words & {"openhat", "openhh", "ohh", "openhihat"} or ("open" in words and words & {"hat", "hh"}):
        return "hat_open"
    for w, r in _WORDS:
        if w in words:
            return r
    return None


def _notes_for_track(arr: dict, t: dict, idx: int, project_dir: str | None) -> tuple[list[tuple], bool]:
    """[(t_s, midi, dur_s, vel)], is_drum."""
    bar = A.bars_to_seconds(arr, 1)
    step = bar / 16
    if "stem" in t:
        try:
            path = A.resolve_ref(t["stem"], project_dir)
        except MissingSound:
            return [], False
        man = read_manifest(path) or {}
        notes = man.get("notes") or []
        try:
            import soundfile as sf
            seconds = sf.info(path).duration
        except Exception:
            seconds = max((n[0] + n[2] for n in notes), default=bar)
        out = []
        for lp in A.stem_loops(arr, t, seconds):
            for n0, m, d, v in (n[:4] for n in notes):          # a note may carry more (dynamics, slide, accent)
                tt = lp["t"] + n0 - lp.get("offset_s", 0)
                if "offset_s" in lp:
                    stop = min(tt + d, lp["cut_at"])
                    tt = max(tt, lp["t"])
                    d = stop - tt
                    if d <= 0:
                        continue
                if lp["cut_at"] is not None and tt >= lp["cut_at"]:
                    continue
                out.append((tt, int(round(m)), d, v * lp["gain"]))
        return out, False
    sound = (arr.get("sounds") or {}).get(t.get("sound"), {})
    role = drum_role(t, sound)
    ev = A.track_events(arr, t)
    out = []
    for j, e in enumerate(ev):
        if e["note"] is not None:   # may be fractional (microtuning / explicit cents): written as pitch bend
            note, drum = float(e["note"]), False
            if abs(note - round(note)) < BEND_EPS:
                note = int(round(note))
            elif e.get("key") is not None and abs(note - float(e["key"])) <= BEND_RANGE - 0.01:
                note = _Pitch(note, int(round(e["key"])))     # keep the written key (E4 bent down, not Eb4 bent up)
        elif sound.get("root_midi") is not None:
            note, drum = int(round(sound["root_midi"])), False
        else:
            note, drum = (GM_DRUMS[role], True) if role else (36 + idx % 24, True)
        d = e["max_s"] or step
        if e["choke"] and j + 1 < len(ev):
            gap = max(ev[j + 1]["t"] - e["t"], step / 4)
            d = min(d, gap) if e["max_s"] else gap
        tt = e["t"] - (d if e["align_end"] else 0.0)
        out.append((max(0.0, tt), note, d, min(1.0, e["vel"])))
    is_drum = sound.get("root_midi") is None and all(e["note"] is None for e in ev)
    return out, is_drum


def bend_value(semitones: float, bend_range: float = BEND_RANGE) -> int:
    """Pitch-bend value (-8192..8191, mido's signed form) for a deviation in semitones at +-bend_range."""
    return max(-8192, min(8191, int(round(semitones / bend_range * 8192))))


def _bend_events(rows: list[tuple], pool: list[int]) -> tuple[list[tuple], int, list[str]]:
    """Microtonal notes -> events with per-note pitch bend. Simple voice allocation over the channels in `pool`:
    a note goes to a channel already at its bend whose notes do not use the same key (no bend message needed),
    else to a free channel (a pitchwheel message just before the note-on). If every channel is busy with another bend
    the channel that frees first is reused (a warning: the earlier note's pitch changes). Each used channel first
    gets RPN 0 = +-BEND_RANGE semitones. Event tuples: (tick, order, kind, channel, a, b);
    order: 0 note_off, 1 setup/bend, 2 note_on. Returns (events, channels used, warnings)."""
    state: list[dict] = []        # per used channel: {"ch", "bend", "active": [(off_tick, key)]}
    evs: list[tuple] = []
    warns: list[str] = []
    for on, off, key, b, vel in sorted(rows, key=lambda r: (r[0], r[2])):
        bv = bend_value(b) if abs(b) >= BEND_EPS else 0
        for st in state:
            st["active"] = [(o, k) for o, k in st["active"] if o > on]
        pick = next((st for st in state if st["bend"] == bv and all(k != key for _, k in st["active"])), None)
        if pick is None:
            pick = next((st for st in state if not st["active"]), None)
            if pick is None and len(state) < len(pool):
                c = pool[len(state)]
                pick = {"ch": c, "bend": 0, "active": []}
                state.append(pick)
                evs += [(0, 1, "control_change", c, 101, 0), (0, 1, "control_change", c, 100, 0),
                        (0, 1, "control_change", c, 6, int(BEND_RANGE)), (0, 1, "control_change", c, 38, 0),
                        (0, 1, "control_change", c, 101, 127), (0, 1, "control_change", c, 100, 127)]
            if pick is None:
                pick = min(state, key=lambda st: max(o for o, _ in st["active"]))
                if len(warns) < 5:
                    warns.append(f"more than {len(pool)} overlapping microtonal notes at tick {on}: a channel was "
                                 "re-bent while its earlier note was still sounding")
            if pick["bend"] != bv:
                evs.append((on, 1, "pitchwheel", pick["ch"], bv, 0))
                pick["bend"] = bv
        pick["active"].append((off, key))
        evs.append((on, 2, "note_on", pick["ch"], key, vel))
        evs.append((off, 0, "note_off", pick["ch"], key, 0))
    return evs, max(1, len(state)), warns


def arrangement_to_midi(arr_path: str | dict, out_path: str, project_dir: str | None = None) -> dict:
    """Standard MIDI file (type 1) from an arrangement, for finishing in FL Studio / Ableton / any DAW:
      * one MIDI track per arrangement track; "sound" tracks -> note = track/part note (or 36+index for unpitched drums,
        GM drum map when the sound role is kick/snare/hat/clap/perc);
      * "stem" tracks -> the notes from the stem's .roccia.json manifest (if present), offset to each loop position;
      * tempo + time signature meta events; track names = track ids.
    Track 0 holds the tempo map; then exactly one track per arrangement track (muted tracks included, empty).
    Unpitched drums go on channel 10 (index 9); pitched tracks on channels 1-9, 11-16 in turn.
    Microtonal notes (arrangement/track "tuning", or fractional notes) become the nearest key plus a pitch-bend message
    before the note (bend range +-2 semitones, set with RPN 0 on each channel used). Notes that sound together with
    different bends go on extra channels (taken from the next free ones in the rotation, one MIDI track still), so
    every note keeps its own pitch; a DAW/synth with MPE or multi-channel input plays it as written.
    Returns {"midi": out_path, "tracks": n, "notes": n}."""
    import mido
    arr = A.load(arr_path, project_dir)
    pdir = A.project_dir_of(arr, project_dir)
    bpm = float(arr["bpm"])
    sec_per_tick = 60.0 / bpm / TPB
    mf = mido.MidiFile(type=1, ticks_per_beat=TPB, charset="utf-8")  # Studio reads UTF-8 titles and stable track IDs
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("track_name", name=str(arr.get("title") or "roccia"), time=0))
    meta.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm), time=0))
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
    warnings = []
    for idx, t in enumerate(arr["tracks"]):
        tr = mido.MidiTrack()
        tr.append(mido.MetaMessage("track_name", name=str(t.get("id", f"track{idx}")), time=0))
        notes, is_drum = ([], False) if t.get("mute") else _notes_for_track(arr, t, idx, pdir)
        if "stem" in t and not notes:
            warnings.append(f"{t.get('id')}: stem without notes in its .roccia.json manifest (exported as an empty track)")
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
    out_path = os.path.abspath(os.path.expanduser(out_path))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    mf.save(out_path)
    return {"midi": out_path, "tracks": len(arr["tracks"]), "notes": total, "warnings": warnings}
