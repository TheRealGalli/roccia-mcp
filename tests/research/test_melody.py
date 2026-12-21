"""Small synthetic takes. No recordings, external models, plugins or downloads."""
from __future__ import annotations

import json

import numpy as np
import soundfile as sf

from roccia_music.core.midifile import read
from roccia_music.research.mcp_tools import register
from roccia_music.research.melody import pitch_curve, transcribe

SR = 44100


def _tone(midi, seconds=.5, vibrato=.2):
    t = np.arange(round(seconds * SR)) / SR
    f = 440 * 2 ** ((midi + vibrato * np.sin(2 * np.pi * 5 * t) - 69) / 12)
    phase = 2 * np.pi * np.cumsum(f) / SR
    return .28 * np.sin(phase) + .17 * np.sin(phase * 2) + .06 * np.sin(phase * 3)


def test_legato_rests_timing_and_midi_roundtrip(tmp_path):
    path = tmp_path / "take.wav"
    rest = np.zeros(SR // 4)
    signal = np.concatenate([rest, _tone(55), _tone(57), _tone(58), rest, _tone(58)])
    signal += np.random.default_rng(42).normal(0, .003, len(signal))
    sf.write(path, signal, SR)
    result = transcribe(str(path), bpm=120, out_dir=str(tmp_path))
    assert [row[:3] for row in result["notes"]] == [[.5, 55, 1], [1.5, 57, 1], [2.5, 58, 1], [4, 58, 1]]
    assert all(0 < note[3] <= 1 for note in result["notes"])
    midi = read(result["midi_path"])
    assert midi["bpm"] == 120
    assert [row[:3] for row in midi["notes"]] == [row[:3] for row in result["notes"]]
    again = transcribe(str(path), bpm=120, out_dir=str(tmp_path))
    assert again["midi_path"] != result["midi_path"]
    assert midi == read(result["midi_path"])


def test_curve_and_vibrato(tmp_path):
    signal = _tone(69, 2, .5)
    times, hz, confidence = pitch_curve(np.concatenate([signal, np.zeros(SR)]), SR)
    assert len(times) == len(hz) == len(confidence) == 300
    assert np.allclose(np.diff(times), .01)
    assert abs(np.median(hz[:200]) - 440) < 1
    assert np.all(hz[202:] == 0) and np.all(confidence[202:] == 0)
    assert np.median(confidence[:200]) > .9
    path = tmp_path / "vibrato.wav"
    sf.write(path, signal, SR)
    rows = transcribe(str(path), bpm=120)["notes"]
    assert len(rows) == 1 and rows[0][:3] == [0, 69, 4]


def test_empty_and_noise_make_no_file(tmp_path):
    path = tmp_path / "noise.wav"
    for signal in [np.zeros(SR * 2), np.random.default_rng(23).normal(0, .02, SR)]:
        sf.write(path, signal, SR)
        report = transcribe(str(path), out_dir=str(tmp_path))
        assert report["notes"] == [] and report["midi_path"] is None
        assert report["tempo_source"] == "fallback"
    assert not list(tmp_path.glob("*.mid"))


def test_mcp_key_grid_and_invalid_options(tmp_path):
    class Tools:
        def tool(self):
            def collect(fn):
                setattr(self, fn.__name__, fn)
                return fn
            return collect

    server = Tools()
    register(server)
    path = tmp_path / "scale.wav"
    sf.write(path, np.concatenate([np.zeros(round(.17 * SR)), _tone(61.2)]), SR)
    call = server.reference_analyze
    assert not call(str(path), melody=True, separate=True)["ok"]
    for args in ({"grid": 7}, {"bpm": -1}, {"key": "Z major"}):
        assert not call(str(path), melody=True, **args)["ok"]
    free = call(str(path), melody=True, grid=0, bpm=120)
    assert free["notes"][0][1] == 61 and .32 < free["notes"][0][0] < .4
    snapped = call(str(path), melody=True, bpm=120, key="C major", grid=8)
    assert snapped["ok"] and snapped["notes"][0][:3] == [.5, 62, 1]
    json.dumps(snapped, allow_nan=False)
