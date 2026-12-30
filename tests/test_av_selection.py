"""Private regression checks for selective exports and off-grid frame windows."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from roccia_music.core import control_clock
from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.studio import control_score as cs
from roccia_music.studio.av_score import studio_av_score

from .example_av_signals import ATTACKS, START, STOP, example, fixture, frame_indices, peak_at


class Selection(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.music, self.visual = fixture(root)
        env = patch.dict(os.environ, VISIONS_HOME=str(root), ROCCIA_MUSIC_LOCK=str(root / "test.lock"))
        env.start()
        self.addCleanup(env.stop)

    def call(self, mode, names=None, action="export"):
        return studio_av_score(str(self.music), "v1", "visual", action=action, controls=mode, signals=names)

    def test_absolute_half_open_preview(self):
        args = dict(project_dir=str(self.music), version="v1", controls="score", bars=[.125, .225], hit_groups=["kick"])
        out = studio_av_score(**args, action="preview")
        window = out.pop("window")
        self.assertEqual(out, self.call("score", action="preview"))
        row = window["hits"]["kick"]
        self.assertEqual((row["firstIndex"], row["count"], row["omitted"]), (1, 2, 0))
        self.assertEqual([p[0] for p in row["points"]], [.25, .35])
        with self.assertRaises(RocciaError):
            studio_av_score(**args, vision_project="visual", action="export")
        self.assertFalse(list((self.visual / "assets").iterdir()))

    def test_subset_same_bytes_as_projection_without_changing_full_file(self):
        for mode, keys in (("score", ["scoreDrive", "scoreDrums"]), ("mix", ["attackFlux", "energy"])):
            full = self.call(mode)
            path = self.visual / full["timing"]
            before = path.read_bytes()
            data = json.loads(before)
            out = self.call(mode, keys)
            projected = {k: v for k, v in data["signals"].items() if k in keys}
            self.assertEqual(json.loads((self.visual / out["timing"]).read_bytes()), {**data, "signals": projected})
            self.assertEqual(out, self.call(mode, keys[::-1] + keys))
            self.assertEqual(full, self.call(mode, list(data["signals"])[::-1]))
            self.assertEqual(self.call(mode, keys, "preview"),
                             {k: v for k, v in out.items() if k not in ("timing", "sha256")})
            self.assertEqual(before, path.read_bytes())

    def test_reject_invalid_before_opening_mix_or_writing(self):
        with patch("roccia_music.studio.control_mix.file_sha256", side_effect=AssertionError):
            for mode, names in [(None, ["energy"]), ("mix", []), ("mix", ["energy", "kick"]),
                                ("score", ["scoreBass"]), ("score", "scoreVoice"), ("mix", [[]])]:
                with self.assertRaises(RocciaError):
                    self.call(mode, names)
        self.assertFalse(list((self.visual / "assets").iterdir()))

    def test_selective_dependencies_and_budget(self):
        hits = {name: [[.1, .2], [.1 + i * .05, .6]] for i, name in enumerate(
            ("kick", "bassNote", "scoreHit", "impact", "vox"))}
        full = cs.score_controls(hits, 1)
        self.assertEqual(len(full), 7)
        with patch.object(control_clock, "MAX_SAMPLES", 61):
            with self.assertRaises(RocciaError):
                cs.score_controls(hits, 1)
            for name in full:
                with patch.object(cs, "_curve", wraps=cs._curve) as spy:
                    self.assertEqual(cs.score_controls(hits, 1, signals=[name]), {name: full[name]})
                    self.assertEqual(spy.call_count, 6 if name == "scoreDrive" else 1)

    def test_realtime_and_timeline(self):
        data = example()
        self.assertEqual(data["samples"], ATTACKS)
        self.assertEqual(data["ticks"], [9, 15, 21, 27, 33])
        for fps, frames in [(24, [0, 2, 5, 7, 9]), (30, [0, 3, 6, 9, 12])]:
            self.assertEqual(data["frames"][fps], dict(hits=frames, timeline=frames, realtime=frames))

    @unittest.skipUnless(os.environ.get("ROCCIA_VISION_DIR"), "Optional isolated Vision reader")
    def test_reader_keeps_indices_samples_and_separate_edit_snap(self):
        from .test_control_interop import ControlInterop

        reader = ControlInterop()
        reader.vision = self.visual
        reader.module = (Path(os.environ["ROCCIA_VISION_DIR"]).resolve() / "engine/av-score.js").as_uri()
        selected = self.call("mix", ["attackFlux"])
        for fps, snaps in ((24, [0, 3, 5, 8, 10]), (30, [0, 3, 6, 9, 12])):
            name = f"clip{fps}"
            binding = reader.vision_call("init", name=name, actor="qa", role="director", expectedRevision=0,
                                         version="v1", timing=selected["timing"], start=.137, duration=.5,
                                         fps=fps, sampleRate=SR)
            self.assertEqual(binding["timingSha256"], selected["sha256"])
            data = reader.vision_call("timeline", name=name, kind="hit", at={"hit": "kick", "index": 1})
            rows = data["rows"]
            self.assertEqual([row["index"] for row in rows], list(range(5)))
            self.assertEqual([row["songSample"] for row in rows], ATTACKS)
            self.assertEqual([row["sample"] + START for row in rows], ATTACKS)
            self.assertEqual([row["frame"] for row in rows], snaps)
            self.assertEqual(data["probe"]["signals"], {"attackFlux": 1})
            self.assertTrue(reader.vision_call("verify", name=name)["ok"])

    def test_subframe_boundaries(self):
        stamp = cs.hit_timestamp(22576 / SR)
        for fps, expected in [(24, 8), (30, 10)]:
            self.assertEqual(frame_indices([START-1, START, round(stamp*SR), STOP-1, STOP], fps),
                             [0, expected, fps//2 - 1])
            self.assertEqual(int((stamp - START / SR) * fps), expected - 1)
            self.assertNotEqual(frame_indices([14576], fps), frame_indices([14400], fps))
            # The tick just before the cut and first tick after it are excluded.
            values = [int(i in {8, 39}) for i in range(41)]
            self.assertFalse(any(peak_at(values, f, fps) for f in range(fps//2)))
