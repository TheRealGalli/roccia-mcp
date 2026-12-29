"""Signal-only regression tests for boundary handling in spectral measurements."""
import unittest

import numpy as np

from roccia_music.measure.phone import phone_check
from roccia_music.measure.spectrum import HOP, NFFT, band_balance, power_spectrum, spectral_centroid


class SpectrumTest(unittest.TestCase):
    def test_impulses_have_equal_power_in_all_hop_phases(self):
        for length in (1, 23, NFFT, NFFT+1, 48000):
            for pos in {0, length-1, length//2, min(length-1, HOP//2)}:
                x = np.zeros(length)
                x[pos] = .85
                _, power = power_spectrum(x)
                np.testing.assert_allclose(power, .75 * .85 ** 2, atol=1e-12)
                self.assertGreater(min(band_balance(x)), -45)
                self.assertEqual(phone_check(x)["mono_vs_stereo_db"], 0)

    def test_tail_and_first_hit_across_fft_batches(self):
        x = np.zeros((2, HOP*130+200))
        x[0, 0] = 1
        x[1, -1] = 1
        self.assertAlmostEqual(phone_check(x)["mono_vs_stereo_db"], -3.01)
        self.assertAlmostEqual(spectral_centroid(x[1]), spectral_centroid(x[0]))

    def test_tones_and_silence(self):
        t = np.arange(6*48000) / 48000
        bands = band_balance(np.sin(2*np.pi*60*t))
        self.assertGreater(bands[1], -.1)
        self.assertLess(max(bands[3:]), -40.)
        self.assertAlmostEqual(spectral_centroid(np.sin(2*np.pi*1000*t)), 1000, delta=50)
        self.assertEqual(spectral_centroid(np.zeros(123)), 0)

    def test_invalid_signal_and_hop(self):
        for x in ([], [np.nan], [np.inf]):
            with self.assertRaises(ValueError):
                power_spectrum(np.array(x))
        with self.assertRaises(ValueError):
            power_spectrum(np.ones(4), nfft=4, hop=4)
