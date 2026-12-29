"""One package, nothing optional: every library is a hard dependency, and one call downloads the rest (the whole
sound library and the two listening models)."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from ..sounds.conftest import home  # noqa: F401  (isolated data dir)
from ..sounds.test_pack_build_install import _build, staging  # noqa: F401

REPO = Path(__file__).resolve().parents[2]


def test_every_library_is_a_hard_dependency():
    """The ear, the separation and the stretch are in [project.dependencies], and they import here."""
    try:
        import tomllib
    except ModuleNotFoundError:                      # Python 3.10
        import tomli as tomllib
    proj = tomllib.loads((REPO / "pyproject.toml").read_text())["project"]
    deps = " ".join(proj["dependencies"])
    for name in ("faster-whisper", "torch", "transformers", "demucs", "python-stretch", "imageio-ffmpeg"):
        assert name in deps, name
    extras = proj["optional-dependencies"]
    assert not extras["analysis"] and not extras["separation"] and not extras["dsp"]   # old names install nothing extra

    from roccia_music.install import complete
    libs = next(c for c in complete.components()["components"] if c["id"] == "libraries")
    assert libs["ready"], libs


def test_components_report_what_is_missing(home, monkeypatch):  # noqa: F811
    from roccia_music.install import complete, plugins
    from roccia_music.research import separate, speech
    from roccia_music.sounds import ear
    monkeypatch.setattr(ear, "model_ready", lambda: False)
    monkeypatch.setattr(separate, "model_ready", lambda *a: False)
    monkeypatch.setattr(speech, "model_ready", lambda: False)
    monkeypatch.setattr(plugins, "missing", lambda: ["Surge XT", "Surge XT patches"])
    c = complete.components()
    assert [x["id"] for x in c["components"]] == ["libraries", "plugins", "sounds", "ear_model", "separation_model",
                                                  "speech_model"]
    assert c["complete"] is False and {"plugins", "sounds", "ear_model", "separation_model", "speech_model"} <= set(c["missing"])
    assert c["download_gb"] >= 6.9                    # plugins 0.4 + sounds 5.6 + ear 0.6 + separation 0.1 + speech 0.5

    from roccia_music.install.doctor import doctor
    d = doctor()
    assert d["installation"]["complete"] is False
    step = next(s for s in d["next_steps"] if "not complete" in s)
    assert "sounds_install()" in step and "nothing in it is optional" in step and "the five free plugins" in step
    assert "no installer" in step
    assert all(d["deps"].values()), d["deps"]


def test_install_all_gets_plugins_sounds_and_models(staging, tmp_path, home, monkeypatch):  # noqa: F811
    from roccia_music.core import plugins as core_plugins
    from roccia_music.install import complete
    from roccia_music.research import separate, speech
    from roccia_music.sounds import ear, pack

    from .test_plugins import fake_plugin_release
    out = tmp_path / "release"
    _build(staging, out)
    man = json.loads((out / "roccia-sounds.json").read_text())
    man["plugins"] = fake_plugin_release(out)
    (out / "roccia-sounds.json").write_text(json.dumps(man))
    url = (out / "roccia-sounds.json").as_uri()
    got = {"ear": False, "sep": False, "speech": False}
    monkeypatch.setattr(ear, "model_ready", lambda: got["ear"])
    monkeypatch.setattr(separate, "model_ready", lambda *a: got["sep"])
    monkeypatch.setattr(speech, "model_ready", lambda: got["speech"])
    monkeypatch.setattr(speech, "download_model", lambda: got.update(speech=True) or {"ready": True, "downloaded": True})
    monkeypatch.setattr(ear, "download_model", lambda: got.update(ear=True) or {"ready": True, "downloaded": True})
    monkeypatch.setattr(separate, "download_model", lambda *a: got.update(sep=True) or {"ready": True, "downloaded": True})

    r = complete.install_all(manifest_url=url)
    assert [p["name"] for p in r["installed"]] == ["test"] and r["count"] >= 2
    assert sorted(r["plugins"]["installed"]) == sorted(core_plugins.BUNDLED)
    assert all(core_plugins.bundled(core_plugins.find(n)) for n in core_plugins.BUNDLED)
    assert r["models"]["ear"]["ready"] and r["models"]["separation"]["ready"]
    assert got == {"ear": True, "sep": True, "speech": True}
    assert pack.status()["installed"]

    # a model that cannot be downloaded is reported, and the sounds are still installed
    def boom():
        raise OSError("no network")
    got["ear"] = False
    monkeypatch.setattr(ear, "download_model", boom)
    r = complete.install_all(manifest_url=url)
    assert r["models"]["ear"]["ready"] is False and "no network" in r["models"]["ear"]["error"]
    assert r["complete"] is False and "ear_model" in r["missing"] and r["installed"]


def test_speech_model_check_reads_files_and_never_downloads(tmp_path, monkeypatch):
    import faster_whisper.utils as fw

    from roccia_music.research import speech
    calls = []

    def find(name, local_files_only=False):
        calls.append(local_files_only)
        return str(tmp_path)
    monkeypatch.setattr(fw, "download_model", find)
    assert speech.model_ready() is False and calls == [True]        # a folder left half downloaded is not a model
    for name in speech.FILES:
        (tmp_path / name).touch()
    assert speech.model_ready() and speech.download_model()["downloaded"] is False and all(calls)


def test_model_checks_read_the_caches(tmp_path, monkeypatch):
    import huggingface_hub.constants as hc

    from roccia_music.research import separate
    monkeypatch.setattr(hc, "HF_HUB_CACHE", str(tmp_path / "hub"))
    monkeypatch.setenv("TORCH_HOME", str(tmp_path / "torch"))
    assert separate.model_ready() is False
    snap = tmp_path / "hub" / "models--adefossez--HTDemucs" / "snapshots" / "abc"
    snap.mkdir(parents=True)
    (snap / "955717e8.safetensors").write_bytes(b"x")
    assert separate.model_ready() is True
    assert separate._hf_repo("htdemucs_6s") == "HTDemucs-6s" and separate._hf_repo("mdx") == "Demucs-mdx"


def test_sounds_install_tool_completes_the_installation(monkeypatch):
    from roccia_music.install import complete
    from roccia_music.server import build_server
    from roccia_music.sounds import pack
    calls = []
    monkeypatch.setattr(complete, "install_all", lambda version=None, repair=False:
                        calls.append("all" + "!" * repair) or {"complete": True})
    monkeypatch.setattr(pack, "install", lambda name, version=None, repair=False: calls.append(name + "!" * repair) or {"name": name})
    server = build_server()
    r = asyncio.run(server.call_tool("sounds_install", {})).structured_content
    assert r["ok"] and r["complete"] is True
    asyncio.run(server.call_tool("sounds_install", {"name": "keys"}))
    asyncio.run(server.call_tool("sounds_install", {"name": "keys", "repair": True}))
    asyncio.run(server.call_tool("sounds_install", {"repair": True}))
    assert calls == ["all", "keys", "keys!", "all!"]          # a repair only when asked
    tools = asyncio.run(server.list_tools())
    names = {t.name for t in tools}
    assert len(tools) == len(names) == 60
    assert f"<h3>{len(names)}</h3>MCP tools" in (REPO / "README.md").read_text(encoding="utf-8")
    assert {"studio_constellation", "studio_montage", "studio_live", "studio_rows", "cinematic_sound", "project_finalize"} <= names
    assert {"project_commands", "studio_av_score"} <= names
    doc = next(t.description for t in tools if t.name == "sounds_install")
    assert "nothing in it is optional" in doc and "ear" in doc


def test_cli_install_preview_downloads_nothing(monkeypatch, capsys):
    from roccia_music import server
    from roccia_music.install import complete
    monkeypatch.setattr(complete, "components", lambda check_remote=False: {"complete": False, "missing": ["sounds"],
                                                                         "download_gb": 6.3, "components": []})
    monkeypatch.setattr(complete, "install_all", lambda **k: pytest.fail("the preview must not download"))
    server.main(["install"])
    out = json.loads(capsys.readouterr().out)
    assert out["download_gb"] == 6.3 and "--apply" in out["next"]


def test_ffmpeg_comes_with_the_package(tmp_path, monkeypatch):
    """With no system ffmpeg at all, MP3 and M4A are still written, by the program bundled with the package."""
    import os
    import shutil

    import numpy as np

    from roccia_music.core import audio
    real_which, real_exists = shutil.which, os.path.exists
    monkeypatch.setattr(shutil, "which", lambda n, *a, **k: None if n == "ffmpeg" else real_which(n, *a, **k))
    monkeypatch.setattr(os.path, "exists", lambda p: False if str(p).endswith("/bin/ffmpeg") else real_exists(p))
    info = audio.ffmpeg_info()
    assert info["source"] == "bundled" and info["path"], info
    t = np.arange(audio.SR) / audio.SR
    x = 0.4 * np.sin(2 * np.pi * 220 * t)
    for ext in ("mp3", "m4a"):
        p = audio.save(np.stack([x, x]), str(tmp_path / f"t.{ext}"))
        y = audio.load(p, cache=False)
        assert abs(y.shape[1] / audio.SR - 1.0) < 0.1 and 0.2 < float(np.abs(y).max()) < 0.6, ext

    from roccia_music.install.doctor import doctor
    d = doctor()
    assert d["ffmpeg"] and d["ffmpeg_source"] == "bundled"
    assert not any("ffmpeg is missing" in s for s in d["next_steps"])


def test_doctor_says_the_plugins_come_with_the_package(home, monkeypatch):  # noqa: F811
    from roccia_music.install import plugins
    from roccia_music.install.doctor import doctor
    monkeypatch.setattr(plugins, "missing", lambda: ["Surge XT", "Dexed"])
    step = next(s for s in doctor()["next_steps"] if s.startswith("the free plugins"))
    assert "part of the package" in step and "sounds_install()" in step and "click" not in step
    assert "synth recipes" in step
    assert "not part of the package" in plugins.plan(["OTT"], online=False)["message"]
