"""Signal checks for the three dry cinematic voices."""
import numpy as np
import pytest

from roccia_music.fx.cine_brass import synth

SR = 48000


def voice(kind, hz=55, seconds=.4, seed=133, macros=(.7, .7, .7)):
    return synth(kind, np.arange(round(seconds * SR)) / SR, SR, hz, np.random.default_rng(seed), *macros)


@pytest.mark.parametrize("kind", ("braam", "growl", "impact"))
@pytest.mark.parametrize("hz,m", ((21, 0), (196, 1)))
def test_seed_range_and_edges(kind, hz, m):
    x = voice(kind, hz, macros=(m, m, m))
    assert x.shape == (2, 19200)
    assert x.dtype == np.float32
    assert np.isfinite(x).all()
    assert not x[:, [0, -1]].any()
    assert np.max(np.abs(x)) == pytest.approx(1)
    assert np.std(x.mean(0)) > .05
    assert np.std(x[0] - x[1]) > .01
    np.testing.assert_array_equal(x, voice(kind, hz, macros=(m, m, m)))
    assert np.std(x - voice(kind, hz, seed=98, macros=(m, m, m))) > .03


def test_brass_opens_while_the_bottom_stays_centered():
    x = voice("braam", seconds=2)

    def spectrum(window):
        return np.abs(np.fft.rfft(window * np.hanning(window.shape[-1]))) ** 2

    # Compare windows of 0.5 s, each frequency bin is 2 Hz.
    before, after = spectrum(x[:, 4800:28800]), spectrum(x[:, -28800:-4800])
    assert after[:, 1000:].sum() > before[:, 1000:].sum() * 8
    mid, side = spectrum(x.mean(0)), spectrum(.5 * (x[0] - x[1]))
    assert mid[:180].sum() > 25 * side[:180].sum()


def test_impact_releases_and_growl_swells():
    hit = voice("impact", 41, 1)
    throat = voice("growl", 65, 1)
    assert hit[:, :9600].std() > 4 * hit[:, -9600:].std()
    assert throat[:, 19200:28800].std() > 2 * throat[:, -4800:].std()
