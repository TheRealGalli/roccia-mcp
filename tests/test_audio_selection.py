"""Parity of selective roccia.timing/1 mix controls on synthetic audio."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core import control_clock
from roccia_music.core.errors import RocciaError
from roccia_music.measure import control_audio as ca


class MixSelectionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "mix.wav"

    def test_selective_export_and_preview_match_full_across_split_frames(self):
        sr = 44100
        audio = np.random.default_rng(42).normal(0, .001, (15187, 2))
        audio[2000:5500] = 0
        audio[6042, 0] += .9  # 137 ms, just inside an off-grid frame
        audio[-1, 1] -= .5
        sf.write(self.path, audio, sr, subtype="FLOAT")
        duration = len(audio) / sr
        selections = [[name] for name in ca.MIX_SIGNALS] + [["stereoWidth", "attackFlux", "midEnergy"]]
        for fps in (24, 59, 120):
            full = ca.audio_controls(self.path, fps=fps, seconds=duration)
            # One hop per block, even when a frame spans multiple hops.
            with patch.object(ca, "_BLOCK", 2450):
                for names in selections:
                    with self.subTest(fps=fps, signals=names):
                        args = dict(seconds=duration, fps=fps, signals=names)
                        out = ca.audio_controls(self.path, **args)
                        expected = {k: v for k, v in full["signals"].items() if k in names}
                        self.assertEqual(list(out["signals"]), list(expected))
                        self.assertEqual(out, {**full, "signals": expected})
                        brief = ca.audio_controls(self.path, summary_only=True, **args)
                        summary = {k: {"fps": fps, "count": len(v["values"]), "peak": max(v["values"])}
                                   for k, v in expected.items()}
                        self.assertEqual(brief, {**full, "signals": summary})

    def test_budget_counts_requested_curves_once_including_guard(self):
        sf.write(self.path, np.zeros(8000), 8000)
        with patch.object(control_clock, "MAX_SAMPLES", 61):
            selection = ["stereoWidth", "stereoWidth"]
            out = ca.audio_controls(self.path, seconds=1, signals=selection)
            self.assertEqual(out["signals"], {"stereoWidth": {"fps": 60, "values": [0.] * 61}})
            self.assertTrue(out["warnings"])
            with self.assertRaises(RocciaError):
                ca.audio_controls(self.path, seconds=1, signals=["attackFlux", "energy"])

    def test_invalid_selection_rejected_before_stream_open(self):
        sf.write(self.path, np.zeros(80), 8000)
        with patch.object(sf, "SoundFile", side_effect=AssertionError("unexpected WAV read")):
            for names in ([], ["scorePulse"], ["energy", "noSuchControl"]):
                with self.assertRaises(RocciaError):
                    ca.audio_controls(self.path, seconds=.01, signals=names)

    def test_band_preview_skips_flux_and_full_length_arrays(self):
        sf.write(self.path, np.full(16001, .5), 8000)
        frames = 121
        original = np.zeros

        def bounded(shape, *args, **kwargs):
            last = shape[-1] if isinstance(shape, tuple) else shape
            self.assertNotIn(last, (frames, frames + 1))
            return original(shape, *args, **kwargs)

        with patch.object(ca, "_BLOCK", 2048), patch.object(ca, "_flux", side_effect=AssertionError), \
                patch.object(ca.np, "zeros", side_effect=bounded):
            out = ca.audio_controls(self.path, seconds=16001 / 8000, signals=["lowEnergy"], summary_only=True)
        self.assertEqual(out["signals"]["lowEnergy"]["count"], frames + 1)
        self.assertGreater(out["signals"]["lowEnergy"]["peak"], .9)
