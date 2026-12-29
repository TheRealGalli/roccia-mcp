import mido
import pytest

from roccia_music.core import midifile
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest


def write_song(path, bpm=140, tpb=96):
    """A type-1 file like FL Studio exports: a tempo track, a 'Lead' track with pedal and mod wheel, a 'Bass' track."""
    mid = mido.MidiFile(type=1, ticks_per_beat=tpb)
    meta = mido.MidiTrack([mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm), time=0)])
    lead = mido.MidiTrack([mido.MetaMessage("track_name", name="Lead Pluck", time=0),
                           mido.Message("control_change", control=1, value=64, time=0),
                           mido.Message("control_change", control=64, value=127, time=0),
                           mido.Message("note_on", note=67, velocity=100, time=0),
                           mido.Message("note_off", note=67, velocity=0, time=tpb),         # beat 0..1
                           mido.Message("note_on", note=70, velocity=127, time=tpb),       # beat 2
                           mido.Message("note_on", note=70, velocity=0, time=tpb // 2),    # ..2.5 (note_on vel 0)
                           mido.Message("control_change", control=64, value=0, time=tpb // 2),  # pedal off at 3
                           mido.Message("note_on", note=74, velocity=64, time=tpb * 13)])  # beat 16, never released
    bass = mido.MidiTrack([mido.MetaMessage("track_name", name="Bass 808", time=0),
                           mido.Message("note_on", channel=1, note=31, velocity=90, time=0),
                           mido.Message("note_off", channel=1, note=31, velocity=0, time=tpb * 4)])
    mid.tracks += [meta, lead, bass]
    mid.save(str(path))
    return path


def test_reads_tracks_tempo_pedal_and_mod_wheel(tmp_path):
    p = write_song(tmp_path / "song.mid")
    m = midifile.read(str(p))
    assert m["bpm"] == pytest.approx(140) and m["info"]["bpm_file"] == pytest.approx(140)
    assert [t["name"] for t in m["info"]["tracks"]] == ["", "Lead Pluck", "Bass 808"]
    assert m["info"]["used_tracks"] == [1, 2]
    assert [n[:3] for n in m["notes"]] == [[0, 31, 4], [0, 67, 1], [2, 70, 0.5], [16, 74, 0.25]]
    assert m["notes"][1][3] == pytest.approx(100 / 127, abs=1e-3)
    assert m["notes"][1][4] == pytest.approx(64 / 127, abs=1e-3)          # mod wheel at the note start
    assert m["pedal"] == [[0.0, 3.0]]


@pytest.mark.parametrize(("charset", "name"), [("utf-8", "鍵盤"), ("latin1", "Clavé")])
def test_select_track_by_original_name(tmp_path, charset, name):
    path = write_song(tmp_path / "song.mid")
    song = mido.MidiFile(path, charset=charset)
    song.tracks[1].name = name
    song.save(path)
    info = midifile.read({"path": path, "track": name})["info"]
    assert info["tracks"][1]["name"] == name and info["used_tracks"] == [1]


def test_track_channel_transpose_and_beats(tmp_path):
    p = write_song(tmp_path / "song.mid")
    lead = midifile.read({"path": str(p), "track": "lead", "transpose": -12, "from_beat": 2, "to_beat": 16}, bpm=90)
    assert lead["bpm"] == 90 and lead["info"]["used_tracks"] == [1]
    assert lead["notes"] == [[0, 58, 0.5, 1.0, pytest.approx(64 / 127, abs=1e-3)]]
    assert lead["pedal"] == [[0.0, 1.0]]
    assert [n[1] for n in midifile.read({"path": str(p), "channel": 2})["notes"]] == [31]
    assert [n[1] for n in midifile.read({"path": str(p), "track": 2})["notes"]] == [31]


def test_bad_requests_explain_what_is_in_the_file(tmp_path):
    p = write_song(tmp_path / "song.mid")
    with pytest.raises(RocciaError, match="no track named"):
        midifile.read({"path": str(p), "track": "strings"})
    with pytest.raises(RocciaError, match="has no notes"):
        midifile.read({"path": str(p), "track": 0})
    with pytest.raises(RocciaError, match="unknown midi keys"):
        midifile.read({"path": str(p), "tracks": 1})
    with pytest.raises(RocciaError, match="not found"):
        midifile.read(str(tmp_path / "none.mid"))
    (tmp_path / "bad.mid").write_bytes(b"not midi")
    with pytest.raises(RocciaError, match="cannot read"):
        midifile.read(str(tmp_path / "bad.mid"))


def test_synth_voice_plays_a_midi_file(tmp_path):
    from roccia_music.synth import api
    p = write_song(tmp_path / "song.mid")
    r = api.synth_voice("acid303", str(tmp_path / "bass.wav"), midi={"path": str(p), "track": "bass"})
    assert r["midi"]["bpm_used"] == pytest.approx(140) and r["duration_s"] > 1.5
    notes = read_manifest(r["path"])["notes"]
    assert notes[0][1] == 31 and notes[0][2] == pytest.approx(4 * 60 / 140, abs=1e-3)
    with pytest.raises(RocciaError, match="not both"):
        api.synth_voice("acid303", str(tmp_path / "x.wav"), notes=[[0, 40, 1, 0.8]], bpm=120, midi=str(p))
