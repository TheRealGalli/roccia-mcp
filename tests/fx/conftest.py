import pytest


@pytest.fixture(autouse=True)
def _isolated(tmp_path, monkeypatch):
    """Private lock file and data dir for every test (never wait on other agents' renders, never touch user data)."""
    monkeypatch.setenv("ROCCIA_MUSIC_LOCK", str(tmp_path / "heavy.lock"))
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ROCCIA_MUSIC_PACKS", str(tmp_path / "packs"))
