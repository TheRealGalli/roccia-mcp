"""Read-only DJ cues from written evidence. No actual recordings or render required."""
import asyncio
import json

import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.server import build_server
from roccia_music.studio import folder, multiverse


@pytest.fixture()
def score():
    arr = folder.empty_arrangement("Prova", 120)
    arr.update(bars=24, end={"bar": 20, "tail_s": 9}, key="E",
               sections={"end": [12, 24], "intro": [0, 8], "break": [8, 12]})
    arr["meta"]["roccia_scene"] = {"break": {"title": "Respiro"}}
    arr["sounds"] = {"k": {"role": "kick", "file": "missing.wav"}, "b": {"role": "bass", "file": "low.wav"}}
    arr["tracks"] = [
        {"id": "pulse", "sound": "k", "bus": "drums", "parts": [
            {"from": 0, "to": 8, "pattern16": "x...x...x...x..."},
            {"from": 12, "to": 24, "pattern16": "x...x...x...x..."}]},
        {"id": "sub", "sound": "b", "bus": "bass", "parts": [{"hits": [[4, 1, .9], [8, 0, 0], [20, 0, 1]]}]},
        {"id": "line", "stem": "missing-take.wav", "bus": "voce", "parts": [{"from": 7.5, "to": 12}]},
    ]
    return arr


def save(tmp_path, arr):
    (tmp_path / "project.json").write_text("{}")
    folder.write_new_version(tmp_path, arr)
    return dict(project_dir=str(tmp_path), version="v1", cues=True)


def test_one_tool_compact_map_no_audio_or_node(tmp_path, score, monkeypatch):
    args = save(tmp_path, score)
    snap = lambda: {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    before = snap()
    monkeypatch.setattr(multiverse, "_bridge", lambda *a, **k: pytest.fail("No row or note expansion"))
    response = asyncio.run(build_server().call_tool("studio_rows", args)).structured_content
    assert response["ok"] and "notes" not in response and "rows" not in response
    m = response["cues"]
    assert m["bars"] == [0, 20] and m["bar_s"] == 2 and m["bpm"] == 120
    intro, gap, end = m["sections"]
    assert intro["bass_at"] == 4.0625 and intro["voice_at"] == 7.5
    assert gap["title"] == "Respiro" and gap["kick_count"] == 0 and gap["voice_at"] == 8
    assert "bass_at" not in gap and "bass_at" not in end and "voice_at" not in end
    assert end["bars"] == [12, 20] and end["at_s"] == 24
    first, last = m["windows"]
    assert first["bars"] == [0, 4] and last["bars"] == [12, 20] and last["seconds"] == [24, 40]
    assert snap() == before


def test_partial_selection_preserves_phrase_origin_and_live_revision(tmp_path, score):
    args = save(tmp_path, score)
    score["meta"]["roccia_live"] = {"revision": 18}
    (tmp_path / "arrangements/live.json").write_text(json.dumps(score))
    args.update(version="live", bars=[1.5, 16])
    result = multiverse.studio_rows(**args)
    assert result["revision"] == 18
    first = result["cues"]["sections"][0]
    assert first["bars"] == [1.5, 8] and first["at_s"] == 3
    assert [w["bars"] for w in result["cues"]["windows"]] == [[12, 16]]
    for extra in (dict(number=1), dict(notes=True), dict(bars=[0, 24]), dict(bars=[True, 4])):
        with pytest.raises(RocciaError):
            multiverse.studio_rows(**(args | extra))


def test_swing_missing_pulse_stops_and_muted_tracks_cannot_fake_a_window(tmp_path, score):
    score["tracks"][2]["mute"] = True
    t = score["tracks"][0]
    t["automation"] = [{"type": "volume", "points": [[0, -80], [3, -80], [4, 0]]}]
    t["parts"][0]["last"] = "x...x...x......."
    t["parts"].append({"align_end": True, "hits": [[7, 12, 1]]})
    score["tape_stops"] = [{"bar": 13, "step": 3, "steps": 1, "buses": ["drums"]}]
    result = multiverse.studio_rows(**save(tmp_path, score))["cues"]
    assert [w["bars"] for w in result["windows"]] == [[16, 20]]
    assert result["sections"][0]["kick_count"] < 20
    assert result["sections"][2]["stop"] and all("voice_at" not in s for s in result["sections"])


def test_stems_alone_never_claim_a_steady_pulse_or_an_audio_grid(tmp_path, score):
    del score["sections"]
    score["tracks"] = [{"id": "kick", "stem": "free-tempo.wav", "bus": "drums", "parts": [{"from": 0, "to": 20}]}]
    m = multiverse.studio_rows(**save(tmp_path, score))["cues"]
    assert m["basis"] == "score_4_4" and m["windows"] == [] and m["stems"] == ["kick"]
    assert m["sections"][0]["id"] is None and m["sections"][0]["kick_count"] == 0


def test_tolerance_is_in_seconds_and_keeps_real_microtiming(tmp_path, score):
    score["tracks"] = score["tracks"][:1]
    hits = [[bar, step + .16, 1] for bar in range(8) for step in (0, 4, 8, 12)]
    hits[-1][1] += .16  # 40 ms on the last quarter. Other kicks are 20 ms late.
    score["tracks"][0]["parts"] = [{"hits": hits}]
    m = multiverse.studio_rows(**save(tmp_path, score))["cues"]
    assert m["sections"][0]["kick_at"] == .01
    assert [w["bars"] for w in m["windows"]] == [[0, 4]]
    assert m["windows"][0]["max_offset_ms"] == 20


def test_earlier_kick_offsets_and_nested_markers(tmp_path, score):
    score["tracks"] = score["tracks"][:2]
    score["sections"] = {"whole": [0, 8], "turn": [2, 4]}
    hits = [[bar, step, 1] for bar in range(8) for step in (0, 4, 8, 12)]
    hits[16][:2] = [3, 15.92]  # 10 ms before the next downbeat
    score["tracks"][0]["parts"] = [{"hits": hits}]
    args = save(tmp_path, score)
    m = multiverse.studio_rows(**args)["cues"]
    one, = m["windows"]
    assert one["bars"] == [4, 8] and one["start_offset_ms"] == -10 and one["bass_after_s"] == .125
    # In a clipped selection the early attack isn't there, so entry isn't recommended.
    assert multiverse.studio_rows(**args, bars=[4, 8])["cues"]["windows"] == []


def test_reverse_voice_and_notes_use_the_end_of_the_section(tmp_path, score, monkeypatch):
    score["tracks"][2] = {"id": "fx", "sound": "b", "bus": "voce", "align_end": True, "parts": [
        {"hits": [[0, 0, 1], [4, 0, 1]]}, {"hits": [[0, 0, .8], [4, 0, .9]], "align_end": False},
        {"from": 4, "to": 5, "pattern16": "x..............."}]}
    args = save(tmp_path, score)
    result = multiverse.studio_rows(**args, bars=[0, 4])["cues"]
    assert not result["windows"] and result["possible_voice_until"] == 4
    monkeypatch.setattr(multiverse, "node_path", lambda: None)
    args["cues"] = False
    row = multiverse.studio_rows(**args, bars=[0, 4])["notes"]["fx"]
    assert row["align_end"] and row["parts"][0]["hits"] == [[4, 0, 1]]
    assert row["parts"][1]["hits"] == [[0, 0, .8]] and len(row["parts"]) == 3
    assert len(multiverse.studio_rows(**args, notes=True)["notes"]["fx"]["parts"][0]["hits"]) == 2
