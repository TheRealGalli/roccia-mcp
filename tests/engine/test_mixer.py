"""Sidechain and tape stop behaviour (acceptance A4). Mixer only (no bus chain, no master): light."""
import numpy as np
import pytest

from roccia_music.core.audio import SR, save
from roccia_music.engine import arrangement as A
from roccia_music.engine.mixer import Mixer

from .synthetic import write_sounds


@pytest.fixture
def snd(tmp_path):
    files = write_sounds(str(tmp_path))
    save(np.full((2, 4 * SR), 0.5), str(tmp_path / "dc.wav"))
    t = np.arange(4 * SR) / SR
    save(np.stack([np.sin(2 * np.pi * 220 * t)] * 2) * 0.5, str(tmp_path / "sine.wav"))
    files["dir"] = str(tmp_path)
    return files


def test_sidechain_dips_and_recovers(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {"kick": {"file": "kick.wav"}},
                "tracks": [{"id": "kick", "bus": "drums", "sound": "kick",
                            "parts": [{"from": 1, "to": 2, "pattern16": "x.......x......."}]},
                           {"id": "dc", "bus": "music", "stem": "dc.wav", "parts": [{"from": 0, "to": 4, "length_bars": 2}]}],
                "sidechain": {"from": ["kick"], "to": ["music"], "db": -6, "release_ms": 140}}, snd["dir"])
    m = Mixer(a)
    buses = m.run()
    bus = buses["music"][0]
    hit = int(2.0 * SR)          # bar 1 at 120 BPM
    deep = 10 ** (-6 / 20)
    assert bus[hit] == pytest.approx(0.5 * deep, rel=1e-3)
    rel = int(0.140 * SR)
    assert bus[hit + rel] == pytest.approx(0.5 * (1 - (1 - deep) * np.exp(-1)), rel=1e-3)
    assert bus[hit + 4 * rel + 10] == pytest.approx(0.5, rel=1e-6)          # recovered
    assert bus[hit - int(0.001 * SR)] < 0.5 and bus[hit - int(0.003 * SR)] == pytest.approx(0.5)   # 2 ms pre-attack
    assert bus[int(1.0 * SR)] == pytest.approx(0.5)                           # untouched before the first kick
    assert m.hits["kick"] == [2.0, 3.0]


def test_tape_stop_silences_window(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {},
                "tracks": [{"id": "pad", "bus": "music", "stem": "sine.wav", "parts": [{"from": 0, "to": 4, "length_bars": 2}]},
                           {"id": "fx", "bus": "fx", "stem": "sine.wav", "parts": [{"from": 0, "to": 4, "length_bars": 2}]}],
                "tape_stops": [{"bar": 1, "step": 0, "steps": 12, "shape": 1.6, "silence_steps": 4}]}, snd["dir"])
    buses = Mixer(a).run()
    i0, n, hold = 2 * SR, int(1.5 * SR), int(0.5 * SR)          # 12 steps of stop + 4 steps of silence (one bar)
    music, fx = buses["music"][0], buses["fx"][0]

    def rms_db(s):
        return 20 * np.log10(np.sqrt(np.mean(s ** 2)) + 1e-12)
    before = rms_db(music[i0 - SR // 2:i0])
    assert abs(music[i0 + n - 1]) < 1e-3                                  # faded to zero at the end of the stop
    assert rms_db(music[i0 + n - int(0.1 * SR):i0 + n]) < before - 6
    assert np.max(np.abs(music[i0 + n:i0 + n + hold])) == 0.0              # silence for the rest of the window

    def crossings(s):
        return int(np.sum(np.abs(np.diff(np.sign(s))) > 0))
    q = [crossings(music[i0 + k * n // 4:i0 + (k + 1) * n // 4]) for k in range(4)]
    assert q[0] > q[1] > q[2] > q[3]                                       # the pitch falls (playback rate 1 -> 0)
    assert abs(rms_db(music[i0 + n + hold:i0 + n + hold + SR // 2]) - before) < 0.5   # audio resumes after the window
    assert abs(rms_db(fx[i0 + n:i0 + n + hold]) - before) < 0.5            # the fx bus is untouched by default


def test_choke_max_s_align_end_and_stem_cut(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {"bass": {"file": "bass.wav", "root_midi": 31}, "riser": {"file": "riser.wav"}},
                "tracks": [{"id": "bass", "bus": "bass", "sound": "bass", "choke": True,
                            "parts": [{"hits": [[0, 0, 1.0, 31], [0, 4, 1.0, 43], [1, 0, 1.0, None, 2]]}]},
                           {"id": "riser", "bus": "fx", "sound": "riser", "align_end": True, "parts": [{"hits": [[2, 0, 1.0]]}]},
                           {"id": "pad", "bus": "music", "stem": "sine.wav", "parts": [{"from": 0, "to": 3, "length_bars": 2}]}]},
               snd["dir"])
    b = Mixer(a).run()
    bass = b["bass"][0]
    assert abs(bass[int(0.5 * SR) - 1]) < 0.02                  # choked (4 ms fade) right before the 2nd hit
    seg = bass[int(2.0 * SR) + int(0.25 * SR) + 10:int(2.0 * SR) + int(0.5 * SR)]
    assert np.max(np.abs(seg)) < 1e-9                            # dur 2 steps = 0.25 s
    fx = b["fx"][0]
    assert np.max(np.abs(fx[int(4.0 * SR) + 5:])) < 1e-9          # riser ends exactly at bar 2
    assert np.max(np.abs(fx[int(3.5 * SR):int(4.0 * SR)])) > 0.05
    music = b["music"][0]
    assert np.max(np.abs(music[int(6.0 * SR) + 5:])) < 1e-9       # last loop cut at bar 3
    assert np.max(np.abs(music[int(5.5 * SR):int(6.0 * SR) - 400])) > 0.4
