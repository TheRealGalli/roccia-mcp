"""MCP publication, revision conflicts and file-system safety in disposable music projects."""
import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import mido
import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.engine.project import new_project, open_project
from roccia_music.server import build_server
from roccia_music.studio import folder
from roccia_music.studio.live import studio_live
from roccia_music.studio.revisions import project_finalize


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def loop():
    return {
        "bars": 4,
        "tracks": [{"id": "kick", "sound": "kick", "bus": "drums", "parts": [{"hits": [[0, 0, 1]]}]}],
        "sounds": {"kick": {"file": folder.STARTER_DRUMS[0][1]}},
        "sections": {"A": [0, 4]},
        "meta": {"roccia_scene": {"A": {"title": "Giro", "color": "#FF8800"}}},
    }


@pytest.fixture
def root(tmp_path):
    return Path(new_project("Luna", str(tmp_path), bpm=92)["project_dir"])


def test_mcp_creation_updates_and_commit(tmp_path):
    server = build_server()

    def call(tool, **kw):
        result = asyncio.run(server.call_tool(tool, kw)).structured_content
        assert result["ok"], result
        return result

    start = call("project_new", name="Luna", parent_dir=str(tmp_path), language="it", bpm=92)
    root = Path(start["project_dir"])
    draft = Path(start["live_path"])
    assert folder.scan_projects(tmp_path) == [root]
    assert folder.project_summary(tmp_path, root)["versioni"] == 0
    assert not draft.exists()

    def live(**kw):
        return call("studio_live", project_dir=str(root), **kw)

    assert live(action="status")["revision"] == 0
    assert live(patch={"bars": 4})["revision"] == 1
    assert read(draft)["tracks"] == []
    a = live(expected_revision=1, patch=loop(), message="Prima cassa")
    assert a["revision"] == 2 and a["changed"] == ["kick"]
    assert folder.version_names(root) == open_project(str(root))["arrangements"] == []
    assert open_project(str(root))["live"] == "arrangements/live.json"
    assert folder.project_info(tmp_path, root)["live"]["file"] == "arrangements/live.json"
    b = live(expected_revision=2, tracks=[{"id": "bass", "sound": "sub", "bus": "bass"}],
             patch={"sounds": {"sub": {"file": folder.STARTER_DRUMS[0][1], "root_midi": 36}}},
             hits={"bass": [[1, 0, 0.9, 36, 2]]}, message="Basso")
    assert b["revision"] == 3 and b["changed"] == ["bass"]
    assert read(draft)["meta"]["roccia_live"]["message"] == "Basso"
    c = live(expected_revision=3, tracks=[{"id": "bass", "gain_db": -4}], hits={"bass": [[2, 4.5, 0.65, 37, 3.5]]})
    assert live(action="status")["tracks"] == ["kick", "bass"]
    assert c["revision"] == 4 and c["summary"]["tracks"] == 2
    published = live(action="commit", expected_revision=4)
    assert published["version"] == "v1" and not draft.exists()
    assert folder.version_names(root) == ["v1"]
    arr = read(published["path"])
    assert set(arr["sounds"]) == {"kick", "sub"} and arr["bpm"] == 92
    assert arr["tracks"][1]["gain_db"] == -4
    assert "roccia_live" not in arr["meta"] and "studio" not in arr["meta"]
    assert [p["hits"][0][1] for p in arr["tracks"][1]["parts"]] == [0, 4.5]
    assert not list((root / "renders").iterdir())
    score = mido.MidiFile(published["score"])
    assert [t.name for t in score.tracks] == ["Luna", "kick", "bass"]
    assert [m.note for m in score.tracks[2] if m.type == "note_on"] == [36, 37]


