"""Numerical control signals, no audio devices, plugins or project files."""
import unittest
from unittest.mock import patch

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement as A
from roccia_music.engine.mixer import Mixer, sidechain_envelope
from roccia_music.studio.bus_probe import _duck
from roccia_music.studio.passage import _Window

RULE = {"from": ["key"], "to": ["bus"], "db": -6}
DEEP = 10 ** (-6 / 20)


def arrangement():
    return A.load(dict(bpm=120, bars=8, sounds={"test": {"file": "synthetic.wav"}},
                       tracks=[dict(id="key", sound="test", bus="bus",
                                    parts=[dict(hits=[[0, 200.8 * 8 / SR, 0]]),
                                           dict(align_end=True, hits=[[1, 0, 1]])])]))


def resolve(frames, size, release=140, first=0, last=None):
    return sidechain_envelope(frames, -6, release, first=first, last=size if last is None else last, total=size)


class SidechainClock(unittest.TestCase):
    def test_invalid_rules_stop_before_signal_allocation(self):
        arr = arrangement()
        for change in ({"db": True}, {"db": 4}, {"release_ms": 0}, {"release_ms": -1},
                       {"release_ms": 10**400}, {"release_ms": float("inf")}, {"db": float("nan")}, {"release_ms": "10"},
                       {"from": "key"}, {"from": [[]]}, {"to": "bus"}, {"to": []}):
            rule = {**RULE, **change}
            errors = A.validate({**arr, "sidechain": [rule]})["errors"]
            self.assertTrue(any("sidechain[0]" in e for e in errors), change)
            mix = Mixer(arr)
            mix.hits["key"] = [.1]
            with self.assertRaises(RocciaError):
                mix.apply_sidechain(rule)

    def test_stem_source_is_explicit_and_unusable_times_are_rejected(self):
        arr = arrangement()
        arr["tracks"] = [dict(id="key", bus="bus", stem="a.wav", parts=[{"from": 0, "to": 1}])]
        arr["sidechain"] = [RULE]
        self.assertIn("sends no triggers", str(A.validate(arr)["warnings"]))
        mix = Mixer(arr)
        mix.hits["key"] = [float("nan")]
        with self.assertRaisesRegex(RocciaError, "trigger time"):
            mix.sidechain_curve(RULE)

    def test_fractional_clock_silent_key_and_duplicate_routes(self):
        arr = arrangement()
        mix = Mixer(arr)
        mix.n = 512
        reader = _Window(arr, 0, mix.n, post_bus=True)
        track = arr["tracks"][0]
        with patch.object(A, "resolve_ref", return_value="unused"), \
                patch("roccia_music.engine.mixer.load", return_value=np.zeros((2, 5))):
            mix.add_track(track)
        reader.events(track)
        self.assertEqual(reader.trigger_frames["key"], [201])
        mix.buses["bus"][:] = 1
        mix.apply_sidechain({**RULE, "from": ["key", "key"], "to": ["bus", "bus"]})
        g = mix.buses["bus"][0]
        self.assertEqual(np.argmin(g), 201)
        self.assertAlmostEqual(g[201], DEEP)
        self.assertGreater(g[200], DEEP)
        np.testing.assert_array_equal(g, _duck(reader, [RULE], set()))
        np.testing.assert_array_equal(_duck(reader, [RULE], {"key"}), np.ones(512))

    def test_attack_at_start_or_end_does_not_wrap(self):
        att = SR // 500
        for i in [0, 1, att-1, att, att+1, 511]:
            g = resolve([i], 512)
            self.assertAlmostEqual(g[i], DEEP)
            self.assertEqual(np.argmin(g), i)
            self.assertAlmostEqual(g[0], DEEP + (1-DEEP)*min(i, att)/att)
            if i:
                self.assertGreater(g[i-1], DEEP)
        self.assertIsNone(resolve([512, 520], 512))
        self.assertEqual(resolve([0], 512, 1e-12)[1], 1.)

    def test_exponential_and_terminal_join(self):
        tau = SR * 140 // 1000
        g = resolve([0], 4*tau + 2)
        for t in (tau, 2*tau, 3*tau):
            self.assertAlmostEqual(g[t], 1 - (1-DEEP)*np.exp(-t/tau))
        self.assertTrue(np.all(np.diff(g) >= 0))
        self.assertLess(1-g[4*tau-1], 1e-5)
        self.assertEqual(g[4*tau], 1.)

    def test_overlapping_attacks_match_minimum_of_independent_gains(self):
        hits = [2, 3, 5, 65, 277, 413, 711, 712, 990, 999]
        for ms in (.2, 3, 140):
            expected = np.minimum.reduce([resolve([i], 1000, ms) for i in hits])
            np.testing.assert_array_equal(resolve(hits[::-1] + hits, 1000, ms), expected)

    def test_windows_match_full_curve_without_a_release_sized_preroll(self):
        n = 5 * SR
        hits = [0, 361, 125012, 125020, n-1]
        for ms in (120, 420., 3800., 1e100):
            full = resolve(hits, n, ms)
            cuts = [0, 1, 38, 290, 65535, 65537, 124998, 125015, n-2, n]
            for a, b in zip(cuts, cuts[1:], strict=False):
                part = resolve(hits, n, ms, a, b)
                np.testing.assert_allclose(full[a:b], np.ones(b-a) if part is None else part, rtol=0, atol=1e-15)
        reader = _Window(arrangement(), 5 * SR, 6 * SR, post_bus=True)
        reader.trigger_frames["key"] = [5]
        part = _duck(reader, [{**RULE, "release_ms": 60000}], set())
        np.testing.assert_allclose(part, resolve([5], reader.last, 60000)[reader.first:], atol=1e-15, rtol=0)

    def test_tiny_window_of_long_release_bounds_temporary_arrays(self):
        arange = np.arange

        def bounded(*args, **kwargs):
            self.assertLessEqual(args[1] - args[0], 65536)
            return arange(*args, **kwargs)
        with patch("roccia_music.engine.mixer.np.arange", side_effect=bounded):
            part = resolve([10], 600_000_000, 1e100, 399_999_994, 400_000_002)
        self.assertEqual(part.shape, (8,))
        self.assertTrue(np.all(np.isfinite(part)))
