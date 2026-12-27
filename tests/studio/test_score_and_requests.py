"""Everything a client without file access needs: read the written notes, read and answer the requests."""
import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.server import build_server
from roccia_music.studio import folder as F
from roccia_music.studio import multiverse, score
from roccia_music.studio.live import studio_live
from roccia_music.studio.multiverse import studio_rows
from roccia_music.studio.requests import studio_requests

KICK = F.STARTER_DRUMS[0][1]


@pytest.fixture
def song(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(tmp_path))
    F.create_layout(tmp_path)
    project = tmp_path / "progetti/luna"
    project.mkdir()
    (project / "project.json").write_text('{"title": "Luna"}')
    F.write_new_version(project, {
        "schema": "roccia.arrangement/1", "title": "Luna", "bpm": 92, "key": "A minor", "bars": 8, "sections": {"a": [0, 8]},
        "sounds": {"k": {"file": KICK, "role": "kick"}, "b": {"file": KICK, "root_midi": 36}},
        "tracks": [{"id": "kick", "sound": "k", "bus": "drums", "parts": [{"from": 0, "to": 4, "pattern16": "x...x...x...x..."}]},
                   {"id": "melodia", "sound": "b", "bus": "music", "parts": [{"hits": [[0, 0, .8, 57, 2], [2, 4.000000001, .7, 60, 2],
                                                                                      [6, 0, .9, 64, 4]]}]}]})
    return project


def test_notes_can_be_read_changed_and_sent_back(song, monkeypatch):
    monkeypatch.setattr(multiverse, "node_path", lambda: None)          # Claude Desktop without Node still sees the music
    result = studio_rows(str(song), "v1", notes=True)
    assert result["bpm"] == 92 and result["key"] == "A minor" and result["sections"] == {"a": [0, 8]} and "Node" in result["warning"]
    melody = result["notes"]["melodia"]
    assert melody["parts"][0]["hits"] == [[0, 0, .8, 57, 2], [2, 4, .7, 60, 2], [6, 0, .9, 64, 4]]
    assert result["notes"]["kick"]["parts"][0]["pattern16"] == "x...x...x...x..."
    melody["parts"][0]["hits"][1][3] = 62
    studio_live(str(song), base="v1", tracks=[{"id": "melodia", "parts": melody["parts"]}])
    live = studio_rows(str(song), "live", notes=True)
    assert live["revision"] == 1 and live["notes"]["melodia"]["parts"][0]["hits"][1] == [2, 4, .7, 62, 2]


def test_a_range_of_bars_warns_that_it_is_partial(song, monkeypatch):
    monkeypatch.setattr(multiverse, "node_path", lambda: None)
    part = studio_rows(str(song), "v1", bars=[4, 8])
    assert list(part["notes"]) == ["melodia"] and part["notes"]["melodia"]["parts"][0]["hits"] == [[6, 0, .9, 64, 4]]
    assert "do not send these parts back" in part["format"]
    for bad in ([4], [4, 4], [-1, 2], ["0", 4]):
        with pytest.raises(RocciaError, match="bars is"):
            studio_rows(str(song), "v1", bars=bad)


def test_long_songs_stay_readable(song):
    arr = json.loads((song / "arrangements/v1.json").read_text())
    hits = [[b, s, .8, 60, 1] for b in range(60) for s in range(16)]
    arr["tracks"] = [{"id": f"t{n}", "sound": "b", "bus": "music", "parts": [{"hits": hits}]} for n in range(5)]
    result = score.notes(song, arr)
    assert len(json.dumps(result)) < 2 * score.LIMIT and result["left_out"] == {t: 960 for t in result["left_out"]} != {}
    assert set(result["notes"]) | set(result["left_out"]) == {f"t{n}" for n in range(5)} and "number=" in result["next"]


def test_rendered_parts_show_the_notes_of_their_manifest(song):
    import numpy as np
    import soundfile as sf

    from roccia_music.core.manifest import write_manifest
    path = song / "parts/riff.wav"
    path.parent.mkdir()
    sf.write(path, np.zeros(48000), 48000)
    bar = 4 * 60 / 92
    write_manifest(str(path), "synth_render", notes=[[bar / 4, 61, bar / 8, .7]])
    arr = json.loads((song / "arrangements/v1.json").read_text())
    arr["tracks"] = [{"id": "riff", "bus": "music", "stem": "parts/riff.wav", "parts": [{"from": 0, "to": 2, "length_bars": 1}]}]
    row = score.notes(song, arr)["notes"]["riff"]
    assert row["stem_notes"] == [[0, 4, .7, 61, 2], [1, 4, .7, 61, 2]]


def test_requests_are_answered_without_losing_new_ones(song, monkeypatch):
    root = song.parent.parent
    first = F.add_request(root, "progetti/luna", "v1", "piu basso", {"tracce": ["kick"]})
    tool = build_server().roccia_functions["studio_requests"]
    assert tool()["open"] == [first]
    assert not tool("done", first["id"], "Fatto", "v1")["ok"]            # the change must be a newer version
    assert not tool("done", first["id"], "Fatto", "v7")["ok"]
    F.write_new_version(song, json.loads((song / "arrangements/v1.json").read_text()))
    with ThreadPoolExecutor(8) as pool:
        added = list(pool.map(lambda n: F.add_request(root, "progetti/luna", "v1", f"altro {n}", {}), range(12)))
        done = tool("done", first["id"], "Ho alzato il basso", "v2")
    assert done["ok"] and done["done"]["stato"] == "fatta" and done["done"]["versione_risposta"] == "v2"
    assert {r["id"] for r in tool()["open"]} == {r["id"] for r in added}
    assert not tool("done", first["id"], "Di nuovo")["ok"]
    F.update_request(root, added[0]["id"], "annullata")
    with pytest.raises(RocciaError, match="annullata"):                  # the user changed their mind meanwhile
        studio_requests("done", added[0]["id"], "Fatto")


def test_another_process_holding_the_file_is_respected(song):
    root = song.parent.parent
    with F.requests_lock(root), pytest.raises(RocciaError, match="Try again"):
        with F.file_lock(F.studio_dir(root) / ".loops-reply.lock", timeout_s=.1, busy="Try again"):
            pytest.fail("two writers")


def test_invalid_request_file_is_not_replaced_by_an_empty_queue(song):
    root = song.parent.parent
    path = root / ".studio/richieste.json"
    for broken in ('{"richieste":[{"testo":"my request"', '{"richieste":{}}', 'null'):
        path.write_text(broken)
        with pytest.raises(RocciaError, match="preserved"):
            F.add_request(root, "progetti/luna", "v1", "altro", {})
        assert path.read_text() == broken


def test_a_request_removed_before_writing_does_not_report_success(song, monkeypatch):
    first = F.add_request(song.parent.parent, "progetti/luna", "v1", "piu basso", {})
    monkeypatch.setattr(F, "update_request", lambda *args, **kw: None)
    with pytest.raises(RocciaError, match="no longer available"):
        studio_requests("done", first["id"], "Fatto")
