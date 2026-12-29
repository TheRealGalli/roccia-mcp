"""Small causal filter, interpolation and loop probes. All source arrays are synthetic."""
import unittest

import numpy as np
from pedalboard import HighpassFilter

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.fx import _dsp, design, time


class FilterFrames(unittest.TestCase):
    def test_short_stereo_both_directions_and_final_blocks(self):
        filters = [lambda x: _dsp.pb(x, HighpassFilter(28)), lambda x: _dsp.lp(x, 8000)]
        filters.extend(lambda x, block=b: _dsp.moving_filter(x, 3900, block=block) for b in (1, 2, 128))
        for n in (0, 1, 2, 3, 127, 128, 129, 130, 257, 258):
            for channel in (0, 1):
                x = np.zeros((2, n))
                if n:
                    x[channel, 0] = .25
                    x[channel, -1] += .4
                x.setflags(write=False)
                for f in filters:
                    y = f(x)
                    expected = f(np.pad(x, ((0, 0), (0, 8))))[:, :n]
                    self.assertEqual(y.shape, x.shape)
                    self.assertEqual(y.dtype, np.float64)
                    self.assertFalse(y[1-channel].any())
                    np.testing.assert_array_equal(y, expected)

    def test_filter_state_not_reset_or_advanced_between_tiny_blocks(self):
        x = np.random.default_rng(4451).uniform(-.5, .5, (2, 513))
        expected = _dsp.moving_filter(x, 1234, resonance=.2, block=x.shape[1])
        for block in (1, 2, 3, 64, 128):
            y = _dsp.moving_filter(x, 1234, resonance=.2, block=block)
            np.testing.assert_array_equal(y, expected)

    def test_block_controls_and_input_are_preserved(self):
        x = np.random.default_rng(2131).random((2, 513))
        src = x.copy()
        cutoff = _dsp.envelope({"from": 100, "to": 15000, "curve": .5}, 513)
        fc = cutoff.copy()
        a = _dsp.moving_filter(x, cutoff, resonance=[.2, .5, .3])
        b = _dsp.moving_filter(x, {"from": 100, "to": 15000, "curve": .5}, resonance=[.2, .5, .3])
        np.testing.assert_array_equal(a, b)
        np.testing.assert_array_equal(x, src)
        np.testing.assert_array_equal(cutoff, fc)
        for block in (-1, 0, True, 1.5):
            with self.assertRaises(RocciaError):
                _dsp.moving_filter(x, 1000, block=block)
        with self.assertRaises(RocciaError):
            _dsp.moving_filter(x, float("nan"))


class VariableSpeed(unittest.TestCase):
    def test_identity_is_exact_and_output_count_is_rate_length(self):
        for size in (0, 1, 2, 3, 65_536, 65_537):
            x = np.random.default_rng(42).standard_normal((2, size))
            x.setflags(write=False)
            np.testing.assert_array_equal(_dsp.varispeed(x, np.ones(size)), x)
            self.assertEqual(_dsp.varispeed(x, np.ones(0)).shape, (2, 0))
        self.assertFalse(_dsp.varispeed(np.empty((2, 0)), np.ones(10)).any())

    def test_outside_samples_silent_and_boundaries_interpolate(self):
        x = np.array([[2., 4.], [-1., -2.]])
        y = _dsp.varispeed(x, np.full(9, .5), start=-1.5)
        np.testing.assert_array_equal(y[0], [0, 0, 1, 2, 3, 4, 2, 0, 0])
        np.testing.assert_array_equal(y[1], -.5*y[0])
        np.testing.assert_array_equal(_dsp.varispeed(x, [-1., -1.], start=1), x[:, ::-1])

    def test_loop_uses_first_sample_instead_of_trailing_marker(self):
        x = np.array([[0., 1., 3., 5., 99.], [0., 2., 6., 10., -99.]])
        y = _dsp.varispeed(x, np.full(15, .5), loop=(1, 4))
        np.testing.assert_array_equal(y[0], [0, .5, 1, 2, 3, 4, 5, 3, 1, 2, 3, 4, 5, 3, 1])
        np.testing.assert_array_equal(y[1], y[0]*2)
        expected = _dsp.varispeed(x[:, :4], np.full(15, .5), loop=(1, 4))
        np.testing.assert_array_equal(y, expected)

    def test_no_phase_reset_at_processing_boundaries(self):
        rng = np.random.default_rng(163)
        x = rng.random((2, 257))
        rates = rng.uniform(.25, 2, 2*65536 + 3)
        pos = np.r_[0., np.cumsum(rates[:-1])] + .375
        pos = np.where(pos < 250, pos, 40 + (pos-40) % 210)
        expected = np.array([np.interp(pos, np.arange(251), np.r_[c[:250], c[40]]) for c in x])
        y = _dsp.varispeed(x, rates, loop=(40, 250), start=.375)
        np.testing.assert_allclose(y, expected, rtol=0, atol=3e-16)

    def test_sustain_and_bad_loops(self):
        for n in (1, 2, 3, 2000, SR):
            x = np.ones((2, n))
            a, b = design._sustain_span(x)
            self.assertTrue(0 <= a < b <= n)
            np.testing.assert_array_equal(_dsp.varispeed(x, np.ones(n+20), (a, b)), np.ones((2, n+20)))
        with self.assertRaises(RocciaError):
            design._sustain_span(np.empty((2, 0)))
        for loop in (False, (0, 0), (-1, 2), (0, 5), (True, 2), (1.3, 2)):
            with self.assertRaises(RocciaError):
                _dsp.varispeed(np.zeros((2, 3)), np.ones(1), loop)
        for start in (10**400, True, None, np.nan, np.inf):
            with self.assertRaises(RocciaError):
                _dsp.varispeed(x, [1., 1.], start=start)
        for rate in ([np.nan], [1., np.inf], [1e308, 1e308], [[.5]]):
            with self.assertRaises(RocciaError):
                _dsp.varispeed(np.zeros((2, 3)), rate)

    def test_stop_retains_last_source_frame_and_checks_parameters(self):
        x = np.zeros((2, 80))
        x[0, -1] = .75
        y = time.tape_stop(x, 15/SR, start_s=79/SR)
        self.assertEqual(y.shape, (2, 94))
        self.assertFalse(y[1].any())
        self.assertNotEqual(y[0, 79], 0.)
        np.testing.assert_array_equal(y[:, :79], x[:, :79])
        for args in (dict(start_s=-1/SR), dict(start_s=80/SR), dict(duration_s=0), dict(duration_s=.3/SR),
                     dict(duration_s=float("inf")), dict(shape=0), dict(shape=-1), dict(shape=True), dict(duration_s=1e30)):
            with self.assertRaises(RocciaError):
                time.tape_stop(x, **{"duration_s": .3, **args})
