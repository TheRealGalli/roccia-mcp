"""Portable RPP project export. No REAPER installation needed."""
from __future__ import annotations

import json
import re
from pathlib import Path

import mido
import numpy as np
import soundfile as sf

from roccia_music.export.deliver import export_track


def test_reaper_daw_pack(tmp_path):
    base = tmp_path / "render"
    stems = base / "stems"
    stems.mkdir(parents=True)
    for name in ("mix.wav", "stems/drums.wav", "stems/music.wav", "stems/old.wav"):
        sf.write(base / name, np.zeros(4800), 48000)
    arrangement = {"bpm": 120, "bars": 2, "sections": {"intro": [0, 1], "refrain": [1, 2]},
                   "sounds": {"s": {"file": "mix.wav", "root_midi": 60}},
                   "tracks": [{"id": "عود", "bus": "music", "sound": "s", "parts": [{"hits": [[1, 0, 1., 64.5, 4]]}]}]}
    arr = base / "a.json"
    arr.write_text(json.dumps(arrangement))
    (base / "report.json").write_text(json.dumps({
        "bpm": 120, "arrangement": str(arr), "stems": {"drums": "other/drums.wav", "music": "other/music.wav"}}))
    out = tmp_path / "exp"
    result = export_track(str(base), str(out), 'Nuit "bleue"', "pop", 120, formats=("wav",), credits=False, daw_pack=True)
    folder = out / "DAW"
    project = folder / "Nuit bleue.rpp"
    assert str(project) in result["files"] and not result["warnings"]
    text = project.read_text(encoding="utf-8")
    assert 'NAME "عود"' in text
    assert text.count("ISBUS 1 1") == text.count("ISBUS 2 -1") == 2
    assert text.count("MUTESOLO 1 0 0") == 2 and text.count("POSITION 0") == 4
    assert "TEMPO 120 4 4" in text and 'MARKER 2 2 "refrain"' in text
    assert "HASDATA 1 480 QN" in text and str(base) not in text and "old.wav" not in text
    files = re.findall(r'FILE "(.+?)"', text)
    assert len(files) == 3 and all((folder / f).is_file() and Path(f).name == f for f in files)
    midi = mido.MidiFile(folder / "Nuit bleue.mid")
    events = [line.strip() for line in text.splitlines() if line.strip().startswith("E ")]
    assert events[:-1] == [f"E {msg.time} {msg.hex().lower()}" for msg in midi.tracks[1] if not msg.is_meta]
    assert any(msg.type == "pitchwheel" for msg in midi.tracks[1])
    assert sum(line.strip().startswith("<") for line in text.splitlines()) == text.count("\n>") + text.count(" >\n")


def test_reference_plays_if_no_stems(tmp_path):
    sf.write(tmp_path / "mix.wav", np.zeros(4800), 48000)
    out = tmp_path / "out"
    result = export_track(str(tmp_path), str(out), "Test", "pop", 87.5, formats=("wav",), credits=False, daw_pack=True)
    text = (out / "DAW/Test.rpp").read_text()
    assert result["warnings"] and "TEMPO 87.5" in text
    assert "MUTESOLO 0 0 0" in text and "<SOURCE MIDI" not in text and "ISBUS 1 1" not in text
