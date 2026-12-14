from __future__ import annotations

import os

from ..core.errors import MissingSound
from ..core.manifest import read_manifest
from ..engine import arrangement as A

TPB = 480   # ticks per beat
GM_DRUMS = {"kick": 36, "snare": 38, "rim": 37, "clap": 39, "hat_closed": 42, "hat": 42, "hat_open": 46, "tom": 45,
            "crash": 49, "ride": 51, "cymbal": 49, "perc": 39, "shaker": 70, "cowbell": 56, "tambourine": 54}
_WORDS = [("open", "hat_open"), ("hat", "hat"), ("hh", "hat"), ("kick", "kick"), ("bd", "kick"), ("snare", "snare"),
          ("sn", "snare"), ("clap", "clap"), ("rim", "rim"), ("tom", "tom"), ("crash", "crash"), ("ride", "ride"),
          ("cymbal", "cymbal"), ("shaker", "shaker"), ("cowbell", "cowbell"), ("tamb", "tambourine"), ("perc", "perc")]


def drum_role(track: dict, sound: dict) -> str | None:
    """GM drum role from the sound's/track's "role", else from words in the track id / sound file name."""
    for r in (sound.get("role"), track.get("role")):
        if r in GM_DRUMS:
            return r
    text = f"{track.get('id', '')} {track.get('sound', '')} {os.path.basename(str(sound.get('file', '')))}".lower()
    for w, r in _WORDS:
        if w in text:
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
            for n0, m, d, v in notes:
                tt = lp["t"] + n0
                if lp["cut_at"] is not None and tt >= lp["cut_at"]:
                    continue
                out.append((tt, int(round(m)), d, v * lp["gain"]))
        return out, False
    sound = (arr.get("sounds") or {}).get(t.get("sound"), {})
    role = drum_role(t, sound)
    ev = A.track_events(arr, t)
    out = []
    for j, e in enumerate(ev):
        if e["note"] is not None:
            note, drum = int(round(e["note"])), False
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


def arrangement_to_midi(arr_path: str, out_path: str, project_dir: str | None = None) -> dict:
    """Standard MIDI file (type 1) from an arrangement, for finishing in FL Studio / Ableton / any DAW:
      * one MIDI track per arrangement track; "sound" tracks -> note = track/part note (or 36+index for unpitched drums,
        GM drum map when the sound role is kick/snare/hat/clap/perc);
      * "stem" tracks -> the notes from the stem's .roccia.json manifest (if present), offset to each loop position;
      * tempo + time signature meta events; track names = track ids.
    Track 0 holds the tempo map; then exactly one track per arrangement track (muted tracks included, empty).
    Unpitched drums go on channel 10 (index 9); pitched tracks on channels 1-9, 11-16 in turn.
    Returns {"midi": out_path, "tracks": n, "notes": n}."""
    import mido
    arr = A.load(arr_path, project_dir)
    pdir = A.project_dir_of(arr, project_dir)
    bpm = float(arr["bpm"])
    sec_per_tick = 60.0 / bpm / TPB
    mf = mido.MidiFile(type=1, ticks_per_beat=TPB)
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
        evs = []
        for ts, m, d, v in notes:
            if not 0 <= m <= 127:
                continue
            on = int(round(ts / sec_per_tick))
            off = max(on + 1, int(round((ts + d) / sec_per_tick)))
            vel = max(1, min(127, int(round(v * 127))))
            evs.append((on, 1, m, vel))
            evs.append((off, 0, m, 0))
        evs.sort(key=lambda e: (e[0], e[1]))
        now = 0
        for tick, kind, m, vel in evs:
            msg = "note_on" if kind else "note_off"
            tr.append(mido.Message(msg, note=m, velocity=vel, channel=ch, time=tick - now))
            now = tick
        tr.append(mido.MetaMessage("end_of_track", time=0))
        mf.tracks.append(tr)
        total += len(evs) // 2
    out_path = os.path.abspath(os.path.expanduser(out_path))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    mf.save(out_path)
    return {"midi": out_path, "tracks": len(arr["tracks"]), "notes": total, "warnings": warnings}
