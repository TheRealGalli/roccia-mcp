"""The five free plugins come with the package: one file per OS, listed under "plugins" in the release manifest,
unpacked into Roccia Music's own folder with no installer. These tests use a small fake plugin file (no real plugins)."""
from __future__ import annotations

import hashlib
import json
import os
import sys
import zipfile
from pathlib import Path

import numpy as np
import pytest

from ..sounds.conftest import home  # noqa: F401  (isolated data dir, plugins dir included)

NAMES = ("Surge XT", "Dexed", "Odin2", "CHOWTapeModel", "Airwindows Consolidated")


def _zip(path: Path, version: int = 1, extra: dict | None = None) -> Path:
    files = {"plugins.json": json.dumps({"schema": "roccia.plugins/1", "version": version,
                                         "plugins": {n: {"version": "1", "bundle": n + ".vst3"} for n in NAMES}}),
             "VST3/SurgeXTData/patches_factory/Basses/Sub 1.fxp": "fxp",
             "Dexed/Cartridges/SynprezFM/SynprezFM_01.syx": "syx",
             "LICENSES/GPL-3.0.txt": "GPL", "SOURCES.md": "sources"}
    for n in NAMES:
        files[f"VST3/{n}.vst3/Contents/Info.plist"] = "plist"
    files.update(extra or {})
    with zipfile.ZipFile(path, "w") as z:
        for name, text in files.items():
            zi = zipfile.ZipInfo(name)
            zi.external_attr = (0o100755 if name.endswith("Info.plist") else 0o100644) << 16
            z.writestr(zi, text)
    return path


def fake_plugin_release(out: Path, version: int = 1, extra: dict | None = None) -> list[dict]:
    """A plugin file in `out` and its manifest entries (the same file for every OS, so the test runs anywhere)."""
    out.mkdir(parents=True, exist_ok=True)
    zp = _zip(out / f"roccia-plugins-test-v{version}.zip", version, extra)
    sha = hashlib.sha256(zp.read_bytes()).hexdigest()
    return [{"name": "plugins", "os": osk, "arch": ["x86_64", "arm64"], "version": version, "file": zp.name,
             "size": zp.stat().st_size, "sha256": sha, "unpacked_size": 10_000, "plugins": {n: "1" for n in NAMES}}
            for osk in ("mac", "win", "linux")]


def _manifest(tmp_path: Path, entries: list[dict]) -> str:
    m = tmp_path / "release" / "roccia-sounds.json"
    m.parent.mkdir(parents=True, exist_ok=True)
    m.write_text(json.dumps({"schema": "roccia.release/2", "packs": [], "plugins": entries}))
    return m.as_uri()


def test_the_five_install_from_the_manifest_with_no_installer(home, tmp_path, monkeypatch):  # noqa: F811
    from roccia_music.core import paths
    from roccia_music.core import plugins as core_plugins
    from roccia_music.install import plugins
    url = _manifest(tmp_path, fake_plugin_release(tmp_path / "release"))
    monkeypatch.setattr(plugins, "open_file", lambda p: pytest.fail("no installer may be opened"))

    r = plugins.install(manifest_url=url)
    assert sorted(r["package_plugins"]["installed"]) == sorted(NAMES) and r["missing"] == []
    for n in NAMES:
        p = core_plugins.find(n)
        assert p and core_plugins.bundled(p), n
    assert plugins.status()["Surge XT"]["from"] == "package"
    assert (paths.plugins_dir() / "LICENSES" / "GPL-3.0.txt").exists()
    assert not list(paths.downloads_dir().glob("*.zip"))               # the download is removed after unpacking
    if os.name != "nt":
        assert os.stat(paths.plugins_dir() / "VST3/Dexed.vst3/Contents/Info.plist").st_mode & 0o111
    # nothing to do the second time; a newer version in the manifest replaces it
    assert plugins.install_bundled(url)["already_installed"] is True
    comp = plugins.readiness(check_remote=True, manifest_url=url)
    assert comp["ready"] is True and comp["installed_version"] == 1
    url2 = _manifest(tmp_path, fake_plugin_release(tmp_path / "release", version=2))
    assert plugins.readiness(check_remote=True, manifest_url=url2)["update"] is True
    assert plugins.install_bundled(url2)["version"] == 2
    assert plugins.installed_info()["version"] == 2


