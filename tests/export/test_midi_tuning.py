"""MIDI export of microtuned notes: nearest key + per-note pitch bend, extra channels for simultaneous bends."""
import json

import numpy as np

from roccia_music.core.audio import SR, save
from roccia_music.export.midi import arrangement_to_midi, bend_value


def _write(tmp_path, hits, **extra):
    save(np.zeros((2, SR // 2)), str(tmp_path / "s.wav"))
    arr = {"bpm": 120, "bars": 4, "sounds": {"s": {"file": "s.wav", "root_midi": 60}},
           "tracks": [{"id": "oud", "bus": "music", "sound": "s", "parts": [{"hits": hits}]},
                      {"id": "bass", "bus": "bass", "sound": "s", "tuning": None,
                       "parts": [{"hits": [[0, 0, 1.0, 40, 4]]}]}], **extra}
    p = tmp_path / "a.json"
    p.write_text(json.dumps(arr))
    return str(p)


def _msgs(path, track):
    import mido
    now, out = 0, []
    for m in mido.MidiFile(path).tracks[track]:
        now += m.time
        if not m.is_meta:
            out.append((now, m))
    return out


def test_bend_value():
    assert bend_value(0) == 0 and bend_value(-0.5) == -2048 and bend_value(0.5) == 2048
    assert bend_value(2.0) == 8191 and bend_value(-2.0) == -8192


def test_quarter_tones_become_pitch_bend(tmp_path):
    # rast on C: E4 (64) -> 63.5 = E4 bent -50 cents; D4 stays; B4 (71) -> 70.5
    hits = [[0, 0, 1.0, 64, 4], [0, 4, 1.0, 62, 4], [0, 8, 1.0, 71, 4]]
    r = arrangement_to_midi(_write(tmp_path, hits, tuning="rast", tuning_root="C"), str(tmp_path / "a.mid"))
    assert r["notes"] == 4 and not r["warnings"]
    ms = _msgs(r["midi"], 1)
    ons = [(t, m.note, m.channel) for t, m in ms if m.type == "note_on"]
    assert [n for _, n, _ in ons] == [64, 62, 71]                 # nearest key (the written key, bent)
    assert len({c for *_, c in ons}) == 1                         # nothing overlaps: one channel
    ch = ons[0][2]
    rpn = [(m.control, m.value) for _, m in ms if m.type == "control_change"]
    assert rpn[:4] == [(101, 0), (100, 0), (6, 2), (38, 0)]       # bend range +-2 semitones
    seq = [(t, m.type, getattr(m, "pitch", None)) for t, m in ms if m.type in ("pitchwheel", "note_on")]
    assert seq == [(0, "pitchwheel", -2048), (0, "note_on", None), (480, "pitchwheel", 0), (480, "note_on", None),
                   (960, "pitchwheel", -2048), (960, "note_on", None)]
    assert all(m.channel == ch for _, m in ms)
    # the untuned track has no pitch bend at all
    assert not [m for _, m in _msgs(r["midi"], 2) if m.type in ("pitchwheel", "control_change")]


def test_simultaneous_bends_use_separate_channels(tmp_path):
    # a chord C E-half-flat G B-half-flat: two bent and two straight notes at once
    hits = [[0, 0, 1.0, n, 8] for n in (60, 64, 67, 71)]
    r = arrangement_to_midi(_write(tmp_path, hits, tuning="rast"), str(tmp_path / "b.mid"))
    ms = _msgs(r["midi"], 1)
    ons = {m.note: m.channel for _, m in ms if m.type == "note_on"}
    bends = {m.channel: m.pitch for _, m in ms if m.type == "pitchwheel"}
    assert ons[60] == ons[67] and ons[64] == ons[71] and ons[60] != ons[64]
    assert bends.get(ons[64]) == -2048 and bends.get(ons[60], 0) == 0
    assert 9 not in ons.values()
    offs = {m.note: m.channel for _, m in ms if m.type == "note_off"}
    assert offs == ons
    # the next track's channel is not one of the extra ones
    nxt = {m.channel for _, m in _msgs(r["midi"], 2) if m.type == "note_on"}
    assert not nxt & set(ons.values())


def test_plain_arrangement_unchanged(tmp_path):
    hits = [[0, 0, 1.0, 64, 4], [0, 4, 1.0, 62, 4]]
    r = arrangement_to_midi(_write(tmp_path, hits), str(tmp_path / "c.mid"))
    types = {m.type for _, m in _msgs(r["midi"], 1)}
    assert types == {"note_on", "note_off"}


def test_percussion_fallback_uses_instrument_words():
    from roccia_music.export.midi import drum_role
    assert drum_role({"id": "aria"}, {"file": "parts/prima-aria.wav"}) is None
    assert drum_role({"id": "pad"}, {"file": "open-brass.wav"}) is None
    assert drum_role({"id": "rimshot02"}, {}) == "rim"
    assert drum_role({}, {"file": "kit_bd-3.wav"}) == "kick"
    assert drum_role({}, {"file": "hh_open2.wav"}) == "hat_open"
    assert drum_role({"role": "snare"}, {"file": "kit_bd-3.wav"}) == "snare"
