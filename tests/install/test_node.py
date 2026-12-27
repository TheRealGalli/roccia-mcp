"""Node.js is found outside PATH (apps opened from the Dock get a short one), and doctor reports it."""
import subprocess
from pathlib import Path

import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.install import doctor
from roccia_music.studio import multiverse


@pytest.fixture
def short_path(tmp_path, monkeypatch):
    monkeypatch.setattr(multiverse.shutil, "which", lambda name, *a, **k: None)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    found = set()
    monkeypatch.setattr(Path, "is_file", lambda self: str(self) in found)
    for v in ("ProgramFiles", "ProgramW6432"):
        monkeypatch.delenv(v, raising=False)
    return found


def test_usual_folders_then_the_newest_managed_version(short_path, tmp_path):
    assert multiverse.node_path() is None
    with pytest.raises(RocciaError) as error:
        multiverse.node()
    assert "nodejs.org" in error.value.hint
    for v in ("v9.1.0", "v22.12.0"):
        exe = tmp_path / ".nvm/versions/node" / v / "bin/node"
        exe.parent.mkdir(parents=True)
        exe.touch()
        short_path.add(str(exe))
    assert multiverse.node_path() == str(exe)
    short_path.add(str(Path("/opt/homebrew/bin/node")))
    assert multiverse.node_path() == str(Path("/opt/homebrew/bin/node"))


@pytest.mark.parametrize(("version", "ok"), [("v22.12.0", True), ("v24.1.0", True), ("v20.9.0", False), ("junk", False)])
def test_doctor_checks_the_version(monkeypatch, version, ok):
    monkeypatch.setattr(multiverse, "node_path", lambda: "/x/node")
    monkeypatch.setattr(doctor.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0, stdout=version + "\n"))
    assert doctor._node()["ok"] is ok


def test_doctor_without_node(monkeypatch):
    monkeypatch.setattr(multiverse, "node_path", lambda: None)
    assert doctor._node() == {"path": None, "version": None, "ok": False}
    assert any("nodejs.org" in step for step in doctor.doctor()["next_steps"])
