"""The MCP workflow, from two Studio takes to a new version, its backing and its render."""
import asyncio
import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement as A
from roccia_music.engine.inserts import CONTROLS, VST, chain
from roccia_music.engine.mixer import Mixer
from roccia_music.engine.track_cache import TrackCache
from roccia_music.engine.vocal_produce import BY_GENRE, vocal_produce
from roccia_music.fx.api import fx_apply
from roccia_music.method import genres
from roccia_music.server import build_server


@pytest.fixture
def project(tmp_path):
    (tmp_path / "arrangements").mkdir()
    (tmp_path / "parts").mkdir()
    (tmp_path / "project.json").write_text('{"genre":"reggaeton arabo"}')
    path = tmp_path / "arrangements/v13.json"
    t = np.arange(2 * SR) / SR
    for name, hz in [("take", 220), ("double", 224), ("pad", 330)]:
        wave = .14 * np.sin(2 * np.pi * t * hz)
        if name != "pad":
            wave *= ((t > .2) & (t < 1.65))
        sf.write(tmp_path / f"parts/{name}.wav", wave, SR)
    arr = {"bpm": 120, "bars": 2, "schema": A.SCHEMA, "master": {"console": False, "lufs": -11},
           "meta": {"studio": True, "roccia_midi": {"x": 1}},
           "sounds": {"hit": {"file": "parts/pad.wav"}},
           "tracks": [{"id": k, "bus": "music" if k == "pad" else "voce", "stem": f"parts/{k}.wav",
                       "parts": [{"from": 0 if k == "pad" else 1, "to": 2, "length_bars": 1}]}
                      for k in ("take", "double", "pad")]}
    arr["tracks"].append({"id": "kick", "bus": "drums", "sound": "hit", "parts": [{"hits": [[0, 0, 1]]}]})
    path.write_text(json.dumps(arr))
    return path


def test_treatment_tuning_and_compact_preview(project):
    args = dict(voice_ids=["take"], treatment="light", duck=False,
                tuning={"take": {"mode": "natural", "key": "A", "scale": "minor"}})
    full = vocal_produce(project, **args)
    short = vocal_produce(project, compact=True, **args)
    assert short["preview_id"] == full["preview_id"] and short["plan"] == full["plan"]
    assert short["phrase_count"] == len(full["phrases"]) and "phrases" not in short
    steps = short["plan"]["tracks"]["take"]["append_inserts"]
    effects = [step["effect"] for step in steps]
    assert effects.index("pitch_correct") < effects.index("vocal_level")
    assert not {"reverb", "delay"}.intersection(effects)
    heavy = vocal_produce(project, voice_ids=["take"], duck=False, treatment="heavy")
    chain = heavy["plan"]["tracks"]["take"]["append_inserts"]
    assert all(step["effect"] != "pitch_correct" for step in chain)
    assert next(s["params"]["ratio"] for s in chain if s["effect"] == "compressor") >= 4
    with pytest.raises(RocciaError):
        vocal_produce(project, **args, chains={"take": []})
    with pytest.raises(RocciaError):
        vocal_produce(project, **args, save=True, preview_id=heavy["preview_id"])