def test_unicode_project_variant_revision_and_score(tmp_path):
    from roccia_music.core.midifile import read as read_score

    project = new_project("Moon 影", str(tmp_path), language="ja", bpm=92)
    root = Path(project["project_dir"])
    assert root.name == "moon"
    patch = loop()
    patch["meta"]["roccia_scene"]["A"]["title"] = "夜明け"
    for i, title in enumerate(("雨", "風", "風と波"), 1):
        draft = studio_live(str(root), base=f"v{i-1}" if i > 1 else None, new_variant=i == 2,
                            patch={**patch, "title": title}, message="調整中")
        assert read(draft["path"])["meta"]["roccia_live"]["message"] == "調整中"
        saved = studio_live(str(root), action="commit", expected_revision=draft["revision"])
        assert saved["version"] == f"v{i}"
        assert read(saved["path"])["meta"]["roccia_scene"]["A"]["title"] == "夜明け"
        assert [t["name"] for t in read_score(saved["score"])["info"]["tracks"]] == [title, "kick"]
    assert saved["variant"] == {"id": 2, "revision": 2, "title": "風"}
    assert read(root / "project.json")["title"] == "Moon 影"
    assert read(root / "arrangements/v3.json")["title"] == "風と波"


def test_source_branch_preserves_recordings_mix_and_manual_score(root):
    source = folder.empty_arrangement("Luna", 92)
    source["meta"].update(voice_edits={"take": 2}, roccia_monitor={"auto": True},
                          production={"changes": [], "print": {"version": "v1"}})
    source["tracks"][0].update(pan=-0.2, parts=[{"hits": [[1, 1, 1]]}])
    take = root / "parts" / "take.wav"
    take.write_bytes(b"untouched")
    voice = {"id": "lead", "bus": "voce", "stem": "parts/take.wav", "parts": [{"from": 1, "to": 4, "offset_s": 0.64}]}
    source["tracks"].append(voice)
    _, original = folder.write_new_version(root, source)
    folder.write_new_version(root, source)
    score = root / "compose" / "notes.mid"
    score.write_bytes(b"manual")
    before = original.read_bytes()
    with pytest.raises(RocciaError, match="base"):
        studio_live(str(root))
    result = studio_live(str(root), base="v1", tracks=[{"id": "kick", "gain_db": -5}], remove=["hat"])
    saved = studio_live(str(root), action="commit", expected_revision=result["revision"])
    assert saved["version"] == "v3"
    arr = read(saved["path"])
    assert arr["tracks"][-1] == voice and arr["tracks"][0]["pan"] == -0.2
    assert "hat" not in [t["id"] for t in arr["tracks"]]
    assert arr["meta"].pop("roccia_score") == {"file": "compose/notes-v3.mid", "stems": {"lead": "parts/take.wav"}}
    assert Path(saved["score"]).name == "notes-v3.mid"
    assert arr["meta"].pop("roccia_variant") == saved["variant"] == {"id": 1, "revision": 2, "title": "Luna"}
    assert arr["meta"] == {"production": {"changes": []}, "voice_edits": {"take": 2}, "roccia_monitor": {"auto": True}}
    assert original.read_bytes() == before and score.read_bytes() == b"manual" and take.read_bytes() == b"untouched"


def test_invalid_and_stale_changes_preserve_last_snapshot(root):
    path = Path(studio_live(str(root), patch=loop())["path"])
    snapshot = path.read_bytes()
    for change in ({"hits": {"kick": [[0, 0, "x"]]}}, {"hits": {"kick": [[0, 0, 1, 200]]}},
                   {"patch": {"bpm": float("nan")}}, {"patch": {"bars": 0}}, {"tracks": [{"id": "bass"}]},
                   {"remove": ["unknown"]}, {"patch": {"sounds": {"kick": {"file": "missing.wav"}}}}):
        with pytest.raises(RocciaError):
            studio_live(str(root), expected_revision=1, **change)
    for action in ("commit", "update", "discard"):
        with pytest.raises(RocciaError, match="current revision"):
            studio_live(str(root), action=action)
    assert path.read_bytes() == snapshot
    studio_live(str(root), action="discard", expected_revision=1)
    assert not path.exists()
    assert studio_live(str(root), patch=loop())["revision"] > 1
    with pytest.raises(RocciaError, match="current revision"):
        studio_live(str(root), action="discard", expected_revision=1)


def test_simultaneous_updates(root):
    studio_live(str(root), patch=loop())

    def update(step):
        try:
            return studio_live(str(root), expected_revision=1, hits={"kick": [[0, step, 0.5]]})["revision"]
        except RocciaError:
            return 0

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(update, [1, 2])) == [0, 2]
    assert len(read(root / "arrangements/live.json")["tracks"][0]["parts"]) == 2


