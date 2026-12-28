"""A miniature project, fake library, real DAW planner, and no contact with the user's studio."""
import json
import shutil
import subprocess

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement
from roccia_music.studio import folder, library
from roccia_music.studio.multiverse import constellation, montage, studio_rows
from roccia_music.studio.revisions import project_finalize

node = shutil.which("node")
pytestmark = pytest.mark.skipif(not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
                                reason="Studio's JavaScript planner requires Node 22+")


@pytest.fixture()
def song(tmp_path, monkeypatch):
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Original", 96)
    arr["tracks"] = [
        {"id": "kick", "sound": "kick", "bus": "drums", "choke": True,
         "parts": [{"hits": [[0, 0, 1, 32], [1, 7.999, .8, 31], [1, 8, .7, 30], [2, 0, .9, 29]]}]},
        {"id": "snare", "sound": "snare", "bus": "drums", "parts": [{"from": 0, "to": 4, "pattern16": "x...x...x...x..."}]},
        {"id": "voce", "stem": "voce.wav", "bus": "voce", "parts": [{"from": 1.25, "to": 3, "offset_s": .04}]},
    ]
    arr["sounds"] = {k: {"file": k+".wav", "role": k} for k in ("kick", "snare")}
    arr["sidechain"] = [{"from": ["kick"], "to": ["drums"], "db": -3, "release_ms": 100}]
    for name in ("kick", "snare", "voce", "kick-hard", "snare-hard"):
        sf.write(tmp_path / (name+".wav"), np.sin(np.arange(4800) * .04) * .3, 48000)
    rows = [{"ref": name+"-hard.wav", "category": "drums", "kind": "oneshot", "role": name,
             "description": "hard "+name, "duration_s": .1, "music_use": "free"} for name in ("kick", "snare")]
    monkeypatch.setattr(library, "sound_map", lambda *args, **kwargs: {"punti": rows})
    folder.write_new_version(tmp_path, arr)
    return tmp_path


def read(song, name):
    return json.loads((song / "arrangements" / (name+".json")).read_text())


def test_pedal_and_bend_survive_inspection_preview_and_replacement(song, monkeypatch):
    import mido

    arr = read(song, "v1")
    arr["tracks"].append(dict(id="keys", stem="lead_h1.wav", bus="music", parts=[{"from": 0, "to": 1}]))
    sf.write(song / "lead_h1.wav", np.zeros(120000), 48000)
    sf.write(song / "keys.wav", np.full(48000, .2), 48000)
    items = [dict(ref="keys.wav", category="keys", kind="oneshot", role="pad", root_midi=60,
                  music_use="free", duration_s=1, licence="CC0")]
    monkeypatch.setattr(library, "sound_map", lambda *args, **kwargs: {"punti": items})
    folder.write_new_version(song, arr)
    midi = mido.MidiFile(type=0, ticks_per_beat=120)
    lane = midi.add_track("Lead")
    lane.append(mido.Message("control_change", control=64, value=64))
    lane.append(mido.Message("pitchwheel", pitch=2048))
    lane.append(mido.Message("note_on", note=60, velocity=90, time=15))
    lane.append(mido.Message("note_off", note=60, time=30))
    lane.append(mido.Message("control_change", control=64, value=63, time=90))
    score = song / "compose/notes.mid"
    score.parent.mkdir(exist_ok=True)
    midi.save(score)
    before = score.read_bytes()
    overview = studio_rows(song, "v2")
    number = next(row["number"] for row in overview["rows"] if row["tracks"][0]["id"] == "keys")
    visible = studio_rows(song, "v2", number=number, bars=[0, 1])
    assert visible["notes"]["keys"]["score_notes"] == [[0, .5, .7087, 60.5, 4]]
    assert "stem_notes" not in visible["notes"]["keys"]
    assert "score_notes" not in studio_rows(song, "v2", bars=[.125, 1])["notes"]["keys"]
    opts = dict(mode="single", seed="keys.wav", tracks=["keys"], title="Control")
    preview = constellation(song, "v2", **opts)
    assert not preview["saved"] and folder.version_names(song) == ["v1", "v2"]
    saved = constellation(song, "v2", **opts, save=True)
    assert saved["changes"] == preview["changes"]
    row = next(t for t in read(song, saved["version"])["tracks"] if t["id"] == "keys")
    assert row["parts"][0]["hits"][0] == pytest.approx([0, .5, 90/127, 60.5, 4])
    assert score.read_bytes() == before and read(song, "v2")["tracks"][-1]["stem"] == "lead_h1.wav"


