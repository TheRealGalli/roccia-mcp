"""Outputs must describe decoded samples. All inputs are synthetic and local."""
import json
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import soundfile as sf

from roccia_music.core import audio
from roccia_music.core.errors import RocciaError
from roccia_music.fx import _dsp, _io
from roccia_music.measure.filters import METER_BLOCK
from roccia_music.measure.loudness import (
    SILENCE,
    decoded_levels,
    integrated_lufs,
    lufs_status,
    true_peak_db,
)


class PartLevels(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.rng = np.random.default_rng(42)

    def verify(self, x, name):
        before = x.copy()
        x.flags.writeable = False
        r = _io.write_part(x, str(self.root / name), "fx_apply", {}, [])
        json.dumps(r, allow_nan=False)
        np.testing.assert_array_equal(x, before)
        y = audio.load(r["path"], cache=False)
        self.assertEqual(round(y.shape[1] / audio.SR, 4), r["duration_s"])
        self.assertEqual(round(audio.peak_db(y), 2), r["peak_db"])
        level = integrated_lufs(y)
        self.assertEqual(r["lufs"], round(level, 2))
        self.assertEqual(r["lufs_status"], lufs_status(y, level))
        return r

    def test_chunked_save_matches_single_write(self):
        x = self.rng.uniform(-1.3, 1.3, (2, 262150))[:, ::-2]
        x.flags.writeable = False
        for bits, sub in ((16, "PCM_16"), (24, "PCM_24"), (32, "FLOAT")):
            for part in (x, x.T, x[0]):
                with self.subTest(bits=bits, shape=part.shape):
                    ref = self.root / "ref.wav"
                    sf.write(ref, np.clip(audio.to_stereo(part), -1., 1.).T, 44100, subtype=sub)
                    path = audio.save(part, str(self.root / "out.wav"), sr=44100, bits=bits)
                    expected, sr = sf.read(ref)
                    result, actual_sr = sf.read(path)
                    self.assertEqual(sr, actual_sr)
                    np.testing.assert_array_equal(result, expected)

    def test_decoded_frames_after_clipping(self):
        x = self.rng.uniform(-.3, .3, (2, 2 * METER_BLOCK + 1))
        x[0, METER_BLOCK-1:METER_BLOCK+2] = [-1.125, 1., 1.65]
        x[1, -1] = -1.05
        for ext in ("wav", "flac", "aiff", "ogg"):
            with self.subTest(ext=ext):
                r = self.verify(x, "clip." + ext)
                self.assertEqual(r["clipped_samples"], 3)
                self.assertEqual(r["pre_clip_peak_db"], 4.35)
                if ext != "ogg":
                    self.assertEqual(r["peak_db"], 0.)

    def test_statuses_and_silent_quantization(self):
        for i, (n, amp, status) in enumerate((
                (1, .2, "too_short"), (48, .1, "too_short"),
                (19199, .1, "too_short"), (19200, .1, "ok"),
                (METER_BLOCK, .00001, "below_gate"), (19200, 0., "silent"))):
            with self.subTest(n=n, amp=amp):
                x = self.rng.uniform(-amp, amp, (2, n))
                r = self.verify(x, f"meter{i}.wav")
                self.assertEqual(r["lufs_status"], status)
                self.assertEqual(r["clipped_samples"], 0)
                self.assertNotIn("pre_clip_peak_db", r)
                if n < 19200:
                    self.assertGreater(_dsp.lufs(x), SILENCE)
                    self.assertEqual(r["lufs"], SILENCE)
        r = self.verify(np.full((2, 20000), 1.e-10), "floor.wav")
        self.assertEqual(r["lufs_status"], "silent")

    def test_bad_input_never_replaces_a_file(self):
        target = self.root / "prior.wav"
        target.write_bytes(b"untouched")
        x = np.zeros((2, (1 << 16) + 1))
        for bad in (np.nan, np.inf, -np.inf):
            x[1, -1] = bad
            with self.assertRaises(RocciaError):
                _io.write_part(x, str(target), "fx_apply", {}, [])
            self.assertEqual(target.read_bytes(), b"untouched")
            self.assertEqual(list(self.root.iterdir()), [target])

    def test_irregular_stream_and_unaligned_gate(self):
        x = self.rng.normal(size=(2, 110737)) * .05
        x[:, 24001:80000] *= .0001
        parts = np.split(x, [1, 25, 19200, 25003, 52000, 52001, 99000], axis=1)
        peak, n, level, status = decoded_levels(iter(parts))
        self.assertEqual(peak, np.max(np.abs(x)))
        self.assertEqual(n, x.shape[1])
        self.assertEqual(status, "ok")
        self.assertAlmostEqual(level, integrated_lufs(x), places=10)
        self.assertEqual(decoded_levels(iter(())), (0., 0, SILENCE, "outside_audio"))

    def test_lossy_readback_and_delivery_flush(self):
        if not audio.ffmpeg_info()["path"]:
            self.skipTest("ffmpeg unavailable")
        x = self.rng.uniform(-.05, .05, (2, 67201))
        x[:, -4:] = [.97, .97, -.97, -.97]
        for ext in ("mp3", "m4a", "aac"):
            with self.subTest(ext=ext):
                r = self.verify(x, "encoded." + ext)
                peak, n = audio._decoded_peak(r["path"])
                ref = np.concatenate(list(audio._ffmpeg_blocks(r["path"], 23456))).T
                self.assertEqual(n, ref.shape[1])
                self.assertAlmostEqual(peak, true_peak_db(ref), places=7)
