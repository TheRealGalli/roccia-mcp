"""Tail timing and fold-down should respect both channels."""
import unittest

import numpy as np

from roccia_music.measure.phone import phone_check
from roccia_music.measure.rhythm import tail_after_end
from roccia_music.measure.spectrum import power_spectrum
from roccia_music.measure.stereo import correlation


class StereoTests(unittest.TestCase):
    def test_tail_survives_mono_cancellation_and_block_edges(self):
        for i in [0, 48000, 65535, 65536, 119999]:
            x = np.zeros((2, 120000))
            x[:, i] = (.25, -.25)
            self.assertEqual(tail_after_end(x, 1), i/48000-1)
            x[:, i] = (.004, 0)
            self.assertEqual(tail_after_end(x, 1), i/48000-1)
            x[:, i] = (.003, 0)
            self.assertIsNone(tail_after_end(x, 1))

    def test_fold_down_matches_channel_reference(self):
        x = np.random.default_rng(788).normal(size=(2, 97991))
        x[0] += .2 * x[1]
        f, mid = power_spectrum(x)
        reference = (power_spectrum(x[0])[1] + power_spectrum(x[1])[1])/2
        audible = (f >= 20) & (f <= 20000)
        expected = 10*np.log10(mid[audible].sum()/reference[audible].sum())
        self.assertAlmostEqual(phone_check(x)["mono_vs_stereo_db"], expected, delta=.005)
        self.assertAlmostEqual(correlation(x), np.corrcoef(x)[0, 1], places=12)
