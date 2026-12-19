"""MIDI export (acceptance A7) and deliverables (names, licence audit, credits)."""
import json
import os

import numpy as np
import pytest

from roccia_music.core.audio import SR, save
from roccia_music.core.errors import LicenceError
from roccia_music.core.manifest import write_manifest
from roccia_music.engine import arrangement as A
from roccia_music.export import deliver
from roccia_music.export.midi import arrangement_to_midi


def test_a7_midi_of_example(tmp_path, monkeypatch):
    import mido
    p = tmp_path / "arr.json"
    p.write_text(json.dumps(A.example()))
    r = arrangement_to_midi(str(p), str(tmp_path / "out" / "example.mid"))
    mf = mido.MidiFile(r["midi"])
    names = [m.name for tr in mf.tracks[1:] for m in tr if m.type == "track_name"]
    ids = [t["id"] for t in A.example()["tracks"]]
    assert names == ids and r["tracks"] == len(ids) and len(mf.tracks) == len(ids) + 1
    assert any(m.type == "set_tempo" and round(mido.tempo2bpm(m.tempo)) == 130 for m in mf.tracks[0])
    assert any(m.type == "time_signature" for m in mf.tracks[0])
    ons = {t: [m for m in tr if m.type == "note_on"] for t, tr in zip(ids, mf.tracks[1:], strict=False)}
    assert all(ons[t] for t in ids)
    assert {m.note for m in ons["kick"]} == {31}                         # tuned kick keeps its note
    assert {m.channel for m in ons["clap"]} == {9} and {m.note for m in ons["clap"]} == {39}   # GM drum map
    assert {m.note for m in ons["bass"]} == {31, 34, 29}
    assert r["notes"] == sum(len(v) for v in ons.values())


def test_midi_stem_notes_from_manifest(tmp_path):
    stem = save(np.zeros((2, 4 * SR)), str(tmp_path / "parts" / "hook.wav"))   # 2 bars at 120 BPM
    # a note may carry more than 4 values (dynamics, slide, accent): the export uses the first four
    write_manifest(stem, "instrument_render", notes=[[0.0, 67, 0.5, 0.8], [1.0, 70, 0.5, 0.8, 0.6], [3.5, 74, 0.5, 0.8, 1, 0]])
    arr = {"bpm": 120, "bars": 8, "sounds": {},
           "tracks": [{"id": "hook", "bus": "music", "stem": "parts/hook.wav", "parts": [{"from": 2, "to": 7, "length_bars": 2}]}]}
    (tmp_path / "a.json").write_text(json.dumps(arr))
    import mido
    r = arrangement_to_midi(str(tmp_path / "a.json"), str(tmp_path / "a.mid"))
    on = [m for m in mido.MidiFile(r["midi"]).tracks[1] if m.type == "note_on"]
    # loops at bars 2, 4 (full) and 6 (cut at bar 7 = 14 s: the note at 12 + 3.5 s is dropped)
    assert r["notes"] == 3 + 3 + 2 and [m.note for m in on][:3] == [67, 70, 74]


def _fake_render(d, suffix="", factor=1.0, arrangement=None):
    os.makedirs(os.path.join(d, "stems"), exist_ok=True)
    t = np.arange(SR) / SR
    x = np.stack([np.sin(2 * np.pi * 220 * t)] * 2) * 0.3
    save(x, os.path.join(d, f"mix{suffix}.wav"))
    save(x, os.path.join(d, "stems", f"drums{suffix}.wav"))
    json.dump({"factor": factor, "arrangement": arrangement, "project_dir": None}, open(os.path.join(d, f"report{suffix}.json"), "w"))


def _mock_licences(monkeypatch, result):
    from roccia_music.sounds import licences
    monkeypatch.setattr(licences, "audit", lambda path, project_dir=None: result)
    monkeypatch.setattr(licences, "credits_text", lambda res, language="en": "\n".join(res.get("credits", [])))


