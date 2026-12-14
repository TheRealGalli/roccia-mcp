import time as _time

import numpy as np
import pytest

from roccia_music.core import SR
from roccia_music.fx import multiband as mb


def _noise(seconds, amp=0.3, seed=0):
    return amp * np.random.default_rng(seed).standard_normal((2, int(seconds * SR)))


def _db(x):
    return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)


def _hit_with_tail(seconds=1.5):
    """Loud 0.3 s noise burst, then a quiet decaying tail (like a reverb tail) around -55 dB."""
    n = int(seconds * SR)
    x = _noise(seconds, 1.0, seed=3)
    env = np.full(n, 0.002)
    k = int(0.3 * SR)
    env[:k] = 0.5
    env[k:] *= np.exp(-np.arange(n - k) / SR * 1.0)
    return x * env


def test_bands_sum_flat():
    x = _noise(0.5)
    b = mb.split_bands(x, (120, 2500))
    assert b.shape == (3, 2, x.shape[1])
    assert np.max(np.abs(b.sum(0) - x)) < 1e-9
    # spectrum of the sum flat within 0.1 dB, and each band really splits the spectrum
    S = np.abs(np.fft.rfft(b.sum(0)[0])) / (np.abs(np.fft.rfft(x[0])) + 1e-12)
    assert np.max(np.abs(20 * np.log10(S[10:]))) < 0.1
    f = np.fft.rfftfreq(x.shape[1], 1 / SR)
    lowE = np.abs(np.fft.rfft(b[0, 0] * np.hanning(x.shape[1]))) ** 2
    assert lowE[f > 1000].sum() < 1e-6 * lowE.sum()


@pytest.mark.parametrize("preset", sorted(mb.PRESETS))
def test_depth_zero_and_neutral_are_flat(preset):
    x = _noise(0.4, 0.2)
    y = mb.ott(x, preset, depth=0.0, in_gain_db=0.0, out_gain_db=0.0)
    assert np.allclose(y, x)
    bands = {k: {"gain_db": 0.0} for k in mb.BAND_NAMES}
    y2 = mb.ott(x, preset, upward=0.0, downward=0.0, in_gain_db=0.0, out_gain_db=0.0, bands=bands, depth=1.0)
    assert abs(_db(y2) - _db(x)) < 0.1
    assert np.max(np.abs(y2 - x)) < 1e-9


def test_upward_lifts_quiet_tail():
    x = _hit_with_tail()
    tail = slice(int(0.6 * SR), int(1.4 * SR))
    off = mb.ott(x, "ott", upward=0.0, out_gain_db=0.0, ceiling_db=6, auto_gain=False)
    on = mb.ott(x, "ott", upward=1.0, out_gain_db=0.0, ceiling_db=6, auto_gain=False)
    assert _db(on[:, tail]) - _db(off[:, tail]) > 6.0
    up = mb.ott(x, "upward_only", ceiling_db=6, auto_gain=False)
    assert _db(up[:, tail]) - _db(x[:, tail]) > 4.0


def test_downward_squashes_loud():
    x = _noise(0.5, 0.5)
    y = mb.ott(x, "ott", upward=0.0, out_gain_db=0.0,
               bands={k: {"gain_db": 0.0} for k in mb.BAND_NAMES}, ceiling_db=6, auto_gain=False)
    assert _db(y) < _db(x) - 6


@pytest.mark.parametrize("preset", sorted(mb.PRESETS))
def test_finite_peak_length_determinism(preset):
    x = _hit_with_tail(0.8) * 4
    y = mb.ott(x, preset)
    assert y.shape == x.shape
    assert np.all(np.isfinite(y))
    assert np.max(np.abs(y)) <= 1.0
    assert np.array_equal(y, mb.ott(x, preset))


def test_silence_and_mono_and_nan():
    z = mb.ott(np.zeros((2, SR // 4)))
    assert np.all(z == 0)
    m = mb.ott(np.sin(np.linspace(0, 200, SR // 4)) * 0.3)
    assert m.shape == (2, SR // 4)
    bad = _noise(0.2)
    bad[0, 100] = np.nan
    assert np.all(np.isfinite(mb.ott(bad)))
    with pytest.raises(ValueError):
        mb.ott(bad, "nope")
    with pytest.raises(ValueError):
        mb.ott(bad, bands={"sub": {}})


def test_cpu_under_half_realtime():
    x = _noise(30.0, 0.2)
    t = _time.perf_counter()
    mb.ott(x, "ott")
    assert _time.perf_counter() - t < 15.0


def test_hits_do_not_spike_over_squashed_body():
    """Downward look-ahead: white-noise bursts out of a -50 dB tail (worst case) must not jump far over 0 dBFS
    before the limiter. Without look-ahead they reached +14.8 dBFS (and +9 dBFS on the demo beat, which forced
    ~9 dB of limiting and pumped it); with it about +7.5 here and under +0.5 on the beat."""
    n = int(1.8 * SR)
    x = _noise(1.8, 1.0, seed=5)
    env = np.full(n, 0.003)
    for k in range(4):
        i = int((0.1 + 0.43 * k) * SR)
        env[i:i + int(0.15 * SR)] = 0.5 * np.exp(-np.arange(int(0.15 * SR)) / SR * 18)
    y = mb.ott(x * env, "ott", limit=False, ceiling_db=40)
    assert 20 * np.log10(np.max(np.abs(y))) < 10.0
