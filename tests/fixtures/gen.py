"""Tiny generated test material (CC0, ours). Nothing here is a real recording."""
from __future__ import annotations

import os
import shutil

import numpy as np

from roccia_music.core import SR, midi_to_hz, save

HERE = os.path.dirname(os.path.abspath(__file__))
ROOTS = {"s48_v1": 48, "s48_v2": 48, "s52_v1_rr1": 52, "s52_v1_rr2": 52, "s52_v2": 52, "s55_v1": 55, "s55_v2": 55}


def tone(midi: float, seconds: float = 1.2, amp: float = 0.5, decay_s: float = 2.0, lead_s: float = 0.02) -> np.ndarray:
    """Plucked-ish harmonic tone (mono, as (2, n)) with a little silence before the attack."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    f = midi_to_hz(midi)
    y = sum(a * np.sin(2 * np.pi * k * f * t) for k, a in ((1, 1.0), (2, 0.5), (3, 0.25), (4, 0.12)))
    y = y * np.exp(-t / decay_s) * np.minimum(1, t / 0.004)
    y = np.concatenate([np.zeros(int(lead_s * SR)), y])
    y = amp * y / np.abs(y).max()
    return np.stack([y, y])


def sfz_instrument(dest: str) -> str:
    """Copy the fixture SFZ tree to dest and generate its samples. Returns the main .sfz path."""
    shutil.copytree(os.path.join(HERE, "sfz"), dest, dirs_exist_ok=True)
    for name, root in ROOTS.items():
        amp = 0.6 if name.endswith("v2") else 0.3
        save(tone(root, amp=amp), os.path.join(dest, "samples", name + ".wav"), bits=16)
    return os.path.join(dest, "main.sfz")


def kick_like(seconds: float = 1.0, tail_db: float = -70.0) -> np.ndarray:
    """Falling sine kick with a long faint tail and trailing silence."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    f = 50 + 200 * np.exp(-t / 0.02)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * (np.exp(-t / 0.12) + 10 ** (tail_db / 20) * (t < 0.7))
    y[int(0.8 * SR):] = 0
    return np.stack([y, y]) * 0.8
