"""Creative voice chains on deterministic test signals, with optional native integration checks."""
import asyncio
import json
import shutil
import subprocess
from copy import deepcopy
from itertools import product
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement, inserts, mcp_tools, vocal_recipes, voice_plugins
from roccia_music.engine.protections import assert_locks
from roccia_music.engine.vocal_produce import vocal_produce
from roccia_music.server import MCPServer, _Registrar
from roccia_music.studio import processor_trials, producer_tools

node = shutil.which("node")
requires_node = pytest.mark.skipif(not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
                                   reason="Studio planner requires Node.js 22+")
IDS = ["intimate_lead", "trap_bright", "pop_forward", "phone_adlib",
       "wide_doubles", "ambient_backing", "synth_vocoder"]


@pytest.fixture(autouse=True)
def offline(monkeypatch, request):
    if request.node.get_closest_marker("plugins"):
        return
    monkeypatch.setattr(voice_plugins, "locate", lambda name: None)


def test_plugin_discovery_is_compatible_and_recipe_selection_is_explicit(monkeypatch):
    server = MCPServer(name="voice-recipes")
    mcp_tools.register(_Registrar(server))
    monkeypatch.setattr(voice_plugins.plugins, "find", lambda name: None)

    def call(**kwargs):
        return asyncio.run(server.call_tool("vocal_plugins", kwargs)).structured_content

    assert "processors" in call()
    assert "controls" in call(name="ZL Compressor")["processors"]["ZL Compressor"]
    assert not call(recipe="unknown")["ok"]
    assert not call(recipe="phone_adlib", name="ADT")["ok"]
    listing = call(recipe="list")["recipes"]
    assert [r["id"] for r in listing] == IDS
    assert all(r["available"] and r["genres"] and r["role"] and r["character"] for r in listing)
    synth = call(recipe="synth_vocoder")
    assert synth["blocks"]["character"][0]["effect"] == "vocoder"
    assert not synth["native_swap"]["available"] and synth["available"]


