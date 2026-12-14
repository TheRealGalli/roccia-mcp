"""Acceptance 7C.6: tempo, key and form on generated material."""
from __future__ import annotations

import numpy as np
import soundfile as sf

SR = 48000


def _clicks(path, bpm=128.0, seconds=30.0):
    n = int(seconds * SR)
    x = np.zeros(n)
    L = int(0.03 * SR)
    env = np.sin(2 * np.pi * 1000 * np.arange(L) / SR) * np.exp(-np.arange(L) / (0.005 * SR))
    for i in range(int(seconds * bpm / 60)):
        s = int(round(i * 60 / bpm * SR))
        if s + L < n:
            x[s:s + L] += (1.0 if i % 4 == 0 else 0.6) * env
    sf.write(path, x, SR)
    return str(path)


def _note(m, dur):
    t = np.arange(int(dur * SR)) / SR
    f = 440 * 2 ** ((m - 69) / 12)
    return sum(a * np.sin(2 * np.pi * f * k * t) for k, a in ((1, 1), (2, .4), (3, .2), (4, .1))) * np.exp(-t / 1.5)


def test_tempo_click_128(tmp_path):
    from roccia_music.research.analyze import tempo
    r = tempo(_clicks(tmp_path / "c.wav"))
    assert abs(r["bpm"] - 128) <= 0.5
    assert 64 in [round(a) for a in r["alternatives"]]


def test_key_g_minor(tmp_path):
    from roccia_music.research.analyze import key
    chords = [[43, 55, 58, 62], [36, 48, 51, 55], [38, 50, 54, 57], [43, 55, 58, 62]]   # Gm Cm D Gm
    x = np.concatenate([sum(_note(m, 1.0) for m in c) for c in chords * 4])
    sf.write(tmp_path / "gm.wav", x / np.abs(x).max() / 2, SR)
    assert key(str(tmp_path / "gm.wav"))["key"] == "G minor"


def test_form_quiet_loud_quiet(tmp_path):
    from roccia_music.research.analyze import form
    rng = np.random.default_rng(1)

    def sec(a, bars):
        y = a * rng.standard_normal(int(bars * 2.0 * SR))
        for b in range(bars * 4):
            s = int(b * 0.5 * SR); L = int(0.1 * SR)
            y[s:s + L] += 3 * a * np.sin(2 * np.pi * 55 * np.arange(L) / SR) * np.exp(-np.arange(L) / (0.03 * SR))
        return y
    x = np.concatenate([sec(0.02, 8), sec(0.2, 8), sec(0.02, 8)])
    sf.write(tmp_path / "f.wav", x, SR)
    r = form(str(tmp_path / "f.wav"), bpm=120)
    assert len(r["sections"]) == 3
    assert [s["label"] for s in r["sections"]] == ["intro", "drop", "outro"]
    assert [s["start_bar"] for s in r["sections"]] == [0, 8, 16]


def test_drum_pattern_four_on_the_floor(tmp_path):
    from roccia_music.research.analyze import drum_pattern
    n = int(8 * SR)
    x = np.zeros(n)
    L = int(0.15 * SR)
    kick = np.sin(2 * np.pi * 55 * np.arange(L) / SR) * np.exp(-np.arange(L) / (0.04 * SR))
    for b in range(16):
        s = int(b * 0.5 * SR)
        x[s:s + L] += 0.8 * kick
    sf.write(tmp_path / "k.wav", x, SR)
    r = drum_pattern(str(tmp_path / "k.wav"), 120, bars=[0, 1], offset_s=0.0)
    assert r["kick"][0] == "x...x...x...x..." and r["kick"][1] == "x...x...x...x..."


def test_reference_report_runs(tmp_path):
    from roccia_music.research.analyze import reference_report
    r = reference_report(_clicks(tmp_path / "c.wav", seconds=20), out_dir=str(tmp_path / "rep"))
    assert abs(r["tempo"]["bpm"] - 128) <= 0.5 and r["form"]["sections"] and (tmp_path / "rep" / "reference_report.json").exists()
