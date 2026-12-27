"""Exercise the same insertion validator used by studio_audition without processing audio."""
import asyncio
import json

import pytest

from roccia_music.core import plugins
from roccia_music.core.errors import RocciaError
from roccia_music.engine import inserts, voice_plugins
from roccia_music.fx import vocal
from roccia_music.fx.inserts import CONTROLS, VST
from roccia_music.server import MCPServer, _Registrar
from roccia_music.studio import processor_advisor as advisor


@pytest.fixture(autouse=True)
def discovered(monkeypatch):
    monkeypatch.setattr(plugins, "find", lambda name: "/private/path")
    monkeypatch.setattr(voice_plugins, "locate", lambda name: "/private/path")
    monkeypatch.setattr(plugins, "load", lambda *args: pytest.fail("No plugin instances in the advisor"))


def test_catalog_matches_engine_and_exposes_bounds():
    inventory = advisor.advise()
    assert inventory["rendered"] is False
    assert inventory["hold"] == "no_clear_need" and not inventory["candidates"]
    native = set(VST) | set(voice_plugins.PARAMS)
    internal = set(CONTROLS) | set(vocal.PROCESSORS)
    assert set(inventory["native"]) == native and all(inventory["native"].values())
    assert set(inventory["internal"]) == internal
    for name in native | internal:
        info = advisor.describe(name)
        assert info["available"] and info["native"] == (name in native)
        assert info["use"] and info["pitfall"] and (info["controls"] or name == "RNNoise")
        assert "/private/" not in json.dumps(info, allow_nan=False)
    assert advisor.describe("ZL Equalizer 2")["controls"]["bands"]["fields"]["q"]["max"] == 16
    assert "Chromatic" in advisor.describe("Quackapella")["controls"]["scale"]["choices"]
    assert not advisor.available("../../custom.vst3")
    with pytest.raises(RocciaError):
        advisor.describe("../../custom.vst3")


def test_every_processor_has_a_validated_one_step_trial():
    seen = set()
    for goal in advisor.GOALS:
        role = {"kick_bass": "bass", "voice_backing": "backing"}.get(goal, "vocal")
        roles = ["pad", "track", "vocal", "drums"] if goal == "space" else [role]
        for role in roles:
            stats = dict(resonance_hz=658, semitones=-7, flags=["possible_masking"], overlap_ms=180,
                         focus_dbfs=-18, competing_dbfs=-15, band_hz=[35, 75] if role == "bass" else [1500, 2200])
            result = advisor.recommend(goal, role=role, evidence=stats, bpm=100)
            if goal == "auto":
                assert result["hold"] == "no_clear_need"
                continue
            assert not result["hold"] and not result["rendered"]
            assert 1 <= len(result["candidates"]) <= 3
            for suggestion, trial in zip(result["recommendations"], result["candidates"], strict=True):
                assert set(trial) == {"label", "steps"} and trial["label"] == suggestion["processor"]
                assert suggestion["reason"] and suggestion["pitfall"] and len(trial["steps"]) == 1
                assert inserts.chain(trial["steps"], bpm=100) is None
                seen.add(suggestion["processor"])
    assert seen == set(VST) | set(voice_plugins.PARAMS) | set(CONTROLS) | set(vocal.PROCESSORS)


@pytest.mark.parametrize(("goal", "role", "fallback"), [
    ("warmth", "bass", "saturate"), ("space", "vocal", "reverb"), ("double", "vocal", "vocal_double"),
    ("dynamics", "vocal", "compressor"), ("sibilance", "vocal", "deess"), ("noise", "vocal", "gate"),
    ("pitch", "vocal", "pitch_correct"), ("texture", "guitar", "bitcrush"), ("delay", "keys", "delay"),
])
def test_unavailable_processors_never_enter_a_candidate(monkeypatch, goal, role, fallback):
    monkeypatch.setattr(plugins, "find", lambda name: None)
    monkeypatch.setattr(voice_plugins, "locate", lambda name: None)
    result = advisor.recommend(goal, role=role)
    assert result["candidates"][0]["label"] == fallback
    assert all(not row["native"] for row in result["recommendations"])


@pytest.mark.parametrize("kwargs", [
    {}, {"protected": True, "goal": "space"}, {"role": "vocal_fx", "goal": "texture"},
    {"evidence": {"hold": "auto"}}, {"evidence": {"status": "quiet_excerpt"}}, {"evidence": {"rack": {"locked": ["gain"]}}},
    {"evidence": {"edited_take": True}}, {"evidence": {"baked_forma": {"ref": "take.wav"}}},
    {"evidence": {"locks": ["notes"]}}, {"evidence": {"inserts": [{"effect": "gain"}]}},
    {"evidence": {"flags": ["vocal_level_range", "possible_clipping"]}}, {"evidence": {"sample_peak_dbfs": .3}},
    {"evidence": {"monitor": {"auto": True}}}, {"evidence": {"holds": {"lead": "printed"}}},
    {"goal": "width", "evidence": {"channels": 1}}, {"role": "vocal", "evidence": {"role": "vocal_double"}},
    {"goal": "width", "role": "bass"}, {"goal": "pitch", "role": "master"},
    {"goal": "transpose"}, {"goal": "kick_bass", "role": "bass"}, {"goal": "resonance"},
])
def test_holds_do_not_probe_native_processors(monkeypatch, kwargs):
    monkeypatch.setattr(advisor, "available", lambda name: pytest.fail("No discovery needed"))
    if "evidence" in kwargs:
        kwargs.setdefault("goal", "dynamics")
    result = advisor.recommend(**kwargs)
    assert result["hold"] and not result["recommendations"] and not result["candidates"]


