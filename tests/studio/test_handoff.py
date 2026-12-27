"""Integration boundaries for Forma, the native master and protected edits."""
import json
from copy import deepcopy

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.engine.arrangement import load
from roccia_music.engine.mixer import Mixer
from roccia_music.engine.protections import assert_locks
from roccia_music.engine.render import render
from roccia_music.engine.track_cache import TrackCache
from roccia_music.studio import folder, inspection, live
from roccia_music.studio.multiverse import _hash


@pytest.fixture
def score(tmp_path):
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Signal", 120)
    arr.update(bars=1, sections={"one": [0, 1]}, end={"bar": 1, "tail_s": .3})
    signal = np.sin(np.arange(48000)*2*np.pi*440/48000)*.3
    sf.write(tmp_path / "signal.wav", signal, 48000)
    sat = {"effect": "saturate", "params": {"drive": 5}}
    arr["sounds"] = {"x": {"file": "signal.wav"}}
    arr["tracks"] = [
        dict(id="one", bus="music", sound="x", parts=[{"hits": [[0, 0, 1, 60]]}],
             eq=[[440, 6, 1]], inserts=[sat, {"effect": "gain", "params": {"db": -1}}]),
        dict(id="two", bus="voce", stem="signal.wav", parts=[{"from": 0, "to": 1}], mute=True),
    ]
    arr["meta"] = dict(roccia_forme={"one": {"ref": "signal.wav", "strokes": [{"tool": "light"}]}},
                       roccia_sculpt={"one": [deepcopy(sat)]},
                       roccia_rack={"one": {"order": "post_eq", "locked": ["saturate"]}},
                       voice_takes={"two": [{"stem": "previous.wav"}, {"stem": "signal.wav"}]},
                       roccia_locks={"one": ["source", "notes", "timing"]}, auto_master={"active": True})
    folder.write_new_version(tmp_path, arr)
    return json.loads((tmp_path / "arrangements/v1.json").read_text())


def test_handoff_and_render(tmp_path, score):
    data = inspection.inspect_version(tmp_path, "v1")
    assert data["errors"] == []
    assert data["baked_tracks"] == ["one"] and data["auto_incorporated"]
    assert data["check_native"] == [["one", 2, "gain"]]
    assert data["tracks"][1]["active_take"] == 2
    assert "gain" in data["local"]["insert_effects"]
    with pytest.raises(RocciaError):
        inspection.inspect_version(tmp_path, "live")
    report = render(tmp_path / "arrangements/v1.json", str(tmp_path / "out"), measure=False, mp3=False)
    assert report["arrangement_fingerprint"] == data["fingerprint"] == _hash(score)
    assert report["studio_handoff"]["tracks"] == data["tracks"]
    candidate = deepcopy(score)
    candidate["tracks"][0]["gain_db"] = -3
    folder.write_new_version(tmp_path, candidate)
    result = inspection.compare(tmp_path, "v1", "v2")
    assert result["track_changes"] == {"one": ["gain_db"]}
    assert result["unchanged_rows"] == 1
    assert score == json.loads((tmp_path / "arrangements/v1.json").read_text())


def test_forma_order_is_part_of_cache_key(tmp_path, score):
    cache = TrackCache()

    def process():
        m = Mixer(load(score, str(tmp_path)), cache=cache)
        m.add_track(m.arr["tracks"][0])
        return m.buses["music"], m.stats

    first, _ = process()
    again, state = process()
    np.testing.assert_array_equal(first, again)
    assert state["reused"] == ["one"]
    del score["meta"]["roccia_rack"]
    legacy, state = process()
    assert state["rendered"] == ["one"]
    assert np.max(np.abs(legacy-first)) > .01


def test_locked_edits_and_stage_identity(score):
    for patch, tracks in [({"sounds": {"x": {"file": "alt.wav"}}}, []),
                          ({"meta": {"roccia_locks": {"one": []}}}, []),
                          ({"bpm": 99}, [{"id": "one", "parts": [{"hits": [[0, 1, 1, 60]]}]}]),
                          ({}, [{"id": "one", "inserts": []}])]:
        after = deepcopy(score)
        live._edit(after, patch, tracks, [], {})
        with pytest.raises(RocciaError, match="locked"):
            assert_locks(score, after)
    after = deepcopy(score)
    after["tracks"][0]["inserts"].append({"effect": "gain", "params": {"db": -2}})
    assert_locks(score, after)


def test_master_review_preserves_space_and_choice(tmp_path, score):
    score["meta"]["voice_space"] = {"moves": [{"id": "one", "range": [0, 1]}]}
    score["meta"]["roccia_master_profile"] = {"id": "naturale", "base": "v1"}
    folder.write_new_version(tmp_path, score)
    review = inspection.inspect_version(tmp_path, "v2")
    assert review["master_profile"]["id"] == "naturale"
    assert review["voice_space"] == score["meta"]["voice_space"]
    assert any("ducking" in item for item in review["review"])
    assert any("profile" in item for item in review["review"])
    for tool in ("studio_processors", "studio_audition", "studio_masters"):
        assert tool in review["local"]["tools"] and tool in review["instructions"]
