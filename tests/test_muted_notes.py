"""Silent control events must not change later take selection, timing or articulation."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.fx._io import to_notes
from roccia_music.instruments import api, sampler
from roccia_music.synth import api as synth


class MutedNotes(unittest.TestCase):
    def test_acid_step_and_shaker_keep_only_live_attacks(self):
        live = [0, 60, .5, .75, False, True]
        rest = [.2, 60, .2, 0, True, True]
        args = synth._voice_notes([live, rest, [.5, 65, .1, 127]], "seconds", None)
        with patch.object(synth, "_voice_mod") as mod:
            synth._render_voice("acid303", *args, None, {}, 0, None, None)
            self.assertEqual(mod.return_value.render.call_args.args[0],
                             [(60, 0, .5, False, True), (65, .5, .1, True, False)])
            hits = synth._voice_notes([rest, [.7, 45, 0, .3]], "seconds", None)
            synth._render_voice("phisem", *hits, None, {}, 0, None, None)
            self.assertEqual(mod.return_value.render.call_args.args[0], [(.7, .3)])
            blank = synth._voice_notes(None, "seconds", None)
            synth._render_voice("phisem", *blank, None, {"hits": 3}, 0, None, None)
            self.assertEqual(mod.return_value.render.call_args.args[0], 3)

    def test_mutes_prevent_write_and_do_not_start_a_default_pattern(self):
        ns = [[0, 60, .3, 0], [.2, 61, .1, -.4]]
        with patch.object(synth, "_voice_mod") as voice, patch.object(api, "Instrument") as inst, \
                patch.object(synth.recipes, "get") as recipe, patch.object(synth._io, "write_part") as write:
            with self.assertRaises(RocciaError):
                synth.synth_voice("phisem", "", ns, bpm=100, params={"hits": 4})
            with self.assertRaises(RocciaError):
                api.instrument_render("unused", ns, "", curves=[dict(points=[[0, 55]], velocity=0)])
            with self.assertRaises(RocciaError):
                synth.synth_render("unused", ns, "")
            for spy in (voice, inst, recipe, write):
                spy.assert_not_called()

    def test_cc1_zero_and_quiet_notes_survive(self):
        rows = [[0, 60, 1, 0, 127], [1, 62, 1, .001, 0], [2, 64, 1]]
        self.assertEqual(to_notes(rows, "beats", 120, keep_dyn=True),
                         [(.5, 62, .5, .001, 0), (1, 64, .5, .8)])
        for v in (float("nan"), float("inf")):
            with self.assertRaises(RocciaError):
                to_notes([[0, 60, .1, v]])

    def test_rest_has_no_release_or_curve_selection(self):
        inst = Mock(p={"lead_s": 0}, has_choke=False, _rel_by_key={})
        inst.note_voices.return_value = inst.release_voices.return_value = []
        self.assertEqual(sampler._voices(inst, [(0, 60, .2, 0, None, None)], [(0, 1)]), [])
        sampler.render_curves(inst, [(0, [(0, 60)], .2, 0, 0, 0)], .01, pad_s=0)
        inst.note_voices.assert_not_called()
        inst.release_voices.assert_not_called()

    def test_section_offsets_are_identical_with_and_without_rests(self):
        def schedule(notes):
            with patch.object(sampler, "render_notes", return_value=(np.zeros((2, 480)), 0)) as play:
                sampler.render_section(Mock(p={}), notes, 480 / SR, voices=3, seed=51, pad_s=0)
                return [(call.args[0].cents, call.args[1]) for call in play.call_args_list]

        live = [(0, 60, .23, .6), (.3, 62, .2, .5)]
        with_rest = [live[0], dict(t=.1, midi=61, dur=.1, velocity=0), live[1]]
        self.assertEqual(schedule(live), schedule(with_rest))

    def test_real_sampler_mute_cannot_choke_a_one_shot_with_velocity_tracking_off(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(sampler.catalog, "all_entries", return_value={}), \
                patch.object(sampler.catalog, "find_by_sfz", return_value=None):
            path = Path(tmp) / "probe.sfz"
            path.write_text("<global> loop_mode=one_shot amp_veltrack=0 pitch_keytrack=0\n"
                            "<region> key=42 sample=short.wav group=1\n"
                            "<region> key=46 sample=long.wav group=2 off_by=1\n")
            x = np.random.default_rng(42).uniform(-.2, .2, SR // 5)
            sf.write(path.with_name("long.wav"), x, SR)
            sf.write(path.with_name("short.wav"), x[:480], SR)
            inst = sampler.Instrument(str(path))
            self.assertTrue(inst.has_choke)

            def play(*extra):
                y, p = sampler.render_notes(inst, [(0, 46, 0, .8), *extra], .2, pad_s=.05)
                return y[:, p + int(.1 * SR):p + int(.18 * SR)]

            reference = play()
            self.assertGreater(np.max(np.abs(reference)), .01)
            np.testing.assert_array_equal(reference, play((.04, 42, .01, 0)))
            self.assertLess(np.max(np.abs(play((.04, 42, .01, .5)))), 1e-8)


class HostClock(unittest.TestCase):
    def test_release_before_retrigger_and_same_samples_in_every_block(self):
        from roccia_music.synth.host import notes_to_midi, play_automated

        notes = [(.1, 60, .2, .6), (.3, 60, .1, .7), (62.5/SR, 61, 3/SR, .6)]
        expected = [(62, "note_on"), (66, "note_off"), (4800, "note_on"),
                    (14400, "note_off"), (14400, "note_on"), (19200, "note_off")]
        self.assertEqual([(round(m.time * SR), m.type) for m in notes_to_midi(notes)], expected)

        def check_block(block):
            events, cursor = [], 0

            def receive(messages, *, buffer_size, reset, **kwargs):
                nonlocal cursor
                self.assertEqual(reset, cursor == 0)
                for m in messages:
                    sample = round(m.time * SR)
                    self.assertTrue(0 <= sample < buffer_size)
                    events.append((cursor + sample, m.type))
                cursor += buffer_size
                return np.zeros((1, buffer_size))

            plugin = Mock(parameters={}, side_effect=receive)
            output = play_automated(plugin, notes, 19205/SR, {}, block=block)
            self.assertEqual(output.shape, (2, 19205))
            self.assertEqual(cursor, 19205)
            self.assertEqual(events, expected)

        for block in (63, 64, 256):
            check_block(block)

    def test_invalid_block_cannot_enter_the_processing_loop(self):
        from roccia_music.synth.host import play_automated

        plugin = Mock(parameters={}, side_effect=AssertionError("unexpected call"))
        for size in (0, -1, 0.5, True):
            with self.assertRaises(RocciaError):
                play_automated(plugin, [], .001, {}, block=size)
        plugin.assert_not_called()
