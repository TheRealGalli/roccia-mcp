"""Small synthetic fixtures for loop expansion, score paging and channel allocation."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import write_manifest
from roccia_music.engine.project import new_project
from roccia_music.export import midi
from roccia_music.studio import live, score


class StemExpansion(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(new_project("Probe", tmp.name, bpm=120)["project_dir"])
        self.wav = self.root / "parts/empty.wav"
        sf.write(self.wav, np.zeros(8000), 8000)
        self.track = dict(id="probe", stem="parts/empty.wav", bus="music",
                          parts=[{"from": 0, "to": 8, "length_bars": 1}])
        self.arr = dict(bpm=120, bars=8, tracks=[self.track])

    def set_notes(self, rows):
        write_manifest(str(self.wav), "user", notes=rows)

    def test_many_repeats_read_once_even_when_all_notes_are_trimmed(self):
        self.track["parts"][0].update(offset_s=.5, length_bars=1/128)
        markers = [[i / 1000, 60, .01, .5] for i in range(300)]
        self.set_notes(markers)
        budget = midi.StemBudget()
        budget.work = 2 * len(markers) + 1024
        self.assertEqual(midi._notes_for_track(self.arr, self.track, 0, str(self.root), budget=budget)[0], [])
        self.assertEqual(budget.remaining, 200_000)
        self.assertGreaterEqual(budget.work, 0)

    def test_partial_first_part_does_not_hide_later_markers(self):
        self.set_notes([[.7, 62, .2, .5], [.1, 60, .2, .3, 0]])
        self.track["parts"] = [{"from": 0, "to": .25, "length_bars": 1},
                               {"from": 1, "to": 2, "length_bars": 1},
                               {"from": 2, "to": 3, "length_bars": 1, "offset_s": .25}]
        rows = live._stem_notes(self.root, self.arr)["probe"]
        self.assertEqual([r[1] for r in rows], [60, 62, 60, 62, 60])
        self.assertAlmostEqual(rows[-1][2], .05)
        selected = score.notes(self.root, self.arr, bars=[1, 2])
        self.assertEqual(selected["notes"]["probe"]["stem_notes"], [[1, 5.6, .5, 62, 1.6], [1, .8, .3, 60, 1.6]])

    def test_range_spends_its_allowance_only_on_requested_attacks(self):
        self.set_notes([[0, 60, .25, .6]])
        allowance = midi.StemBudget()
        allowance.remaining = 1
        with patch.object(score, "StemBudget", return_value=allowance):
            reply = score.notes(self.root, self.arr, bars=[6, 7])
        self.assertEqual(reply["notes"]["probe"]["stem_notes"], [[6, 0, .6, 60, 2]])
        self.assertEqual(allowance.remaining, 0)
        with patch.object(midi, "read_manifest", side_effect=AssertionError("irrelevant manifest read")):
            self.assertEqual(score.notes(self.root, self.arr, bars=[9, 10])["notes"], {})

    def test_first_oversized_row_is_disclosed_and_can_be_read_by_bars(self):
        self.set_notes([[i / 500, 60, .1, .6] for i in range(300)])
        reply = score.notes(self.root, self.arr)
        self.assertEqual(reply["notes"], {})
        self.assertEqual(reply["left_out"], {"probe": 2400})
        self.assertIn("bars=", reply["next"])
        self.assertEqual(len(score.notes(self.root, self.arr, bars=[3, 4])["notes"]["probe"]["stem_notes"]), 300)

    def test_failed_live_update_preserves_draft_and_revision_and_export_preserves_original(self):
        self.set_notes([[0, 60, .25, .6]])
        first = live.studio_live(str(self.root), tracks=[self.track])
        draft = Path(first["path"])
        lock = draft.parent / ".live.lock"
        before = draft.read_bytes(), lock.read_bytes()
        dest = self.root / "sentinel.mid"
        dest.write_bytes(b"untouched")
        other = dict(self.track, id="second")
        self.arr["tracks"].append(other)
        for action in ("live", "midi"):
            budget = midi.StemBudget()
            budget.remaining = 15
            with patch.object(midi, "StemBudget", return_value=budget), self.assertRaisesRegex(RocciaError, "expanded stem notes"):
                if action == "live":
                    live.studio_live(str(self.root), tracks=[other], expected_revision=first["revision"])
                else:
                    midi.arrangement_to_midi(self.arr, str(dest), str(self.root))
            self.assertEqual((draft.read_bytes(), lock.read_bytes()), before)
            self.assertEqual(dest.read_bytes(), b"untouched")
        second = live.studio_live(str(self.root), tracks=[other], expected_revision=first["revision"])
        self.assertEqual(second["revision"], first["revision"] + 1)

    def test_malformed_markers_and_excess_comparisons_fail_explicitly(self):
        for row in ([0], [0, "key", .2, 1], [float("nan"), 60, .1, .7]):
            self.set_notes([row])
            with self.assertRaisesRegex(RocciaError, "index 0"):
                live._stem_notes(self.root, self.arr)
        self.set_notes([[0, 60, .2, .7]])
        budget = midi.StemBudget()
        budget.work = 5
        with self.assertRaisesRegex(RocciaError, "comparisons"):
            midi._notes_for_track(self.arr, self.track, 0, str(self.root), budget=budget)


class BendAllocation(unittest.TestCase):
    def test_multiple_overlaps_on_one_key_retain_longest_release(self):
        rows = [(0, 100, 60, .25, 50), (1, 200, 60, .25, 51), (2, 3, 60, .25, 52),
                (5, 6, 60, .25, 53), (100, 110, 60, .25, 54)]
        events, channels, warnings = midi._bend_events(rows, [0, 1])
        attacks = [ev[3] for ev in events if ev[2] == "note_on"]
        self.assertEqual(attacks, [0, 1, 0, 0, 0])
        self.assertEqual(channels, 2)
        self.assertEqual(len(warnings), 2)
