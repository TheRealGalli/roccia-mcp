"""Signal invariants for the dry V7 spectral instruments."""
import numpy as np
import pytest

from roccia_music.fx.cine_spectral import synth

SR = 48000


def _render(kind, seed, root=56, knobs=(.62, .58, .55)):
    # Deliberately leave a partial FFT frame at the end.
    t = np.arange(19217) / SR
    return synth(kind, t, SR, root, np.random.default_rng(seed), *knobs)


@pytest.mark.parametrize("kind", ["choir", "texture", "signal"])
@pytest.mark.parametrize("root,setting", [(20.6, 0), (196, 1)])
def test_extremes(kind, root, setting):
    y = _render(kind, 33, root, (setting,) * 3)
    assert y.shape == (2, 19217)
    assert y.dtype == np.float32
    assert np.isfinite(y).all()
    assert np.max(np.abs(y)) == 1
    assert np.all(y[:, [0, -1]] == 0)
    assert np.std(y.mean(axis=0)) > .045
    assert np.std(y[0] - y[1]) > .01


@pytest.mark.parametrize("kind", ["choir", "texture", "signal"])
def test_repeatable_but_variable(kind):
    y = _render(kind, 26)
    np.testing.assert_array_equal(y, _render(kind, 26))
    assert np.std(y - _render(kind, 27)) > .02
    for control in range(3):
        knobs = [.62, .58, .55]
        knobs[control] = .05
        assert np.std(y - _render(kind, 26, knobs=knobs)) > .002
