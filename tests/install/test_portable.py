"""Fresh editable Studio installs find the same paths from a different client cwd."""
import os
import runpy
import shutil
from pathlib import Path


def test_portable_paths(tmp_path, monkeypatch):
    root = tmp_path / "Roccia MCP"
    engine = root / "motore"
    package = engine / "src/roccia_music"
    package.mkdir(parents=True)
    (root / ".studio").mkdir()
    init = package / "__init__.py"
    shutil.copyfile(Path(__file__).parents[2] / "src/roccia_music/__init__.py", init)
    monkeypatch.setattr(os, "environ", {"TORCH_HOME": "existing"})
    runpy.run_path(str(init))
    assert "ROCCIA_STUDIO_DIR" not in os.environ
    (root / ".studio/locale").touch()
    runpy.run_path(str(init))
    assert os.environ["TORCH_HOME"] == "existing"
    assert os.environ["ROCCIA_STUDIO_DIR"] == str(root)
    assert os.environ["ROCCIA_MUSIC_PACKS"] == str(engine / "packs")
    assert os.environ["ROCCIA_MUSIC_HOME"] == str(engine / "home")
    assert os.environ["HF_HUB_CACHE"] == str(engine / "cache/hub")


def test_legacy_launcher_assets_require_complete_bundle_and_keep_explicit_settings(tmp_path, monkeypatch):
    root = tmp_path / "Roccia MCP"
    engine = root / "motore"
    init = engine / "src/roccia_music/__init__.py"
    init.parent.mkdir(parents=True)
    shutil.copyfile(Path(__file__).parents[2] / "src/roccia_music/__init__.py", init)
    monkeypatch.setattr(os, "environ", {})
    markers = [root / "Apri Roccia MCP.command", engine / "home/plugins/plugins.json", engine / "packs/core-v1/index.sqlite"]
    for marker in markers:
        runpy.run_path(str(init))
        assert not os.environ
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.touch()
    runpy.run_path(str(init))
    assert os.environ == {"ROCCIA_MUSIC_HOME": str(engine / "home"), "ROCCIA_MUSIC_PACKS": str(engine / "packs")}
    monkeypatch.setattr(os, "environ", {"ROCCIA_MUSIC_HOME": "configured"})
    runpy.run_path(str(init))
    assert os.environ == {"ROCCIA_MUSIC_HOME": "configured"}
    monkeypatch.setattr(os, "environ", {"ROCCIA_MUSIC_PACKS": "external"})
    runpy.run_path(str(init))
    assert os.environ == {"ROCCIA_MUSIC_HOME": str(engine / "home"), "ROCCIA_MUSIC_PACKS": "external"}
