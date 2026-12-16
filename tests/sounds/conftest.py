"""Shared fixtures for the sounds tests: an isolated data dir, no machine lock, an empty starter set."""
from __future__ import annotations

import numpy as np
import pytest
import soundfile as sf

SR = 48000


@pytest.fixture
def home(tmp_path, monkeypatch):
    """Isolated ROCCIA_MUSIC_HOME / packs dir / plugins dir / starter dir for one test."""
    from roccia_music.core import paths
    h = tmp_path / "home"
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(h))
    monkeypatch.setenv("ROCCIA_MUSIC_PACKS", str(h / "packs"))
    monkeypatch.setenv("ROCCIA_MUSIC_PLUGINS", str(h / "plugins"))
    monkeypatch.setenv("ROCCIA_MUSIC_NO_LOCK", "1")
    starter = tmp_path / "starter"
    starter.mkdir()
    monkeypatch.setattr(paths, "starter_dir", lambda: starter)
    return h


def tone(path, hz=98.0, seconds=1.0, decay=None, sr=SR, amp=0.5, harmonics=()):
    t = np.arange(int(seconds * sr)) / sr
    x = amp * np.sin(2 * np.pi * hz * t)
    for k, a in harmonics:
        x += amp * a * np.sin(2 * np.pi * hz * k * t)
    if decay:
        x *= np.exp(-t / decay)
    sf.write(str(path), np.stack([x, x]).T, sr, subtype="PCM_24")
    return str(path)


def noise_hit(path, decay=0.1, seconds=1.0, sr=SR, seed=0):
    rng = np.random.default_rng(seed)
    t = np.arange(int(seconds * sr)) / sr
    x = 0.5 * rng.standard_normal(len(t)) * np.exp(-t / decay)
    sf.write(str(path), np.stack([x, x]).T, sr, subtype="PCM_24")
    return str(path)
