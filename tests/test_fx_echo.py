"""Echoes are causal and must never process a discarded suffix."""
import unittest
from unittest.mock import patch

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.fx import _dsp, space, time


class EchoTaps(unittest.TestCase):
    def setUp(self):
        self.x = np.random.default_rng(108).standard_normal((2, 4096)) * .2
        self.x.setflags(write=False)

    def test_short_cut_does_no_work_for_inaudible_taps(self):
        for degrade in (True, False):
            with patch.object(space, "convolution_reverb", side_effect=lambda x, *a, **k: x), \
                    patch.object(_dsp, "lp", wraps=_dsp.lp) as lp:
                y = time.echo_throw(self.x, 120, division="1/8", repeats=32, length_s=.02, degrade=degrade)
                self.assertEqual(y.shape, (2, 960))
                self.assertEqual([call.args[0].shape[1] for call in lp.call_args_list], [960])
            self.assertTrue(y.any())

    def test_fractional_onsets_and_last_tap_at_exclusive_end(self):
        for degrade in (False, True):
            with patch.object(_dsp, "place", wraps=_dsp.place) as place, \
                    patch.object(space, "convolution_reverb", side_effect=lambda x, *a, **k: x):
                stop = round(5 * SR * 10 / 137)
                time.echo_throw(self.x, 137, division="1/16t", repeats=30, length_s=stop/SR, degrade=degrade)
                expected = [round(k * SR * 10 / 137) for k in range(5)]
                self.assertEqual([call.args[2] for call in place.call_args_list], expected)
                for call, i in zip(place.call_args_list, expected, strict=True):
                    self.assertEqual(call.args[1].shape[1], min(4096, stop-i))

    def test_twice_degraded_partial_tap_equals_full_processing_then_crop(self):
        x = self.x
        n = round(2 * SR * 10 / 137) + 2
        src = _dsp.hp(_dsp.lp(x, 3800), 450)
        cur = .6 * src + .4 * _dsp.bitcrush(src, 7, 4)
        ref = np.zeros((2, n))
        _dsp.place(ref, cur, 0)
        for k, pan in ((1, .7), (2, -.7)):
            cur = _dsp.lp(cur, 3800 * .8**k)
            if k == 2:
                cur = .7 * cur + .3 * _dsp.bitcrush(cur, 6, 6)
            gains = np.array([[min(1, 1-pan)], [min(1, 1+pan)]])
            _dsp.place(ref, cur*gains, round(k * SR * 10 / 137), (-.6)**k)
        with patch.object(space, "convolution_reverb", side_effect=lambda x, *a, **k: x):
            y = time.echo_throw(x, 137, feedback=-.6, division="1/16t", length_s=n/SR)
        np.testing.assert_array_equal(y, _dsp.fade(ref, 0, .3))

    def test_no_plate_before_delay_or_repeat_at_zero_feedback(self):
        with patch.object(space, "convolution_reverb", side_effect=AssertionError("premature plate")), \
                patch.object(_dsp, "lp", wraps=_dsp.lp) as lp:
            time.echo_throw(self.x, 120, repeats=900, length_s=.005, division="1/1000", feedback=0)
            self.assertEqual(lp.call_count, 1)

    def test_parameter_errors_before_filters(self):
        with patch.object(_dsp, "lp", side_effect=AssertionError("filter ran")):
            for kw in (dict(feedback=np.nan), dict(feedback=-1.1), dict(repeats=True), dict(repeats=-1),
                       dict(repeats=.5), dict(length_s=0), dict(length_s=np.inf), dict(division="1/0")):
                with self.assertRaises(RocciaError):
                    time.echo_throw(self.x, 120, **kw)
