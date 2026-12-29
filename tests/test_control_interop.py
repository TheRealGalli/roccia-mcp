"""Optional Music -> Vision -> Music handoff, using isolated synthetic data only."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from roccia_music.core.errors import RocciaError
from roccia_music.studio.av_score import studio_av_score

_NODE = """
import {readFileSync} from "node:fs"
const {avScore} = await import(process.argv[1])
const {root, args} = JSON.parse(readFileSync(0, "utf8"))
console.log(JSON.stringify(await avScore(root, args)))
"""


@unittest.skipUnless(os.environ.get("ROCCIA_VISION_DIR"), "Set ROCCIA_VISION_DIR for optional Vision interop")
class ControlInterop(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        self.module = (Path(os.environ["ROCCIA_VISION_DIR"]).expanduser().resolve() /
                       "engine" / "av-score.js").as_uri()
        self.vision = home / "visual"
        self.music = home / "music"
        for folder in ("assets", "versions", "out"):
            (self.vision / folder).mkdir(parents=True)
        (self.music / "arrangements").mkdir(parents=True)
        (self.music / "project.json").write_text("{}", encoding="utf-8")
        # At 120 BPM sixteenths are 0.125 s. Hits at 0, 1.25, 1.75 and 3.25 s.
        arr = {
            "schema": "roccia.arrangement/1", "bpm": 120, "title": "Timing fixture",
            "bars": 2, "end": {"bar": 2, "tail_s": 0}, "sections": {"A": [0, 1], "B": [1, 2]},
            "sounds": {"test": {"role": "kick", "file": "synthetic.wav"}},
            "tracks": [{"id": "test", "bus": "drums", "sound": "test",
                        "parts": [{"hits": [[0, 0, .3], [0, 10, .8], [0, 14, .6], [1, 10, .4]]}]}],
        }
        self.source = self.music / "arrangements" / "v7.json"
        self.original = json.dumps(arr).encode()
        self.source.write_bytes(self.original)
        env = patch.dict(os.environ, {"VISIONS_HOME": str(home)})
        env.start()
        self.addCleanup(env.stop)

    def studio(self, action, **args):
        return studio_av_score(project_dir=str(self.music), version="v7", vision_project="visual",
                               name="fixture", action=action, **args)

    def vision_call(self, action, **args):
        payload = {"root": str(self.vision), "args": {"action": action, "name": "fixture", **args}}
        result = subprocess.run(["node", "--input-type=module", "-e", _NODE, self.module],
                                cwd=self.vision, input=json.dumps(payload), capture_output=True,
                                text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def init(self, timing):
        return self.vision_call("init", actor="qa", role="director", expectedRevision=0, version="v7",
                                timing=timing, start=1.25, duration=2, fps=24, sampleRate=48000)

    def test_window_revision_and_reply(self):
        exported = self.studio("export")
        first = self.init(exported["timing"])
        self.assertEqual(first["timingSha256"], exported["sha256"])
        state = self.vision_call("timeline", kind="hit", at={"frame": 12})
        self.assertEqual([(h["signal"], h["index"], h["at"]) for h in state["rows"]],
                         [("kick", 1, 0), ("kick", 2, .5)])
        probe = state["probe"]
        self.assertEqual((probe["at"], probe["songTime"], probe["sample"], probe["songSample"]),
                         (.5, 1.75, 24000, 84000))
        self.vision_call("request", actor="qa", role="director", expectedRevision=1,
                         request={"id": "cue", "to": "music", "at": {"hit": "kick", "index": 2},
                                  "message": "Leave this hit alone."})
        self.assertEqual(self.studio("read")["requests"][0]["frame"], 12)
        self.source.with_name("v8.json").write_bytes(self.original)
        with self.assertRaises(RocciaError):
            studio_av_score(project_dir=str(self.music), version="v8", vision_project="visual",
                            name="fixture", action="read")
        response = dict(actor="music", request_id="cue", decision="accepted", message="OK")
        with self.assertRaises(RocciaError):
            self.studio("reply", expected_revision=1, **response)
        self.studio("reply", expected_revision=2, **response)
        result = self.vision_call("verify")
        self.assertTrue(result["ok"])
        self.assertEqual(result["revision"], 3)
        self.assertEqual(self.vision_call("read")["requests"][0]["status"], "accepted")
        self.assertEqual(self.source.read_bytes(), self.original)

    def test_score_controls_round_trip(self):
        base = self.studio("export")
        original = (self.vision / base["timing"]).read_bytes()
        scored = self.studio("export", controls="score")
        self.assertNotEqual(base["sha256"], scored["sha256"])
        self.assertNotEqual(base["timing"], scored["timing"])
        self.assertEqual((self.vision / base["timing"]).read_bytes(), original)
        timing = json.loads((self.vision / scored["timing"]).read_bytes())
        self.assertEqual(timing["hits"], json.loads(original)["hits"])
        names = ("scoreDrive", "scorePulse")
        for key in names:
            curve = timing["signals"][key]
            self.assertEqual(curve["fps"], 60)
            values = curve["values"]
            self.assertEqual(len(values), 4 * 60 + 1)
            self.assertTrue(all(0 <= v <= 1 for v in values))
            self.assertGreater(max(values), 0)
            self.assertEqual(values[-1], 0)

        # The unmodified export is bound to the AV revision by its exact byte hash.
        window = dict(actor="qa", role="director", expectedRevision=0, version="v7",
                      start=1.275, duration=1.975, fps=24, sampleRate=48000)
        first = self.vision_call("init", timing=scored["timing"], **window)
        self.assertEqual(first["timingSha256"], scored["sha256"])
        state = self.vision_call("timeline", kind="hit", at={"frame": 12})
        self.assertEqual([(h["index"], h["at"]) for h in state["rows"]], [(2, .475)])
        self.assertEqual(state["probe"]["songSample"], 85200)
        self.vision_call("request", actor="qa", role="director", expectedRevision=1,
                         request={"id": "shape", "to": "music", "at": {"frame": 12},
                                  "message": "Keep this pulse."})
        request = self.studio("read")["requests"][0]
        self.assertEqual(request["songTime"], 1.775)
        self.studio("reply", expected_revision=2, actor="music", request_id="shape",
                    decision="accepted", message="OK")
        result = self.vision_call("verify")
        self.assertTrue(result["ok"])
        self.assertEqual(result["revision"], 3)
        self.assertEqual(self.vision_call("read")["requests"][0]["status"], "accepted")

        # A second score shifts the grid only. Beat 3 and local frame 12 both
        # land at song time 1.775 s, halfway between samples 106 and 107.
        shifted = dict(timing, offset=.275)
        self.vision_call("init", name="shifted", timing=shifted, **window)
        probe = self.vision_call("timeline", name="shifted", at={"beat": 3})["probe"]
        self.assertEqual((probe["frame"], probe["songTime"]), (12, 1.775))
        for key in names:
            values = timing["signals"][key]["values"]
            expected = (values[106] + values[107]) / 2
            self.assertAlmostEqual(state["probe"]["signals"][key], expected)
            self.assertAlmostEqual(probe["signals"][key], expected)
        self.assertEqual(self.source.read_bytes(), self.original)

    def test_measured_master_aligns_to_absolute_audio_sample(self):
        import numpy as np
        import soundfile as sf

        from roccia_music.studio.multiverse import _hash

        folder = self.music / "renders/v7"
        folder.mkdir(parents=True)
        wave = np.zeros((4 * 48000, 2))
        wave[84000] = [.65, -.65]
        sf.write(folder / "mix.wav", wave, 48000, subtype="FLOAT")
        meta = {"schema": "roccia.render/1", "variant": "normal", "factor": 1.0,
                "arrangement_fingerprint": _hash(json.loads(self.original))}
        (folder / "report.json").write_text(json.dumps(meta))
        with patch.dict(os.environ, {"ROCCIA_MUSIC_LOCK": str(self.music.parent / "test.lock")}):
            result = self.studio("export", controls="mix")
        self.init(result["timing"])
        state = self.vision_call("timeline", at={"frame": 12})["probe"]
        self.assertEqual(state["songSample"], 84000)
        for key in ("energy", "attackFlux", "stereoWidth"):
            self.assertAlmostEqual(state["signals"][key], 1)
        self.assertTrue(self.vision_call("verify")["ok"])
        self.assertEqual(self.source.read_bytes(), self.original)

    def test_absolute_signals_and_grid_offset(self):
        exported = self.studio("export")
        timing = json.loads((self.vision / exported["timing"]).read_bytes())
        timing["offset"] = .25
        timing["signals"] = {"testCurve": {"fps": 2, "values": [0, 0, 0, .4, .8, 0, 0, 0, 0]}}
        self.init(timing)
        probe = self.vision_call("timeline", at={"bar": 0, "beat": 3})["probe"]
        self.assertEqual((probe["frame"], probe["songTime"]), (12, 1.75))
        self.assertAlmostEqual(probe["signals"]["testCurve"], .6)


if __name__ == "__main__":
    unittest.main()
