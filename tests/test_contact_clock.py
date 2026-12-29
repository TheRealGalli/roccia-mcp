"""Saved version to contact clock, without audio, rendering or external projects."""
import unittest
from itertools import pairwise

from .example_contact_clock import FPS, SAMPLES, SR, START, STOP, contacts, exported_timing


class ContactClock(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = exported_timing()
        cls.hits = cls.data["hits"]
        cls.rows = contacts(cls.hits)

    def test_selective_export_keeps_original_contacts(self):
        self.assertEqual(self.data["schema"], "roccia.timing/1")
        self.assertEqual(list(self.data["signals"]), ["scorePulse"])
        self.assertEqual((SR, START, STOP, FPS), (48000, 6576, 30576, (24, 30, 60)))
        self.assertEqual(set(self.hits), {"kick", "snare"})
        self.assertEqual([round(t * SR) for t, _ in self.hits["kick"]], sorted([*SAMPLES, 22576]))
        self.assertEqual([v for _, v in self.hits["kick"][13:15]], [.8, .4])
        self.assertEqual([round(t * SR) for t, _ in self.hits["snare"]], [22576])

    def test_common_boundary_with_neighbors_and_three_simultaneous_contacts(self):
        nearby = [row for row in self.rows if 22575 <= row[2] <= 22577]
        self.assertEqual(nearby, [
            ["kick", 12, 22575, 15999, 39, [7, 9, 19], [8, 10, 20]],
            ["kick", 13, 22576, 16000, 40, [8, 10, 20], [8, 10, 20]],
            ["kick", 14, 22576, 16000, 40, [8, 10, 20], [8, 10, 20]],
            ["snare", 0, 22576, 16000, 40, [8, 10, 20], [8, 10, 20]],
            ["kick", 15, 22577, 16001, 40, [8, 10, 20], [8, 10, 20]],
        ])

    def test_nearest_ties_forward_without_changing_containing_frame(self):
        for i, half in enumerate((1000, 800, 400)):
            with self.subTest(fps=FPS[i]):
                rows = [row for row in self.rows if abs(row[3] - half) <= 1]
                self.assertEqual([row[5][i] for row in rows], [0, 0, 0])
                self.assertEqual([row[6][i] for row in rows], [0, 1, 1])
        self.assertEqual(self.rows[-1], ["kick", 16, 30575, 23999, 59, [11, 14, 29], [12, 15, 30]])

    def test_adjacent_windows_preserve_source_indices_and_exclude_stop(self):
        self.assertEqual(self.rows[0], ["kick", 1, 6576, 0, 0, [0, 0, 0], [0, 0, 0]])
        self.assertEqual(len(self.rows), 17)
        edges = (0, START, 22576, STOP, 2 * SR)
        parts = [contacts(self.hits, a, b) for a, b in pairwise(edges)]
        self.assertEqual(parts[-1][0][:4], ["kick", 17, 30576, 0])
        self.assertEqual([row[:3] for part in parts for row in part],
                         [row[:3] for row in contacts(self.hits, 0, 2 * SR)])
        self.assertEqual(sum(map(len, parts)), 20)


if __name__ == "__main__":
    unittest.main()
