"""Only dry, short probes. Never open any project or sound library."""
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.engine import arrangement
from roccia_music.engine.mixer import Mixer
from roccia_music.studio import arrangement_review, masking


def fixture(notes, **settings):
    track = dict(id="line", sound="probe", bus="music", parts=[dict(hits=notes)], **settings)
    arr = arrangement.load(dict(schema="roccia.arrangement/1", title="Fixture", bpm=120, bars=1,
                                end={"bar": 1, "tail_s": 0}, tracks=[track],
                                sounds={"probe": dict(file="probe.wav", root_midi=60)}), project_dir=".")
    return arr, arr["tracks"][0]


class MaskingPlacement(unittest.TestCase):
    def test_signed_dry_layers_cancel_just_as_in_native_mixer(self):
        sr = masking.SR
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "probe.wav"
            sf.write(path, np.full(sr // 8, .25), sr, subtype="FLOAT")
            for levels in ((-1,), (1, -1), (1, -.5)):
                arr, track = fixture([[0, 0, v] for v in levels])
                clips = list(masking._clips(arr, track, .125))
                dry = masking._audio(path, track, clips, 0., .125, sr)
                mix = Mixer(arr, d)
                mix._add(track, "music", np.full((2, SR // 8), .25), arrangement.track_events(arr, track))
                np.testing.assert_allclose(dry, mix.buffer("music")[:, :SR//8:SR//sr].T, atol=1e-7)

    def test_written_chord_includes_inverted_notes_but_not_silent_ones(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "probe.wav"
            sf.write(path, np.ones(800), 8000)
            arr, track = fixture([[0, 0, -.8, 60], [0, 0, -.7, 64], [0, 0, 0, 67]])
            data, _ = arrangement_review.review(d, arr, {track["id"]: path}, audio=False)
            summary = data["activity"]
            self.assertEqual(summary["active_tracks"], 1)
            self.assertEqual(summary["note_overlap"]["peak"], 2)

    def test_choke_and_gate_use_48k_clock_before_probe_resampling(self):
        arr, track = fixture([[0, 0, 1], [0, .00001, 0]], choke=True)
        self.assertEqual(list(masking._clips(arr, track, .125)), [])
        for samples, count in ((.49, 0), (.51, 1)):
            arr, track = fixture([[0, 0, -1]], max_s=samples/SR)
            self.assertEqual(len(list(masking._clips(arr, track, .125))), count)

    def test_silent_and_zero_gate_triggers_do_not_transpose(self):
        for pitch in (False, True):
            hits = [[0, 0, .8, 60], [0, .1, 1, 125], [0, .1, 0, 127]]
            arr, track = fixture(hits, choke=True)
            clips = list(masking._clips(arr, track, .05, with_pitch=pitch))
            self.assertEqual(len(clips), 1)
            self.assertEqual(clips[0][1], 600/SR)
            arr, track = fixture([[0, 0, 1., 125]])
            with self.assertRaisesRegex(ValueError, "Extreme transposition"):
                list(masking._clips(arr, track, .05, with_pitch=pitch))

    def test_choke_and_short_gate_ramps_on_both_probe_clocks(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "probe.wav"
            for rate in (SR, masking.SR):
                sf.write(path, np.full(rate//20, .25), rate, subtype="FLOAT")
                for stop, ms in [(600, 4), (181, 250), (2400, 4), (1, 4)]:
                    arr, t = fixture([[0, 0, 1], [0, stop/6000, 0, 127]], choke=True, release_ms=ms)
                    clips = list(masking._clips(arr, t, .05))
                    m = Mixer(arr, d)
                    m._add(t, "music", np.full((2, 2400), .25), arrangement.track_events(arr, t))
                    for lo in (0, 99, 413):
                        with self.subTest(rate=rate, stop=stop, lo=lo):
                            dry = masking._audio(path, t, clips, lo/SR, 800/SR, rate)
                            expected = m.buffer("music")[:, lo:lo+800:SR//rate].T
                            np.testing.assert_allclose(dry, expected, rtol=0, atol=2e-8)

    def test_stem_offset_partial_ramps_match_sampler(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "probe.wav"
            x = np.random.default_rng(42).uniform(-.3, .3, (2200, 2))
            sf.write(path, x, SR, subtype="FLOAT")
            parts = [{"from": 413.5/96000, "to": 535.5/96000, "offset_s": 111/SR}]
            t = dict(id="s", stem=path.name, parts=parts, bus="music", pan=-.37, gain_db=-2.)
            arr = arrangement.load(dict(bpm=120, bars=1, tracks=[t], sounds={}), d)
            t = arr["tracks"][0]
            m = Mixer(arr, d)
            m.add_track(t)
            clips = list(masking._clips(arr, t, len(x)/SR))
            for lo, n in [(0, 801), (451, 29), (480, 98)]:
                dry = masking._audio(path, t, clips, lo/SR, n/SR, SR)
                np.testing.assert_allclose(dry, m.buffer("music")[:, lo:lo+n].T, rtol=0, atol=1e-14)

    def test_native_pitch_keeps_phase_inside_a_release(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "probe.wav"
            for rate in (SR, 44100, 96000):
                data = .25 * np.sin(2*np.pi*3700*np.arange(rate)/rate)
                sf.write(path, data, rate, subtype="FLOAT")
                for note in (60, 67, 48, 36, 72):
                    with self.subTest(rate=rate, pitch=note):
                        arr, t = fixture([[0, .00125, 1., note], [0, 1.69825, 0., 127]], choke=True, release_ms=50)
                        m = Mixer(arr, d)
                        m.add_track(t)
                        clips = list(masking._clips(arr, t, 1.))
                        dry = masking._audio(path, t, clips, 8731/SR, 1400/SR, SR)
                        np.testing.assert_allclose(dry, m.buffer("music")[:, 8731:10131].T, rtol=0, atol=2e-9)

    def test_dense_or_excessive_reads_are_never_returned_as_partial_probes(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "probe.wav"
            sf.write(path, np.ones(SR//4), SR)
            for count, length in [(49, .001), (33, .25)]:
                clips = [(0., length, 0., 1., 1.)] * count
                for rate in (SR, masking.SR):
                    with self.assertRaisesRegex(ValueError, "Dense polyphony"):
                        masking._audio(path, {}, clips, 0., .25, rate)
