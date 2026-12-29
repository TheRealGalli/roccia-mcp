"""Cross-check control marks against native sample placement, without rendering a song."""
import unittest
from pathlib import Path

import numpy as np

from roccia_music.core.audio import SR
from roccia_music.engine import arrangement
from roccia_music.engine.mixer import Mixer
from roccia_music.export.midi import _notes_for_track
from roccia_music.studio.av_score import _timing
from roccia_music.studio.control_score import hit_timestamp, score_controls
from roccia_music.studio.cues import cue_map


def fixture(parts, **opts):
    track = dict(id="kick", sound="probe", bus="drums", parts=parts, **opts)
    return arrangement.load(dict(schema="roccia.arrangement/1", title="Fixture", bpm=120, bars=1,
                                 end={"bar": 1, "tail_s": 0}, sounds={"probe": {"file": "absent.wav"}},
                                 tracks=[track]), project_dir=".")


def written(arr, mode="score"):
    return _timing(arr, Path("fixture"), "v2", "test", mode)


def pulse_samples(arr):
    mixer = Mixer(arr, ".")
    track = arr["tracks"][0]
    source = np.zeros((2, 8))
    source[:, 0] = 1.
    mixer._add(track, "drums", source, arrangement.track_events(arr, track))
    audio = mixer.buffer("drums")
    for lane in track.get("automation", []):
        audio = mixer._automate(audio, lane)
    return audio[0, :2 * SR]


class ControlPlacement(unittest.TestCase):
    def test_choke_controls_respect_same_sample_even_across_parts(self):
        for fraction in (0., .00001):
            for strength in (.1, 0.):
                arr = fixture([{"choke": True, "hits": [[0, 0, 1]]}, {"hits": [[0, fraction, strength]]}])
                self.assertAlmostEqual(pulse_samples(arr)[0], strength)
                for mode in ("score", "mix"):
                    data = written(arr, mode)
                    expected = {"kick": [[fraction / 8, strength]]} if strength else {}
                    self.assertEqual(data["hits"], expected)
                    curves = score_controls(data["hits"], data["seconds"])
                    self.assertAlmostEqual(max(curves["scorePulse"]["values"]), strength**.5, places=5)
                    self.assertIn("zero-length", str(data["source"]["warnings"]))
                self.assertEqual(written(arr, None)["hits"]["kick"][0], [0., 1.])

    def test_positive_duration_rounds_to_zero_or_one_sample(self):
        for fraction, active in ((.49, False), (.51, True)):
            arr = fixture([{"hits": [[0, 0, .8, None, fraction*8/SR]]}])
            self.assertEqual(bool(pulse_samples(arr)[0]), active)
            self.assertEqual(bool(written(arr)["hits"]), active)
        arr = fixture([{"hits": [[0, 0, 1]]}], max_s=.1/SR)
        self.assertFalse(written(arr)["hits"])

    def test_cutoff_and_fractional_volume_use_mixer_sample(self):
        arr = fixture([{"hits": [[0, 15.99998, 1]]}])
        self.assertFalse(pulse_samples(arr).any())
        self.assertFalse(written(arr)["hits"])
        arr = fixture([{"hits": [[0, .00007, 1]]}],
                      automation=[{"type": "volume", "points": [[0., -12], [1/(2*SR), 0]]}])
        time, level = written(arr)["hits"]["kick"][0]
        self.assertEqual(time, .00007/8)
        self.assertAlmostEqual(level, pulse_samples(arr)[0], places=6)

    def test_same_mixer_sample_does_not_move_envelope_by_one_frame(self):
        for fraction in (0., .00001, .00007):
            arr = fixture([{"hits": [[0, 4+fraction, .2]]}])
            self.assertEqual(np.argmax(pulse_samples(arr)), 24000)
            hits = written(arr)["hits"]
            self.assertAlmostEqual(hits["kick"][0][0], .5 + fraction / 8, places=9)
            pulse = score_controls(hits, 2)["scorePulse"]["values"]
            self.assertEqual(np.argmax(pulse), 30)

    def test_subnanosecond_tie_cannot_move_a_peak_by_a_tick(self):
        for frame in (1, 2, 3, 6, 9, 12):
            step = (frame * (SR // 60) + .5) / (SR // 8)
            arr = fixture([{"hits": [[0, step, .8]]}])
            start = int(np.argmax(pulse_samples(arr)))
            self.assertEqual(written(arr, None)["hits"]["kick"][0][0], round(step / 8, 9))
            for mode in ("score", "mix"):
                hits = written(arr, mode)["hits"]
                self.assertEqual(round(hits["kick"][0][0] * SR), start)
                pulse = score_controls(hits, 2)["scorePulse"]["values"]
                self.assertEqual(np.argmax(pulse), (start + 799) // 800)

    def test_nanosecond_stamps_stay_on_the_mixer_sample(self):
        for base in (0, 123, 35999):
            for i in range(64):
                for margin in (-4e-10, 0., 4e-10):
                    seconds = base + (i + .5) / SR + margin
                    stamp = hit_timestamp(seconds)
                    self.assertLessEqual(abs(stamp - seconds), 1.01e-9)
                    self.assertEqual(round(stamp * SR), round(seconds * SR))
                    self.assertEqual(stamp, hit_timestamp(stamp))

    def test_no_choke_does_not_drop_simultaneous_events_or_reverse_landing(self):
        arr = fixture([{"hits": [[0, 0, .1], [0, 0, .3]]}, {"align_end": True, "hits": [[1, 0, .6]]}])
        hits = written(arr)["hits"]
        self.assertEqual(hits, {"kick": [[0., .1], [0., .3]], "riseEnd": [[2., .6]]})
        self.assertAlmostEqual(pulse_samples(arr)[0], .4)


    def test_pickup_before_song_zero_keeps_only_the_surviving_gate(self):
        for steps, length in [(None, .125), (.25, 0), (.5, 0), (.75, .03125)]:
            arr = fixture([dict(hits=[[0, -.5, .75, 60, steps]])])
            with self.subTest(steps=steps):
                self.assertEqual(pulse_samples(arr)[0], .75 if length else 0.)
                expected = {"kick": [[0., .75]]} if length else {}
                for mode in ("score", "mix"):
                    self.assertEqual(written(arr, mode)["hits"], expected)
                self.assertNotIn("kick", written(arr, None)["hits"])
                self.assertEqual(cue_map(arr)["sections"][0]["kick_count"], int(bool(length)))
                notes, _ = _notes_for_track(arr, arr["tracks"][0], 0, ".")
                self.assertEqual(notes, [(0., 60, length, .75)] if length else [])

    def test_pickup_choke_uses_absolute_stop_and_gain_at_zero(self):
        lane = dict(type="volume", points=[[-.125, -80], [0, -6]])
        for stop in (-.125, 0., .25):
            arr = fixture([dict(hits=[[0, -.5, .7, 60], [0, stop, 0.]])], choke=True, automation=[lane])
            notes, _ = _notes_for_track(arr, arr["tracks"][0], 0, ".")
            self.assertEqual(notes, [(0., 60, stop/8, .7)] if stop > 0 else [])
            hits = written(arr)["hits"].get("kick", [])
            if stop > 0:
                self.assertEqual(hits[0][0], 0.)
                self.assertAlmostEqual(hits[0][1], pulse_samples(arr)[0], places=6)
            else:
                self.assertEqual(hits, [])
                self.assertFalse(pulse_samples(arr).any())
