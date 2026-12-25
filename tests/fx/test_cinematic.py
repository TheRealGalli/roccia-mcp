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
    assert "star" not in design.design_star(*args, False)
    assert "star" not in design.design_star("impact", str(studio / "hit.wav"), *args[2:], None)
