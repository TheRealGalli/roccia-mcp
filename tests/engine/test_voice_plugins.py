"""Public MCP calls, host validation and actual DSP with the optional native processors."""
import asyncio
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import voice_plugins as vp
from roccia_music.engine.inserts import chain
from roccia_music.server import build_server


def test_catalog_and_validation(monkeypatch):
    assert len(vp.catalog(vp.ZL)["processors"][vp.ZL]["example"]["params"]["bands"]) == 6
    bands = [{"hz": 205 + i, "db": -2, "target_db": -4} for i in range(24)]
    assert len(vp.settings(vp.ZL, {"bands": bands}, 100)["bands"]) == 24
    for invalid in [bands + bands, [], [{"hz": 80}], [{"hz": 100, "db": float("nan")}]]:
        with pytest.raises(RocciaError):
            vp.settings(vp.ZL, {"bands": invalid}, 100)
    with pytest.raises(RocciaError):
        vp.settings("Quackapella", {"scale": "typo"}, 120)
    assert vp.settings("ChowMatrix", {"beats": .75}, 96)["delay_ms"] == 468.75
    monkeypatch.setattr(vp, "locate", lambda name: None)
    with pytest.raises(RocciaError, match="unavailable"):
        chain([{"effect": "plugin", "params": {"name": "ADT"}}], 120)
    with pytest.raises(RocciaError):
        vp.catalog("/tmp/rogue.vst3")


def test_master_and_vocal_mcp(tmp_path):
    server = build_server()

    def call(tool, **kw):
        return asyncio.run(server.call_tool(tool, kw)).structured_content

    available = call("vocal_plugins")
    assert available["ok"] and "DeBess" in available["processors"]
    stage = tmp_path / "arrangements"
    stage.mkdir()
    (tmp_path / "project.json").write_text('{"genre":"pop"}')
    src = stage / "v1.json"
    arr = {"schema": "roccia.arrangement/1", "bpm": 120, "bars": 2, "master": {"console": False},
           "tracks": [{"id": name, "bus": name, "stem": name + ".wav", "parts": [{"from": 0, "to": 2}]}
                      for name in ("voce", "music")]}
    src.write_text(json.dumps(arr))
    for k, freq in [("voce", 218), ("music", 330)]:
        t = np.arange(4 * SR) / SR
        samples = .1 * np.sin(t * (2 * np.pi * freq))
        if k == "voce":
            samples *= (t > .8) & (t < 2)
        sf.write(tmp_path / (k + ".wav"), samples, SR)
    source = (tmp_path / "voce.wav").read_bytes()
    args = {"arrangement_path": str(src), "master": "streaming", "master_inserts": [{"effect": "eq", "params": {"db": -1}}]}
    assert not call("vocal_produce", **{**args, "master_inserts": [{"effect": "unknown"}]})["ok"]
    p = call("vocal_produce", **args)
    assert p["ok"] and not p["saved"] and p["plan"]["master"]["inserts"] == args["master_inserts"]
    saved = call("vocal_produce", **args, preview_id=p["preview_id"], save=True)
    assert saved["ok"] and saved["version"] == "v2"
    assert (tmp_path / "voce.wav").read_bytes() == source and json.loads(src.read_text()) == arr
    assert not call("vocal_produce", **args, save=True, preview_id=p["preview_id"])["ok"]


@pytest.mark.plugins
@pytest.mark.parametrize("name", vp.PARAMS)
def test_voice_native(name):
    if not vp.locate(name):
        pytest.skip(f"{name} not installed")
    t = np.arange(2 * SR) / SR
    noise = np.random.default_rng(126).standard_normal(len(t))
    x = np.tile(.04 * (noise - np.roll(noise, 1)) + .15 * np.sin(t * 2 * np.pi * 219), (2, 1))
    x[:, :5000] = 0
    step = vp.catalog(name)["processors"][name]["example"]
    step.pop("mix", None)
    if name == "Quackapella":
        # A dense noise test correctly bypasses the pitch tracker. Give it a voiced harmonic.
        x = np.tile(.2 * np.sin(t * np.pi * 440) + .1 * np.sin(t * np.pi * 880), (2, 1))
        step["params"].update(key="A", scale="Minor", pitch_st=3, correction=0)
    y = chain([step], 96, x=x)
    assert y.shape == x.shape and np.isfinite(y).all()
    assert abs(y).max() > .001 and np.max(np.abs(y - x)) > 1e-5
    if name == "Quackapella":
        assert np.argmax(abs(np.fft.rfft(y[0, -SR:]))) == pytest.approx(262, abs=1)
    if name == "RNNoise":
        corr = np.fft.irfft(np.conjugate(np.fft.rfft(x[0])) * np.fft.rfft(y[0]))
        assert np.argmax(corr) == 0


def test_independent_loudness(tmp_path):
    pytest.importorskip("pyebur128")
    path = tmp_path / "test.wav"
    sf.write(path, np.zeros(SR), SR)
    assert vp.meter(str(path))["lufs"] is None
    sf.write(path, .1 * np.sin(2 * np.pi * 1000 * np.arange(SR) / SR), SR)
    assert vp.meter(str(path))["true_peak_dbtp"] == pytest.approx(-20, abs=.05)


@pytest.mark.plugins
@pytest.mark.parametrize("size", [193, 64 * 480, 64 * 480 + 17])
def test_rnnoise_interleaved_channels_and_block_edges(size):
    if not vp.locate("RNNoise"):
        pytest.skip("RNNoise not installed")
    raw = np.zeros((size, 2), dtype=np.float32)
    raw[:, 0] = .08 * np.sin(.06 * np.arange(size))
    original = raw.copy()
    result = vp._denoise(raw.T)
    assert result.shape == (2, size)
    np.testing.assert_array_equal(result[1], 0.)
    np.testing.assert_array_equal(result[0], vp._denoise(raw.T[:1].copy())[0])
    np.testing.assert_array_equal(raw, original)
