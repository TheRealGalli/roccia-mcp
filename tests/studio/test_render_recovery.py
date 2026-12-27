"""A failed or interrupted render frees its version. Finished renders and the user's files are never removed."""
import errno
import hashlib
import importlib.util
import os
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from roccia_music.studio import folder as F
from roccia_music.studio.api import ApiError, Studio

P = "progetti/luna"


@pytest.fixture
def app(tmp_path):
    F.create_layout(tmp_path)
    project = tmp_path / P
    project.mkdir()
    (project / "project.json").write_text("{}")
    F.write_new_version(project, {"schema": "roccia.arrangement/1", "title": "Luna", "bpm": 120, "tracks": []})
    studio = Studio(tmp_path, True)
    yield studio
    studio.jobs.wait(10)


def finish(out):
    (out / "stems").mkdir(parents=True, exist_ok=True)
    for name in ("mix.wav", "mix.mp3", "stems/drums.wav"):
        (out / name).write_bytes(b"audio")
    for name in ("report.json", "mix.roccia.json"):
        (out / name).write_text('{"schema": "x"}')


def ask(app, checked=True):
    body = {"p": P, "versione": "v1"}
    if checked:
        body["source_bytes_sha256"] = hashlib.sha256((app.root / P / "arrangements/v1.json").read_bytes()).hexdigest()
    job = app.r_render({}, body)
    app.jobs.wait(10)
    return app.jobs.get(job["id"])


@pytest.mark.parametrize("checked", [True, False])
def test_failed_render_can_be_repeated(app, monkeypatch, checked):
    out = app.root / P / "renders/v1"

    def full(arr, out_dir, **kw):
        (out / "stems").mkdir()
        (out / "stems/drums.wav").write_bytes(b"half")
        (out / "mix.wav").write_bytes(b"half")
        raise OSError(errno.ENOSPC, "No space left on device")

    def good(arr, out_dir, **kw):
        assert not F.recover_render(out) and F._render_info(out.parent.parent, out) is None     # hidden and protected meanwhile
        finish(out)
        return {"warnings": []}

    monkeypatch.setattr("roccia_music.engine.render.render", full)
    assert ask(app, checked)["stato"] == "errore" and not out.exists()
    monkeypatch.setattr("roccia_music.engine.render.render", good)
    done = ask(app, checked)
    assert done["stato"] == "fatto", done
    assert done["risultato"]["render"]["mix"] == "renders/v1/mix.mp3" and not (out / F.RENDERING).exists()


def crash(out, marker=b"locked", age=60):
    out.mkdir(parents=True, exist_ok=True)
    (out / F.RENDERING).write_bytes(marker)
    for f in out.rglob("*"):
        os.utime(f, (time.time() - age,) * 2)


def test_crashed_render_is_recovered_without_touching_other_files(app, monkeypatch):
    out = app.root / P / "renders/v1"
    out.mkdir(parents=True)
    for name in ("mix.wav", "note.txt", "mix-slowed.wav"):
        (out / name).write_bytes(b"x")
    crash(out)
    assert F.recover_render(out)
    assert sorted(f.name for f in out.iterdir()) == ["mix-slowed.wav", "note.txt"]


def test_finished_render_survives_a_stale_marker(app, monkeypatch):
    out = app.root / P / "renders/v1"
    finish(out)
    crash(out)
    monkeypatch.setattr("roccia_music.engine.render.render", lambda *a, **k: pytest.fail("rendered again"))
    assert ask(app, checked=False)["risultato"]["avvisi"] == ["Il mix di questa versione è già pronto."]
    crash(out)
    with pytest.raises(ApiError, match="esiste già"):
        ask(app)
    assert (out / "mix.wav").read_bytes() == b"audio" and (out / "stems/drums.wav").exists()


def test_running_render_is_left_alone(app):
    out = app.root / P / "renders/v1"
    crash(out)
    with F.file_lock(out / F.RENDERING), pytest.raises(ApiError, match="in corso"):
        ask(app)
    crash(out, marker=b"", age=60)          # an older release wrote no lock: wait until it is clearly abandoned
    assert not F.recover_render(out)
    crash(out, marker=b"", age=1000)
    assert F.recover_render(out) and not out.exists()


def test_command_line_render_can_be_repeated_but_never_overwrites(app, monkeypatch):
    path = Path(__file__).resolve().parents[2] / "scripts/loops.py"
    spec = importlib.util.spec_from_file_location("loops_cli", path)
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)
    monkeypatch.setattr(cli, "ROOT", app.root)
    monkeypatch.setattr(cli, "configure_engine", lambda: None)
    args = SimpleNamespace(cmd="render", project=P, version="v1")
    out = app.root / P / "renders/v1"

    def broken(*a, **k):
        (out / "mix.wav").write_bytes(b"half")
        raise OSError(errno.ENOSPC, "No space left on device")
    monkeypatch.setattr("roccia_music.engine.render.render", broken)
    with pytest.raises(OSError):
        cli.production(args)
    monkeypatch.setattr("roccia_music.engine.render.render", lambda *a, **k: finish(out) or {"warnings": []})
    assert cli.production(args)["cartella"] == "renders/v1" and not (out / F.RENDERING).exists()
    before = (out / "mix.wav").stat().st_mtime_ns
    with pytest.raises(FileExistsError):
        cli.production(args)
    assert (out / "mix.wav").stat().st_mtime_ns == before


def test_stale_cleanup_keeps_unknown_audio_recoverable(app):
    out = app.root / P / "renders/v1"
    (out / "stems").mkdir(parents=True)
    (out / "stems/custom.wav").write_bytes(b"manual")
    crash(out)
    assert F.recover_render(out) and not out.exists()
    saved, = out.parent.glob(".interrotto-v1-*/stems/custom.wav")
    assert saved.read_bytes() == b"manual"


def test_preview_never_removes_an_interrupted_render(app):
    from roccia_music.core.errors import RocciaError
    from roccia_music.studio.revisions import project_finalize
    project = app.root / P
    F.write_new_version(project, F.empty_arrangement("Luna", 96))
    out = project / "renders/v1"
    out.mkdir(parents=True)
    (out / "mix.wav").write_bytes(b"manual")
    crash(out)
    with pytest.raises(RocciaError, match="Pulizia sospesa"):
        project_finalize(str(project), "v2")
    assert (out / "mix.wav").read_bytes() == b"manual" and (out / F.RENDERING).exists()


def test_writer_losing_race_never_removes_another_marker(app, monkeypatch):
    from roccia_music.core.errors import RocciaError
    out = app.root / P / "renders/v1"

    def concurrent(directory):
        directory.mkdir(parents=True)
        (directory / F.RENDERING).write_bytes(b"other")
        return True

    monkeypatch.setattr(F, "recover_render", concurrent)
    with pytest.raises(RocciaError, match="già in corso"), F.rendering(out):
        pytest.fail("second writer started")
    assert (out / F.RENDERING).read_bytes() == b"other"


def test_recovery_refuses_linked_stems(app, tmp_path):
    from roccia_music.core.errors import RocciaError
    out = app.root / P / "renders/v1"
    out.mkdir(parents=True)
    source = tmp_path / "my-recordings"
    source.mkdir()
    (source / "keep.wav").write_bytes(b"manual")
    (out / "stems").symlink_to(source)
    crash(out)
    with pytest.raises(RocciaError, match="collegamenti"):
        F.recover_render(out)
    assert (source / "keep.wav").read_bytes() == b"manual"