def test_commit_after_the_user_saved_another_version(root):
    source = {"schema": "roccia.arrangement/1", "title": "Luna", "bpm": 92, **loop()}
    folder.write_new_version(root, source)
    studio_live(str(root), base="v1", patch={"title": "Bozza"})
    _, manual = folder.write_new_version(root, {**source, "title": "Mano"})
    kept = manual.read_bytes()
    done = studio_live(str(root), action="commit", expected_revision=1)
    assert done["version"] == "v3" and not done["active"] and manual.read_bytes() == kept
    assert read(done["path"])["title"] == "Bozza"
    assert any("v3 continues v1" in w for w in done["warnings"])


def test_binned_base_says_how_to_recover(root):
    _, path = folder.write_new_version(root, {"schema": "roccia.arrangement/1", "title": "Luna", "bpm": 92, **loop()})
    draft = Path(studio_live(str(root), base="v1", patch={"bpm": 93})["path"])
    kept = path.read_bytes()
    path.unlink()
    with pytest.raises(RocciaError, match="Draft preserved") as error:
        studio_live(str(root), action="commit", expected_revision=1)
    assert "restore v1" in error.value.hint and draft.exists()
    path.write_bytes(kept)
    assert studio_live(str(root), action="commit", expected_revision=1)["version"] == "v2"


@pytest.mark.parametrize("conflict", ["base", "render"])
def test_conflicting_manual_work_stays_intact(root, conflict):
    source = {"schema": "roccia.arrangement/1", "title": "Luna", "bpm": 92, **loop()}
    _, path = folder.write_new_version(root, source)
    draft = Path(studio_live(str(root), base="v1")["path"])
    if conflict == "base":
        path.write_text(json.dumps({**source, "title": "Manual"}))
    else:
        (root / "renders" / "v2").mkdir()
    before = {p: p.read_bytes() for p in draft.parent.glob("*.json")}
    with pytest.raises(RocciaError, match="preserved"):
        studio_live(str(root), action="commit", expected_revision=1)
    assert before == {p: p.read_bytes() for p in draft.parent.glob("*.json")}


def test_unowned_filename_and_symlink_not_overwritten(root):
    path = root / "arrangements/live.json"
    path.write_text('{"title":"old data"}')
    with pytest.raises(RocciaError):
        studio_live(str(root), patch=loop())
    assert read(path) == {"title": "old data"}
    path.unlink()
    path.symlink_to(root / "project.json")
    with pytest.raises(RocciaError):
        studio_live(str(root), patch=loop())
    assert read(root / "project.json")["title"] == "Luna"


def test_no_cleaning_versions_while_draft_uses_them(root):
    arr = folder.empty_arrangement("Luna", 92)
    for _ in range(3):
        folder.write_new_version(root, arr)
    plan = project_finalize(str(root), "v3", "v1")
    studio_live(str(root), base="v2")
    with pytest.raises(RocciaError):
        project_finalize(str(root), "v3", "v1", apply=True, preview_id=plan["preview_id"])
    assert (root / "arrangements/v2.json").exists()


def test_per_version_utf8_score_and_manual_copy(tmp_path, monkeypatch):
    import errno
    import os

    def links_unavailable(*args):
        raise OSError(errno.ENOTSUP, "No hardlinks")

    monkeypatch.setattr(os, "link", links_unavailable)
    root = Path(new_project("Luna 🌙", str(tmp_path), bpm=105)["project_dir"])
    studio_live(str(root), patch=loop())
    a = studio_live(str(root), action="commit", expected_revision=1)
    first = Path(a["score"])
    assert mido.MidiFile(first, charset="utf-8").tracks[0].name == "Luna 🌙"
    manual = root / "compose/notes.mid"
    assert first.read_bytes() == manual.read_bytes()
    manual.write_bytes(b"manual")
    b = studio_live(str(root), base="v1", hits={"kick": [[0, 3, 0.6]]})
    v2 = studio_live(str(root), action="commit", expected_revision=b["revision"])
    assert Path(v2["score"]).name == "notes-v2.mid"
    assert first.read_bytes() != Path(v2["score"]).read_bytes()
    assert manual.read_bytes() == b"manual"
    assert len(mido.MidiFile(first).tracks) == 2


