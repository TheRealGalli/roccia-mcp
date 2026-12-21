"""Block boundaries must never be audible, even at the last incomplete frame."""
import numpy as np
import pytest

from roccia_music.engine import master as dsp


@pytest.mark.parametrize("size", [1, 481, 65536, 65537, 132019])
def test_master_limiter_blocks_are_transparent(monkeypatch, size):
    rng = np.random.default_rng(42)
    x = rng.normal(0, .35, (2, size))
    before = x.copy()
    # Reference: full-length soft clipping and gain interpolation.
    monkeypatch.setattr(dsp, "CHUNK", size + 1)
    clipped = dsp.soft_clip_os(x * 10 ** (6 / 20))
    peaks = dsp.frame_peaks(clipped)
    expected = clipped * dsp.limiter_gain(peaks, .85, size)
    monkeypatch.setattr(dsp, "CHUNK", 4096)
    result = dsp.push(x, 6, .85)
    np.testing.assert_array_equal(x, before)
    np.testing.assert_array_equal(result, expected)