def test_role_tempo_and_measured_evidence_change_ranking():
    def first(goal, **kwargs):
        return advisor.recommend(goal, **kwargs)["candidates"][0]

    assert first("space", role="vocal")["label"] == "DragonflyPlateReverb"
    assert first("space", role="pad")["label"] == "DragonflyHallReverb"
    assert first("space", role="drums")["label"] == "DragonflyEarlyReflections"
    assert [c["label"] for c in advisor.recommend("width", role="master")["candidates"]] == ["widen"]
    assert first("delay", bpm=12)["label"] == "delay"  # ChowMatrix would exceed 1500 ms
    assert advisor.recommend("delay", bpm=2)["hold"] == "no_compatible_processor"
    dynamics = first("auto", evidence=dict(flags=["vocal_level_range"], sample_peak_dbfs=-17))
    assert dynamics["label"] == "ZL Compressor"
    assert dynamics["steps"][0]["params"]["threshold_db"] == -25
    resonance = first("auto", evidence=dict(flags=["possible_resonance"], resonance_hz=1250))
    assert resonance["steps"][0]["params"]["bands"][0]["hz"] == 1250


def test_masking_only_targets_the_competitor_with_sufficient_overlap():
    evidence = dict(goal="kick_bass", band_hz=[35, 75], focus_dbfs=-19, competing_dbfs=-15, overlap_ms=90,
                    flags=["possible_masking"])
    for role, extra in [("kick", {}), ("bass", {"overlap_ms": 10}), ("bass", {"band_hz": [75, 35]}),
                        ("bass", {"competing_dbfs": -40}), ("bass", {"focus_dbfs": float("nan")})]:
        assert advisor.recommend(role=role, evidence={**evidence, **extra})["hold"] == "check_pair_in_context"
    result = advisor.advise(role="bass", evidence=dict(evidence, bars=[1.5, 2]))
    assert result["apply_bars"] == [1.5, 2] and "source_seconds" not in result
    static, dynamic = result["candidates"]
    band = static["steps"][0]["params"]
    assert 35 < band["hz"] < 75 and -2 < band["db"] < 0
    assert dynamic["steps"][0]["params"]["bands"][0]["target_db"] == band["db"]


@pytest.mark.parametrize("kwargs", [
    {"goal": "anything"}, {"role": []}, {"limit": 4}, {"bpm": float("nan")}, {"protected": "false"},
    {"evidence": [1]}, {"evidence": {"flags": ["low_correlation", {}]}},
])
def test_invalid_requests(kwargs):
    with pytest.raises(RocciaError):
        advisor.recommend(**kwargs)


def test_registered_tool():
    server = MCPServer(name="processor-tests")
    advisor.register(_Registrar(server))

    def call(**kwargs):
        return asyncio.run(server.call_tool("studio_processors", kwargs)).structured_content

    assert call()["hold"] == "no_clear_need"
    assert call(name="DeBess")["detail"]["available"]
    assert call(goal="dynamics", role="vocal", limit=1)["candidates"][0]["label"] == "ZL Compressor"
    assert not call(name="/private/path")["ok"]


@pytest.mark.parametrize("evidence", [
    {"monitor": {"incorporato": True}}, {"production": {"monitor_reference_db": 0}}, {"sidechain": [{"to": ["bass"]}]},
    {"correlation": -.8}, {"mono_vs_stereo_db": -6}, {"true_peak_db": float("nan")}, {"partial": True},
])
def test_hold_unsafe_inspection_fields_without_discovery(evidence, monkeypatch):
    monkeypatch.setattr(advisor, "available", lambda name: pytest.fail("No discovery for a held source"))
    assert advisor.recommend("dynamics", evidence=evidence)["hold"]


def test_advisor_pair_requires_distinct_ids_and_an_explicit_valid_passage():
    e = dict(goal="voice_backing", focus="lead", competing="pad", flags=["possible_masking"], band_hz=[1500, 2200],
             overlap_ms=500, spectral_overlap=.9, focus_dbfs=-18, competing_dbfs=-16, bars=[0, .25])
    result = advisor.recommend(evidence=e)
    assert result["track"] == "pad" and result["masking"] == e
    for extra in ({"bars": [1, 1]}, {"bars": None}, {"focus": "pad"}, {"competing": ""}, {"spectral_overlap": .1}):
        assert advisor.recommend(evidence={**e, **extra})["hold"] == "check_pair_in_context"
