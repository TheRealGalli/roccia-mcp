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
from roccia_music.studio.multiverse import constellation, montage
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
