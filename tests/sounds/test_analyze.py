"""Acceptance 7C.5: analysis on generated signals."""
from __future__ import annotations

import math

import pytest

from .conftest import noise_hit, tone


def test_sine_98hz_is_g2(tmp_path, home):
    from roccia_music.sounds.analyze import analyze
    a = analyze(tone(tmp_path / "s.wav", 98.0, 1.0), clap=False)
    assert a["root_note"] == "G2"
    assert abs(a["root_midi"] - 43.0) * 100 <= 10          # within 10 cents
    assert a["duration_s"] == pytest.approx(1.0, abs=0.01)


@pytest.mark.parametrize("decay", [0.05, 0.12, 0.3])
def test_decaying_noise_t20(tmp_path, home, decay):
    from roccia_music.sounds.analyze import analyze
    a = analyze(noise_hit(tmp_path / "n.wav", decay, 2.5), clap=False)
    expected = decay * math.log(10) * 1000                  # amplitude e^(-t/tau) reaches -20 dB at tau*ln(10)
    assert a["t20_ms"] == pytest.approx(expected, rel=0.10)
    assert a["root_midi"] is None


def test_kick_like_glide_settles(tmp_path, home):
    import numpy as np
    import soundfile as sf

    from roccia_music.sounds.analyze import analyze
    sr = 48000
    t = np.arange(int(0.8 * sr)) / sr
    f = 49 + 150 * np.exp(-t / 0.02)
    x = 0.8 * np.sin(2 * np.pi * np.cumsum(f) / sr) * np.exp(-t / 0.3)
    sf.write(tmp_path / "k.wav", x, sr)
    a = analyze(str(tmp_path / "k.wav"), clap=False)
    assert a["root_note"] == "G1"
