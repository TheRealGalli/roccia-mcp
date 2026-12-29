"""Numerical reference checks for bounded-memory meters, including overlap and sparse hops."""
import unittest

import numpy as np

from roccia_music.measure.filters import fftfilt, filt, first_order
from roccia_music.measure.loudness import _k_power, _meter_windows, _windows, integrated_lufs, short_term_lufs, true_peak_db
from roccia_music.measure.stereo import side_below_db


class MeterBlocks(unittest.TestCase):
    def test_overlap_longer_than_block_and_short_last_block(self):
        rng = np.random.default_rng(7)
        audio = rng.normal(size=(2, 271))
        for taps, block in ((1, 23), (65, 7), (15, 128), (2, 1), (101, 1024)):
            h = rng.normal(size=taps)
            expected = np.stack([np.convolve(channel, h)[:271] for channel in audio])
            np.testing.assert_allclose(fftfilt(audio, h, block), expected, atol=1e-12)

    def test_meter_matches_full_reference_at_unaligned_hops(self):
        x = np.random.default_rng(41).normal(size=(2, 251009)) * .2
        x[:, 49152:49155] = .94
        for sr in [44100, 48000]:
            full = _k_power(x, sr)
            for win, hop in [(int(.4*sr), sr//10), (3*sr, 7111), (sr, sr*3+13), (300000, 900)]:
                measured = _meter_windows(x, sr, win, hop)
                np.testing.assert_allclose(measured, _windows(full, win, hop), rtol=2e-10, atol=1e-12)

    def test_side_ratio_unchanged(self):
        rng = np.random.default_rng(56)
        x = rng.normal(size=(2, 151337))
        lp = first_order("lp", 150)
        a, b = filt(x, [lp, lp])
        expected = 10*np.log10(np.mean((a-b)**2)/(np.mean((a+b)**2)+1e-12)+1e-12)
        self.assertAlmostEqual(side_below_db(x), expected, places=10)

    def test_invalid_floats_at_boundaries_never_count_as_silence(self):
        for size in (1, 65537):
            x = np.zeros((2, size))
            x[1, -1] = np.nan
            for meter in (integrated_lufs, short_term_lufs, true_peak_db, side_below_db):
                with self.assertRaises(ValueError):
                    meter(x)
