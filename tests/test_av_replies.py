"""Synthetic local exchange only. Never append a reply to an unusable revision."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from roccia_music.core.errors import RocciaError
from roccia_music.studio import av_score


class ReplyContract(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        env = patch.dict(os.environ, {"VISIONS_HOME": str(home)})
        env.start()
        self.addCleanup(env.stop)
        self.music = home / "music"
        self.visual = home / "visual"
        self.exchange = self.visual / "av/main"
        for d in (self.music / "arrangements", self.exchange, *(self.visual / k for k in ("out", "assets", "versions"))):
            d.mkdir(parents=True)
        (self.music / "project.json").write_text("{}")
        self.arr = self.music / "arrangements/v1.json"
        song = {"schema": "roccia.arrangement/1", "title": "Test", "bpm": 120, "tracks": [], "bars": 1}
        self.arr.write_text(json.dumps(song))
        path = self.call("export", controls="score")["timing"]
        data = (self.visual / path).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        self.timing = self.exchange / f"timing-{digest}.json"
        self.timing.write_bytes(data)
        self.one = self.exchange / "00000001.json"
        self.two = self.exchange / "00000002.json"
        self.three = self.exchange / "00000003.json"
        base = dict(schema="roccia.av/1", name="main", version="v1", revision=1, parentSha256=None,
                    timingSha256=digest, music={"timing": "av/main/" + self.timing.name}, clock={"fps": 24},
                    budget={"maxEvents": 20}, usage={"events": 0}, clips=[], events=[], requests=[], artifacts=[])
        self.one.write_text(json.dumps(base))
        self.current = dict(base, revision=2, parentSha256=hashlib.sha256(self.one.read_bytes()).hexdigest(),
                            requests=[dict(id="cue", to="music", status="open", replies=[])], usage={"events": 1})
        self.two.write_text(json.dumps(self.current))

    def call(self, action, **kwargs):
        return av_score.studio_av_score(str(self.music), "v1", "visual", action=action, **kwargs)

    def reply(self, text="OK"):
        return self.call("reply", actor="audio", expected_revision=2, request_id="cue", decision="accepted", message=text)

    def rejected(self):
        with self.assertRaises(RocciaError):
            self.reply()
        self.assertFalse(self.three.exists())
        self.assertFalse(list(self.exchange.glob(".av-*")))

    def test_validate_result_before_publishing(self):
        for key in ("clips", "events", "clock"):
            invalid = dict(self.current)
            del invalid[key]
            self.two.write_text(json.dumps(invalid))
            with self.subTest(key=key):
                self.rejected()

    def test_ambiguous_request_corrupt_usage_and_budget(self):
        for fields in (dict(requests=self.current["requests"] * 2), dict(usage={"events": -1}),
                       dict(usage={"events": True}), dict(budget={"maxEvents": 1})):
            self.two.write_text(json.dumps(dict(self.current, **fields)))
            with self.subTest(fields=fields):
                self.rejected()

    def test_broken_parent_or_missing_first_revision(self):
        initial = self.one.read_bytes()
        self.one.write_bytes(initial + b" ")
        self.rejected()
        self.one.write_bytes(initial)
        self.one.rename(self.exchange / "00000000.json")
        self.rejected()

    def test_utf16_message_length_and_immutable_reply(self):
        before = self.two.read_bytes()
        with self.assertRaises(RocciaError):
            self.reply("🎧" * 251)
        self.assertFalse(self.three.exists())
        result = self.reply("🎧" * 250)
        self.assertEqual(result["revision"], 3)
        self.assertEqual(result["usage"]["events"], 2)
        self.assertEqual(self.two.read_bytes(), before)
        self.assertEqual(json.loads(self.three.read_bytes())["parentSha256"], hashlib.sha256(before).hexdigest())
        self.assertEqual(self.call("read"), result)
        with self.assertRaises(RocciaError):
            self.reply()
        self.assertFalse((self.exchange / "00000004.json").exists())

    def test_recheck_inputs_before_commit(self):
        read = av_score._read
        for path in (self.two, self.arr, self.timing):
            original = path.read_bytes()

            def changed(*args, path=path, original=original, **kwargs):
                result = read(*args, **kwargs)
                if args[0] == self.timing:
                    path.write_bytes(original + b" ")
                return result

            with self.subTest(name=path.name), patch.object(av_score, "_read", side_effect=changed):
                self.rejected()
            path.write_bytes(original)

    def test_reply_collision_preserves_the_other_writer(self):
        def win_race(_source, target):
            target.write_bytes(b"other revision")
            raise FileExistsError()

        with patch.object(av_score.os, "link", side_effect=win_race), self.assertRaises(RocciaError):
            self.reply()
        self.assertEqual(self.three.read_bytes(), b"other revision")
        self.assertFalse(list(self.exchange.glob(".av-*")))

    def test_existing_layouts_custom_roots_and_relative_paths(self):
        home = self.music.parent
        music_dir = home / "Roccia MCP"
        music_dir.mkdir()
        for parent, name in [(home, "Roccia Vision"), (home, "MCP Vision"), (music_dir, "MCP Vision"),
                             (home, "custom-engine")]:
            with self.subTest(layout=parent / name), patch.dict(os.environ, ROCCIA_MUSIC_DIR=str(music_dir)):
                engine = parent / name
                os.environ.pop("VISIONS_HOME")
                os.environ.pop("ROCCIA_VISION_DIR", None)
                if name == "custom-engine":
                    os.environ["ROCCIA_VISION_DIR"] = str(engine)
                (engine / "mcp").mkdir(parents=True)
                marker = engine / "mcp/server.js"
                marker.touch()
                visual = engine / "projects/visual"
                for child in ("assets", "versions", "out"):
                    (visual / child).mkdir(parents=True)
                result = self.call("export", controls="score")
                self.assertTrue(result["timing"].startswith("assets/"))
                self.assertTrue((visual / result["timing"]).is_file())
                self.assertNotIn(str(home), json.dumps(result))
                marker.unlink()
