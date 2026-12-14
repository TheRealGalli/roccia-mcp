import json
import os

import numpy as np
import pytest

from roccia_music.core import SR, load, save
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest
from roccia_music.drums import factory, synth
from roccia_music.fx.pitched import detect_pitch
from tests.fixtures.gen import kick_like


@pytest.mark.parametrize("role,crest", [("kick", None), ("snare", None), ("kick", 4.5), ("hat_closed", None)])
def test_shape_crest_target_and_tail(role, crest):
    x = kick_like() if role == "kick" else synth.synth_hit(role, seed=1)
    if role != "kick":
        x = np.concatenate([x, np.zeros((2, SR // 2))], 1)
    y = factory.shape(x, role, crest_db=crest)
    target = crest if crest is not None else factory.CREST[role]
    assert abs(factory.crest200(y) - target) <= 1.0
    assert y.shape[1] < x.shape[1]                                   # silence/faint tail trimmed
    assert np.abs(y).max() <= 10 ** (-0.1 / 20) + 1e-9
    side = (y[0] - y[1]) / 2
    assert np.abs(side).max() < 1e-6                                 # mono input stays mono below 150 Hz (and here everywhere)


def test_shape_min_length_gate_and_tune():
    y = factory.shape(synth.synth_hit("hat_closed"), "hat_closed")
    assert y.shape[1] >= int(0.2 * SR)
    g = factory.shape(kick_like(), "kick", gate_s=0.15, min_length_s=0)
    assert g.shape[1] <= int(0.165 * SR)
    t = factory.shape(synth.synth_hit("808", note=31), "808", tune_midi=34)
    assert abs(detect_pitch(t, 25, 400, 0.05) - 34) < 0.3


def test_all_synth_roles():
    for role in list(synth.GENERATORS) + ["reverse"]:
        x = synth.synth_hit(role, seed=2)
        assert x.shape[0] == 2 and np.isfinite(x).all() and np.abs(x).max() > 0.1, role
    k = synth.synth_hit("kick", note=31)
    assert abs(detect_pitch(k, 25, 300, 0.12, 0.4) - 31) < 0.5


def test_drum_make_writes_wav_and_manifest(tmp_path):
    sample = save(kick_like(0.6), str(tmp_path / "my_kick.wav"))
    r = factory.drum_make("kick", [{"source": sample, "gain_db": -2},
                                   {"source": {"synth": "kick", "note": "G1", "L": 150}, "gain_db": -6, "lp": 200}],
                          str(tmp_path / "kit" / "kick_1.wav"), tune="G1", fx=[{"tape": {"drive": 0.4}}])
    assert os.path.exists(r["path"]) and r["peak_db"] <= -0.09
    m = read_manifest(r["path"])
    files = [s.get("file") for s in m["sources"]]
    ids = [s.get("id") for s in m["sources"]]
    assert sample in files and "roccia:synthesis" in ids
    assert m["generator"] == "drum_make" and abs(r["pitch_midi"] - 31) < 0.5


def test_layer_aligns_attacks():
    a = np.concatenate([np.zeros((2, 4800)), kick_like(0.3)], 1)
    b = kick_like(0.3)
    from roccia_music.core import save as _s  # noqa: F401
    y = factory.layer([{"source": {"synth": "kick"}}, {"source": {"synth": "clap"}, "offset_ms": 10}])
    assert y.shape[0] == 2
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        pa, pb = save(a, os.path.join(d, "a.wav")), save(b, os.path.join(d, "b.wav"))
        y = factory.layer([{"source": pa}, {"source": pb, "gain_db": -60}])
    assert np.argmax(np.abs(y[0]) > 0.01) < 100                    # the 100 ms of silence before `a` is gone


def test_build_kit(tmp_path):
    spec = {"name": "Test Kit", "bpm": 130, "hits": {
        "kick": {"layers": [{"source": {"synth": "kick", "note": "G1"}}], "shape": {"crest_db": 6}},
        "snare": [{"layers": [{"source": {"synth": "snare"}}], "fx": [{"gated_reverb": {"rt60_s": 1.5, "hold_s": 0.2}}]},
                  {"layers": [{"source": {"synth": "snare"}}, {"source": {"synth": "clap"}, "gain_db": -4}],
                   "fx": [{"room": {"rt60_s": 0.4}}, {"pb": "HighShelfFilter", "args": {"cutoff_frequency_hz": 6000, "gain_db": 2}}]}],
        "hat": {"role": "hat_closed", "layers": [{"source": {"synth": "hat_closed"}}]}}}
    r = factory.build_kit(spec, str(tmp_path))
    assert set(r["files"]) == {"kick", "snare", "hat"} and len(r["variants"]["snare"]) == 2
    kit = json.load(open(os.path.join(r["kit_dir"], "kit.json")))
    assert kit["hits"]["kick_1.wav"]["pitch_midi"] == pytest.approx(31, abs=0.5)
    assert all(os.path.exists(p) for v in r["variants"].values() for p in v)
    assert load(r["files"]["hat"]).shape[1] >= int(0.2 * SR)
    with pytest.raises(RocciaError):
        factory.build_kit({"name": "x", "hits": {"cowbell": {"layers": [{"source": {"synth": "perc"}}]}}}, str(tmp_path))


def test_drum_make_reports_pitch_of_tuned_kick(tmp_path):
    """tune="G1" -> the result carries the measured pitch (MIDI and note name), never null."""
    r = factory.drum_make("kick_hard", [{"source": {"synth": "kick", "note": "A1"}}], str(tmp_path / "k.wav"),
                          tune="G1", tail_db=-50)
    assert r["pitch_midi"] is not None and abs(r["pitch_midi"] - 31) < 0.6
    assert r["pitch"] == "G1"