def test_the_package_plugins_are_found_before_the_system_ones(home, monkeypatch):  # noqa: F811
    from roccia_music.core import paths
    dirs = paths.vst3_dirs()
    assert dirs[0] == paths.plugins_dir() / "VST3"
    assert paths.surge_data_dirs()[0] == paths.plugins_dir() / "VST3" / "SurgeXTData"
    assert paths.dexed_cartridge_dirs()[0] == paths.plugins_dir() / "Dexed" / "Cartridges"
    monkeypatch.setenv("ROCCIA_MUSIC_VST3", "/somewhere/else")
    assert paths.vst3_dirs()[:2] == [Path("/somewhere/else"), paths.plugins_dir() / "VST3"]


def test_a_tampered_or_unsafe_file_is_refused(home, tmp_path):  # noqa: F811
    from roccia_music.core import paths
    from roccia_music.core.errors import RocciaError
    from roccia_music.install import plugins
    entries = fake_plugin_release(tmp_path / "release")
    entries[0]["sha256"] = entries[1]["sha256"] = entries[2]["sha256"] = "0" * 64
    with pytest.raises(RocciaError, match="checksum"):
        plugins.install_bundled(_manifest(tmp_path, entries))
    evil = fake_plugin_release(tmp_path / "release", version=2, extra={"../evil.txt": "x"})
    with pytest.raises(RocciaError, match="unsafe"):
        plugins.install_bundled(_manifest(tmp_path, evil))
    assert not (paths.plugins_dir() / "plugins.json").exists() and not (tmp_path / "evil.txt").exists()


def test_a_computer_with_no_build_is_told_and_still_complete(home, tmp_path, monkeypatch):  # noqa: F811
    from roccia_music.core.errors import NotInstalled
    from roccia_music.install import complete, plugins
    from roccia_music.research import separate
    from roccia_music.sounds import ear
    url = _manifest(tmp_path, [e for e in fake_plugin_release(tmp_path / "release") if e["os"] != plugins.os_key()])
    with pytest.raises(NotInstalled, match="no plugin build"):
        plugins.install_bundled(url)
    comp = plugins.readiness(check_remote=True, manifest_url=url)
    assert comp["ready"] is False and "unsupported" in comp and "download_gb" not in comp
    monkeypatch.setattr(plugins, "readiness", lambda check_remote=False: comp)
    monkeypatch.setattr(ear, "model_ready", lambda: True)
    monkeypatch.setattr(separate, "model_ready", lambda *a: True)
    assert "plugins" not in complete.components()["missing"]


def test_surge_on_macos_is_told_where_its_patches_are(home, tmp_path, monkeypatch):  # noqa: F811
    from roccia_music.core import paths
    from roccia_music.core import plugins as core_plugins
    vst = paths.plugins_dir() / "VST3"
    (vst / "Surge XT.vst3").mkdir(parents=True)
    (vst / "SurgeXTData" / "patches_factory").mkdir(parents=True)
    monkeypatch.delenv("SURGE_DATA_HOME", raising=False)
    monkeypatch.setattr(core_plugins, "_load_cached", lambda path, key: ("loaded", path))
    assert core_plugins.load("Surge XT")[0] == "loaded"
    assert os.environ["SURGE_DATA_HOME"] == str(vst / "SurgeXTData")
    monkeypatch.setenv("SURGE_DATA_HOME", "/the/users/own")
    core_plugins.load("Surge XT", "second")
    assert os.environ["SURGE_DATA_HOME"] == "/the/users/own"


def test_without_xfer_ott_the_mix_uses_our_multiband(monkeypatch):
    from roccia_music.core import plugins as core_plugins
    from roccia_music.engine import buses
    from roccia_music.synth import host
    monkeypatch.setattr(core_plugins, "find", lambda name: None)
    rng = np.random.default_rng(0)
    t = np.arange(48000) / 48000
    x = np.stack([0.3 * np.sin(2 * np.pi * 110 * t) * np.exp(-3 * t)] * 2) + 0.01 * rng.standard_normal((2, 48000))
    y, warns = buses.ott(x, 0.3)
    assert warns == [] and y.shape == x.shape and not np.allclose(y, x)
    assert np.allclose(buses.ott(x, 30)[0], y)                 # 0.3 and 30 % are the same depth
    assert buses.ott_depth(0.35) == buses.ott_depth(35) == 0.35
    chain = host.fx_chain([{"vst": "OTT", "param": {"depth": 35}}])
    z = chain(x, 48000)
    assert chain.warnings == [] and "Roccia multiband (OTT)" in chain.plugins and z.shape == x.shape