@pytest.mark.parametrize("recipe", IDS)
def test_complete_recipes_process_real_stereo_signals(recipe):
    info = vocal_recipes.catalog(recipe)
    steps = info["steps"]
    assert info["available"] and len(steps) <= 4
    assert steps == [step for key in info["block_order"] for step in info["blocks"][key]]
    sound = np.random.default_rng(864).normal(0, .045, size=(2, SR))
    sound[:, 2*SR//3:] = 0
    dry = sound.copy()
    result = inserts.chain(steps, bpm=96, x=sound)
    assert np.array_equal(sound, dry)
    assert result.shape == sound.shape and np.isfinite(result).all()
    assert .001 < np.max(np.abs(result)) < 1 and np.max(np.abs(result - dry)) > .005
    steps[0]["params"].clear()
    assert info["blocks"]["tone"][0]["params"] and vocal_recipes.catalog(recipe)["steps"][0]["params"]


def test_all_block_combinations_and_native_replacements_validate(monkeypatch):
    monkeypatch.setattr(voice_plugins, "locate", lambda name: "/test" if name in voice_plugins.PARAMS else None)
    recipes = [vocal_recipes.catalog(key) for key in IDS]
    for recipe in recipes:
        steps = recipe["steps"]
        swap = recipe["native_swap"]
        assert swap["available"] and swap["step"]["params"]["name"] == swap["processor"]
        assert steps[swap["number"]-1]["effect"] == swap["replaces"]
        steps[swap["number"]-1] = swap["step"]
        assert inserts.chain(steps, bpm=142) is None
    for a, b, c in product(recipes, repeat=3):
        steps = a["blocks"]["tone"] + b["blocks"]["character"] + c["blocks"]["space"]
        assert len(steps) <= 4 and inserts.chain(steps, bpm=78) is None


@pytest.fixture()
def voice_project(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_NO_LOCK", "1")
    (tmp_path / "arrangements").mkdir()
    (tmp_path / "project.json").write_text("{}")
    source = tmp_path / "arrangements" / "v1.json"
    arr = dict(bpm=120, bars=1, schema=arrangement.SCHEMA, master={"lufs": -13}, sounds={},
               tracks=[dict(id=k, bus="voce", stem=f"{k}.wav", parts=[{"from": 0, "to": 1}]) for k in ("lead", "double")])
    t = np.arange(2*SR) / SR
    rng = np.random.default_rng(42)
    for track in arr["tracks"]:
        signal = .09 * np.sin(2*np.pi*219*t) + rng.standard_normal(len(t)) * .02
        sf.write(tmp_path / track["stem"], signal * ((t > .1) & (t < 1.6)), SR)
    source.write_text(json.dumps(arr))
    return source


def test_recipe_preview_preserves_dry_take_other_lanes_and_master(voice_project):
    source = voice_project
    tmp_path = source.parent.parent
    arr = json.loads(source.read_text())
    before = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    steps = vocal_recipes.catalog("wide_doubles")["steps"]
    plan = vocal_produce(str(source), voice_ids=["double"], chains={"double": steps}, duck=False, master="project")
    assert not plan["saved"] and plan["preview_id"]
    assert plan["plan"]["tracks"] == {"double": {"append_inserts": steps}}
    assert plan["plan"]["master"] == arr["master"]
    assert before == {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}


@requires_node
def test_publish_all_seven_recipe_auditions(voice_project):
    from roccia_music.measure.loudness import integrated_lufs, true_peak_db

    root = voice_project.parent.parent
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    candidates = [dict(label=k, steps=vocal_recipes.catalog(k)["steps"]) for k in IDS]
    for i in range(0, len(candidates), 3):
        group = candidates[i:i+3]
        report = processor_trials.audition(root, "v1", "lead", group, publish=True)
        assert report["published"] and report["comparable"] == len(group), report
        assert report["matching"] == "lufs" and Path(report["directory"]).parent == root / "auditions"
        for item, candidate in zip(report["candidates"], group, strict=True):
            assert candidate["label"] == item["label"] and item["status"] == "comparable"
            assert len(item["studio_chain"]["edits"]) == len(candidate["steps"]) == 4
            assert item["preview"]["checked"] and not item["preview"]["saved"]
            audio, rate = sf.read(item["wav"], always_2d=True)
            assert audio.shape == (2*SR, 2) and rate == SR
            assert abs(integrated_lufs(audio.T) - report["target"]) <= .11
            assert true_peak_db(audio.T) < -1
    assert {p: p.read_bytes() for p in root.rglob("*") if p.is_file() and root / "auditions" not in p.parents} == before


def test_notes_lock_covers_vocoder_harmony_and_tuning_on_both_track_kinds(voice_project):
    score = json.loads(voice_project.read_text())
    score["meta"] = {"roccia_locks": {"lead": ["notes"]}}
    before = deepcopy(score)
    for track in (score["tracks"][0], dict(id="lead", bus="drums", sound="hat", parts=[{"hits": [[0, 0, 1]]}])):
        score["tracks"] = [track]
        score["sounds"] = {"hat": {"file": "lead.wav"}}
        for effect in ("vocoder", "harmony", "pitch_correct", "Quackapella", "Signalsmith Stretch", "reverb"):
            step = {"effect": effect} if effect.islower() else {"effect": "plugin", "params": {"name": effect}}
            after = deepcopy(score)
            after["tracks"][0]["inserts"] = [step]
            if effect == "reverb":
                assert_locks(score, after)
            else:
                with pytest.raises(RocciaError, match="notes locked"):
                    assert_locks(score, after)
    voice_project.write_text(json.dumps(before))
    with pytest.raises(RocciaError, match="notes locked"):
        vocal_produce(str(voice_project), voice_ids=["lead"], chains={"lead": vocal_recipes.catalog("synth_vocoder")["steps"]},
                      duck=False, master="project")
    assert json.loads(voice_project.read_text()) == before


@requires_node
def test_locked_vocoder_rejected_before_audition_or_chain(voice_project):
    root = voice_project.parent.parent
    score = json.loads(voice_project.read_text())
    score["meta"] = {"roccia_locks": {"lead": ["notes"]}}
    voice_project.write_text(json.dumps(score))
    steps = vocal_recipes.catalog("synth_vocoder")["steps"]
    result = processor_trials.audition(root, "v1", "lead", [dict(label="Voc", steps=steps)], publish=True)
    assert result["candidates"][0]["reason"] == "Notes locked" and not result["published"]
    assert not (root / "auditions").exists()
    with pytest.raises(RocciaError, match="Notes locked"):
        producer_tools._edit(root, "v1", ["lead"], "chain", {"edits": [{"action": "append", "step": steps[2]}]}, "", False, None)


@pytest.mark.plugins
@pytest.mark.parametrize("recipe", IDS)
def test_installed_recipe_substitutions_process_audio(recipe):
    info = vocal_recipes.catalog(recipe)
    swap = info["native_swap"]
    if not voice_plugins.locate(swap["processor"]):
        pytest.skip(f"Install {swap['processor']} to exercise this substitution")
    assert swap["available"], swap
    steps = info["steps"]
    steps[swap["number"] - 1] = swap["step"]
    sound = np.random.default_rng(864).normal(0, .045, size=(2, SR))
    sound[:, 2*SR//3:] = 0
    dry = sound.copy()
    result = inserts.chain(steps, bpm=96, x=sound)
    assert np.array_equal(sound, dry)
    assert result.shape == sound.shape and np.isfinite(result).all()
    assert .001 < np.max(np.abs(result)) < 1 and np.max(np.abs(result - dry)) > .005
