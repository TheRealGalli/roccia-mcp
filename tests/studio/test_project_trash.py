"""Server moves a whole song, including voice-only projects, into a recoverable local folder."""
import json
import threading
from pathlib import Path

import pytest

from roccia_music.engine.project import new_project
from roccia_music.studio import folder as F
from roccia_music.studio.api import ApiError, Studio

TRASH = "/api/cestino-progetti"


@pytest.fixture
def setup(tmp_path):
    root = tmp_path / "Roccia MCP"
    F.create_layout(root)
    server = Studio(root, True)
    source = Path(new_project("Idea", str(root / "progetti"))["project_dir"])
    (source / "references/idea-1.wav").write_bytes(b"recording")
    row, = server.r_progetti({})["progetti"]
    return server, source, row


def move(server, row):
    return server.dispatch("POST", TRASH, {}, json.dumps(row).encode())[1]


def test_empty_project_moves_as_one_unit_and_cache_is_invalidated(setup):
    server, project, row = setup
    before = {f.relative_to(project): f.read_bytes() for f in project.rglob("*") if f.is_file()}
    assert row["versioni"] == 0
    target = server.root / move(server, row)["cestino"]
    assert target.parent == server.root / ".studio/cestino-progetti"
    assert not project.exists()
    assert {f.relative_to(target): f.read_bytes() for f in target.rglob("*") if f.is_file()} == before
    assert server.r_progetti({}) == {"progetti": []}
    with pytest.raises(ApiError) as err:
        move(server, row)
    assert err.value.status == 404
    target.rename(project)
    assert F.scan_projects(server.root) == [project]


def test_numbered_versions_drafts_and_renders_follow_the_project(setup):
    server, project, row = setup
    files = ("arrangements/v1.json", "arrangements/.cestino/v2.json",
             ".studio/bozza-v1.json", "renders/v1/mix.wav", "parts/voce.wav")
    for rel in files:
        f = project / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"{}")
    with pytest.raises(ApiError) as err:
        move(server, row)  # the previous summary is stale
    assert err.value.status == 409
    updated = F.project_summary(server.root, project)
    assert updated["versioni"] == 1
    target = server.root / move(server, updated)["cestino"]
    assert not project.exists()
    assert all((target / rel).read_bytes() == b"{}" for rel in files)
    new_project("Idea", str(project.parent))
    second = server.root / move(server, F.project_summary(server.root, project))["cestino"]
    assert second != target and target.exists() and second.exists()


@pytest.mark.parametrize("changes", [
    {"p": "."}, {"p": "progetti"}, {"p": "progetti/.."}, {"p": "progetti/.hidden"},
    {"p": "progetti/idea/"}, {"p": "progetti/../idea"}, {"p": "progetti/idea/sub"}, {"p": "progetti\\idea"},
    {"p": "motore/idea"}, {"p": "/progetti/idea"}, {"p": "progetti/idea:"}, {"p": None},
    {"titolo": "Diverso"}, {"creato": "new"}, {"modificato": 2}, {"versioni": False},
])
def test_bad_path_or_changed_summary_does_not_move_anything(setup, changes):
    server, project, row = setup
    with pytest.raises(ApiError):
        move(server, {**row, **changes})
    assert (project / "references/idea-1.wav").read_bytes() == b"recording"


@pytest.mark.parametrize("rel", ["arrangements/live.json", "renders/v2/.studio-render",
                                 "parts/other/project.json", "references/idea.wav.crswap"])
def test_busy_or_nested_projects_do_not_move(setup, rel):
    server, project, _ = setup
    f = project / rel
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text("{}")
    with pytest.raises(ApiError) as err:
        move(server, F.project_summary(server.root, project))
    assert err.value.status == 409 and f.is_file()


@pytest.mark.parametrize("manifest", [{"title": "Idea"}, {"schema": "roccia.project/1"},
                                      {"schema": "roccia.project/1", "title": "Idea", "created": 3}])
def test_arbitrary_manifest_is_not_a_project(setup, manifest):
    server, project, _ = setup
    (project / "project.json").write_text(json.dumps(manifest))
    with pytest.raises(ApiError):
        move(server, F.project_summary(server.root, project))
    assert project.exists()


