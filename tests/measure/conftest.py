import pytest


@pytest.fixture(autouse=True)
def _private_heavy_lock(tmp_path, monkeypatch):
    """Each test uses its own heavy-job lock file (the machine-wide lock is for real renders)."""
    monkeypatch.setenv("ROCCIA_MUSIC_LOCK", str(tmp_path / "heavy.lock"))
    monkeypatch.delenv("ROCCIA_MUSIC_NO_LOCK", raising=False)
