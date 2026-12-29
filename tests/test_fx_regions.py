"""Isolation of selected grain sources and exact repeat placement on synthetic arrays."""
import unittest
from unittest.mock import patch

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.fx import time


class GrainRegions(unittest.TestCase):
    def test_silence_between_loud_neighbours(self):
        x = np.ones((2, SR))
        x[:, SR//5:SR//4] = 0
        for st in (0, -12, 12):
            y = time.granular(x, .06, .2, .25, semitones=st, grain_s=.12, detune_cents=0)
            self.assertFalse(y.any())
        self.assertTrue(time.granular(1-x, .06, .2, .25, grain_s=.12).any())

    def test_seed_depends_only_on_selected_frames(self):
        x = np.random.default_rng(42).standard_normal((2, SR))
        x.setflags(write=False)
        opts = dict(duration_s=.3, semitones=3.5, grain_s=.03, seed=811)
        y = time.granular(x, from_s=.25, to_s=.75, **opts)
        narrow = x[:, SR//4:3*SR//4]
        z = time.granular(narrow, from_s=0, to_s=.5, **opts)
        np.testing.assert_array_equal(y, z)
        self.assertTrue(y.any())
        self.assertFalse(np.array_equal(y, time.granular(narrow, from_s=0, to_s=.5, **dict(opts, seed=1))))

    def test_long_selection_reads_local_context_only(self):
        x = np.ones((2, 4*SR))
        with patch.object(time, "pitch_resample", wraps=time.pitch_resample) as pitch:
            y = time.granular(x, .14, 0, 4, grain_s=.02, semitones=3)
        self.assertTrue(y.any())
        self.assertTrue(pitch.called)
        self.assertLess(max(call.args[0].shape[1] for call in pitch.call_args_list), SR // 20)

    def test_short_region_or_invalid_grain(self):
        x = np.ones((2, 200))
        for size in (1, 2, 3):
            y = time.granular(x, .01, 0, size/SR, detune_cents=0)
            self.assertTrue(y.any())
            self.assertFalse(y[:, size:].any())
        for kw in (dict(from_s=-1), dict(from_s=.2), dict(to_s=0), dict(hop_s=0), dict(duration_s=-1),
                   dict(semitones=np.nan), dict(grain_s=0), dict(detune_cents=-5), dict(pan_width=3)):
            with self.assertRaises(RocciaError):
                time.granular(x, **dict(dict(duration_s=.01, from_s=0, to_s=.1), **kw))


class RepeatClock(unittest.TestCase):
    def test_exact_unit_and_triplet_lengths(self):
        x = np.ones((2, 16000))
        self.assertEqual(time.stutter(x, 120, pitch_to_st=0).shape, (2, SR))
        for count in (1, 2, 3, 5, 11, 33):
            for accel in (False, True):
                y = time.stutter(x, 137, "1/8t", count, pitch_to_st=0, accelerate=accel)
                ticks = 0
                for k in range(count):
                    start = round(ticks * SR * 20 / (137 * 8))
                    self.assertFalse(y[:, start].any())
                    self.assertTrue(y[:, start+1].all())
                    ticks += 8 // (2 ** ((4*k)//count)) if accel else 8
                self.assertEqual(y.shape[1], round(ticks * SR * 20 / (137 * 8)))

    def test_reject_invalid_grid_and_start(self):
        x = np.zeros((2, 120))
        for grid, bpm in [("0/4", 120), ("1/0", 120), ("1/4", 0), ("1/8", np.nan), ("1/16", True)]:
            with self.assertRaises(ValueError):
                time.division_s(grid, bpm)
        for kw in (dict(grain_from_s=-.01), dict(grain_from_s=.1), dict(repeats=0),
                   dict(repeats=1.5), dict(repeats=True), dict(grid="1/0")):
            with self.assertRaises(RocciaError):
                time.stutter(x, 120, **kw)
