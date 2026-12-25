"""Small, self-contained renders exercising the granular voice without external assets."""
import numpy as np
import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.fx.cine_grains import synth

SR = 48000
T = np.arange(19201) / SR
KINDS = ("freeze", "swarm", "fracture")


def voice(kind, source, pitch=0, seed=3):
    return synth(kind, T, SR, 53, np.random.default_rng(seed), .77, .48, .57, source, pitch)


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("pitch", [-24, 24])
def test_sparse_transients_survive_and_do_not_click_at_boundaries(kind, pitch):
    x = np.zeros((2, SR), dtype=np.float32)
    x[:, -1] = 1
    y = voice(kind, x, pitch)
    assert np.isfinite(y).all() and y.shape == (2, len(T)) and y.dtype == np.float32
    assert np.max(np.abs(y)) == pytest.approx(1)
    assert not np.any(y[:, [0, -1]])
    assert np.count_nonzero(x) == 2


@pytest.mark.parametrize("kind", KINDS)
def test_granular_determinism_and_stereo(kind):
    x = np.tile(np.sin(2 * np.pi * 390 * T), (2, 1))
    y = voice(kind, x)
    np.testing.assert_array_equal(y, voice(kind, x))
    assert np.std(y - voice(kind, x, seed=27)) > .01
    assert np.std(y[0] - y[1]) > .001
    assert np.std(y.mean(axis=0)) > .02


def test_freeze_holds_transposed_spectrum():
    x = np.tile(np.sin(2 * np.pi * 390 * T), (2, 1))
    for pitch in (-12, 0, 12):
        y = voice("freeze", x, pitch)
        spec = np.abs(np.fft.rfft(y.mean(axis=0)))
        peak = np.argmax(spec) * SR / len(T)
        assert peak == pytest.approx(390 * 2 ** (pitch / 12), abs=12)


@pytest.mark.parametrize("value", [0.0, .42, float("nan")])
def test_refuse_missing_signal(value):
    with pytest.raises(RocciaError):
        voice("swarm", np.full((2, len(T)), value))