def test_end_to_end(project):
    server = build_server()

    def call(tool, **kw):
        result = asyncio.run(server.call_tool(tool, kw)).structured_content
        assert result["ok"], result
        return result

    root = project.parent.parent
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    args = {"arrangement_path": str(project), "master": "streaming",
            "chains": {"double": [{"effect": "vocal_double"}],
                       "pad": [{"effect": "eq", "params": {"hz": 3000, "db": -1.5}}]}}
    plan = call("vocal_produce", **args)
    assert not plan["saved"] and plan["plan"]["genre"] == "reggaeton-dembow"
    assert set(plan["plan"]["tracks"]) == {"take", "double", "pad"}
    assert before == {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    result = call("vocal_produce", **args, save=True, preview_id=plan["preview_id"])
    assert result["saved"] and result["version"] == "v14"
    arr = json.loads((project.parent / "v14.json").read_text())
    assert arr["meta"] == {"roccia_midi": {"x": 1}, "roccia_variant": {"id": 13, "revision": 2, "title": "V13"}}
    assert arr["tracks"][0]["parts"][0]["from"] == 1
    assert arr["tracks"][2]["automation"][0]["type"] == "volume"
    assert "automation" not in arr["tracks"][3]
    assert not call("arrangement_validate", arrangement_path=result["arrangement_path"])["errors"]
    report = call("render", **result["render_args"])
    assert report["master"]["true_peak_db"] <= -1.2 and abs(report["master"]["lufs"] + 14) < .35
    assert set(report["stems"]) == {"music", "voce", "drums"}
    vox, sr = sf.read(report["stems"]["voce"])
    assert not vox[:2 * sr].any() and np.max(np.abs(vox)) > .01
    assert all(p.read_bytes() == data for p, data in before.items())
    again = vocal_produce(result["arrangement_path"])
    assert not again["plan"]["tracks"]


def test_genres(project):
    assert set(BY_GENRE) == {g["id"] for g in genres.list_genres()}
    for gid in BY_GENRE:
        result = vocal_produce(project, style=gid, master="genre")
        assert result["plan"]["genre"] == gid
        assert result["plan"]["master"]["lufs"] == genres.get(gid)["mix"]["master"]["lufs"]


def test_comp_and_backing_edit(project):
    def keep(start, end):
        return [{"effect": "edit_audio", "params": {"edits": [{"op": "keep", "ranges_s": [[start, end]]}]}}]
    args = {"chains": {"take": keep(2, 2.8), "double": keep(3, 4),
                       "kick": [{"effect": "edit_audio", "params": {"edits": [{"op": "drop", "beats": [1, 2]}]}}]}}
    p = vocal_produce(project, **args)
    assert p["phrases"][0]["end_s"] == 2.8 and p["phrases"][1]["start_s"] == 3
    r = vocal_produce(project, **args, preview_id=p["preview_id"], save=True)
    cache = TrackCache()
    dry = Mixer(A.load(str(project)), cache=cache).run()
    wet = Mixer(A.load(r["arrangement_path"]), cache=cache).run()
    assert dry["drums"][:, 30000:41000].any() and not wet["drums"][:, 30000:41000].any()
    assert not wet["voce"][:, int(SR*2.85):int(SR*2.95)].any()
    assert np.abs(wet["music"][:, int(SR*2.5):int(SR*2.6)]).max() < .12


@pytest.mark.parametrize("change", ["take", "version", "params"])
def test_stale_preview(project, change):
    preview = vocal_produce(project)
    if change == "take":
        (project.parent.parent / "parts/take.wav").touch()
    if change == "version":
        (project.parent / "v14.json").write_text("{}")
    with pytest.raises(RocciaError, match="stale"):
        vocal_produce(project, duck=change != "params", preview_id=preview["preview_id"], save=True)


@pytest.mark.parametrize("step", [
    {"effect": "pitch_correct", "params": {"key": "H"}}, {"effect": "compressor", "params": {"ratio": -1}},
    {"effect": "plugin", "params": {"name": "/tmp/custom.vst3"}}, {"effect": "xyz"},
    {"effect": "edit_audio", "params": {"edits": [{"op": "reverse", "seconds": [9, 10]}]}},
    {"effect": "gain", "mix": 1.1}, {"effect": "deess", "params": {"typo": 12}}])
def test_bad_chain_is_rejected(project, step):
    with pytest.raises(RocciaError, match="inserts"):
        vocal_produce(project, chains={"take": [step]})
    assert not (project.parent / "v14.json").exists()


def test_bypass_and_dry_wet():
    x = np.ones((2, SR)) * .2
    for name in CONTROLS:
        y = chain([{"effect": name}], 88, x=x)
        assert np.isfinite(y).all() and y.shape == x.shape
    assert chain([{"effect": "plugin", "bypass": True}], 120, x=x) is x
    y = chain([{"effect": "gain", "params": {"db": -20}, "mix": .5}], 120, x=x)
    np.testing.assert_allclose(y, .11)


def test_no_overwrite(project):
    take = str(project.parent.parent / "parts/take.wav")
    with pytest.raises(RocciaError, match="fresh"):
        fx_apply(take, "deess", take)


@pytest.mark.plugins
@pytest.mark.parametrize("plugin", list(VST))
def test_real_plugins(plugin):
    from roccia_music.lock import heavy_job
    x = np.tile(.12 * np.sin(np.arange(SR) * .05), (2, 1))
    with heavy_job("vocal-plugin-test"):
        y = chain([{"effect": "plugin", "params": {"name": plugin}}], 95, x=x)
    assert y.shape == x.shape and np.isfinite(y).all() and np.abs(y).max() > .001
    assert not np.allclose(x, y)


def test_studio_take_selection_preserves_offsets_and_lane(project):
    arr = json.loads(project.read_text())
    first = arr["tracks"][0]
    arr["meta"]["voice_takes"] = {"take": [{"stem": first["stem"], "parts": []},
                                           {"stem": "parts/double.wav", "parts": [{"from": .25, "to": 1.25}]}]}
    arr["meta"]["roccia_vertices"] = {"take": {"ref": first["stem"], "value": 7}}
    project.write_text(json.dumps(arr))
    args = {"voice_ids": ["take"], "take_numbers": {"take": 2}}
    preview = vocal_produce(project, **args)
    assert preview["takes"]["take"]["active"] == 1
    timing = preview["takes"]["take"]["timeline"]
    assert [t["parts"][0]["start_s"] for t in timing] == [2, .5]
    assert [t["number"] for t in timing] == [1, 2]
    assert preview["phrases"][0]["start_s"] == pytest.approx(.7, abs=.02)
    saved = vocal_produce(project, **args, save=True, preview_id=preview["preview_id"])
    new = json.loads((project.parent / (saved["version"] + ".json")).read_text())
    assert new["tracks"][0]["stem"] == "parts/double.wav"
    assert new["meta"]["voice_takes"]["take"][0]["parts"] == first["parts"]
    assert new["meta"]["roccia_vertices"]["take"] == {"ref": "parts/double.wav", "value": 7}
    assert json.loads(project.read_text()) == arr
    with pytest.raises(RocciaError):
        vocal_produce(project, take_numbers={"take": 3})


def test_hook_only():
    x = np.ones((2, SR * 3)) * .2
    y = chain([{"effect": "gain", "params": {"db": -20}, "bars": [.5, 1]}], 120, x=x)
    np.testing.assert_array_equal(x[:, :SR], y[:, :SR])
    np.testing.assert_array_equal(x[:, 2*SR:], y[:, 2*SR:])
    np.testing.assert_allclose(y[:, SR+300:2*SR-300], .02)
    assert np.abs(np.diff(y)).max() < .001


def test_measured_cleanup_and_spectral_space(project):
    root = project.parent.parent
    t = np.arange(2 * SR) / SR
    amp = sum(np.where(t < a, 0, np.exp(-13 * np.maximum(0, t - a - .24))) for a in (.15, 1.05))
    wave = .18 * np.sin(2 * np.pi * 600 * t) * amp + np.random.default_rng(42).normal(0, .001, len(t))
    sf.write(root / "parts/take.wav", np.stack([wave, -wave], axis=1), SR)
    before = project.read_bytes()
    proposal = vocal_produce(project)
    tracks = proposal["plan"]["tracks"]
    lead, double = proposal["voices"]
    assert lead["role"] == "lead" and double["role"] == "double"
    info = lead["analysis"]
    assert info["noise_detected"] and info["tail_detected"] and info["resonance_hz"] == 600
    fx = tracks["take"]["append_inserts"]
    assert any(step["effect"] == "gate" and 0 < step["mix"] < .5 for step in fx)
    assert any(step["effect"] == "eq" and step["params"]["hz"] == 600 for step in fx)
    assert not any(step["effect"] in ("delay", "reverb") for step in fx)
    assert not double["analysis"]["noise_detected"] and not double["analysis"]["tail_detected"]
    assert not any(s["effect"] == "gate" for s in tracks["double"]["append_inserts"])
    cuts = tracks["pad"]["append_inserts"]
    assert all(s["params"]["hz"] == 500 and s["bars"][0] >= 1 for s in cuts)
    x = np.tile(.12 * np.sin(2 * np.pi * 500 * np.arange(4 * SR) / SR), (2, 1))
    y = chain(cuts, 120, x=x)
    np.testing.assert_array_equal(x[:, :2 * SR], y[:, :2 * SR])
    assert y[:, 3*SR:3*SR+4800].std() < .95 * x[:, 3*SR:3*SR+4800].std()
    assert project.read_bytes() == before


def test_second_lane_and_existing_processing(project):
    arr = json.loads(project.read_text())
    arr["tracks"][1]["id"] = "voce-2"
    arr["tracks"][0]["inserts"] = [{"effect": "reverb", "params": {"wet": .08}}]
    project.write_text(json.dumps(arr))
    p = vocal_produce(project, duck=False)
    assert p["voices"][1]["role"] == "double"
    assert list(p["plan"]["tracks"]) == ["voce-2"]
    assert not any(s["effect"] == "delay" for s in p["plan"]["tracks"]["voce-2"]["append_inserts"])
    arr["tracks"][1]["role"] = "lead"
    project.write_text(json.dumps(arr))
    assert vocal_produce(project)["voices"][1]["role"] == "lead"


def test_studio_macro_remains_editable_after_first_vocal_production(project):
    arr = json.loads(project.read_text())
    for i in (0, 2):
        arr["tracks"][i]["inserts"] = [{"effect": "saturate", "params": {"drive": 1.4}}]
    macro = arr["meta"]["roccia_sculpt"] = {t["id"]: t["inserts"] for t in arr["tracks"] if t.get("inserts")}
    project.write_text(json.dumps(arr))
    preview = vocal_produce(project)
    assert preview["plan"]["tracks"]["take"]["prepend_inserts"]
    assert preview["plan"]["tracks"]["pad"]["before_sculpt"]
    kept = vocal_produce(project, save=True, preview_id=preview["preview_id"])
    version = json.loads(Path(kept["arrangement_path"]).read_text())
    for t in version["tracks"]:
        if t["id"] in macro:
            assert t["inserts"][-1:] == macro[t["id"]]


@pytest.mark.parametrize("available", [True, False])
def test_phone_cleanup_measured_and_dry(project, monkeypatch, available):
    from roccia_music.engine import voice_plugins
    if available and not voice_plugins.locate("RNNoise"):
        pytest.skip("RNNoise not installed")
    if not available:
        monkeypatch.setattr(voice_plugins, "locate", lambda name: None)
    file = project.parent.parent / "parts/take.wav"
    dry, sr = sf.read(file)
    signal = dry + np.random.default_rng(42).normal(0, .004, len(dry))
    sf.write(file, signal, sr)
    original = file.read_bytes(), project.read_bytes()
    args = dict(arrangement_path=str(project), cleanup="phone", duck=False)
    result = asyncio.run(build_server().call_tool("vocal_produce", args)).structured_content
    assert result["ok"], result
    lead, double = result["voices"]
    assert lead["analysis"]["noise_detected"]
    assert double["cleanup"]["rnnoise_mix"] == 0
    steps = result["plan"]["tracks"]["take"]["append_inserts"]
    assert not any(s["effect"] in ("delay", "reverb") for s in steps)
    wet = lead["cleanup"]["rnnoise_mix"]
    if available:
        assert .18 <= wet < .5 and steps[1]["params"]["name"] == "RNNoise"
    else:
        assert wet == 0 and any("RNNoise unavailable" in s for s in result["warnings"])
    assert any(s["effect"] == "gate" for s in steps)
    stereo = np.column_stack((signal, signal)).T
    out = chain(steps, 120, x=stereo)
    assert np.isfinite(out).all() and out.shape == stereo.shape
    def contrast(x):
        return np.std(x[:, sr//2:sr]) / np.std(x[:, -sr//8:])
    assert contrast(out) > contrast(stereo)
    assert (file.read_bytes(), project.read_bytes()) == original
    custom = vocal_produce(**args, chains={"take": []})
    assert "take" not in custom["plan"]["tracks"]
    with pytest.raises(RocciaError, match="cleanup"):
        vocal_produce(project, cleanup="invalid")
