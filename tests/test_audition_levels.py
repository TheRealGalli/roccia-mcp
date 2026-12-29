"""Processor matching and meter states on synthetic data only."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.measure.loudness import integrated_lufs, true_peak_db
from roccia_music.studio.diagnosis import _report
from roccia_music.studio.mix_review import _mix
from roccia_music.studio.passage import _levels, _matched
from roccia_music.studio.processor_trials import _match_monitors, _measurements


def signal(db, size=2*SR):
    samples = np.sin(np.arange(size)*2*np.pi*1000/SR) * 10**(db/20)
    return np.stack((samples, samples))


class AuditionLevels(unittest.TestCase):
    def match(self, *inputs):
        clips = [({"measured": _measurements(x)}, x) for x in inputs]
        copies = [x.copy() for x in inputs]
        unit, target, reason = _match_monitors(clips)
        for (row, heard), src, copy in zip(clips, inputs, copies, strict=True):
            np.testing.assert_array_equal(src, copy)
            self.assertLessEqual(row["monitor_gain_db"], 0)
            self.assertLessEqual(true_peak_db(heard), -1.09)
            if unit == "lufs":
                self.assertAlmostEqual(integrated_lufs(heard), target, delta=.1)
            else:
                self.assertAlmostEqual(10*np.log10(np.mean(heard**2)), target, delta=.001)
        return unit, reason

    def test_gate_shift_requires_one_shared_fallback(self):
        changing = signal(-60)
        changing[:, SR//2:] *= 10**(-8/20)
        attenuated = changing * 10**(-4/20)
        self.assertGreater(abs(integrated_lufs(attenuated) - (integrated_lufs(changing)-4)), 3)
        unit, reason = self.match(changing, signal(-68.8), signal(-59))
        self.assertEqual(unit, "rms_db")
        self.assertIn("gate", reason)

    def test_passage_residual_checks_both_directions_at_the_gate(self):
        changing = signal(-60)
        changing[:, SR//2:] *= 10**(-8/20)
        quiet = signal(-68.8)
        for left, right in [(changing, quiet), (quiet, changing)]:
            originals = (left.copy(), right.copy())
            match = _matched(left, right, _levels(left, 120), _levels(right, 120))
            self.assertEqual(match["unit"], "rms_db")
            self.assertIn("gate", match["reason"])
            self.assertEqual(max(match["gain_db"]), 0)
            x, y = [z * 10**(g/20) for z, g in zip(originals, match["gain_db"], strict=True)]
            self.assertAlmostEqual(10*np.log10(np.mean(x*x)/np.mean(y*y)), 0, delta=.006)
            np.testing.assert_array_equal(originals, (left, right))
        a, b = signal(-10), signal(-16)
        match = _matched(a, b, _levels(a, 120), _levels(b, 120))
        self.assertEqual(match["unit"], "lufs")
        self.assertEqual(match["gain_db"], [-6., 0.])
        self.assertLess(match["residual_vs_full_db"], -100.)
        self.assertEqual(_matched(a, b, {}, {}), {"status": "silent_or_gated"})

    def test_regular_and_short_examples(self):
        self.assertEqual(self.match(signal(-1), signal(-4)), ("lufs", None))
        unit, reason = self.match(signal(-6, 2400), signal(-10, 2400))
        self.assertEqual(unit, "rms_db")
        self.assertIn("RMS", reason)
        self.assertEqual(_measurements(signal(-6, 2400))["lufs_status"], "too_short")

    def test_legacy_and_specific_warnings_do_not_confuse_loudness_and_peaks(self):
        cfg = {"ceiling_db": -1, "lufs": -14}
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory/"mix.wav").touch()
            titles = set()
            for status in ("silent", "too_short", "below_gate", None):
                master = {"true_peak_db": -99 if status == "silent" else -.2, "lufs": -99}
                if status:
                    master["lufs_status"] = status
                report = {"schema": "roccia.render/1", "variant": "normal",
                          "arrangement_fingerprint": "test", "master": master}
                (directory/"report.json").write_text(json.dumps(report))
                state = _report(directory, "test", cfg, [])
                self.assertEqual(state["lufs_status"], status or "unavailable")
                issues = {issue["code"]: issue for _, issue in _mix(state)}
                self.assertEqual("above_ceiling" in issues, status != "silent")
                self.assertNotIn("off_target_lufs", issues)
                titles.add(issues["gated_or_silent"]["title"])
            self.assertEqual(len(titles), 4)
