"""Role resolution must be conservative and independent of private filenames."""
import unittest
from pathlib import Path

from roccia_music.engine.arrangement import load
from roccia_music.export.midi import GM_DRUMS
from roccia_music.studio.av_score import _timing
from roccia_music.studio.control_score import GROUPS, control_signal, score_controls


class ControlRoles(unittest.TestCase):
    def test_native_midi_percussion_is_in_drum_group(self):
        for label in GM_DRUMS:
            with self.subTest(role=label):
                self.assertIn(control_signal({"id": "test"}, {"role": label}), GROUPS["scoreDrums"][0])

    def test_compounds_numbers_and_family_refinement(self):
        examples = {"openhh_2": "hat", "snaredrum03": "snare", "kickdrum-02": "kick", "rimshot": "perc",
                    "cowbell01": "perc", "bass drum": "kick", "bassdrum": "kick", "subbass": "bassNote",
                    "vocals": "vox", "voci": "vox", "cori": "vox", "808-kick": "kick", "shaker-3": "perc"}
        for label, expected in examples.items():
            with self.subTest(label=label):
                self.assertEqual(control_signal({"id": label, "bus": "music"}, {}), expected)
        self.assertEqual(control_signal({"role": "drums", "id": "808"}, {}), "perc")
        self.assertEqual(control_signal({"role": "drums", "id": "openhat"}, {}), "hat")
        self.assertEqual(control_signal({"role": "bass", "id": "kick"}, {}), "bassNote")
        self.assertEqual(control_signal({"id": "shaker"}, {"role": "vocals"}), "vox")

    def test_unrelated_names_and_file_paths_do_not_trigger_drums(self):
        for label in ["prima-luce", "aria", "primavera", "override", "synth", "brass", "snø", "rimèsso",
                      "FX/drums/kick", "kick.wav", "samples\\rimshot-2.flac", "808.wav"]:
            with self.subTest(label=label):
                signal = control_signal({"id": label, "bus": "music"}, {"file": "samples/rim.wav"})
                self.assertEqual(signal, "scoreHit")

    def test_real_group_names_and_legacy_export(self):
        data = load(dict(schema="roccia.arrangement/1", title="Fixture", bpm=120, bars=1, end={"bar": 1, "tail_s": 0},
                         sounds={"test": {"file": "absent.wav", "role": "shaker"}},
                         tracks=[{"id": "take", "sound": "test", "bus": "music", "parts": [{"hits": [[0, 0, .6]]}]}]),
                    project_dir=".")
        legacy = _timing(data, Path("fixture"), "v2", "test")
        self.assertEqual(legacy["hits"], {"scoreHit": [[0., .6]]})
        for mode in ("score", "mix"):
            actual = _timing(data, Path("fixture"), "v2", "test", mode)
            self.assertEqual(actual["hits"], {"perc": [[0., .6]]})
            self.assertEqual(set(score_controls(actual["hits"], 2)), {"scoreDrums", "scorePulse", "scoreDrive"})