def test_studio_reads_its_own_two_channel_detuning_and_rejects_an_ambiguous_part(song):
    import mido

    from roccia_music.export.midi import arrangement_to_midi

    arr = read(song, "v1")
    arr["sounds"]["keys"] = dict(file="keys.wav", root_midi=60, role="pad")
    arr["tracks"] = [dict(id="keys", sound="keys", bus="music",
                          parts=[{"hits": [[0, 0, 1, 60.25, 2], [0, 0, 1, 59.75, 4]]}])]
    score = song / "compose/notes.mid"
    score.parent.mkdir(exist_ok=True)
    arrangement_to_midi(arr, str(score), str(song))
    arr["tracks"] = [dict(id="line", stem="keys.wav", bus="music", parts=[{"from": 0, "to": 1}])]
    folder.write_new_version(song, arr)
    part = studio_rows(song, "v2", notes=True)["notes"]["line"]
    assert sorted(part["score_notes"]) == [[0, 0, 1, 59.75, 4], [0, 0, 1, 60.25, 2]]
    midi = mido.MidiFile(score)
    midi.tracks.append(midi.tracks[-1].copy())
    midi.save(score)
    assert "score_notes" not in studio_rows(song, "v2", notes=True)["notes"]["line"]

    # Optional score data must not flood a read-only MCP reply, even for
    # the very first row. A narrower request keeps its original positions.
    midi = mido.MidiFile(type=0, ticks_per_beat=480)
    lane = midi.add_track("keys")
    for _ in range(1200):
        lane.append(mido.Message("note_on", note=60, velocity=70))
        lane.append(mido.Message("note_off", note=60, time=1))
    midi.save(score)
    full = studio_rows(song, "v2", notes=True)
    assert full["left_out"] == {"line": 1200} and not full["notes"]
    excerpt = studio_rows(song, "v2", bars=[.125, .25])
    assert len(excerpt["notes"]["line"]["score_notes"]) == 240
    assert excerpt["notes"]["line"]["score_notes"][0][1] == 2


def test_single_fractional_range_preserves_microtiming_and_voice(song):
    old = read(song, "v1")
    result = constellation(song, "v1", query="kick", tracks=["kick"])
    assert [s["ref"] for s in result["sounds"]] == ["kick-hard.wav"]
    opts = dict(mode="single", seed="kick-hard.wav", tracks=["kick"], ranges=[[1.5, 2]], title="Trial")
    preview = constellation(song, "v1", **opts)
    assert not preview["saved"] and folder.version_names(song) == ["v1"]
    saved = constellation(song, "v1", **opts, save=True)
    assert saved["changes"] == preview["changes"]
    new = read(song, saved["version"])
    assert read(song, "v1") == old
    assert "studio" not in new["meta"]
    assert new["tracks"][-1] == old["tracks"][-1]
    assert new["sidechain"][0]["from"] == ["kick", "kick-2"]
    assert new["tracks"][1]["parts"][0]["hits"][0][:4] == [1, 8, .7, 30]
    assert new["tracks"][0]["parts"][0]["hits"][1][4] == pytest.approx(.001)
    assert new["tracks"][2] == old["tracks"][1]


def test_saved_cast_can_be_recalled_without_library_search(song, monkeypatch):
    cast = constellation(song, "v1", "ensemble", seed="kick-hard.wav", variation=7, title="Hard", save=True)
    assert {c["id"] for c in cast["changes"]} == {"kick", "snare"}
    monkeypatch.setattr(library, "sound_map", lambda *a, **k: pytest.fail("No recasting during montage"))
    regions = [{"version": cast["version"], "from": 0, "to": 1},
               {"version": cast["version"], "from": 2, "to": 3, "tracks": ["snare"]}]
    result = montage(song, "v1", regions, "Outro", save=True)
    assert result["version"] == "v3"
    new = read(song, "v3")
    assert len(new["tracks"]) == 5
    assert sum(len(arrangement.track_events(new, t)) for t in new["tracks"] if t["bus"] == "drums") == 20
    assert new["tracks"][-1] == read(song, "v1")["tracks"][-1]
    assert "v2" in project_finalize(str(song), "v3", "v1")["keep"]
    with pytest.raises(RocciaError, match="Overlapping"):
        montage(song, "v1", regions*2)
    with pytest.raises(RocciaError, match="this exact"):
        montage(song, "v3", regions)
    with pytest.raises(RocciaError, match="save=true"):
        montage(song, "v1", regions, render=True)
    assert folder.version_names(song) == ["v1", "v2", "v3"]


