"""Explicit executable paths are authoritative and checked independently of the default search."""
import json
import subprocess
from pathlib import Path

import pytest

from roccia_music.core import audio, paths
from roccia_music.core.errors import NotInstalled
from roccia_music.install import doctor
from roccia_music.studio import multiverse


@pytest.fixture
def binaries(tmp_path, monkeypatch):
    programs = {}
    for key in ("ROCCIA_NODE", "ROCCIA_FFMPEG"):
        path = tmp_path / f"local {key}.exe"
        path.touch(mode=0o700)
        monkeypatch.setenv(key, str(path))
        programs[key] = str(path)
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "data"))
    monkeypatch.setattr(doctor, "_packs", lambda: {})
    monkeypatch.setattr(doctor, "_installation", lambda: {})
    monkeypatch.setattr(doctor, "_lock", lambda: {})
    monkeypatch.setattr(doctor, "ram_gb", lambda: {})
    monkeypatch.setattr(doctor.plugins, "available", lambda: {})
    return programs


def test_both_overrides_win_and_are_checked_once(binaries, monkeypatch):
    calls = []

    def probe(argv, **kwargs):
        calls.append(argv)
        data = b"v22.12.0\n" if argv[1] == "--version" else b"ffmpeg version test\n"
        return subprocess.CompletedProcess(argv, 0, stdout=data)

    monkeypatch.setattr(subprocess, "run", probe)
    node, ffmpeg = binaries.values()
    assert multiverse.node() == node and audio.ffmpeg() == ffmpeg
    report = doctor.doctor()
    assert report["node"] == {"path": node, "version": "22.12.0", "source": "environment", "ok": True}
    assert report["ffmpeg"] == ffmpeg and report["ffmpeg_source"] == "environment"
    assert calls == [[node, "--version"], [ffmpeg, "-version"]]
    Path(node).write_bytes(b"replacement")
    assert multiverse.node() == node and len(calls) == 3


@pytest.mark.parametrize("value", ["", "relative.exe", "missing", "directory", "wrong", "timeout"])
def test_invalid_override_never_falls_back_or_echoes_private_details(value, binaries, monkeypatch, tmp_path):
    def probe(argv, **kwargs):
        if value == "timeout":
            raise subprocess.TimeoutExpired(argv, 5)
        assert value == "wrong"
        return subprocess.CompletedProcess(argv, 0, stdout=b"v20.0.0\n")

    monkeypatch.setattr(subprocess, "run", probe)
    for key, fn in (("ROCCIA_NODE", multiverse.node), ("ROCCIA_FFMPEG", audio.ffmpeg)):
        configured = {"missing": str(tmp_path / "missing.exe"), "directory": str(tmp_path),
                      "wrong": binaries[key], "timeout": binaries[key]}.get(value, value)
        monkeypatch.setenv(key, configured)
        with pytest.raises(NotInstalled, match=key) as error:
            fn()
        assert str(tmp_path) not in str(error.value)
    report = doctor.doctor()
    assert not report["node"]["ok"] and not report["ffmpeg"]
    for key in binaries:
        assert any(key in hint for hint in report["next_steps"])
    assert "local ROCCIA_" not in json.dumps(report)
    assert str(tmp_path) not in json.dumps(report["next_steps"])


def test_non_executable_file_rejected(binaries, monkeypatch):
    monkeypatch.setattr(paths.os, "access", lambda *args: False)
    with pytest.raises(NotInstalled, match="ROCCIA_NODE"):
        multiverse.node_path()
