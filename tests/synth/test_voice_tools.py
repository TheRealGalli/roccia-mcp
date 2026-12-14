"""The numpy voices as MCP-level functions: synth_voice (every voice, beats/seconds, loops), drum_make voice layers,
fx_apply multiband. Short renders only (a bar or less)."""
from __future__ import annotations

import json

import numpy as np
import pytest

from roccia_music.core.audio import SR, load


@pytest.fixture(autouse=True)
def _isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_LOCK", str(tmp_path / "heavy.lock"))
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ROCCIA_MUSIC_PACKS", str(tmp_path / "packs"))
    monkeypatch.setenv("ROCCIA_MUSIC_NO_LOCK", "1")


CASES = [
    ("acid303", "squelch", [[0, "A1", 0.2, 1.0], [0.25, "A2", 0.2, 0.5, 0, 1], [0.5, "C2", 0.25, 0.5]], {}),
    ("logdrum", "tube", [[0, "F1", 0.5, 1.0], [0.75, "Ab1", 0.25, 0.8, 1]], {}),
    ("padsynth", "warm_saw", [[0, 48, 1.0, 0.7], [0, 55, 1.0, 0.7]], {"release_s": 0.2}),
    ("wavetable", "sync_lead", [[0, "C4", 0.5, 0.9], [0.5, "E4", 0.5, 0.9]], {}),
    ("resonator", "pluck", [[0, "A2", 0.5, 0.9], [0.5, "E3", 0.5, 0.6]], {"seconds": 0.8}),
    ("phisem", "trap_shaker", [[0, 0, 0.25, 1.0], [0.25, 0, 0.25, 0.5], [0.5, 0, 0.25, 0.8]], {}),
]


@pytest.mark.parametrize("voice,preset,notes,params", CASES, ids=[c[0] for c in CASES])
def test_synth_voice_renders_each_voice(tmp_path, voice, preset, notes, params):
    from roccia_music.synth import api
    r = api.synth_voice(voice, str(tmp_path / f"{voice}.wav"), notes=notes, bpm=120, preset=preset, params=params,
                        tail_s=0.3)
    x = load(r["path"])
    assert x.shape[0] == 2 and x.shape[1] > int(0.3 * SR)
    assert np.isfinite(x).all() and -1.5 < r["peak_db"] <= -0.9          # normalised to -1 dBFS
    man = json.loads(open(r["manifest"], encoding="utf-8").read())
    assert man["generator"] == "synth_voice" and man["sources"][0]["licence"] == "CC0-1.0"


def test_synth_voice_loop_and_seconds(tmp_path):
    from roccia_music.synth import api
    r = api.synth_voice("acid303", str(tmp_path / "loop.wav"), notes=[[0, 33, 0.25, 1.0], [2, 45, 0.25, 0.5]],
                        bpm=120, preset="classic", loop_bars=1)
    assert r["duration_s"] == pytest.approx(2.0, abs=1e-3)
    s = api.synth_voice("phisem", str(tmp_path / "s.wav"), notes=None, time_unit="seconds",
                        params={"kind": "tambourine", "hits": 4, "step": 0.25})
    assert s["duration_s"] > 0.75


def test_synth_voice_errors(tmp_path):
    from roccia_music.core.errors import RocciaError
    from roccia_music.synth import api
    with pytest.raises(RocciaError):
        api.synth_voice("moog", str(tmp_path / "x.wav"), notes=[[0, 40, 1]], bpm=120)
    with pytest.raises(RocciaError):
        api.synth_voice("acid303", str(tmp_path / "x.wav"), notes=[[0, 40, 1]])            # beats without bpm
    with pytest.raises(RocciaError):
        api.synth_voice("acid303", str(tmp_path / "x.wav"), notes=[[0, 40, 1]], bpm=120, params={"bogus": 1})


def test_list_voices_has_presets():
    from roccia_music.synth import api
    v = api.list_voices()
    assert set(v) == set(api.VOICES)
    assert "squelch" in v["acid303"]["presets"] and "maraca" in v["phisem"]["kinds"]


def test_drum_make_voice_layers(tmp_path):
    from roccia_music.drums import factory
    r = factory.drum_make("kick_hard", [{"source": {"voice": "hardtekk_kick", "note": "G#1"}}], str(tmp_path / "k.wav"),
                          tune="G#1")
    assert r["peak_db"] < 0 and abs(r["pitch_midi"] - 32) < 1.0
    r2 = factory.drum_make("snare", [{"source": {"voice": "snare", "model": "synthetic", "snappy": 0.7}},
                                     {"source": {"voice": "phisem", "kind": "tambourine"}, "gain_db": -9}],
                           str(tmp_path / "s.wav"))
    assert load(r2["path"]).shape[1] > int(0.1 * SR)
    from roccia_music.core.errors import RocciaError
    with pytest.raises(RocciaError):
        factory.drum_make("kick", [{"source": {"voice": "nope"}}], str(tmp_path / "x.wav"))


def test_fx_apply_multiband(tmp_path):
    from roccia_music.core.audio import save
    from roccia_music.fx import api
    t = np.arange(SR) / SR
    x = 0.3 * np.sin(2 * np.pi * 110 * t) * np.exp(-t * 3) + 0.05 * np.random.default_rng(0).standard_normal(SR)
    src = save(np.stack([x, x]), str(tmp_path / "in.wav"))
    r = api.fx_apply(src, "multiband", str(tmp_path / "out.wav"), params={"preset": "gentle", "depth": 0.5})
    y = load(r["path"])
    assert y.shape[1] == SR and r["peak_db"] <= -0.2
    from roccia_music.core.errors import RocciaError
    with pytest.raises(RocciaError):
        api.fx_apply(src, "multiband", str(tmp_path / "o2.wav"), params={"preset": "nope"})