@pytest.mark.skipif(sys.platform != "darwin", reason="Surge's data lookup through SURGE_DATA_HOME matters on macOS")
def test_the_build_script_knows_every_os():
    import importlib.util
    spec = importlib.util.spec_from_file_location("build_plugins", Path(__file__).resolve().parents[2] / "scripts" / "build_plugins.py")
    bp = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bp)
    for name, m in bp.PLUGINS.items():
        assert set(m["files"]) == {"mac", "win", "linux"}, name
        for url, sha, how in m["files"].values():
            assert url.startswith("https://") and len(sha) == 64 and how in ("zip", "tar", "pkg", "dmg", "deb", "inno")


# ------------------------------------------------------------------ the real plugins (run where they are installed;
# the Plugins workflow runs these on macOS, Windows and Linux against the file it is about to publish)
def _need_real():
    from roccia_music.install import plugins
    miss = plugins.missing()
    if miss:
        pytest.skip(f"the package plugins are not installed here: {miss}")


@pytest.mark.plugins
@pytest.mark.heavy
def test_every_package_plugin_loads_and_makes_sound():
    from mido import Message

    from roccia_music.core import plugins as core_plugins
    from roccia_music.core.audio import SR
    from roccia_music.engine import buses, master
    _need_real()
    t = np.arange(SR) / SR
    x = np.stack([0.25 * np.sin(2 * np.pi * 220 * t) * np.exp(-2 * t)] * 2)
    for name in core_plugins.BUNDLED:
        assert core_plugins.load(name, "check") is not None, name
    odin = core_plugins.load("Odin2", "check-note")
    y = np.asarray(odin([Message("note_on", note=57, velocity=100, time=0.0),
                         Message("note_off", note=57, velocity=0, time=0.5)], duration=1.0, sample_rate=SR,
                        num_channels=2, buffer_size=512, reset=True))
    assert np.isfinite(y).all() and np.abs(y).max() > 0.01, "Odin2 made no sound"
    chow = core_plugins.load("CHOWTapeModel", "check-tape")
    chow.tape_drive, chow.wow_flutter_on_off = 0.75, False
    taped = np.asarray(chow(np.ascontiguousarray(x, dtype=np.float32), SR, reset=True), dtype=np.float64)
    assert not np.allclose(taped, x, atol=1e-3), "CHOW Tape Model did nothing"
    for out in (buses.process_bus("check", x, {"density": 0.3})[0], master._console(x), taped):
        assert out.shape[0] == 2 and np.isfinite(out).all() and np.abs(out).max() > 0.01
    assert not np.allclose(buses.process_bus("check", x, {"density": 0.3})[0], x), "Airwindows Density2 did nothing"


def test_windows_loads_the_module_inside_a_bundle(tmp_path, monkeypatch):
    """pedalboard on Windows refuses VST3 bundle folders; the module inside the bundle is loaded instead."""
    import pedalboard

    from roccia_music.core import plugins as core_plugins
    b = tmp_path / "Dexed.vst3"
    inner = b / "Contents" / "x86_64-win" / "Dexed.vst3"
    inner.parent.mkdir(parents=True)
    inner.write_bytes(b"MZ")
    tried = []

    def fake_load(path):
        tried.append(path)
        if Path(path).is_dir():
            raise ImportError("Unable to scan plugin: unsupported plugin format or scan failure.")
        return "plugin"
    monkeypatch.setattr(pedalboard, "load_plugin", fake_load)
    monkeypatch.setattr(sys, "platform", "win32")
    core_plugins.clear_cache()
    assert core_plugins._load_cached(str(b), "k") == "plugin" and tried == [str(b), str(inner)]
    monkeypatch.setattr(sys, "platform", "linux")
    core_plugins.clear_cache()
    with pytest.raises(ImportError):
        core_plugins._load_cached(str(b), "k2")
    core_plugins.clear_cache()
