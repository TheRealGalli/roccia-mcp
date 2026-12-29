"""Synthetic one-shot placement, bounded pitch retention and exact cache replay."""
import tempfile
import unittest
import weakref
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core import dsp
from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement, mixer
from roccia_music.engine.track_cache import TrackAudio, TrackCache


class PitchRetention(unittest.TestCase):
    def setUp(self):
        self.mix = mixer.Mixer(dict(bpm=120, bars=1, sounds={"a": dict(root_midi=60)}), project_dir=".")
        self.mix.n = SR
        self.source = np.random.default_rng(42).standard_normal((2, 1024)) * .2
        self.source.setflags(write=False)

    def play(self, hits, capture=None, **extra):
        track = dict(sound="a", parts=[dict(hits=hits)], **extra)
        self.mix._add(track, "probe", self.source, arrangement.track_events(self.mix.arr, track), capture)
        return self.mix.buses["probe"]

    def test_one_use_pitches_drop_before_the_next_allocation(self):
        refs = []

        def shifted(base, st):
            self.assertTrue(all(r() is None for r in refs))
            data = base * st
            refs.append(weakref.ref(data))
            return data

        with patch.object(dsp, "pitch_resample", new=shifted):
            self.play([[0, i / 32, .75, 61 + i] for i in range(24)])
        self.assertEqual(len(refs), 24)
        self.assertTrue(all(r() is None for r in refs))

    def test_eviction_does_not_change_the_cached_audio(self):
        hits = [[0, i / 8, .75, key] for i, key in enumerate([61, 62, 61, 63, 62, 61, 63])]
        rendered = None
        for slots, calls in ((4, 3), (1, 6), (0, 7)):
            capture = TrackAudio()
            self.mix.buses.clear()
            with patch.object(mixer, "PITCH_CACHE_BYTES", slots * self.source.nbytes), patch.object(
                    dsp, "pitch_resample", side_effect=lambda x, st: x * st) as shifted:
                bus = self.play(hits, capture, max_s=.005, release_ms=6, pan=-.25)
            self.assertEqual(shifted.call_count, calls)
            self.assertEqual(len(capture.clips), 3)
            if rendered is None:
                rendered = bus.copy()
            np.testing.assert_array_equal(bus, rendered)
            replay = np.zeros_like(bus)
            capture.mix_into(replay)
            np.testing.assert_array_equal(replay, bus)

    def test_skip_empty_unison_and_late_samples_but_keep_chokes(self):
        hits = [[0, 0, -.5, 60], [0, .05, 0, 46], [0, .1, 1, 37],
                [0, .1, 0, 51], [0, 8, 1, 33]]
        with patch.object(dsp, "pitch_resample", side_effect=AssertionError):
            bus = self.play(hits, choke=True)
        ref = -.5 * self.source[:, :300]
        ref[:, -192:] *= np.linspace(1., 0., 192)
        np.testing.assert_array_equal(bus[:, :300], ref)
        self.assertFalse(bus[:, 300:].any())

    def test_real_resampling_and_reverse_tail_survive_replay(self):
        # The landing is outside the mix, the beginning is inside.
        hits = [[0, 8.03, .4, 57], [0, 8.05, -.7, 62]]
        capture = TrackAudio()
        with patch.object(mixer, "PITCH_CACHE_BYTES", 0):
            bus = self.play(hits, capture, align_end=True)
        self.assertTrue(bus[:, -700:].any())
        self.assertFalse(bus[:, :SR-2000].any())
        replay = np.zeros_like(bus)
        capture.seal(backed=True)
        capture.mix_into(replay)
        np.testing.assert_array_equal(bus, replay)

    def test_muted_triggers_preserve_bus_and_sidechain_on_cache_hit(self):
        with tempfile.TemporaryDirectory() as d:
            sf.write(Path(d) / "probe.wav", self.source.T, SR)
            track = dict(id="key", sound="a", bus="drums", parts=[dict(hits=[[0, 1, 0., 68], [0, 2, 0., 42]])])
            arr = arrangement.load(dict(bpm=120, bars=1, tracks=[track],
                                        sounds={"a": dict(file="probe.wav", root_midi=60)}), d)
            cache = TrackCache()
            for reused in ([], ["key"]):
                m = mixer.Mixer(arr, d, cache=cache)
                with patch.object(dsp, "pitch_resample", side_effect=AssertionError):
                    m.add_track(arr["tracks"][0])
                self.assertEqual(m.stats["reused"], reused)
                self.assertFalse(m.buses["drums"].any())
                self.assertEqual(m.hits["key"], [.125, .25])
                curve = m.sidechain_curve({"from": ["key"], "db": -6, "release_ms": 70})
                self.assertAlmostEqual(curve[6000], 10 ** (-6 / 20))
            self.assertEqual(cache._used, [0, 0])

    def test_long_placement_spans_blocks_and_never_partially_caches(self):
        self.mix.n = 140000
        x = np.random.default_rng(42).standard_normal((2, self.mix.n)) * .2
        x.setflags(write=False)
        capture = TrackAudio()
        capture.append(0, np.zeros((2, 1)))
        n = 2 * 65536 + 13
        with patch("roccia_music.engine.track_cache.MAX_TRACK", 100):
            self.mix.place("long", x, 0., -.6, .27, n / SR, capture=capture, skip=11, release_ms=250)
        expected = x[:, 11:11+n].copy()
        expected[:, -12000:] *= np.linspace(1., 0., 12000)
        expected[0] *= .73
        expected *= -.6
        expected[:, :240] *= np.linspace(0., 1., 240)
        np.testing.assert_array_equal(self.mix.buses["long"][:, :n], expected)
        self.assertFalse(self.mix.buses["long"][:, n:].any())
        self.assertTrue(capture.full)
        self.assertFalse(capture.steps or capture.clips or capture.size)

    def test_repeat_key_distinguishes_trim_and_release(self):
        capture = TrackAudio()
        for i, (skip, release) in enumerate(((0, 4), (0, 7), (0, 4), (1, 4), (0, 7))):
            start = i * 512
            self.mix.place("repeat", self.source, start / SR, .7, .1, (start + 500) / SR,
                           skip=skip, release_ms=release, source_key="same", capture=capture)
            self.mix.place("direct", self.source, start / SR, .7, .1, (start + 500) / SR,
                           skip=skip, release_ms=release)
        self.assertEqual(len(capture.clips), 3)
        self.assertEqual(len(capture.steps), 5)
        replay = np.zeros_like(self.mix.buses["direct"])
        capture.mix_into(replay)
        np.testing.assert_array_equal(replay, self.mix.buses["direct"])
        np.testing.assert_array_equal(replay, self.mix.buses["repeat"])

    def test_extreme_growth_stops_before_native_allocation(self):
        with patch.object(dsp, "resample", side_effect=AssertionError):
            for pitch in (-360, -1e20, 1e20, float("inf"), float("nan")):
                with self.assertRaises(RocciaError):
                    dsp.pitch_resample(self.source, pitch)
        with patch.object(dsp, "_MAX_PITCH_GROWTH", self.source.nbytes):
            self.assertEqual(dsp.pitch_resample(self.source, -12).shape, (2, 2048))
            with self.assertRaises(RocciaError):
                dsp.pitch_resample(self.source, -13)
