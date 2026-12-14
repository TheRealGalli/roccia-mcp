"""Tiny synthetic test sounds (generated at test time, never committed) and a mock of sounds.index.resolve."""
from __future__ import annotations

import os

import numpy as np

from roccia_music.core.audio import SR, save
from roccia_music.engine import arrangement as A


def _t(seconds: float) -> np.ndarray:
    return np.arange(int(seconds * SR)) / SR


def kick() -> np.ndarray:
    t = _t(0.45)
    f = 49 + 160 * np.exp(-t * 35)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 7)
    return np.stack([x, x]) * 0.9


def clap(seed: int = 1) -> np.ndarray:
    t = _t(0.25)
    n = np.random.default_rng(seed).standard_normal(len(t))
    n = np.diff(n, prepend=0)
    env = np.exp(-t * 25) * (1 + 0.6 * np.sin(2 * np.pi * 90 * t) ** 8)
    return np.stack([n * env, np.roll(n, 7) * env]) * 0.25


def hat(seed: int = 2) -> np.ndarray:
    t = _t(0.06)
    n = np.random.default_rng(seed).standard_normal(len(t))
    n = np.diff(np.diff(n, prepend=0), prepend=0)
    return np.stack([n, n]) * np.exp(-t * 70) * 0.12


def bass808() -> np.ndarray:
    t = _t(1.2)
    x = np.tanh(1.6 * np.sin(2 * np.pi * 49.0 * t)) * np.exp(-t * 1.5)
    x[: int(0.003 * SR)] *= np.linspace(0, 1, int(0.003 * SR))
    return np.stack([x, x]) * 0.8


def pluck() -> np.ndarray:
    t = _t(0.5)
    f = 261.63
    x = sum(np.sin(2 * np.pi * f * k * t) / k for k in range(1, 9)) * np.exp(-t * 6)
    return np.stack([x, 0.9 * x]) * 0.3


def riser(seed: int = 3) -> np.ndarray:
    t = _t(2.0)
    n = np.random.default_rng(seed).standard_normal((2, len(t)))
    return n * (t / t[-1]) ** 2 * 0.2


def impact(seed: int = 4) -> np.ndarray:
    t = _t(1.5)
    n = np.random.default_rng(seed).standard_normal((2, len(t))) * 0.3 + np.sin(2 * np.pi * 45 * t) * 0.7
    return n * np.exp(-t * 3) * 0.6


def pad(seconds: float) -> np.ndarray:
    t = _t(seconds)
    x = sum(np.sin(2 * np.pi * f * t) for f in (196.0, 233.08, 293.66)) / 3
    env = np.minimum(1, t / 0.2) * np.minimum(1, (t[-1] - t) / 0.2)
    return np.stack([x, np.roll(x, 120)]) * env * 0.3


GENERATORS = {"kick": kick, "clap": clap, "hat": hat, "bass": bass808, "lead": pluck, "riser": riser, "impact": impact}


def write_sounds(folder: str) -> dict[str, str]:
    """Write every generator to <folder>/<name>.wav; returns {name: path}."""
    os.makedirs(folder, exist_ok=True)
    return {k: save(g(), os.path.join(folder, f"{k}.wav")) for k, g in GENERATORS.items()}


def mock_starter(monkeypatch, folder: str) -> dict[str, str]:
    """Generate the sounds of arrangement.example() and mock sounds.index.resolve for their starter: refs."""
    files = write_sounds(folder)
    table = {s["file"]: files[name] for name, s in A.EXAMPLE_SOUNDS.items()}

    def resolve(ref: str) -> str:
        from roccia_music.core.errors import MissingSound
        if ref in table:
            return table[ref]
        raise MissingSound(f"mock index: unknown ref {ref}")

    from roccia_music.sounds import index
    monkeypatch.setattr(index, "resolve", resolve)
    return files