def test_mcp_lock_blocks_only_while_active(setup):
    server, project, _ = setup
    lock = project / "arrangements/.live.lock"
    with F.file_lock(lock):
        row = F.project_summary(server.root, project)
        with pytest.raises(ApiError) as err:
            move(server, row)
        assert err.value.status == 409 and project.exists()
    assert move(server, row)["cestino"]


@pytest.mark.parametrize("what", ["project", "file", "trash", "parent"])
def test_symlinks_are_not_followed(setup, tmp_path, what):
    server, project, row = setup
    outside = tmp_path / "outside"
    outside.mkdir()
    src = {"project": project, "file": project / "references/link", "trash": server.root / ".studio/cestino-progetti",
           "parent": project.parent}[what]
    target = outside / "real"
    if src.exists():
        src.rename(target)
    else:
        target.mkdir()
    try:
        src.symlink_to(target, target_is_directory=True)
    except OSError:
        pytest.skip("symlinks unavailable")
    with pytest.raises(ApiError):
        move(server, row)
    assert src.is_symlink() and (project / "references/idea-1.wav").exists()


def test_busy_job_and_competing_save_are_protected(setup):
    server, project, row = setup
    release = threading.Event()
    entered = threading.Event()

    def hold():
        entered.set()
        release.wait(5)
        return {}

    server.jobs.submit("render", row["p"], hold)
    try:
        assert entered.wait(2)
        with pytest.raises(ApiError) as err:
            move(server, row)
        assert err.value.status == 409
    finally:
        release.set()
        server.jobs.wait(2)
    entered.clear()
    release.clear()
    server.routes[("POST", "/api/idea")] = lambda q, body: hold()
    worker = threading.Thread(target=server.dispatch, args=("POST", "/api/idea", {"p": row["p"]}, b"data"))
    worker.start()
    try:
        assert entered.wait(2)
        with pytest.raises(ApiError) as err:
            move(server, row)
        assert err.value.status == 409
    finally:
        release.set()
        worker.join(timeout=2)
    assert project.exists()
    assert move(server, row)["cestino"]


def test_atomic_rename_failure_preserves_everything(setup, monkeypatch):
    server, project, row = setup

    def refuse(_self, _dest):
        raise PermissionError("locked")

    monkeypatch.setattr(Path, "rename", refuse)
    with pytest.raises(ApiError) as err:
        move(server, row)
    assert err.value.status == 409
    assert (project / "references/idea-1.wav").read_bytes() == b"recording"
    assert not list((server.root / ".studio/cestino-progetti").iterdir())


def test_windows_move_closes_inner_handle_and_keeps_writers_out(setup, monkeypatch):
    from roccia_music.core.errors import RocciaError
    from roccia_music.studio.live import _writer

    server, project, _ = setup
    monkeypatch.setattr(F, "_WINDOWS_RENAME", True)
    lock = project / "arrangements/.live.lock"
    lock.write_bytes(b"17")
    row = F.project_summary(server.root, project)
    original = Path.rename
    with F.file_lock(lock):
        with pytest.raises(ApiError) as err:
            move(server, row)
        assert err.value.status == 409

    def check_rename(path, dest):
        # The old revision file must be closed, while an MCP update still cannot start.
        with F.file_lock(lock, timeout_s=0):
            pass
        with pytest.raises(RocciaError, match="Project busy"), _writer(project):
            pytest.fail("LIVE writer entered a directory move")
        return original(path, dest)

    monkeypatch.setattr(Path, "rename", check_rename)
    target = server.root / move(server, row)["cestino"]
    assert (target / "arrangements/.live.lock").read_bytes() == b"17"
    assert (target / "references/idea-1.wav").read_bytes() == b"recording"


def test_windows_first_live_write_blocks_move_even_without_prior_revision(setup, monkeypatch):
    from roccia_music.studio.live import _writer

    server, project, _ = setup
    monkeypatch.setattr(F, "_WINDOWS_RENAME", True)
    with _writer(project):
        with pytest.raises(ApiError) as err:
            move(server, F.project_summary(server.root, project))
        assert err.value.status == 409 and project.exists()
    assert move(server, F.project_summary(server.root, project))["cestino"]
