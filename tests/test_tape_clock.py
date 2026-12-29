"""Numerical probes of tape-stop routing and bounds. No recordings or projects."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

from roccia_music.core import dsp
from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement as A
from roccia_music.engine.mixer import Mixer
from roccia_music.studio import bus_probe, cues

STEP = SR // 8  # samples at 120 BPM


def fixture(stop):
    return A.load(dict(bpm=120, bars=4, tape_stops=[stop],
                       sounds={"marker": {"role": "kick", "file": "absent.wav"}},
                       tracks=[dict(id="pulse", bus="drums", sound="marker",
                                    parts=[{"from": 0, "to": 4, "pattern16": "x...x...x...x..."}])]))


class TapeClock(unittest.TestCase):
    def test_bad_values_cannot_index_from_the_end(self):
        for stop in ({"bar": 0, "step": -200/STEP, "steps": 80/STEP}, {"step": 0}, {"bar": True},
                     {"bar": 0, "shape": float("nan")}, {"bar": 1, "shape": 0}, {"bar": 1, "steps": -1},
                     {"bar": 0, "steps": .49/STEP}, {"bar": 0, "silence_steps": -.1},
                     {"bar": 0, "buses": "drums"}, {"bar": 0, "buses": [[]]}, {"bar": 1, "step": 10**400}):
            arr = fixture(stop)
            self.assertIn("tape_stops[0]", str(A.validate(arr)["errors"]))
            m = Mixer(arr)
            m.n = 512
            m.buses["drums"] = np.ones((2, m.n))
            with self.assertRaises(RocciaError):
                m.apply_tape_stop(stop, inplace=True)
            np.testing.assert_array_equal(m.buses["drums"], 1.)
            with self.assertRaises(RocciaError):
                cues.cue_map(arr)

    def test_negative_step_on_later_bar_and_separate_rounding(self):
        stop = {"bar": 1, "step": -1, "steps": 14.6/STEP, "silence_steps": 1.6/STEP}
        self.assertEqual(A.tape_stop_frames(stop, 2., SR), (15*STEP, 15, 2))
        self.assertTrue(cues.cue_map(fixture(stop))["sections"][0]["stop"])

    def test_dj_stop_does_not_spill_past_one_sample_boundary(self):
        stop = {"bar": 0, "step": 16-10/STEP, "steps": 10.49/STEP, "silence_steps": .49/STEP}
        arr = fixture(stop)
        arr["sections"] = {"start": [0, 1], "after": [1, 4]}
        self.assertEqual([s.get("stop", False) for s in cues.cue_map(arr)["sections"]], [True, False])
        arr["tape_stops"][0]["silence_steps"] = .51/STEP
        self.assertEqual([s.get("stop", False) for s in cues.cue_map(arr)["sections"]], [True, True])
        arr["tape_stops"][0]["buses"] = ["music"]
        self.assertFalse(any(s.get("stop") for s in cues.cue_map(arr)["sections"]))

    def test_bus_window_uses_the_same_hold_and_targets(self):
        stop = {"bar": 0, "step": 1, "steps": 10.51/STEP, "silence_steps": 1.51/STEP}
        reader = SimpleNamespace(arr=fixture(stop), bar=2., first=STEP+12, last=STEP+100, trim=0)

        def probe(name):
            return bus_probe.compare(reader, [dict(id="test", bus=name)], set(), set(), lambda t: None)
        with self.assertRaisesRegex(RocciaError, "Tape stop"):
            probe("drums")
        probe("fx")
        reader.first += 1
        probe("drums")
        reader.first -= 1
        reader.arr["tape_stops"][0]["buses"] = ["bass"]
        probe("drums")

    def test_public_dsp_bounds_tiny_filters_and_channel_separation(self):
        x = np.zeros((2, 8))
        x[0] = 1
        for start, n, shape in ((-1, 2, 1.), (1, -3, 1.), (0, 3, 0), (0, 2, float("inf"))):
            with self.assertRaises(RocciaError):
                dsp.varispeed_stop(x, start, n, shape)
        for size in (1, 2):
            for fn in (dsp.highpass, dsp.lowpass):
                y = fn(x[:, :size], 28)
                self.assertEqual(y.shape, (2, size))
                np.testing.assert_array_equal(y[1], 0.)
            y = dsp.varispeed_stop(x, 8-size, 12)
            np.testing.assert_array_equal(y[1], 0.)
            np.testing.assert_array_equal(y[:, :8-size], x[:, :8-size])
        np.testing.assert_array_equal(x[0], 1.)

    def test_phase_across_block_boundary_and_end_of_file(self):
        x = np.random.default_rng(42).uniform(-.3, .3, (2, 132000))
        before = x.copy()
        for n in (65537, 66450, 131889):
            y = dsp.varispeed_stop(x, 111, n, 1.4)
            ramp = 1 - np.linspace(0, 1, n)**1.4
            clock = 111 + np.r_[0., np.cumsum(ramp[:-1])]
            reference = np.stack([np.interp(clock, np.arange(len(c)), c) for c in x])
            reference[:, -1440:] *= np.linspace(1., 0., 1440)
            np.testing.assert_allclose(y[:, 111:111+n], dsp.highpass(reference, 28), rtol=0, atol=1e-7)
            np.testing.assert_array_equal(y[:, 111+n:], x[:, 111+n:])
        np.testing.assert_array_equal(x, before)

    def test_default_bus_protection_deduplication_and_private_mix_reuse(self):
        stop = {"bar": 0, "step": 100/STEP, "steps": 120/STEP, "silence_steps": 80/STEP}
        original = np.full((2, 512), .3)
        m = Mixer(fixture(stop))
        m.n = 512
        m.buses = dict(drums=original, fx=original, sd=original)
        m.apply_tape_stop(stop)
        expected = m.buses["drums"]
        np.testing.assert_array_equal(expected[:, 220:300], 0.)
        np.testing.assert_array_equal(expected[:, 300:], .3)
        np.testing.assert_array_equal(original, .3)
        self.assertIs(m.buses["fx"], original)
        self.assertIs(m.buses["sd"], original)

        fresh = Mixer(fixture({**stop, "buses": ["drums", "drums"]}))
        fresh.n = 512
        allocated = []

        def add(track):
            allocated.append(fresh.buffer("drums"))
            allocated[0][:] = original
        with patch.object(fresh, "add_track", side_effect=add):
            output = fresh.run()["drums"]
        self.assertIs(output, allocated[0])
        np.testing.assert_array_equal(output, expected)
