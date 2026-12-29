"""Non-zero audio cannot be marked silent just because the integrated meter has no full active block."""
import unittest

import numpy as np

from roccia_music.core.errors import RocciaError
from roccia_music.engine.master_profiles import _metrics
from roccia_music.measure.master_audit import audit_masters


class MasterStatus(unittest.TestCase):
    def test_tail_only_is_blocked_without_hiding_peak(self):
        x = np.random.default_rng(42).normal(0, .05, (2, 21100))
        late = np.zeros_like(x)
        late[:, -1] = .7
        out = audit_masters(x, {"valid": x, "late": late, "muted": np.zeros_like(x)})
        rows = out["candidates"]
        self.assertEqual(rows["valid"]["lufs_status"], "ok")
        self.assertEqual(rows["muted"]["blocked"], ["silent"])
        self.assertEqual(rows["late"]["blocked"], ["below_gate"])
        self.assertEqual(rows["late"]["matched_lufs_status"], "below_gate")
        self.assertGreater(rows["late"]["true_peak_db"], -4)
        self.assertEqual(out["target_lufs"], rows["valid"]["lufs"])
        with self.assertRaisesRegex(RocciaError, "400 ms"):
            audit_masters(late, {"valid": x})
        with self.assertRaisesRegex(RocciaError, "400 ms"):
            _metrics(late)