def test_export_names_credits_and_midi(tmp_path, monkeypatch):
    arr = tmp_path / "arr.json"
    arr.write_text(json.dumps(A.example()))
    _fake_render(str(tmp_path / "r"), arrangement=str(arr))
    _fake_render(str(tmp_path / "s"), suffix="-slowed", factor=0.89)
    _mock_licences(monkeypatch, {"ok": True, "blocked": [], "sources": [],
                                 "credits": ["Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0"]})
    r = deliver.export_track(str(tmp_path / "r"), str(tmp_path / "exp"), "Night Drive", "hardtekk", 130,
                             slowed_render_dir=str(tmp_path / "s"), formats=("wav",), stems=True)
    names = sorted(os.path.basename(f) for f in r["files"])
    assert "Night Drive - hardtekk (130).wav" in names
    assert "Night Drive - hardtekk (slowed 116).wav" in names                # 130 * 0.89 = 115.7 -> 116
    assert "Night Drive.mid" in names and "CREDITS.txt" in names and "drums.wav" in names
    text = open(tmp_path / "exp" / "CREDITS.txt").read()
    assert "Salamander" in text and "built in collaboration with Claude" in text


@pytest.mark.skipif(not os.environ.get("PATH"), reason="no PATH")
def test_export_mp3_name(tmp_path, monkeypatch):
    try:
        from roccia_music.core.audio import ffmpeg
        ffmpeg()
    except Exception:
        pytest.skip("ffmpeg not installed")
    _fake_render(str(tmp_path / "r"))
    r = deliver.export_track(str(tmp_path / "r"), str(tmp_path / "exp"), "X", "phonk", 140.0, formats=("mp3",),
                             midi=False, credits=False)
    assert [os.path.basename(f) for f in r["files"]] == ["X - phonk (140).mp3"]


def test_export_refuses_blocked_sounds(tmp_path, monkeypatch):
    arr = tmp_path / "arr.json"
    arr.write_text(json.dumps(A.example()))
    _fake_render(str(tmp_path / "r"), arrangement=str(arr))
    _mock_licences(monkeypatch, {"ok": False, "blocked": [{"file": "kit/kick.wav", "licence": "unknown"}], "credits": []})
    with pytest.raises(LicenceError) as e:
        deliver.export_track(str(tmp_path / "r"), str(tmp_path / "exp"), "T", "trap", 140, formats=("wav",))
    assert "kit/kick.wav" in str(e.value)
    assert not os.path.exists(tmp_path / "exp" / "T - trap (140).wav")


def test_names():
    assert deliver.track_file_name("A/B: c", "g-funk", 92.0) == "A B c - g-funk (92).mp3"
    assert deliver.track_file_name("T", "x", 130 * 0.89, slowed=True, ext="wav") == "T - x (slowed 116).wav"
    assert deliver.fmt_bpm(87.5) == "87.5"


def test_credits_footer_written_once(tmp_path, monkeypatch):
    from roccia_music.sounds import licences
    arr = tmp_path / "arr.json"
    arr.write_text(json.dumps(A.example()))
    _fake_render(str(tmp_path / "r"), arrangement=str(arr))
    res = {"ok": True, "blocked": [], "sources": [], "credits": ["Piano by A. Author, CC BY 3.0"]}
    monkeypatch.setattr(licences, "audit", lambda path, project_dir=None: res)   # real credits_text()
    deliver.export_track(str(tmp_path / "r"), str(tmp_path / "exp"), "T", "trap", 140, formats=("wav",), midi=False)
    text = open(tmp_path / "exp" / "CREDITS.txt").read()
    assert text.count("Made with Roccia Music MCP") == 1 and "Piano by A. Author" in text


def test_daw_pack_for_fl_studio(tmp_path, monkeypatch):
    arr = tmp_path / "arr.json"
    arr.write_text(json.dumps({**A.example(), "key": "G minor"}))
    _fake_render(str(tmp_path / "r"), arrangement=str(arr))
    _mock_licences(monkeypatch, {"ok": True, "blocked": [], "sources": [], "credits": []})
    r = deliver.export_track(str(tmp_path / "r"), str(tmp_path / "exp"), "Night Drive", "hardtekk", 130,
                             formats=("wav",), daw_pack=True)
    d = tmp_path / "exp" / "DAW"
    names = sorted(os.listdir(d))
    assert names[0] == "00 Night Drive (mastered mix, reference).wav"
    stems = [n for n in names if n[:2].isdigit() and n[:2] != "00"]
    assert stems and all(n.endswith(".wav") for n in stems) and "Night Drive.mid" in names
    import soundfile as sf
    assert len({sf.info(str(d / n)).frames for n in stems}) == 1             # same length, all from bar 1
    how = (d / "HOW TO OPEN.txt").read_text()
    assert "130 BPM, key G minor" in how and "bar 1" in how and "Import MIDI" in how
    assert str(d / "HOW TO OPEN.txt") in r["files"] and not r["warnings"]
