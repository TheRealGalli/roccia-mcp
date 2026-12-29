"""Decode only synthetic signals, keeping channel, frame and ownership contracts explicit."""
import subprocess
import tempfile
import unittest
from collections import OrderedDict
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
import soxr

from roccia_music.core import audio, dsp
from roccia_music.core.errors import RocciaError
from roccia_music.engine.render import slow_down


class DecodeTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.path = self.root / "probe.wav"
        self.path.touch()
        self.rng = np.random.default_rng(42)
        self.stack.enter_context(patch.object(audio, "_cache", OrderedDict()))

    def test_native_stereo_retains_only_the_decoder_allocation(self):
        pcm = self.rng.uniform(-1, 1, (16003, 2))
        with patch.object(sf, "read", return_value=(pcm, audio.SR)):
            x = audio.load(self.path)
        self.assertTrue(np.shares_memory(x, pcm))
        self.assertFalse(x.flags.writeable)
        np.testing.assert_array_equal(x, pcm.T)

    def test_multichannel_does_not_pin_discarded_samples_or_swap_axes(self):
        for n in (1, 2, 19, 1103):
            with self.subTest(frames=n):
                pcm = self.rng.uniform(-1, 1, (n, 6))
                with patch.object(sf, "read", return_value=(pcm, audio.SR)):
                    x = audio.load(self.path, cache=False)
                self.assertFalse(np.shares_memory(x, pcm))
                self.assertEqual(x.shape, (2, n))
                np.testing.assert_array_equal(x, pcm[:, :2].T)

    def test_rate_and_mono_parity_and_independent_channels(self):
        for channels in (1, 2, 5):
            for rate in (32000, 44100, 48000, 96000):
                with self.subTest(channels=channels, rate=rate):
                    pcm = self.rng.uniform(-.7, .7, (9817, channels))
                    sf.write(self.path, pcm, rate, subtype="DOUBLE")
                    expected = np.repeat(pcm, 2, axis=1) if channels == 1 else pcm[:, :2].copy()
                    if rate != audio.SR:
                        expected = soxr.resample(expected, rate, audio.SR, quality="VHQ")
                    x = audio.load(self.path, cache=False)
                    np.testing.assert_array_equal(x, expected.T)
                    x[0, 0] = 100
                    self.assertEqual(x[1, 0], expected[0, 1])

    def test_invalid_floats_rejected_before_resample_or_cache(self):
        for bad in (np.nan, np.inf, -np.inf):
            pcm = np.zeros((65537, 2))
            pcm[-1, 1] = bad
            sf.write(self.path, pcm, 44100, subtype="FLOAT")
            with patch.object(audio, "resample", side_effect=AssertionError), self.assertRaises(RocciaError):
                audio.load(self.path)
        self.assertFalse(audio._cache)

    def test_decoder_error_does_not_retry_memory_or_resampling_failure(self):
        with patch.object(audio, "ffmpeg", side_effect=AssertionError):
            with patch.object(sf, "read", side_effect=MemoryError), self.assertRaises(MemoryError):
                audio.load(self.path)
            sf.write(self.path, np.zeros((160, 2)), 44100)
            with patch.object(audio, "resample", side_effect=ValueError), self.assertRaises(ValueError):
                audio.load(self.path)
        self.assertFalse(audio._cache)

    def test_fallback_checks_stereo_frames_and_target_rate(self):
        self.path.write_bytes(b"synthetic unsupported format")
        self.stack.enter_context(patch.object(audio, "ffmpeg", return_value="ffmpeg"))
        pcm = np.array([[.25, -.25], [-.5, .5]], dtype="<f4")
        for payload, error in ((b"abc", OSError), (np.full(2, np.inf, dtype="<f4").tobytes(), RocciaError)):
            with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, payload)):
                with self.assertRaises(error):
                    audio.load(self.path)
        self.assertFalse(audio._cache)
        ok = subprocess.CompletedProcess([], 0, pcm.tobytes())
        with patch.object(subprocess, "run", return_value=ok) as run:
            x = audio.load(self.path, sr=24000)
        args = run.call_args.args[0]
        self.assertEqual(args[args.index("-ar") + 1], "24000")
        self.assertEqual(x.dtype, np.float64)
        np.testing.assert_array_equal(x, pcm.T)

    def test_pitch_and_speed_match_interleaved_reference(self):
        for dtype in (np.float32, np.float64):
            x = self.rng.uniform(-.4, .4, (2, 15099)).astype(dtype)[:, ::-2]
            x.setflags(write=False)
            for semitones in (-3.25, 7, 12):
                factor = 2 ** (semitones / 12)
                expected = soxr.resample(np.ascontiguousarray(x.T), audio.SR * factor, audio.SR, quality="VHQ")
                for y in (dsp.pitch_resample(x, semitones), slow_down(x, factor)):
                    self.assertEqual(y.dtype, np.float64)
                    np.testing.assert_array_equal(y, expected.T)
