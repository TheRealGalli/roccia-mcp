"""Run the actual browser layout through the read-only MCP tool."""
import asyncio
import json
import shutil
import subprocess

import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.server import build_server
from roccia_music.studio import folder
from roccia_music.studio.multiverse import studio_rows

node = shutil.which("node")
pytestmark = pytest.mark.skipif(not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
                                reason="Studio layout requires Node 22+")


@pytest.fixture()
def song(tmp_path):
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Prova", 136)
    arr["sounds"] = {"thud": {"file": "thud.wav"}}
    arr["tracks"] = [
        {"id": "low", "sound": "thud", "bus": "bass", "parts": []},
        {"id": "voce", "stem": "v2.wav", "bus": "voce", "parts": []},
        {"id": "kick", "sound": "thud", "bus": "drums", "parts": []},
    ]
    arr["meta"] = {"voice_takes": {"voce": [{"stem": "v1.wav"}, {"stem": "v2.wav"}]}}
    folder.write_new_version(tmp_path, arr)
    return tmp_path


def test_visible_ids_and_takes(song):
    before = (song / "arrangements/v1.json").read_bytes()
    args = {"project_dir": str(song), "version": "v1"}
    result = asyncio.run(build_server().call_tool("studio_rows", args)).structured_content
    assert result["ok"] and result["total"] == 3
    assert [r["tracks"][0]["id"] for r in result["rows"]] == ["kick", "low", "voce"]
    one = studio_rows(**args, number=3)
    assert one["rows"] == result["rows"][2:]
    assert one["rows"][0]["tracks"][0]["take"] == 2
    assert (song / "arrangements/v1.json").read_bytes() == before


def test_snapshot_revision_and_bounds(song):
    draft = song / "arrangements/live.json"
    arr = json.loads((song / "arrangements/v1.json").read_text())
    arr["meta"]["roccia_live"] = {"revision": 17}
    draft.write_text(json.dumps(arr))
    assert studio_rows(str(song), "live", 1)["revision"] == 17
    for bad in (0, -1, 4, True):
        with pytest.raises(RocciaError):
            studio_rows(str(song), "v1", bad)
    with pytest.raises(RocciaError):
        studio_rows(str(song), "../project")
    arr["tracks"] = []
    draft.write_text(json.dumps(arr))
    assert studio_rows(str(song), "live")["rows"] == []