def test_disputed_destination_never_overwrites_or_loses_draft(root):
    studio_live(str(root), patch=loop())
    score = root / "compose/notes-v1.mid"
    score.write_bytes(b"custom")
    with pytest.raises(RocciaError, match="already exists"):
        studio_live(str(root), action="commit", expected_revision=1)
    assert score.read_bytes() == b"custom"
    assert (root / "arrangements/live.json").is_file()
    assert not (root / "arrangements/v1.json").exists()


def test_melodic_manifest_loop_and_trim_visible_before_commit(root):
    import numpy as np
    import soundfile as sf

    from roccia_music.core.manifest import write_manifest

    stem = root / "parts/pulse.wav"
    sf.write(stem, np.zeros(48000), 48000)
    write_manifest(str(stem), "synth_render", notes=[[0.4, 61, 0.3, 0.7]])
    track = {"id": "pad", "bus": "music", "stem": "parts/pulse.wav",
             "parts": [{"from": 1, "to": 3, "length_bars": 1, "offset_s": 0.25}]}
    result = studio_live(str(root), tracks=[track], patch={"bpm": 120})
    assert "stem_notes" not in result
    events = read(result["path"])["meta"]["roccia_live"]["stem_notes"]["pad"]
    assert events[0] == pytest.approx([2.15, 61, 0.3, 0.7])
    assert events[1] == pytest.approx([4.15, 61, 0.3, 0.7])
    result = studio_live(str(root), expected_revision=result["revision"], tracks=[{"id": "pad", "mute": True}])
    assert read(result["path"])["meta"]["roccia_live"]["stem_notes"] == {}


def test_mcp_two_titled_alternatives_keep_one_song_and_one_base(tmp_path):
    server = build_server()

    def call(tool, **kw):
        result = asyncio.run(server.call_tool(tool, kw)).structured_content
        assert result["ok"], result
        return result

    song = call("project_new", name="Luna", parent_dir=str(tmp_path))
    root = Path(song["project_dir"])

    def live(**kw):
        return call("studio_live", project_dir=str(root), **kw)

    for number, (title, updates) in enumerate([
        ("Originale", loop()), ("Prima alternativa", {"bpm": 104}), ("Seconda alternativa", {"bars": 4}),
    ], start=1):
        status = live(action="status")
        assert not status["active"]
        draft = live(base="v1" if number > 1 else None, expected_revision=status["revision"], patch={**updates, "title": title})
        saved = live(action="commit", expected_revision=draft["revision"])
        assert saved["version"] == f"v{number}"
        assert Path(saved["path"]) == root / "arrangements" / f"v{number}.json"
        assert read(saved["path"])["title"] == title

    assert folder.scan_projects(tmp_path) == [root]
    assert read(root / "project.json")["title"] == "Luna"
    assert [read(root / "arrangements" / f"v{n}.json")["bpm"] for n in (1, 2, 3)] == [120, 104, 120]


def test_variant_identity_is_chosen_only_on_first_update(root):
    live = build_server().roccia_functions["studio_live"]
    first = live(str(root), patch={**loop(), "title": "Luna"})
    initial = live(str(root), action="commit", expected_revision=first["revision"])
    assert initial["variant"] == {"id": 1, "revision": 1, "title": "Luna"}
    take = live(str(root), base="v1", new_variant=True, patch={"title": "Club"})
    assert live(str(root), action="status")["new_variant"] is True
    assert not live(str(root), expected_revision=take["revision"], new_variant=True)["ok"]
    assert not live(str(root), expected_revision=take["revision"], action="commit", new_variant=True)["ok"]
    next_take = live(str(root), expected_revision=take["revision"], patch={"bpm": 111})
    saved = live(str(root), action="commit", expected_revision=next_take["revision"])
    assert saved["variant"] == {"id": 2, "revision": 1, "title": "Club"}
    revision = live(str(root), base="v2", patch={"title": "Edit"})
    # A simultaneous save from this same variant reserves the next revision.
    folder.write_new_version(root, read(saved["path"]), base="v2")
    final = live(str(root), action="commit", expected_revision=revision["revision"])
    assert final["variant"] == {"id": 2, "revision": 3, "title": "Club"}
    assert final["version"] == "v4"
    assert read(final["path"])["title"] == "Edit"
    assert read(final["path"])["meta"]["roccia_variant"] == final["variant"]
