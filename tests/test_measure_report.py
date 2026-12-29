"""Small, in-memory regression probes for measurement reporting."""
import json
import unittest

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.measure.loudness import SILENCE
from roccia_music.measure.report import check_targets, compare, measure_array


class MeasureReportTests(unittest.TestCase):
    def test_silence_preserves_meter_compatibility_without_advice(self):
        silent = np.zeros((2, SR // 2))
        report = measure_array(silent, 120, {"drop": [0, 1]}, intro=[0, 0])
        self.assertEqual(report["total"]["lufs"], SILENCE)
        self.assertEqual(report["total"]["lufs_status"], "silent")
        self.assertEqual(report["sections"]["drop"]["lufs_status"], "silent")
        self.assertIsNone(report["sections"]["drop"]["bounce"])
        self.assertFalse(report["flags"])
        self.assertFalse(check_targets(report, {"lufs": -14, "drop_bands": [-10]*7, "bounce": [16, 25]}))
        json.dumps(report, allow_nan=False)

    def test_silent_drop_does_not_redirect_targets_to_loud_intro(self):
        song = np.zeros((2, SR))
        song[:, :SR//2] = .2*np.sin(np.arange(SR//2) * (2*np.pi*90/SR))
        report = measure_array(song, 120, {"start": [0, .25], "drop": [.25, .5]})
        self.assertEqual(report["total"]["lufs_status"], "ok")
        self.assertEqual(report["sections"]["drop"]["lufs_status"], "silent")
        self.assertFalse(check_targets(report, {"drop_bands": [-10]*7, "bounce": [16, 25]}))
        self.assertFalse(any("bounce" in message for message in report["flags"]))

    def test_short_impulse_still_has_a_peak_but_no_usable_integrated_lufs(self):
        click = np.zeros((2, 2400))
        click[:, 0] = 1
        report = measure_array(click, 120, {"drop": [0, 1]})
        self.assertEqual(report["total"]["lufs"], SILENCE)
        self.assertEqual(report["total"]["lufs_status"], "too_short")
        self.assertGreaterEqual(report["total"]["true_peak_db"], 0)
        self.assertTrue(any("true peak" in f for f in report["flags"]))
        self.assertFalse(check_targets(report, {"lufs": -14}))
        comparison = compare(click, np.zeros_like(click), 120)
        self.assertIsNone(comparison["deltas"]["lufs"])
        self.assertIsNone(comparison["deltas"]["true_peak_db"])
        self.assertIsNone(comparison["deltas"]["bands"])
        self.assertNotIn("close", str(comparison["summary"]))
        json.dumps(comparison, allow_nan=False)

    def test_partial_final_block_does_not_turn_peak_into_silence(self):
        click = np.zeros((2, 21100))
        click[:, -1] = .9
        total = measure_array(click, 120)["total"]
        self.assertEqual(total["lufs"], SILENCE)
        self.assertEqual(total["lufs_status"], "below_gate")
        self.assertGreater(total["true_peak_db"], -1)

    def test_shorter_than_one_beat_or_outside_audio(self):
        x = .1*np.sin(np.arange(SR//2) * (2*np.pi*60/SR))
        r = measure_array(x, 90, {"drop": [0, 1], "after": [2, 3]})
        self.assertEqual(r["sections"]["drop"]["lufs_status"], "ok")
        self.assertIsNone(r["sections"]["drop"]["bounce"])
        self.assertEqual(r["sections"]["after"]["lufs_status"], "outside_audio")
        self.assertFalse(any("bounce" in message for message in r["flags"]))
        c = compare(x, x, bpm=90, reference_section_s=[1, 2])
        self.assertNotIn("close", str(c["summary"]))

    def test_opposite_polarity_reports_phase_without_fictitious_mono_bounce(self):
        tone = .2*np.sin(np.arange(SR//2) * (2*np.pi*90/SR))
        x = np.stack((tone, -tone))
        r = measure_array(x, 120, {"drop": [0, .25]})
        self.assertEqual(r["total"]["lufs_status"], "ok")
        self.assertLess(r["correlation"], -.99)
        self.assertTrue(any("phase" in f for f in r["flags"]))
        self.assertIsNone(r["sections"]["drop"]["bounce"])
        self.assertNotIn("close", str(compare(x, x, bpm=120)["summary"]))
        mono = np.stack((tone, tone))
        summary = str(compare(x, mono, bpm=120)["summary"])
        self.assertIn("polarity", summary)
        self.assertNotIn("wider", summary)
        self.assertFalse(check_targets(measure_array(x, 120), {"drop_bands": [-10]*7}))

    def test_valid_audio_comparison_keeps_level_and_band_deltas(self):
        s = .25*np.sin(np.arange(SR//2)*(2*np.pi*340/SR))
        x = np.stack([s, s])
        same = compare(x, x, bpm=120)
        self.assertEqual(same["deltas"]["lufs"], 0)
        self.assertEqual(same["deltas"]["bands"], [0.]*7)
        other = compare(x, x*.5)
        self.assertAlmostEqual(other["deltas"]["lufs"], 6., delta=.12)
        self.assertIn("louder", other["summary"][0])

    def test_invalid_inputs_are_rejected_before_measurement(self):
        for x in (np.empty((2, 0)), np.empty(0), np.ones((3, 10)), np.full((2, 9), np.nan),
                  np.array([np.inf]), np.array([1j]), np.ones((2, 10, 4))):
            with self.assertRaises(ValueError):
                measure_array(x, 120)
        x = np.ones((2, 32))
        for bpm in (float("nan"), 0, -1, True, 9000, 1e-300):
            with self.assertRaises(ValueError):
                measure_array(x, bpm)
        for kwargs in ({"speed_factor": 0}, {"expected_tail_s": -1}, {"sections": {"x": [-1, 0]}},
                       {"sections": {"x": [2, 1]}}, {"intro": [2]}, {"end_bar": float("inf")}):
            with self.assertRaises(ValueError):
                measure_array(x, 120, **kwargs)
        with self.assertRaises(ValueError):
            compare(x, x, reference_section_s=[1, -2])


if __name__ == "__main__":
    unittest.main()