def test_reject_protected_incompatible_and_empty(song):
    for track in ("voce", "absent", "snare"):
        with pytest.raises(RocciaError):
            constellation(song, "v1", "single", tracks=[track], seed="kick-hard.wav", save=True, title="Bad")
    with pytest.raises(RocciaError, match="No attacks"):
        constellation(song, "v1", "single", tracks=["kick"], seed="kick-hard.wav", ranges=[[5, 6]])
    assert folder.version_names(song) == ["v1"]


def test_variations_branch_only_the_selected_preview(song, monkeypatch):
    from roccia_music.studio.variation_tools import variations

    sf.write(song / "kick-soft.wav", np.ones(512) * .1, 48000)
    rows = library.sound_map()["punti"]
    rows.append({**rows[0], "ref": "kick-soft.wav", "description": "soft kick"})
    params = dict(tracks=["kick"], ranges=[[1.5, 2]])
    result = variations(song, "v1", **params)
    assert not result["saved"] and folder.version_names(song) == ["v1"]
    options = result["proposals"]
    assert {o["changes"][0]["ref"] for o in options} == {"kick-hard.wav", "kick-soft.wav"}
    assert all(o["changes"][0]["previous"] == "kick.wav" for o in options)
    assert [o["seed"] for o in variations(song, "v1", **params, query="soft")["proposals"]] == ["kick-soft.wav"]
    save = dict(**params, preview_id=options[1]["preview_id"], title="Chosen", save=True)
    saved = variations(song, "v1", **save)
    assert saved["saved"] and saved["version"] == "v2" and saved["changes"] == options[1]["changes"]
    assert read(song, "v2")["tracks"][1]["parts"][0]["hits"][0][:4] == [1, 8, .7, 30]
    changed = read(song, "v1")
    changed["bpm"] = 100
    (song / "arrangements" / "v1.json").write_text(json.dumps(changed))
    with pytest.raises(RocciaError, match="Stale"):
        variations(song, "v1", **save)
    with pytest.raises(RocciaError, match="Overlapping"):
        variations(song, "v1", ranges=[[1, 3], [2, 4]])
    with pytest.raises(RocciaError, match="preview_id"):
        variations(song, "v1", save=True, title="Bad")
    assert folder.version_names(song) == ["v1", "v2"]


def test_variations_protect_source_gain_and_timing(song):
    from roccia_music.studio.variation_tools import variations

    arr = read(song, "v1")
    locks = {"kick": ["source"], "snare": ["gain", "timing"]}
    arr.setdefault("meta", {})["roccia_locks"] = locks
    arr["sounds"]["snare"]["gain_db"] = 5
    folder.write_new_version(song, arr)
    assert not variations(song, "v2", ranges=[[0, 1]])["proposals"]
    with pytest.raises(RocciaError, match="protected"):
        variations(song, "v2", tracks=["kick"])
    with pytest.raises(RocciaError, match="protected"):
        constellation(song, "v2", mode="single", seed="kick-hard.wav", tracks=["kick"])
    with pytest.raises(RocciaError, match="Gain protected"):
        constellation(song, "v2", mode="single", seed="snare-hard.wav", tracks=["snare"], trims_db={"snare": 2})
    with pytest.raises(RocciaError, match="Score protected"):
        constellation(song, "v2", mode="single", seed="snare-hard.wav", tracks=["snare"], ranges=[[0, 1]])
    preview = variations(song, "v2")
    assert preview["locks"] == locks
    chosen, = preview["proposals"]
    assert [c["id"] for c in chosen["changes"]] == ["snare"]
    version = variations(song, "v2", save=True, preview_id=chosen["preview_id"], title="Drums")["version"]
    saved = read(song, version)
    assert saved["sounds"]["snare"]["gain_db"] == 5
    assert saved["tracks"] == arr["tracks"]
    assert saved["sounds"]["kick"] == arr["sounds"]["kick"]
    assert saved["meta"]["roccia_locks"] == locks
    with pytest.raises(RocciaError, match="Score protected"):
        montage(song, "v2", [dict(version=version, **{"from": 0, "to": 1})])
    full = montage(song, "v2", [dict(version=version, **{"from": 0, "to": arr["bars"]})], title="Full", save=True)
    assert read(song, full["version"])["tracks"][1]["parts"] == arr["tracks"][1]["parts"]


def test_variations_searches_beyond_first_shortlist_without_private_samples(song):
    from roccia_music.studio.variation_tools import variations

    rows = library.sound_map()["punti"]
    rows[:0] = [{**rows[0], "ref": f"other-{i}.wav", "description": "standard"} for i in range(90)]
    rows.insert(0, {**rows[0], "ref": "private.wav", "upload": True, "description": "hard kick"})
    result = variations(song, "v1", tracks=["kick"], query="hard")
    assert [o["seed"] for o in result["proposals"]] == ["kick-hard.wav"]
