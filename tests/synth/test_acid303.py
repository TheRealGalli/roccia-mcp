import math

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.synth.voices import acid303


def _f0(x: np.ndarray, lo: float, hi: float) -> float:
    """strongest spectral peak between lo and hi Hz (Hann, zero-padded, parabolic interpolation)"""
    n = len(x)
    nfft = 1 << (int(math.log2(n)) + 4)
    s = np.abs(np.fft.rfft(x * np.hanning(n), nfft))
    f = np.fft.rfftfreq(nfft, 1 / SR)
    i0, i1 = np.searchsorted(f, lo), np.searchsorted(f, hi)
    i = i0 + int(np.argmax(s[i0:i1]))
    a, b, c = np.log(s[i - 1:i + 2] + 1e-30)
    return float(f[i] + 0.5 * (a - c) / (a - 2 * b + c) * (f[1] - f[0]))


def _cents(f, ref):
    return 1200 * math.log2(f / ref)


def test_shape_length_determinism():
    steps = [("A1", 0, 0.2, True), ("C2", 0.25, 0.2, False, True), ("D2", 0.5, 0.4)]
    x = acid303.render(steps, bpm=120, tail_s=0.25)
    assert x.shape == (2, int(round((0.9 * 0.5 + 0.25) * SR)))
    assert x.dtype == np.float64 and np.isfinite(x).all() and np.max(np.abs(x)) <= 1.0
    assert np.array_equal(x, acid303.render(steps, bpm=120, tail_s=0.25))
    assert np.array_equal(x[0], x[1])
    assert not np.array_equal(x, acid303.render(steps, bpm=120, tail_s=0.25, seed=5))
    y = acid303.render(steps, bpm=120, length_beats=4, tail_s=0)
    assert y.shape[1] == int(round(4 * 0.5 * SR))


@pytest.mark.parametrize("wave", [0.0, 1.0])
def test_pitch_accuracy(wave):
    x = acid303.render([(45, 0, 2.0)], bpm=120, preset=None, cutoff=900, resonance=0.2, env_mod=0.0, wave=wave)[0]
    f = _f0(x[int(0.1 * SR):int(0.9 * SR)], 90, 130)                # A2 = 110 Hz
    assert abs(_cents(f, 110.0)) < 5


def test_slide_glides_continuously_and_lands():
    steps = [(45, 0, 0.25, False, True), (57, 0.25, 1.5)]          # A2 tied into A3
    c = acid303.control(steps, bpm=120)
    n1 = int(0.25 * 0.5 * SR)
    hz = c["hz"][n1:n1 + int(0.08 * SR)]
    assert np.all(np.diff(hz) >= 0) and np.max(np.diff(c["hz"][: n1 + 5000])) < 2.0   # no jump, monotonic
    mid = c["hz"][n1 + int(0.012 * SR)]
    assert 115 < mid < 215                                          # halfway-ish after one time constant
    assert abs(_cents(c["hz"][n1 + int(0.08 * SR)], 220.0)) < 5    # landed within ~60-80 ms
    assert c["gate"][n1 - 1] == 1 and c["gate"][n1] == 1           # tied: gate never closes
    x = acid303.render(steps, bpm=120, preset=None, cutoff=900, resonance=0.2, env_mod=0.0)[0]
    assert abs(_cents(_f0(x[n1 + int(0.15 * SR):n1 + int(0.7 * SR)], 180, 260), 220.0)) < 5
    # without slide the pitch jumps at the second note
    c2 = acid303.control([(45, 0, 0.25), (57, 0.25, 1.5)], bpm=120)
    assert c2["hz"][n1] == pytest.approx(220.0)


def test_accent_raises_peak():
    steps = [("A1", 0, 0.25), ("A1", 1, 0.25, True)]
    x = acid303.render(steps, bpm=120, preset="classic")[0]
    beat = int(0.5 * SR)
    normal, accented = np.max(np.abs(x[:beat])), np.max(np.abs(x[beat:2 * beat]))
    assert accented > normal * 1.5


@pytest.mark.parametrize("preset", sorted(acid303.PRESETS))
def test_presets_and_extremes_are_finite(preset):
    x = acid303.render(acid303.DEMO_PATTERN[:6], bpm=140, preset=preset, tail_s=0.1)
    assert np.isfinite(x).all() and 0.05 < np.max(np.abs(x)) <= 1.0


def test_resonance_one_and_automation():
    x = acid303.render(acid303.DEMO_PATTERN[:8], bpm=140, resonance=1.0, drive=4.0, cutoff=5000,
                       automation={"cutoff": [(0, 200), (2, 8000)], "resonance": [(0, 1.0), (2, 1.0)]})
    assert np.isfinite(x).all() and np.max(np.abs(x)) <= 1.0
    sub = np.abs(x[0][np.abs(x[0]) > 0])
    assert sub.size == 0 or sub.min() > 1e-30                       # no denormals


def test_bad_input():
    with pytest.raises(RocciaError):
        acid303.render([("A1", 0)], bpm=120)
    with pytest.raises(RocciaError):
        acid303.render([("A1", 0, 0.25)], preset="nope")
    with pytest.raises(RocciaError):
        acid303.render([("A1", 0, 0.25)], automation={"wave": [(0, 1)]})
    assert np.max(np.abs(acid303.render([], bpm=120, tail_s=0.1))) == 0.0


def test_chunked_processing_is_seamless(monkeypatch):
    """the per-sample loops run in chunks (bounded RAM on long renders); chunk size must not change the audio"""
    steps = acid303.DEMO_PATTERN[:8]
    ref = acid303.render(steps, bpm=140, preset="hardtekk")
    monkeypatch.setattr(acid303, "_CH", 777)
    x = acid303.render(steps, bpm=140, preset="hardtekk")
    assert np.max(np.abs(x - ref)) < 1e-6
