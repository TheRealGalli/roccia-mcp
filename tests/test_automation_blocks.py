"""Automation stays on the native sample grid across block and Studio passage boundaries."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.engine import arrangement
from roccia_music.engine.mixer import Mixer
from roccia_music.studio.control_score import gain_at
from roccia_music.studio.passage import _Window


def reference(points, bar, n):
    times, levels = zip(*sorted((t * bar, v) for t, v in points), strict=True)
    return np.interp(np.arange(n) / SR, times, levels)


class AutomationBlocks(unittest.TestCase):
    def setUp(self):
        self.mix = Mixer(dict(bpm=137, bars=1), project_dir=".")
        self.n = self.mix.n = 65539
        self.x = np.random.default_rng(42).standard_normal((2, self.n)) * .2
        self.x.setflags(write=False)
        self.bar = self.mix.bar

    def test_chain_keeps_sample_order_and_private_buffers(self):
        edge = 32768 / SR / self.bar
        points = [[-1., -.5], [edge, .8], [2*edge, .2], [edge, -.8], [2*edge, -.7], [1., 0.]]
        c = reference(points, self.bar, self.n)
        volume = dict(type="volume", points=points)
        pan = dict(type="pan", points=points)
        ref = self.x
        for lane in (volume, pan, pan, volume):
            if lane["type"] == "volume":
                ref = ref * 10 ** (c / 20)
            else:
                ref = ref * np.vstack([np.minimum(1, 1-c), np.minimum(1, 1+c)])
        np.testing.assert_array_equal(self.mix._curve(points), c)
        out = self.mix._automations(self.x, [volume, pan, pan, volume])
        np.testing.assert_array_equal(out, ref)
        self.assertFalse(np.shares_memory(out, self.x))
        mono = self.x[0, ::-1]
        np.testing.assert_array_equal(self.mix._automate(mono, volume), mono * 10 ** (c / 20))
        self.assertEqual(self.mix._automate(mono, pan).shape, (2, self.n))

    def test_studio_cut_holds_exact_duplicate_point(self):
        # Subtracting a shift in bars used to move the jump one sample later.
        first, stop = 60017, 60028
        at = 60020 / SR / self.bar
        lane = dict(type="volume", points=[[at, 0.], [at, -40.]])
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            sf.write(root / "signal.wav", np.full(61000, .25), SR, subtype="FLOAT")
            arr = arrangement.load(dict(bpm=137, bars=1, sounds={"test": {"file": "signal.wav"}},
                                         tracks=[dict(id="probe", sound="test", bus="music",
                                                      parts=[dict(hits=[[0, 0, 1]])], automation=[lane])]),
                                   project_dir=d)
            track = arr["tracks"][0]
            window = _Window(arr, first, stop)
            actual = window.track(track, root / "signal.wav")
            native = Mixer(arr, d)
            native.add_track(track)
            ref = native.buffer("music")[:, first:stop]
            np.testing.assert_array_equal(actual, ref)
            self.assertAlmostEqual(ref[0, 2], .0025)
            self.assertAlmostEqual(ref[0, 3], .25)

    def test_marks_use_identical_db_ramps_at_first_sample(self):
        for points in ([[0, -73.33333333333333], [11/SR/2, 0]],
                       [[-1, -6], [0, -12], [0, -30], [32768/SR/2, -10], [32768/SR/2, -40], [1, -3]]):
            lane = dict(type="volume", points=points)
            level = gain_at(dict(automation=[lane]), {}, 2.)
            ref = reference(points, 2., self.n)
            for i in [0, 1, 2, 10, 11, 12, 32767, 32768, 32769, 65538]:
                # At the mathematical boundary a fused multiply-add can differ by one ulp.
                if abs(ref[i] + 60) < 1e-12:
                    self.assertEqual(level(i/SR, 1.), 0.)
                else:
                    expected = 0. if ref[i] < -60 else 10 ** (ref[i] / 20)
                    self.assertAlmostEqual(level(i/SR, 1.), expected, places=14)

    def test_gate_is_stable_without_suppressing_real_changes(self):
        for db, active in ((-60. - 1e-8, False), (-60., False), (np.nextafter(-60., 0.).item(), False),
                           (-60. + 1e-8, True)):
            self.assertEqual(bool(gain_at(dict(gain_db=db), {}, 2.)(0., 1.)), active)

    def test_send_keeps_tail_and_single_effect_instance(self):
        lane = dict(type="reverb", points=[[0, 0.], [.16, 1.], [.35, 0.]])
        send = self.x * reference(lane["points"], self.bar, self.n)
        wet = send.copy()
        wet[:, 1:] += .25 * send[:, :-1]
        with patch("roccia_music.engine.buses.reverb_send", return_value=(wet, [])) as fx:
            actual = self.mix._automations(self.x, [lane, dict(type="pan", points=[[0., 0.]])])
            self.assertEqual(fx.call_count, 1)
        np.testing.assert_array_equal(actual, self.x + (wet - send))
        # A skipped effect may give the caller its input back.
        with patch("roccia_music.engine.buses.reverb_send", side_effect=lambda part, opts: (part, [])):
            np.testing.assert_array_equal(self.mix._automate(self.x, lane), self.x)

    def test_filter_and_gain_do_not_restart_at_block_edges(self):
        self.mix.bar = 2.
        edge = 32768 / SR / 2
        lp = dict(type="lp", points=[[0, 200], [edge, 200], [edge, 3500], [1, 5000]])
        gain = dict(type="volume", points=[[0, -6], [1, -24]])
        first = 215
        x = self.x.copy()
        x[:, :first] = 0
        y = self.mix._automations(x, [gain, lp, gain])
        self.mix.n -= first
        window = self.mix._automations(x[:, first:], [gain, lp, gain], first=first)
        np.testing.assert_allclose(window, y[:, first:], atol=1e-12, rtol=0.)
