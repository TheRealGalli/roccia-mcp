"""Contextual instrument casts, from MCP schema to the shared Studio JS engine."""
import asyncio
import json
import shutil
import subprocess

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.server import MCPServer, _Registrar
from roccia_music.studio import folder, library
from roccia_music.studio.variation_tools import register, variations

node = shutil.which("node")
pytestmark = pytest.mark.skipif(
    not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
    reason="Studio's JavaScript planner requires Node 22+",
)


@pytest.fixture()
def kit(tmp_path, monkeypatch):
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Kit", 96)
    events = {"kick": [[0, 0, 1], [1, 8, 1], [2, 0, 1]], "snare": [[0, 0, 1]], "hat": [[1, 8, 1]]}
    arr["tracks"] = [{"id": role, "sound": role, "bus": "drums", "parts": [{"hits": hits}]} for role, hits in events.items()]
    arr["sounds"] = {role: {"file": role + ".wav", "role": role} for role in events}
    rows = []
    for name in [*events, "kick-dark", "kick-bright", "snare-new"]:
        bands = [0] + [-70] * 6
        if name in ("kick-bright", "hat"):
            bands.reverse()
        rows.append(dict(ref=name + ".wav", role=name.split("-")[0], category="drums", kind="oneshot",
                         music_use="free", duration_s=.1, bands=bands, licence="CC0"))
        sf.write(tmp_path / (name + ".wav"), np.full(4800, .25), 48000)
    monkeypatch.setattr(library, "sound_map", lambda *args, **kwargs: {"punti": rows})
    folder.write_new_version(tmp_path, arr)
    return tmp_path


def test_mcp_modes_and_classic_default(kit):
    server = MCPServer(name="variation-tests")
    register(_Registrar(server))

    def preview(**kwargs):
        args = dict(project_dir=str(kit), base="v1", tracks=["kick"], count=1, **kwargs)
        response = asyncio.run(server.call_tool("studio_variations", args)).structured_content
        assert response["ok"], response
        return response["proposals"][0]

    assert "mode" not in preview()
    for mode, ref in [("simili", "kick-dark.wav"), ("inaspettati", "kick-bright.wav")]:
        proposal = preview(mode=mode)
        assert proposal["mode"] == mode and proposal["seed"] == ref
        change, = proposal["changes"]
        assert change["reason"] and change["ref"] == ref and change["previous"] == "kick.wav"
        assert change["music_use"] == "free" and change["licence"] == "CC0"
    assert folder.version_names(kit) == ["v1"]


def test_compatibility_hears_other_rows_only_in_the_requested_ranges(kit):
    opts = dict(mode="compatibili", tracks=["kick"], count=1)
    # A bass-heavy snare coincides with the first hit. A bright hat accompanies the next.
    first, = variations(kit, "v1", ranges=[[0, 1]], **opts)["proposals"]
    assert first["seed"] == "kick-bright.wav"
    opts["ranges"] = [[1.5, 2], [2, 2.25]]
    second, = variations(kit, "v1", **opts)["proposals"]
    assert second["seed"] == "kick-dark.wav"
    saved = variations(kit, "v1", **opts, preview_id=second["preview_id"], title="Scuro", save=True)
    assert saved["changes"] == second["changes"]
    arr = json.loads((kit / "arrangements" / "v2.json").read_text())
    assert arr["meta"]["roccia_constellation"]["affinity"] == "compatibili"
    target = next(t for t in arr["tracks"] if t["id"] == saved["changes"][0]["target"])
    assert target["parts"][0]["hits"] == [[1, 8, 1], [2, 0, 1]]


def test_seed_filter_before_cutoff_and_reasons_for_the_ensemble(kit):
    rows = library.sound_map()["punti"]
    rows += [{**rows[0], "ref": f"dark-{i}.wav"} for i in range(90)]
    rows += [{**rows[0], "ref": "bright-private.wav", "upload": True},
             {**rows[0], "ref": "bright-unknown.wav", "music_use": "unknown"}]
    proposal, = variations(kit, "v1", mode="simili", tracks=["kick", "snare"], query="brillante")["proposals"]
    assert proposal["seed"] == "kick-bright.wav"
    assert {c["ref"] for c in proposal["changes"] if c["reason"]} == {"kick-bright.wav", "snare-new.wav"}
    empty = variations(kit, "v1", mode="inaspettati", query="private")
    assert not empty["proposals"] and empty["hint"]


def test_contextual_preview_expires_on_request_or_audio_change(kit):
    opts = dict(tracks=["kick"], query="dark", mode="simili", count=1)
    proposal, = variations(kit, "v1", **opts)["proposals"]
    opts.update(save=True, title="Selected", preview_id=proposal["preview_id"])
    for changed in [dict(mode="compatibili"), dict(query="scuro"), dict(count=2)]:
        with pytest.raises(RocciaError, match="Stale"):
            variations(kit, "v1", **(opts | changed))
    # A new sample at the same path can have identical measured gain.
    sf.write(kit / "kick-dark.wav", np.full(4800, -.25), 48000)
    with pytest.raises(RocciaError, match="Stale"):
        variations(kit, "v1", **opts)
    with pytest.raises(RocciaError, match="simili"):
        variations(kit, "v1", mode="invalid")
    assert folder.version_names(kit) == ["v1"]


def test_contextual_mode_respects_locks_and_omits_silent_or_private_sources(kit):
    arr = json.loads((kit / "arrangements" / "v1.json").read_text())
    arr.setdefault("meta", {})["roccia_locks"] = {"kick": ["source"], "snare": ["timing"]}
    arr["tracks"].append({"id": "voce", "sound": "kick", "bus": "voce", "parts": [{"hits": [[0, 0, 1]]}]})
    folder.write_new_version(kit, arr)
    result = variations(kit, "v2", ranges=[[0, 1]], mode="compatibili")
    assert result["rows"] == [] and result["proposals"] == [] and result["hint"]
    with pytest.raises(RocciaError, match="protected"):
        variations(kit, "v2", tracks=["kick"], mode="inaspettati")
    assert folder.version_names(kit) == ["v1", "v2"]
