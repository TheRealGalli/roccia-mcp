import math

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.synth.voices import phisem


def _centroid(x: np.ndarray, sr: int = SR) -> float:
    m = x.mean(0)
    s = np.abs(np.fft.rfft(m)) ** 2
    f = np.fft.rfftfreq(len(m), 1 / sr)
    return float((f * s).sum() / s.sum())


@pytest.mark.parametrize("kind", sorted(phisem.KINDS))
def test_every_kind_shape_finite_peak(kind):
    x = phisem.shaker(kind, 4, bpm=140, seed=1)
    assert x.ndim == 2 and x.shape[0] == 2 and x.dtype == np.float64
    assert x.shape[1] > int(3 * 0.25 * 60 / 140 * SR)
    assert np.isfinite(x).all()
    assert 0.02 < np.max(np.abs(x)) <= 1.0
    tiny = np.abs(x[x != 0])
    assert tiny.size == 0 or tiny.min() > 1e-30             # no denormals


def test_deterministic_and_seed_changes_hits():
    a = phisem.shaker("maraca", 8, bpm=120, seed=7)
    assert np.array_equal(a, phisem.shaker("maraca", 8, bpm=120, seed=7))
    b = phisem.shaker("maraca", 8, bpm=120, seed=8)
    assert a.shape == b.shape and not np.allclose(a, b)


def test_hits_are_not_repeats():
    # two equal-velocity 16ths of the same render must differ (stochastic collisions)
    x = phisem.shaker("cabasa", 4, bpm=120, groove=(1.0,), humanize=0.0, seed=3, tail_s=0.2)
    hop = int(round(0.25 * 0.5 * SR))
    h1, h2 = x[0, hop:2 * hop], x[0, 2 * hop:3 * hop]
    assert np.abs(h1).max() > 0 and np.abs(h2).max() > 0
    assert np.corrcoef(h1, h2)[0, 1] < 0.5


def test_length_tail_and_explicit_times():
    x = phisem.shaker("tambourine", [0, 1, (2, 0.5)], bpm=60, tail_s=0.5)
    assert x.shape[1] == int(2 * SR + round(0.5 * SR)) + 1
    y = phisem.shaker("tambourine", [0, 1], bpm=60, length_s=1.25)
    assert y.shape[1] == int(round(1.25 * SR)) and abs(y[:, -1]).max() < 1e-6
    assert phisem.shaker("maraca", 0, length_s=0.1).shape == (2, int(round(0.1 * SR)))


def test_no_clipping_on_dense_hard_pattern():
    x = phisem.shaker("sleighbells", 32, bpm=180, step=0.125, intensity=1.0, groove=(4.0,), seed=2)
    assert np.max(np.abs(x)) <= 1.0 and np.isfinite(x).all()


def test_centroid_ranking():
    sleigh = _centroid(phisem.shaker("sleighbells", 4, bpm=120, seed=0))
    maraca = _centroid(phisem.shaker("maraca", 4, bpm=120, seed=0))
    water = _centroid(phisem.shaker("water", 4, bpm=120, seed=0))
    assert sleigh > maraca > water


def test_tune_brightens():
    lo = _centroid(phisem.shaker("tambourine", 4, tune=-7, seed=0))
    hi = _centroid(phisem.shaker("tambourine", 4, tune=7, seed=0))
    assert hi > lo


@pytest.mark.parametrize("tune", [0.0, 7.0, -5.0])
def test_resonance_pitch_within_5_cents(tune):
    ref = 2800.0 * 2 ** (tune / 12)
    a1, a2 = phisem.resonator_coeffs(ref, 0.995, SR)
    pole = math.acos(-a1 / (2 * math.sqrt(a2))) * SR / (2 * math.pi)
    assert abs(1200 * math.log2(pole / ref)) < 0.01
    # rendered: bamboo tube without detune, averaged power spectrum peak
    nfft = 1 << 19
    acc = 0.0
    for s in range(4):
        x = phisem.shaker("bamboo", 1, vary=0.0, tune=tune, width=0.0, seed=s, tail_s=0.6)[0]
        acc = acc + np.abs(np.fft.rfft(x * np.hanning(len(x)), nfft)) ** 2
    f = np.fft.rfftfreq(nfft, 1 / SR)
    i0, i1 = np.searchsorted(f, ref * 0.93), np.searchsorted(f, ref * 1.07)
    i = i0 + int(np.argmax(acc[i0:i1]))
    a, b, c = np.log(acc[i - 1:i + 2])
    fp = f[i] + 0.5 * (a - c) / (a - 2 * b + c) * (f[1] - f[0])
    assert abs(1200 * math.log2(fp / ref)) < 5.0


def test_other_sample_rate():
    x = phisem.shaker("maraca", 2, bpm=120, sr=44100, seed=0, tail_s=0.1)
    assert x.shape[1] == int(round(0.125 * 44100 + 0.1 * 44100)) + 1 and np.max(np.abs(x)) <= 1.0


@pytest.mark.parametrize("name", sorted(phisem.PRESETS))
def test_presets_render(name):
    x = phisem.render(4, bpm=130, preset=name, seed=5)
    assert x.shape[0] == 2 and np.isfinite(x).all() and 0.01 < np.max(np.abs(x)) <= 1.0
    assert np.array_equal(x, phisem.render(4, bpm=130, preset=name, seed=5))


def test_errors_and_listing():
    with pytest.raises(RocciaError):
        phisem.shaker("cowbell", 1)
    with pytest.raises(RocciaError):
        phisem.render(1, preset="nope")
    with pytest.raises(RocciaError):
        phisem.shaker("maraca", ["x"])
    assert set(phisem.kinds()) == set(phisem.KINDS)
    assert 3 <= len(phisem.presets()) <= 6


def test_guiro_velocity_is_linear():
    full = np.max(np.abs(phisem.shaker("guiro", [(0, 1.0)], humanize=0, seed=4)))
    half = np.max(np.abs(phisem.shaker("guiro", [(0, 0.5)], humanize=0, seed=4)))
    assert 0.35 < half / full < 0.7                         # ~ -6 dB, not the cubic -18 dB


def test_no_click_at_the_end():
    # piled-up soft hits with a long decay: the tail must cover the accumulated energy
    x = phisem.shaker("maraca", 32, step=0.125, bpm=160, decay=1.0, groove=(0.15,), humanize=0, seed=1)
    assert np.abs(x[:, -480:]).max() < 1e-3
    y = phisem.shaker("tambourine", 4, tail_s=0.05, seed=1)   # explicit short tail -> faded, not cut
    assert np.abs(y[:, -1]).max() < 1e-6


def test_bamboo_no_low_end():
    m = phisem.shaker("bamboo", 1, intensity=1.0, seed=0).mean(0)
    s = np.abs(np.fft.rfft(m)) ** 2
    f = np.fft.rfftfreq(len(m), 1 / SR)
    assert 10 * np.log10(s[f < 150].sum() / s.sum()) < -45
    assert abs(m.mean()) < 1e-6
