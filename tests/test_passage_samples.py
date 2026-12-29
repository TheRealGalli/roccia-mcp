"""The direct signal of a passage follows the absolute sample clock of the full mixer."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.engine import arrangement
from roccia_music.engine.mixer import Mixer
from roccia_music.studio.passage import PREROLL, _Window


class PassageSamples(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = tmp.name
        self.path = Path(self.root) / "probe.wav"

    def fixture(self, data, parts, rate=SR, stem=False, **kw):
        sf.write(self.path, data, rate, subtype="FLOAT")
        source = dict(stem=self.path.name) if stem else dict(sound="s")
        track = dict(id="probe", bus="music", parts=parts, **source, **kw)
        sounds = {} if stem else {"s": dict(file=self.path.name, root_midi=60, gain_db=-2)}
        arr = arrangement.load(dict(bpm=120, bars=2, tracks=[track], sounds=sounds), self.root)
        return arr, arr["tracks"][0]

    def compare(self, fixture, lo, hi, *, post=False, tolerance=0.):
        arr, track = fixture
        m = Mixer(arr, self.root)
        m.add_track(track)
        ref = m.buses["music"][:, lo:hi]
        w = _Window(arr, lo, hi, post_bus=post)
        actual = w.track(track, self.path)
        if post:
            actual = actual[:, w.trim:]
        self.assertTrue(ref.any())
        np.testing.assert_allclose(actual, ref, rtol=0, atol=tolerance)
        return w, actual

    def test_round_before_subtracting_odd_origin(self):
        for step, peak in [(10.00325, 60020), (10.00375, 60022)]:
            data = np.array([.5, 0., 0., 0.])
            fixture = self.fixture(data, [dict(hits=[[0, step, 1.]])])
            for lo, hi in [(60017, 60036), (peak, peak+1), (peak-1, peak+1)]:
                with self.subTest(step=step, lo=lo):
                    _, x = self.compare(fixture, lo, hi)
                    self.assertEqual(lo + np.argmax(x[0]), peak)

    def test_choke_by_muted_note_outside_the_window_keeps_original_release(self):
        # The skipped trigger still cuts the first note. Its pitch must never be resampled.
        parts = [dict(hits=[[0, 0., .7, 60], [0, 10.00375, 0., 127]])]
        fixture = self.fixture(np.ones(90000), parts, choke=True, pan=.42, gain_db=-3, release_ms=250)
        for lo, hi in [(48019, 48071), (60001, 60020), (59900, 60100)]:
            self.compare(fixture, lo, hi)
        w, _ = self.compare(fixture, 59900, 60100, post=True)
        self.assertEqual(w.trigger_frames["probe"], [0, 60022])

    def test_retuned_end_alignment_duration_and_partial_tail(self):
        data = np.random.default_rng(42).uniform(-.2, .2, (38009, 2))
        for align, step, note in [(False, 9.90325, 67), (True, 12.00375, 72), (True, 12.00325, 48)]:
            parts = [dict(hits=[[0, step, .8, note]], align_end=align)]
            with self.subTest(align=align, step=step):
                fixture = self.fixture(data, parts, rate=44100, pan=-.31, release_ms=180)
                self.compare(fixture, 60017, 70031)
        parts = [dict(hits=[[0, 9.00325, .6, 60, 1.]], max_s=.2)]
        self.compare(self.fixture(data, parts, release_ms=240), 55017, 60077)

    def test_long_clip_does_not_extend_the_bus(self):
        arr, track = self.fixture(np.ones(3*SR), [dict(hits=[[0, 0., 1.]])])
        w = _Window(arr, 96001, 96019)
        sizes = []
        allocate = w.buffer

        def record(name):
            sizes.append(w.n)
            return allocate(name)

        with patch.object(w, "buffer", side_effect=record):
            self.assertTrue(w.track(track, self.path).any())
        self.assertEqual(max(sizes), PREROLL+18)
        self.assertFalse(w.buses)

    def test_out_of_range_muted_and_empty_gates_do_not_decode(self):
        parts = [dict(hits=[[0, 1., 0., 126], [0, 2., .8, 126], [0, 2., 0., 60]])]
        arr, track = self.fixture(np.ones(2048), parts, choke=True)
        w = _Window(arr, 0, 16000, post_bus=True)
        with patch("roccia_music.studio.passage._read_stereo", side_effect=AssertionError):
            self.assertIsNone(w.track(track, self.path))
        self.assertEqual(w.trigger_frames["probe"], [6000, 12000, 12000])

    def test_stem_offset_trim_and_overlapping_fades(self):
        data = np.random.default_rng(11).uniform(-.2, .2, (83047, 2))
        for start, n in [(60020, 101), (24021, 39042)]:
            parts = [{"from": start/96000, "to": (start+n)/96000, "offset_s": 73/SR, "gain_db": 2}]
            fixture = self.fixture(data, parts, stem=True, gain_db=-4, pan=.22)
            for lo, hi in [(start+1, start+28), (start+n-42, start+n+10)]:
                self.compare(fixture, lo, hi)

    def test_stem_last_resampled_half_frame_and_random_access(self):
        for rate, frames in [(96000, 120001), (32000, 40003), (44100, 55129), (192000, 240002)]:
            with self.subTest(rate=rate):
                parts = [{"from": 0, "to": 1}]
                fixture = self.fixture(np.ones(frames) * .2, parts, rate=rate, stem=True)
                _, x = self.compare(fixture, 59998, 60020, tolerance=2e-9)
                self.assertGreater(abs(x[0, 2]), .01)

    def test_stem_loop_period_uses_resampled_frame_count(self):
        # Slightly less than 1.5 bars at source rate becomes exactly 1.5 bars.
        parts = [{"from": 0, "to": 2}]
        data = np.ones(287999) * .2
        fixture = self.fixture(data, parts, rate=96000, stem=True)
        self.compare(fixture, 96001, 96321, tolerance=2e-9)
