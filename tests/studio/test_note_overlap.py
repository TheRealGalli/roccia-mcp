import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from roccia_music.core.manifest import write_manifest
from roccia_music.studio.note_overlap import NoteOverlap


class NoteOverlapTests(unittest.TestCase):
    def test_review_distinguishes_chord_from_track_count(self):
        import numpy as np
        import soundfile as sf

        from roccia_music.engine import arrangement
        from roccia_music.studio import folder
        from roccia_music.studio.arrangement_review import review
        with TemporaryDirectory() as d:
            sf.write(Path(d) / 'note.wav', np.zeros(48000), 48000)
            arr = folder.empty_arrangement("Review", 120)
            arr.update(bars=4, end={"bar": 4}, sections={"a": [0, 4]},
                       sounds={"t": {"file": "note.wav", "root_midi": 69}})
            arr["tracks"] = [
                dict(id="chord", sound="t", bus="music",
                     parts=[dict(hits=[[0, 0, 1, 69, 4], [0, 0, 1, 72, 4]])])]
            report, _ = review(str(Path(d) / "parts" / ".."), arrangement.load(arr, d), audio=False)
            self.assertEqual(report["activity"]["peak_simultaneous"], 1)
            self.assertEqual(report["activity"]["note_overlap"]["peak"], 2)

    def test_chord_and_touching_releases(self):
        obj = NoteOverlap(4, 2)
        obj.add(".", "sample.wav", {"bus": "music"},
                [(0, 1, 0, 1, 1, 60), (1, 2, 0, 1, 1, 60), (2, 4, 0, 1, 1, 61), (2, 4, 0, 1, 1, 65)])
        report = obj.summary()
        self.assertEqual((report["peak"], report["mean"], report["first_peak_bar"]), (2, 1.5, 1))

    def test_stem_crop_repeat_and_velocity(self):
        with TemporaryDirectory() as d:
            p = str(Path(d) / "part.wav")
            write_manifest(p, "user", notes=[[0, 60, 2, .8], [2, 63, 1, 1], [1, 50, 2, 0]])
            obj = NoteOverlap(4, 2)
            obj.add(d, p, {"stem": p}, [(0, 2, 1, 1, 1, None), (2, 4, 1, 1, 1, None)])
            self.assertEqual(obj.summary()["peak"], 1)
            self.assertEqual(obj.summary()["mean"], 1)

    def test_unknown_drum_budget_and_invalid_metadata(self):
        with TemporaryDirectory() as d:
            p = str(Path(d) / "part.wav")
            clip = [(0, 2, 0, 1, 1, None)]
            obj = NoteOverlap(2, 2, budget=1)
            obj.add(d, p, {"stem": p}, clip)
            obj.add(d, p, {"bus": "drums"}, [(0, 1, 0, 1, 1, 64)])
            write_manifest(p, "user", notes=[[0, 60, 1], [0, 66, 1]])
            obj.add(d, p, {"stem": p}, clip)
            write_manifest(p, "user", notes=[[0, 60, -1]])
            obj.add(d, p, {"stem": p}, clip)
            self.assertIsNone(obj.summary())
            self.assertEqual(obj.unknown, 3)


if __name__ == "__main__":
    unittest.main()
