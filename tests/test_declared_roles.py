"""Role conflicts at the control, diagnostic, DJ and MIDI boundaries. No sample files."""
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path

import mido

from roccia_music.engine.arrangement import load
from roccia_music.export.midi import GM_DRUMS, arrangement_to_midi, drum_role
from roccia_music.studio import masking
from roccia_music.studio.av_score import _timing
from roccia_music.studio.control_score import control_signal
from roccia_music.studio.cues import cue_map


def fixture(role, name, *, sound_role=None, root=None, note=None):
    sound = dict(file="kit/hat_open.wav")
    if sound_role:
        sound["role"] = sound_role
    if root is not None:
        sound["root_midi"] = root
    hits = [[bar, step, .8] + ([] if note is None else [note]) for bar in range(4) for step in (0, 4, 8, 12)]
    track = dict(id=name, bus="music", sound="probe", parts=[dict(hits=hits)])
    if role:
        track["role"] = role
    return load(dict(title="Fixture", bpm=120, bars=4, end=dict(bar=4, tail_s=0), tracks=[track],
                     sounds={"probe": sound}), project_dir=".")


class DeclaredRoles(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))

    def send(self, arr):
        stats = arrangement_to_midi(arr, str(self.root / "probe.mid"), str(self.root))
        track = mido.MidiFile(stats["midi"]).tracks[1]
        ons = [(m.channel, m.note) for m in track if m.type == "note_on"]
        self.assertEqual(len(ons), 16)
        self.assertEqual(ons, [(m.channel, m.note) for m in track if m.type == "note_off"])
        self.assertEqual(len(set(ons)), 1)
        return ons[0], stats["warnings"]

    def test_explicit_melodic_roles_beat_names_in_all_readers(self):
        for role, name, signal, group in (
                ("Piano", "kick-01", "scoreHit", "backing"), ("lead", "snare", "scoreHit", "backing"),
                ("pad", "take808", "scoreHit", "backing"), ("bass", "hat", "bassNote", "bass"),
                ("vocals", "rim", "vox", "voice"), ("guitar", "bd", "scoreHit", "backing")):
            with self.subTest(role=role):
                arr = fixture(role, name)
                track, sound = arr["tracks"][0], arr["sounds"]["probe"]
                self.assertIsNone(drum_role(track, sound))
                self.assertEqual(control_signal(track, sound), signal)
                self.assertEqual(masking._role(arr, track), group)
                for mode in ("mix", "score"):
                    timing = _timing(arr, self.root, "v1", "fixture", mode)
                    self.assertEqual(set(timing["hits"]), {signal})
                self.assertEqual(cue_map(arr)["sections"][0]["kick_count"], 0)
                (channel, key), warnings = self.send(arr)
                self.assertNotEqual(channel, 9)
                self.assertEqual(key, 36)
                self.assertEqual(len(warnings), 1)
                self.assertIn("root_midi", warnings[0])

    def test_declared_pitch_and_written_key_are_preserved(self):
        for root, note, key in [(53, None, 53), (53, 65, 65), (None, 68, 68)]:
            arr = fixture(None, "kick", sound_role="piano", root=root, note=note)
            (channel, actual), warnings = self.send(arr)
            self.assertEqual(actual, key)
            self.assertNotEqual(channel, 9)
            self.assertEqual(warnings, [])

    def test_specific_track_and_generic_family(self):
        for role, name, sound_role, gm, signal in (
                ("snare", "kick", "bass", "snare", "snare"), ("drums", "take808", "kick", "kick", "kick"),
                ("drums", "openhh", "bass", "hat_open", "hat"), ("hat_closed", "rim", "ride", "hat_closed", "hat"),
                ("perc", "take808", "shaker", "shaker", "perc")):
            with self.subTest(role=role, name=name):
                arr = fixture(role, name, sound_role=sound_role)
                self.assertEqual(self.send(arr), ((9, GM_DRUMS[gm]), []))
                self.assertEqual(control_signal(arr["tracks"][0], arr["sounds"]["probe"]), signal)
        self.assertEqual(control_signal(dict(role="lead", bus="voce"), {}), "vox")

    def test_all_explicit_gm_roles_survive_a_misleading_filename(self):
        for role, key in GM_DRUMS.items():
            with self.subTest(role=role):
                arr = fixture(role, "line")
                self.assertEqual(self.send(arr), ((9, key), []))

    def test_file_fallback_is_midi_only(self):
        for label in ("kick.AAC", "rim.opus", "808.m4a", r"C:\clips\hat.wav", "kit/ride", "kick.caf"):
            self.assertEqual(control_signal(dict(id=label), {}), "scoreHit")
            self.assertIsNone(drum_role(dict(id=label), {}))
        self.assertIsNone(drum_role({}, dict(file=r"C:\kick\prima-aria.wav")))
        self.assertEqual(drum_role({}, dict(file=r"C:\kick\shaker-2.wav")), "shaker")
        self.assertEqual(drum_role(dict(id="open"), dict(file="hh.wav")), "hat")
        self.assertEqual(control_signal({}, dict(file="rimshot.wav")), "scoreHit")

    def test_legacy_map_keeps_its_original_classification(self):
        arr = fixture("piano", "kick")
        legacy = _timing(arr, self.root, "v1", "fixture")
        self.assertEqual(set(legacy["hits"]), {"kick"})
        self.assertEqual(legacy["signals"], {})
