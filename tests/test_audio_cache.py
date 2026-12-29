"""Small synthetic PCM probes. No library, plugins or project are needed."""
import os
import tempfile
import threading
import unittest
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core import audio
from roccia_music.engine import mixer
from roccia_music.engine.track_cache import TrackCache
from roccia_music.instruments import sampler


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "probe.wav"
        self.write(self.path)
        self.stack.enter_context(patch.object(audio, "_cache", OrderedDict()))
        self.stack.enter_context(patch.object(sampler, "_CACHE", OrderedDict()))
        self.stack.enter_context(patch.object(sampler, "_CACHE_BYTES", [0]))
        self.player = sampler.Instrument.__new__(sampler.Instrument)
        self.player.id = "probe"
        self.player.warnings = []
        self.player.p = {"threshold_db": -30}
        self.player._onset = {}
        self.z = {"file": str(self.path), "region": {"end": 1024}}

    @staticmethod
    def write(path, start=360, value=.125, frames=2048):
        x = np.zeros((frames, 2))
        x[start:, 0] = value
        sf.write(path, x, audio.SR, subtype="FLOAT")

    def replace(self, frames=2048):
        old = self.path.stat()
        tmp = self.path.with_name("swap.wav")
        self.write(tmp, start=720, value=.5, frames=frames)
        os.utime(tmp, ns=(old.st_atime_ns, old.st_mtime_ns))
        os.replace(tmp, self.path)

    def test_replacement_same_size_mtime_and_distinct_rates(self):
        old = audio.load(self.path)
        audio.load(self.path, sr=24000)
        self.assertEqual(len(audio._cache), 2)
        self.replace()
        current = audio.load(self.path)
        self.assertEqual(len(audio._cache), 1)
        self.assertEqual(old[0, -1], .125)
        self.assertEqual(current[0, -1], .5)
        np.testing.assert_array_equal(current, audio.load(self.path, cache=False))

    def test_readonly_shared_pcm_and_private_edits(self):
        cached = audio.load(self.path)
        self.assertIs(audio.load(self.path), cached)
        self.assertTrue(np.shares_memory(cached, self.player.raw(dict(self.z, region={}))))
        for x in (cached, cached[:, :5], self.player.raw(self.z), self.player.audio(self.z, 7)):
            with self.assertRaises(ValueError):
                x[0, 0] = .8
            with self.assertRaises(ValueError):
                x.setflags(write=True)
        for private in (audio.load(self.path, cache=False), cached.copy()):
            private[0, 0] = .8
            self.assertEqual(audio.load(self.path)[0, 0], 0)

    def test_sampler_shares_full_recording_but_detaches_short_regions(self):
        cached = audio.load(self.path)
        full = self.player.raw(dict(self.z, region={"offset": 0, "end": cached.shape[1]}))
        tiny = self.player.raw(dict(self.z, region={"offset": 360, "end": 361}))
        self.assertTrue(np.shares_memory(full, cached))
        self.assertFalse(np.shares_memory(tiny, cached))
        np.testing.assert_array_equal(tiny, cached[:, 360:361])

    def test_changed_during_decode_never_published(self):
        read = sf.read

        def replaced(*args, **kwargs):
            result = read(*args, **kwargs)
            self.replace()
            return result
        with patch.object(sf, "read", replaced), self.assertRaisesRegex(OSError, "changed"):
            audio.load(self.path)
        self.assertFalse(audio._cache)
        self.assertEqual(audio.load(self.path)[0, -1], .5)

    def test_oversized_replacement_discards_stale_rates_without_evicting_unrelated(self):
        with patch.object(audio, "CACHE_BYTES", 65536):
            other = self.path.with_name("other.wav")
            self.write(other)
            kept = audio.load(other)
            audio.load(self.path)
            self.replace(frames=5000)
            self.assertEqual(audio.load(self.path).shape, (2, 5000))
            self.assertEqual(len(audio._cache), 1)
            self.assertIs(audio.load(other), kept)

    def test_replacement_during_track_lookup_bypasses_old_hit(self):
        cache = TrackCache()
        arr = dict(bpm=120, bars=1, sounds={"probe": dict(file=str(self.path))})
        track = dict(id="line", bus="music", sound="probe", parts=[dict(hits=[[0, 0, 1]])])
        first = mixer.Mixer(arr, str(self.path.parent), cache=cache)
        first.add_track(track)
        original = mixer.fingerprint

        def swap(*args):
            key = original(*args)
            self.replace()
            return key
        second = mixer.Mixer(arr, str(self.path.parent), cache=cache)
        with patch.object(mixer, "fingerprint", swap):
            second.add_track(track)
        self.assertFalse(second.stats["reused"])
        self.assertEqual(first.buffer("music")[0, 400], .125)
        self.assertEqual(second.buffer("music")[0, 400], 0.)
        self.assertEqual(second.buffer("music")[0, 800], .5)

    def test_onset_and_pitch_follow_region_end_and_replacement(self):
        inst, z = self.player, self.z
        other = dict(z, region={"end": 2048})
        short = dict(z, region={"end": 300})
        self.assertEqual(inst.onset(short), 0)
        self.assertEqual(inst.onset(z), 216)
        pitched = inst.audio(z, 12)
        self.assertEqual(pitched.shape, (2, 512))
        self.assertEqual(inst.audio(other, 12).shape, (2, 1024))
        self.replace()
        self.assertEqual(inst.onset(z), 576)
        self.assertEqual(inst.raw(z)[0, -1], .5)
        self.assertFalse(np.array_equal(inst.audio(z, 12), pitched))
        self.path.unlink()
        self.assertFalse(inst.audio(z, 12).any())
        self.assertEqual(inst.onset(z), 0)

    def test_no_negative_cache_for_transient_decode_failure(self):
        with patch.object(sampler, "load", side_effect=OSError("busy")):
            self.assertFalse(self.player.audio(self.z, 3).any())
            self.assertEqual(self.player.onset(self.z), 0)
        self.assertFalse(sampler._CACHE)
        self.assertTrue(self.player.audio(self.z, 3).any())
        self.assertEqual(self.player.onset(self.z), 216)

    def test_pitch_keys_do_not_depend_on_first_request_and_unison_counts_once(self):
        self.assertIs(self.player.raw(self.z), self.player.audio(self.z, 0))
        self.assertEqual(len(sampler._CACHE), 1)
        a = self.player.audio(self.z, .00099)
        b = self.player.audio(self.z, .00101)
        self.assertIsNot(a, b)
        self.assertEqual(sampler._CACHE_BYTES[0], a.nbytes + b.nbytes)

    def test_parallel_misses_charge_once_and_honor_limits(self):
        read = sf.read
        barrier = threading.Barrier(4, timeout=5)

        def synced(*args, **kwargs):
            barrier.wait()
            return read(*args, **kwargs)
        with patch.object(sf, "read", synced), ThreadPoolExecutor(4) as pool:
            xs = list(pool.map(self.player.raw, [self.z] * 4))
        self.assertTrue(all(x is xs[0] for x in xs))
        self.assertEqual(len(audio._cache), 1)
        self.assertEqual(sampler._CACHE_BYTES[0], xs[0].nbytes)
        with patch.object(sampler, "CACHE_LIMIT", xs[0].nbytes):
            self.player.audio(self.z, -12)
            self.assertIs(self.player.raw(self.z), xs[0])
            self.player.audio(self.z, 12)
            self.assertEqual(len(sampler._CACHE), 1)
            self.assertEqual(sampler._CACHE_BYTES[0], xs[0].nbytes // 2)


class SampleLoopTests(unittest.TestCase):
    def test_bad_span_cannot_repeat_an_empty_slice(self):
        x = np.zeros((2, 1024))
        for span in ((-100, 100), (40, 40), (300, 75), (5, 1200)):
            self.assertIs(sampler._extend_loop(x, span, 1500), x)
        with patch.object(sampler, "_file_sr", return_value=audio.SR):
            for start in (0, "nan", "wrong"):
                region = dict(loop_mode="loop_sustain", offset=200, loop_start=start, loop_end=500)
                self.assertIsNone(sampler.Instrument.loop_span(None, dict(file="probe", region=region), 0))

    def test_loop_period_and_final_tail_on_readonly_input(self):
        x = np.arange(600, dtype=float).reshape(2, 300)
        x.setflags(write=False)
        for n in (301, 370, 460, 1473):
            y = sampler._extend_loop(x, (100, 280), n, xf=90)
            self.assertEqual(y.shape, (2, n))
            np.testing.assert_array_equal(y[:, :190], x[:, :190])
            seam = x[:, 190:280] * np.sqrt(np.linspace(1, 0, 90)) + x[:, 100:190] * np.sqrt(np.linspace(0, 1, 90))
            last = 280 + (n-281)//90*90
            for i in range(190, last, 90):
                np.testing.assert_array_equal(y[:, i:i+90], seam)
            np.testing.assert_array_equal(y[:, last:], x[:, 190:190+n-last])
