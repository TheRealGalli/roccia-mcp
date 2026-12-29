"""Transient assignment on either side of a 60 Hz block boundary."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.measure import control_audio as ca


class FluxContactsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "contacts.wav"

    def flux(self, audio, block=65536):
        sf.write(self.path, audio, 48000, subtype="FLOAT")
        with patch.object(ca, "_BLOCK", block):
            out = ca.audio_controls(self.path, seconds=len(audio) / 48000, fps=60, signals=["attackFlux"])
        return np.array(out["signals"]["attackFlux"]["values"])

    def test_stronger_second_hit_does_not_steal_first_tick(self):
        # 78 hops fit in a default read. These clicks straddle sample 62400.
        x = np.zeros(80000)
        x[62000] = .4
        for strength in (.799, .801, .9):
            x[62800] = strength
            with self.subTest(strength=strength):
                flux = self.flux(x)
                self.assertEqual(np.flatnonzero(flux).tolist(), [77, 78])
                self.assertGreater(min(flux[77:79]), .7)
                np.testing.assert_array_equal(self.flux(x, block=2500), flux)

    def test_bed_and_single_attack_spanning_ticks(self):
        x = .002 * np.sin(2 * np.pi * 440 * np.arange(80000) / 48000)
        self.assertLess(self.flux(x)[1:].max(), .05)
        # The leading edge in tick 77 belongs to the single contact in 78.
        x[62399:62402] += [.4, .9, .2]
        flux = self.flux(x)
        self.assertEqual(int(flux.argmax()), 78)
        self.assertLess(flux[77], .05)
        self.assertLess(flux[79:].max(), .05)

    def test_no_second_onset_in_shared_end_window(self):
        x = np.zeros(80000)
        # Both final hops share the same FFT. Keep the existing assignment
        # to the larger peak without inventing a second spectral change.
        x[78800] = .4
        x[79600] = .9
        self.assertEqual(np.flatnonzero(self.flux(x)).tolist(), [99])
