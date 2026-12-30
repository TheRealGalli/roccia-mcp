"""Offline phrase comparison using only the bundled CC0 library and scratch scores."""
import asyncio
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.measure.loudness import integrated_lufs, true_peak_db
from roccia_music.server import build_server
from roccia_music.studio import casting, folder, library
from roccia_music.studio.passage import probe
from roccia_music.studio.variation_tools import variations

node = shutil.which("node")
pytestmark = pytest.mark.skipif(
    not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
    reason="Studio planner requires Node.js 22+",
)


@pytest.fixture()
def kit(tmp_path, monkeypatch):
    for which in ("HOME", "PACKS", "CACHE", "LOCK"):
        monkeypatch.setenv("ROCCIA_MUSIC_" + which, str(tmp_path / which))
    root = tmp_path / "kit"
    root.mkdir()
    (root / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Test", 120)
    arr.update(bars=8, sounds={}, tracks=[])
    for role, step in [("kick", 0), ("snare", 4)]:
        row = library.sound_map(None, role, None, 100)["punti"][0]
        assert row["ref"].startswith("starter:")
        arr["sounds"][role] = dict(file=row["ref"], role=role)
        arr["tracks"].append(dict(id=role, sound=role, bus="drums", parts=[dict(hits=[[0, step, 1]])]))
    folder.write_new_version(root, arr)
    return root


def test_mcp_starter_casts_share_a_window_and_keep_preview_ids(kit):
    server = build_server()

    def call(tool, **kw):
        response = asyncio.run(server.call_tool(tool, kw)).structured_content
        assert response["ok"], response
        return response

    source = (kit / "arrangements/v1.json").read_bytes()
    options = dict(project_dir=str(kit), base="v1", tracks=["kick"], count=3, mode="compatibili")
    search = call("studio_constellation", project_dir=str(kit), base="v1", mode="search", tracks=["kick"])
    assert len(search["sounds"]) >= 2
    plan = call("studio_variations", **options)
    assert "audition" not in plan
    result = call("studio_variations", **options, audition_bars=[0, 1])
    assert result["proposals"] == plan["proposals"]
    data = result["audition"]
    assert data["status"] == "ready" and data["unit"] == "lufs"
    clips = data["clips"]
    assert 3 <= len(clips) <= 4 and clips[0]["preview_id"] is None
    assert [c["preview_id"] for c in clips[1:]] == [p["preview_id"] for p in plan["proposals"]]
    assert clips[0]["before"] == probe(kit, "v1", [0, 1], post_bus=True)["with_all"]
    first = None
    for clip in clips:
        path = Path(clip["wav"])
        assert path.is_relative_to(kit.parent / "CACHE") and sf.info(path).subtype == "PCM_24"
        audio, rate = sf.read(path)
        assert rate == SR and audio.shape == (2*SR, 2)
        assert integrated_lufs(audio.T) == pytest.approx(data["target"], abs=.06)
        assert true_peak_db(audio.T) < -.99 and clip["trim_db"] <= 0
        if first is None:
            first = audio
            assert "comparison" not in clip
        else:
            assert not np.array_equal(audio, first)
            change = clip["comparison"]
            assert 0 <= change["listen_bar"] < 1 and change["status"] in ("changed", "low_residual")
            assert "crest_delta_db" in change and "mono_delta_db" in change
    assert folder.version_names(kit) == ["v1"] and not list(kit.glob("renders/*"))
    with pytest.raises(RocciaError, match="previews only"):
        variations(**options, audition_bars=[0, 1], save=True, preview_id=clips[1]["preview_id"], title="Chosen")
    saved = call("studio_variations", **options, save=True, preview_id=clips[1]["preview_id"], title="Chosen")
    assert saved["changes"] == plan["proposals"][0]["changes"]
    assert (kit / "arrangements/v1.json").read_bytes() == source
    assert folder.version_names(kit) == ["v1", "v2"]


def test_exact_search_to_inspection_audition_and_save(kit):
    server = build_server()

    def call(tool, **kw):
        result = asyncio.run(server.call_tool(tool, kw)).structured_content
        assert result["ok"], result
        return result

    hits = call("sounds_search", role="kick", licence="open", inspect=True, compact=True, limit=6)["results"]
    assert len(hits) >= 2 and all(r["quality"]["coverage"] == "full" and "path" not in r for r in hits)
    original = json.loads((kit / "arrangements/v1.json").read_text())["sounds"]["kick"]["file"]
    ref = next(r["ref"] for r in hits if r["ref"] != original)
    measured = call("sound_analyze", ref_or_path=ref, quality=True, clap=False, gate_ms=80)
    assert "flags" in measured["quality"] and "articulation" in measured
    args = dict(project_dir=str(kit), base="v1", tracks=["kick"], candidate_refs=[ref])
    out = call("studio_variations", **args, compact=True, audition_bars=[0, 1])
    proposal, = out["proposals"]
    assert proposal["changes"][0]["ref"] == ref
    clip = out["audition"]["clips"][1]
    assert clip["preview_id"] == proposal["preview_id"] and "comparison" in clip
    saved = call("studio_variations", **args, save=True, title="Selected", preview_id=proposal["preview_id"])
    assert saved["changes"] == proposal["changes"] and saved["version"] == "v2"


def test_invalid_or_empty_windows_never_publish_audio(kit):
    for bars in ([1], [-1, 0], [1, 1], [0, .1], [0, 4.1], [0, 9]):
        with pytest.raises(RocciaError):
            variations(kit, "v1", audition_bars=bars)
    with pytest.raises(RocciaError, match="Silent"):
        variations(kit, "v1", tracks=["kick"], mode="compatibili", audition_bars=[6, 7])
    assert not list((kit.parent / "CACHE").rglob("*.wav"))


def test_comparison_is_stereo_and_tracks_fold_down_without_inventing_a_tonal_change():
    tone = np.sin(2*np.pi*640*np.arange(SR)/SR)
    a, b = np.stack((tone, tone)), np.stack((tone, -tone))
    left, right = casting._profile(a), casting._profile(b)
    ab = casting._comparison(b-a, 3.01, left, right, 0, 2)
    ba = casting._comparison(a-b, 3.01, right, left, 0, 2)
    assert ab["mono_null"] == "proposal" and ba["mono_null"] == "base"
    assert ab["crest_delta_db"] == 0 and "band_hz" not in ab
    assert "mono_delta_db" not in ab
    assert casting._comparison(a-a, -120, left, left, 0, 2) == {"status": "unchanged"}


def test_comparison_uses_absolute_bars_and_monitors_changes_in_the_matched_mix():
    t = np.arange(SR)/SR
    low, body = np.sin(2*np.pi*60*t), np.sin(2*np.pi*640*t)
    a = np.tile(.1*low + .2*body, (2, 1))
    b = np.tile(.2*low + .2*body, (2, 1))
    original, trial = casting._profile(a), casting._profile(b)
    ab = casting._comparison(b-a, -7, original, trial, 8*SR, 2)
    assert ab["band_hz"] == [45, 70] and ab["band_delta_db"] == pytest.approx(6.02, abs=.05)
    assert ab["mono_delta_db"] == 0 and ab["crest_delta_db"] > 0
    ba = casting._comparison(a-b, -9, trial, original, 8*SR, 2)
    assert ba["band_delta_db"] == -ab["band_delta_db"]
    b = a.copy()
    b[:, -SR//20:] += .001
    result = casting._comparison(b-a, -57, original, casting._profile(b), 8*SR, 2)
    assert result["status"] == "low_residual" and result["listen_bar"] == 4.475
    json.dumps(result, allow_nan=False)


def test_expired_comparison_never_publishes(kit, monkeypatch):
    source = kit / "arrangements/v1.json"
    real_mix = casting._mix_phrase

    def change(*args):
        data = json.loads(source.read_text())
        data["title"] = "Changed"
        source.write_text(json.dumps(data))
        return real_mix(*args)

    monkeypatch.setattr(casting, "_mix_phrase", change)
    with pytest.raises(RocciaError, match="changed during"):
        variations(kit, "v1", tracks=["kick"], count=1, mode="simili", audition_bars=[0, 1])
    assert not list((kit.parent / "CACHE").rglob("*.wav"))


def test_cache_retention_and_staging(kit, monkeypatch):
    paths = [Path(casting._cache([np.zeros((2, SR))])[0]) for _ in range(4)]
    assert paths[-1].exists() and sum(p.exists() for p in paths) == 3

    def fail(*args):
        raise OSError("Unwritable")

    monkeypatch.setattr(casting, "save", fail)
    with pytest.raises(OSError):
        casting._cache([np.zeros((2, SR))])
    assert len(list((kit.parent / "CACHE/cast-previews").iterdir())) == 3


def test_seed_role_filters_the_seed_only_and_binds_the_preview(kit):
    server = build_server()

    def call(tool, **kw):
        args = dict(project_dir=str(kit), base="v1", **kw)
        return asyncio.run(server.call_tool(tool, args)).structured_content

    roles = call("studio_constellation", mode="search", tracks=["kick"], limit=1)["roles"]
    assert "kick" in roles
    opts = dict(mode="compatibili", tracks=["kick", "snare"], count=2)
    result = call("studio_variations", seed_role="Kick", **opts)
    assert result["ok"] and result["seed_role"] == "kick" and result["proposals"]
    for proposal in result["proposals"]:
        by_id = {change["id"]: change for change in proposal["changes"]}
        assert by_id["kick"]["ref"] == proposal["seed"] and by_id["kick"]["role"] == "kick"
        assert by_id["snare"]["role"] != "kick"
    trial = result["proposals"][0]
    stale = call("studio_variations", preview_id=trial["preview_id"], title="Trial", save=True, **opts)
    assert not stale["ok"] and folder.version_names(kit) == ["v1"]
    empty = call("studio_variations", seed_role="piano", **opts)
    assert empty["proposals"] == [] and "kick" in empty["library_roles"]
    one = call("studio_variations", seed_role="kick", tracks=["kick"])
    assert one["proposals"] and all(len(p["changes"]) == 1 for p in one["proposals"])


def test_dynamics_in_description_cannot_satisfy_instrument_filter(kit, monkeypatch):
    from roccia_music.studio import multiverse as mv
    rows = [dict(ref=f"{name}.wav", role=role, kind="oneshot", category="music", root_midi=60, duration_s=.2,
                 music_use="free", licence="CC0", description="piano", bands=[-10]*7)
            for name, role in [("keys", "piano"), ("soft", "choir"), ("felt", "piano")]]
    monkeypatch.setattr(library, "project_catalog", lambda root: rows)
    arr = folder.empty_arrangement("Test", 120)
    arr["sounds"] = {"lead": {"file": "keys.wav", "role": "piano", "root_midi": 60}}
    arr["tracks"] = [dict(id="lead", bus="music", sound="lead", parts=[dict(hits=[[0, 0, 1, 60]])])]
    opts = dict(mode="variations", affinity="simili", query="piano", limit=3, tracks=["lead"])
    unfiltered = mv._plan(kit, arr, **opts)
    assert {p["seed"] for p in unfiltered["plans"]} == {"felt.wav", "soft.wav"}
    filtered = mv._plan(kit, arr, seed_role="piano", **opts)
    assert [p["seed"] for p in filtered["plans"]] == ["felt.wav"]


def test_discovery_and_prompts_route_to_contextual_casting():
    from roccia_music.server import INSTRUCTIONS
    from roccia_music.studio.guide import STUDIO_INSTRUCTIONS
    from roccia_music.tool_briefs import CASTING_RULE
    server = build_server()
    tools = {t.name: t for t in asyncio.run(server.list_tools())}
    assert "audition_bars" in tools["studio_variations"].description
    assert "seed_role" in tools["studio_variations"].input_schema["properties"]
    assert CASTING_RULE in INSTRUCTIONS and CASTING_RULE in STUDIO_INSTRUCTIONS
    for name, args in [("sound_casting", {"role": "lead"}), ("make_track", {"idea": "demo"})]:
        text = asyncio.run(server.get_prompt(name, args)).messages[0].content.text
        assert CASTING_RULE in text
    manual = asyncio.run(server.call_tool("guide", {"topic": "sound-casting"})).structured_content
    assert "audition_bars" in manual["text"] and "seed_role" in manual["text"]
