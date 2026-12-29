"""Public V7 tool, deterministic rendering, provenance and output quality."""
import asyncio
import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR, resample
from roccia_music.core.errors import LicenceError, RocciaError
from roccia_music.fx import cinematic
from roccia_music.server import build_server
from roccia_music.sounds import index
from roccia_music.studio import design


@pytest.fixture
def studio(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(tmp_path))
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "motore/home"))
    (tmp_path / "progetti").mkdir()
    return tmp_path


def test_cinematic_mcp(studio):
    server = build_server()
    args = dict(kind="growl", duration_s=1.25, name="Iride", seed=70, root_midi=32.4,
                layers=[dict(kind="impact", duration_s=.45), dict(kind="signal", pan=.4, reverse=True, start_s=.22)])
    result = asyncio.run(server.call_tool("cinematic_sound", args)).structured_content
    assert result["ok"], result
    assert result["sound"]["root_midi"] == 32.4
    path = Path(result["file"])
    assert sf.info(path).subtype == "PCM_24"
    y, sr = sf.read(path)
    assert sr == SR and y.shape == (60000, 2)
    assert np.max(abs(resample(y.T, SR, 4 * SR))) <= .834
    assert np.max(abs(y[[0, -1]])) < 1e-5
    info = index.info(result["mcp_ref"])
    assert info["recipe"] == result["recipe"] and info["studio_ref"] == result["sound"]["file"]
    replay, _ = cinematic.render(json.loads(Path(result["manifest"]).read_text())["params"]["recipe"])
    assert np.max(abs(replay - y.T)) < 2e-7
    changed, _ = cinematic.render({**result["recipe"], "seed": 71})
    assert np.max(abs(changed - replay)) > .05
    transformed = design.create("freeze", "Alone", .72, seed=2, source=result["mcp_ref"], width=0)
    audio, _ = sf.read(transformed["file"])
    assert np.array_equal(audio[:, 0], audio[:, 1])
    assert index.info(transformed["mcp_ref"])["sources"] == info["sources"]


@pytest.mark.parametrize("bad", [
    {"kind": "absent"}, {"kind": "swarm"}, {"duration_s": 32}, {"motion": float("nan")},
    {"seed": -1}, {"layers": [{"kind": "choir", "start_s": .3}]}, {"layers": [{"colour": .5}]},
    {"source": "n/a"}, {"layers": [{"kind": "texture"}] * 5},
])
def test_bad_recipes_never_publish(studio, bad):
    with pytest.raises(RocciaError):
        design.create(**{"kind": "signal", "name": "Bad", "duration_s": .4, **bad})
    assert not (studio / "suoni-miei/loops/indice.json").exists()


def test_refuse_unknown_source(studio):
    sample = studio / "unregistered.wav"
    sf.write(sample, np.ones(8000), SR)
    with pytest.raises(LicenceError):
        design.create("swarm", "Unknown", .5, source=str(sample))


def test_design_star_scope_and_opt_out(studio):
    args = ("impact", str(studio / "progetti/beat/parts/Hit.wav"), 120, .25, "G1", None, None)
    result = design.design_star(*args, None)
    assert "star" in result, result
    assert index.info(result["star"]["mcp_ref"])["recipe"]["kind"] == "impact"
    with pytest.raises(RocciaError, match="fresh"):
        design.design_star(*args, False)
    opt_out = str(studio / "progetti/beat/parts/Unlisted.wav")
    assert "star" not in design.design_star("impact", opt_out, *args[2:], False)
    assert "star" not in design.design_star("impact", str(studio / "hit.wav"), *args[2:], None)


def test_direct_sample_layers_and_processing(studio):
    attack = design.create("impact", "Attack", duration_s=.45, seed=3)
    body = design.create("texture", "Body", duration_s=.62, seed=4)
    args = dict(kind="sample", name="Combined", source=body["mcp_ref"], seed=4, root_midi=60, role="synth",
                bpm=105, duration_s=.8, pitch=-2, modulation={"cutoff_hz": [350, 8500, 1000], "pan": [-.5, .5]},
                inserts=[{"effect": "saturate", "params": {"drive": 1.4}}],
                layers=[dict(kind="sample", source=attack["mcp_ref"], pitch=12, reverse=True,
                             modulation={"gain_db": [0, -6, -40]}, inserts=[{"effect": "highpass"}])],
                bus_inserts=[{"effect": "delay", "params": {"beats": .25}}])
    result = asyncio.run(build_server().call_tool("cinematic_sound", args)).structured_content
    assert result["ok"], result
    assert result["sound"]["root_midi"] == 60
    audio, sr = sf.read(result["file"])
    assert sr == SR and audio.shape == (38400, 2)
    assert np.max(abs(resample(audio.T, SR, 4 * SR))) <= .834
    recipe = index.info(result["mcp_ref"])["recipe"]
    replay, sources = design.render(recipe)
    assert sources and np.max(abs(replay - audio.T)) < 2e-7
    plain, _ = design.render({**recipe, "layers": [], "modulation": {}, "inserts": [], "bus_inserts": []})
    assert np.std(replay - plain) > .005
    partial, _ = design.render({**recipe, "layers": []})
    assert np.std(replay - partial) > .001
    # Short reversed attacks must begin near zero, not after the padded tail.
    sample, _ = cinematic._sample({**args["layers"][0], "root_midi": 48}, SR)
    assert np.max(abs(sample[:, :SR//4])) > .9
    assert not sample[:, SR//4:].any()


@pytest.mark.parametrize("opts", [
    {"modulation": {"pan": [0, 2]}}, {"modulation": {"gain_db": [0]}},
    {"modulation": {"cutoff_hz": [20, float("nan")]}}, {"inserts": [{"effect": "missing"}]},
    {"bus_inserts": [{"effect": "plugin", "params": {"name": "/tmp/plugin"}}]},
    {"layers": [{"kind": "signal", "inserts": [{"effect": "eq"}] * 9}]},
    {"layers": [{"kind": "sample"}]},
])
def test_bad_chain_never_publishes(studio, opts):
    with pytest.raises(RocciaError):
        design.create("signal", "Invalid", .4, seed=1, **opts)
    assert not (studio / "suoni-miei/loops/indice.json").exists()


def test_temporary_trials_are_bounded_and_do_not_create_stars(studio, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_CACHE", str(studio / "cache"))
    server = build_server()
    def trial(seed):
        args = dict(kind="signal", name="Preview", duration_s=.4, seed=seed, preview=True,
                    modulation={"gain_db": [-5, 0, -6]})
        reply = asyncio.run(server.call_tool("cinematic_sound", args)).structured_content
        assert reply["ok"] and reply["preview"] and "ref" not in reply
        return reply
    first = trial(0)
    assert first["wav"] == trial(0)["wav"]
    for i in range(1, 5):
        last = trial(i)
    assert not Path(first["wav"]).exists()
    assert len(list((studio / "cache").rglob("*.wav"))) == 4
    assert not (studio / "suoni-miei").exists()
    saved = asyncio.run(server.call_tool("cinematic_sound", last["save_args"])).structured_content
    assert saved["ok"] and saved["ref"]
    assert np.array_equal(sf.read(saved["file"])[0], sf.read(last["wav"])[0])
