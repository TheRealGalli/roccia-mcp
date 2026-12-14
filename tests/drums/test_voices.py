import time

import numpy as np
import pytest

from roccia_music.core import SR
from roccia_music.drums import voices


def _tail_hz(x: np.ndarray, sr: int = SR, lo_db: float = -45, hi_db: float = -12) -> float:
    """Fundamental of the decaying tail by interpolated upward zero crossings (window between hi_db and lo_db)."""
    m = x[0]
    pk = np.abs(m).max()
    w = int(0.02 * sr)
    env = np.abs(m[:len(m) // w * w]).reshape(-1, w).max(1)
    ok = np.nonzero((env < pk * 10 ** (hi_db / 20)) & (env > pk * 10 ** (lo_db / 20)))[0]
    s = m[ok[0] * w:(ok[-1] + 1) * w]
    z = np.nonzero((s[:-1] < 0) & (s[1:] >= 0))[0]
    t = z + (-s[z]) / (s[z + 1] - s[z])
    return (len(t) - 1) / ((t[-1] - t[0]) / sr)


def _ok(x: np.ndarray):
    assert x.ndim == 2 and x.shape[0] == 2 and x.dtype == np.float64
    assert np.isfinite(x).all()
    assert np.abs(x).max() <= 1.0
    assert np.array_equal(x[0], x[1])


CALLS = [
    lambda s: voices.kick(50.0, model="analog", seed=s),
    lambda s: voices.kick(55.0, model="synthetic", seed=s),
    lambda s: voices.snare(200.0, model="analog", seed=s),
    lambda s: voices.snare(200.0, model="synthetic", seed=s),
    lambda s: voices.hat(model="square", seed=s),
    lambda s: voices.hat(model="ring", decay=0.5, seed=s),
    lambda s: voices.fm_drum(300.0, fm_amount=0.8, decay=0.2, noise=0.7, seed=s),
]


@pytest.mark.parametrize("call", CALLS)
def test_deterministic_finite_and_bounded(call):
    a = call(3)
    voices._CACHE.clear()
    b = call(3)
    assert np.array_equal(a, b)                                   # bit-identical for the same seed, cache or not
    _ok(a)
    assert 0.03 * SR < a.shape[1] <= 3.0 * SR
    assert abs(np.abs(a).max() - 10 ** (-1 / 20)) < 1e-9          # normalised to -1 dBFS


def test_seed_changes_noisy_voices_only():
    assert not np.array_equal(voices.snare(seed=1), voices.snare(seed=2))
    assert not np.array_equal(voices.hat(seed=1, noisiness=0.6), voices.hat(seed=2, noisiness=0.6))
    assert np.array_equal(voices.kick(seed=1), voices.kick(seed=2))   # the analog kick has no noise


@pytest.mark.parametrize("model,freq,decay", [("analog", 45.0, 0.5), ("analog", 62.0, 0.8), ("synthetic", 50.0, 0.8)])
def test_kick_tail_pitch(model, freq, decay):
    y = voices.kick(freq, model=model, decay=decay)
    cents = 1200 * np.log2(_tail_hz(y) / freq)
    assert abs(cents) < 5.0


def test_fm_drum_settles_on_freq():
    y = voices.fm_drum(95.0, fm_amount=0.2, decay=0.5, noise=0.5)
    assert abs(1200 * np.log2(_tail_hz(y) / 95.0)) < 5.0


def test_decay_lengthens_and_other_rates():
    short, long_ = voices.hat(decay=0.1), voices.hat(decay=0.6)
    assert long_.shape[1] > 2 * short.shape[1]
    y = voices.kick(50.0, sr=44100)
    _ok(y)
    assert abs(1200 * np.log2(_tail_hz(y, 44100) / 50.0)) < 5.0


def test_raw_level_and_presets():
    x = voices.kick(50.0, normalize=False, accent=0.3)
    _ok(x)
    for name in voices.PRESETS:
        _ok(voices.preset(name))
    _ok(voices.preset("hardtekk_kick", freq=48.0, decay=0.3))
    with pytest.raises(ValueError):
        voices.preset("nope")
    with pytest.raises(ValueError):
        voices.kick(model="nope")


def test_one_bar_renders_fast():
    voices._CACHE.clear()
    t0 = time.perf_counter()
    bar = np.zeros((2, 2 * SR))                                   # 4/4 at 120 BPM
    for i in range(16):
        hits = [voices.hat(decay=0.1 if i % 4 != 2 else 0.5, accent=0.6 + 0.4 * (i % 2 == 0))]
        if i % 4 == 0:
            hits.append(voices.kick(50.0, decay=0.5))
        if i % 8 == 4:
            hits.append(voices.snare(190.0, snappy=0.7))
        for h in hits:
            at = i * SR // 8
            n = min(h.shape[1], bar.shape[1] - at)
            bar[:, at:at + n] += 0.5 * h[:, :n]
    assert time.perf_counter() - t0 < 1.0
    assert np.isfinite(bar).all()


def test_hat_metal_is_band_limited():
    """The six-square 808 bank at hat pitch: energy off the true partials (aliases) stays well below the partials."""
    n, f0 = 2 * SR, 2 * 3000.0 / 48000.0
    x = voices._square_noise(f0, n)
    spec = np.abs(np.fft.rfft((x - x.mean()) * np.blackman(n))) ** 2
    fr = np.fft.rfftfreq(n, 1 / 48000)
    mask = np.zeros(len(spec), bool)
    for r in (1.0, 1.304, 1.466, 1.787, 1.932, 2.536):
        k = 1
        while k * f0 * r * 48000 < 24000:
            mask |= np.abs(fr - k * f0 * r * 48000) < 4
            k += 2
    sel = fr < 23500
    assert 10 * np.log10(spec[sel & ~mask].sum() / spec[sel & mask].sum()) < -30


def test_synthetic_kick_drive():
    clean = voices.kick(52.0, model="synthetic", drive=0.0)
    hard = voices.kick(52.0, model="synthetic", drive=1.0)
    _ok(hard)
    assert not np.array_equal(clean, hard)

    def upper(y):                                                  # share of energy above 150 Hz
        s = np.abs(np.fft.rfft(y[0])) ** 2
        return s[np.fft.rfftfreq(y.shape[1], 1 / SR) > 150].sum() / s.sum()
    assert upper(hard) > 2 * upper(clean)
