"""Small in-memory master checks for audio without a usable LUFS block."""
import unittest

import numpy as np
from pedalboard import HighpassFilter

from roccia_music.core.audio import SR
from roccia_music.engine.master import master
from roccia_music.measure.loudness import SILENCE, true_peak_db


class ShortMasterTests(unittest.TestCase):
    def check_clip(self, audio, status, ceiling=-2.0):
        before = HighpassFilter(25)(audio.astype(np.float32), SR).astype(np.float64)
        out, info = master(audio, {"console": False, "ceiling_db": ceiling})
        self.assertEqual(info["lufs"], SILENCE)
        self.assertEqual(info["lufs_status"], status)
        self.assertEqual(info["iterations"], 0)
        self.assertEqual(info["push_db"], 0.0)
        self.assertEqual(out.shape, audio.shape)
        self.assertEqual(info["true_peak_db"], round(true_peak_db(out), 2))
        if status == "silent":
            self.assertEqual(info["true_peak_db"], SILENCE)
            self.assertEqual(info["trim_db"], 0.0)
            np.testing.assert_array_equal(out, audio)
            return
        self.assertNotIn("silent", " ".join(info["warnings"]))
        delta = min(0.0, ceiling - true_peak_db(before))
        self.assertAlmostEqual(info["trim_db"], delta, delta=3e-5)
        self.assertLessEqual(true_peak_db(out), ceiling + 1e-9)
        if delta < 0:
            self.assertAlmostEqual(true_peak_db(out), ceiling, delta=3e-5)
            np.testing.assert_allclose(out, before * 10 ** (delta / 20), rtol=4e-6, atol=1e-12)
        else:
            np.testing.assert_array_equal(out, before)

    def test_silence(self):
        for size in (2400, SR // 2):
            self.check_clip(np.zeros((2, size)), "silent")

    def test_short_impulse_over_ceiling_preserves_stereo_ratio(self):
        x = np.zeros((2, 2400))
        x[:, 0] = [1.5, -.8]
        self.check_clip(x, "too_short")

    def test_short_impulse_below_ceiling_unchanged(self):
        x = np.zeros((2, 2400))
        x[:, 40] = [.08, .1]
        self.check_clip(x, "too_short")

    def test_intersample_peak_is_trimmed(self):
        x = np.zeros((2, 2400))
        x[:, 120:122] = .74
        filtered = HighpassFilter(25)(x.astype(np.float32), SR)
        self.assertLess(np.abs(filtered).max(), 10 ** (-2 / 20))
        self.assertGreater(true_peak_db(filtered), -2)
        self.check_clip(x, "too_short")

    def test_peak_at_end_of_incomplete_final_block(self):
        x = np.zeros((2, 21100))
        x[1, -1] = -1.25
        self.check_clip(x, "below_gate")

    def test_below_gate_nonzero_signal_has_real_peak_and_no_makeup(self):
        x = np.zeros((2, SR // 2))
        x[0, 100] = 1e-6
        self.check_clip(x, "below_gate")


if __name__ == "__main__":
    unittest.main()
