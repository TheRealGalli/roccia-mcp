"""Contract examples for consumers reducing 60 Hz controls to output frames."""
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path

import numpy as np
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.measure.control_audio import audio_controls
from roccia_music.studio.av_score import _check_names
from roccia_music.studio.control_score import GROUPS, score_controls


class ControlContract(unittest.TestCase):
    def test_namespace_and_envelope(self):
        hits = {name: [[.5, 1]] for roles, _ in GROUPS.values() for name in roles}
        curves = score_controls(hits, 1.)
        _check_names({"hits": hits, "signals": curves})
        pulse = curves["scorePulse"]["values"]
        self.assertEqual(pulse[30], 1)
        self.assertAlmostEqual(pulse[31], np.exp(-1/(60*.055)), places=5)
        for ambiguous in ({"scorePulse": [[.5, 1]]}, {"scorePulse": []}, {"kick": []}):
            with self.assertRaises(RocciaError):
                _check_names({"hits": ambiguous, "signals": curves})

    def test_sparse_peaks_survive_decimation_with_off_grid_clip(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "mix.wav"
            x = np.zeros(48000 * 2)
            indexes = [2, 13, 30, 43, 61, 72, 89, 105, 117]
            x[np.array(indexes) * 800] = .8
            sf.write(path, x, 48000, subtype="FLOAT")
            curves = audio_controls(path, seconds=2)["signals"]
        hits = {name: [[.5, 1]] for roles, _ in GROUPS.values() for name in roles}
        _check_names({"hits": hits, "signals": curves})
        peaks = curves["attackFlux"]["values"]
        self.assertEqual(np.flatnonzero(peaks).tolist(), indexes)
        for fps in (24, 30):
            for start in (Fraction(0), Fraction(11, 40), Fraction(1, 2)):
                end = start + Fraction(3, 2)
                expected = [int((Fraction(i, 60)-start)*fps) for i in indexes if start <= Fraction(i, 60) < end]
                # Independent rational-time oracle with no rounded frame rate.
                found = []
                for frame in range(int((end-start)*fps)):
                    left = start + Fraction(frame, fps)
                    right = start + Fraction(frame+1, fps)
                    if max(v for i, v in enumerate(peaks) if left <= Fraction(i, 60) < right):
                        found.append(frame)
                self.assertEqual(found, expected)
