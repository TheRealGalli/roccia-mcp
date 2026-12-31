"""Only synthetic local projects and independent copies."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest

import roccia_archive as archive


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not isinstance(data, bytes):
        data = json.dumps(data).encode()
    path.write_bytes(data)
    return path


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.root = self.base / "Vision/projects/film"
        self.copy = self.base / "independent"
        self.recipe = put(self.root / "film.json", {
            "acts": [{"camera": {"turn": 15}, "motion": [1, 2, 3]}],
            "a/b~c": {"path": [[1, 2], [3, 4]]},
            "music": {"version": "v2"},
        })
        self.movie = "out/film.mp4"
        self.model = "assets/stage.rvp"
        for root in (self.root, self.copy):
            put(root / self.movie, b"example video")
            put(root / self.model, b"example model")
        self.imported = put(self.root / "assets/stage.source/object.glb", b"original")
        self.receipt = put(self.root / "assets/.rvp-imports/stage.json", {
            "version": 1, "source": "assets/stage.source/object.glb",
            "output": sha256(b"example model").hexdigest()
        })
        self.archive = self.root / archive.ARCHIVE
        self.options = ["--copy", self.copy, "--render", self.movie, "--model", self.model]

    def command(self, *args, root=None, fails=False):
        stdout, stderr = StringIO(), StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = archive.main([str(root or self.root), *map(str, args)])
        self.assertEqual(code, int(fails), stderr.getvalue() or stdout.getvalue())
        if not fails:
            return json.loads(stdout.getvalue())

    def test_plan_and_confirmation(self):
        self.assertEqual(self.command()["action"], "plan")
        plan = self.command(*self.options)
        self.assertEqual(plan["bytes"], len(b"example videoexample model"))
        self.command(*self.options, "--confirm", "incorrect", fails=True)
        self.assertFalse(self.archive.exists())
        self.assertTrue((self.root / self.movie).exists())
        self.command(*self.options, "--confirm", plan["fingerprint"])
        for rel in (self.movie, self.model):
            self.assertFalse((self.root / rel).exists())
            self.assertTrue((self.copy / rel).exists())
        self.assertTrue(self.imported.is_file())
        self.assertTrue(self.receipt.is_file())
        self.assertTrue(self.recipe.is_file())
        self.assertTrue((self.archive / "index.json").is_file())
        self.assertFalse(any(f.suffix in {".glb", ".mp4", ".rvp"} for f in self.archive.rglob("*")))

    def test_history_and_parts_survive_edits(self):
        put(self.root / "versions/scene/001.json", {"fps": 30})
        put(self.root / "assets/sky.jpg.matter.json", {"layers": []})
        saved = self.command("--archive")
        self.assertEqual(self.command("--archive"), saved)
        index = json.loads((self.archive / "index.json").read_bytes())
        parts = index["components"]
        self.assertTrue({"motion", "camera", "scene", "version", "link"} <= {p["kind"] for p in parts})
        put(self.recipe, {"acts": []})
        self.assertNotEqual(self.command("--archive")["revision"], saved["revision"])
        for name, value in (("camera", {"turn": 15}), ("motion", [1, 2, 3]), ("a/b~c", [[1, 2], [3, 4]])):
            number = next(i for i, p in enumerate(parts)
                          if p["pointer"].endswith({"a/b~c": "/a~1b~0c/path"}.get(name, "/" + name)))
            result = self.command("--component", saved["revision"], number)
            self.assertEqual(result["value"], value)
        self.command("--component", saved["revision"], 99999, fails=True)
        self.command("--component", "../", 0, fails=True)
        self.assertEqual(len(list((self.archive / "snapshots").iterdir())), 2)

    def test_audio_metadata_and_recordings(self):
        song = self.base / "Audio/progetti/idea"
        put(song / "project.json", {"title": "demo"})
        put(song / "arrangements/v2.json", {"tracks": [{"automation": [0.2]}]})
        take = put(song / "recordings/take.wav", b"live")
        put(self.copy / "recordings/take.wav", take.read_bytes())
        for base in (song, self.copy):
            put(base / "renders/mix.wav", b"mix")
        opts = ["--copy", self.copy, "--render", "renders/mix.wav"]
        plan = self.command(*opts, root=song)
        self.command(*opts, "--confirm", plan["fingerprint"], root=song)
        self.assertTrue(take.exists())
        self.assertFalse((song / "renders/mix.wav").exists())
        self.assertTrue((song / "arrangements/v2.json").exists())
        self.command("--render", "recordings/take.wav", "--copy", self.copy, root=song, fails=True)

    def test_reject_unique_changed_stale_or_traversal(self):
        self.command("--render", self.movie, fails=True)
        self.command("--copy", self.root, "--render", self.movie, fails=True)
        self.command("--archive", root=self.root.parent, fails=True)
        for rel in ("../out/film.mp4", "out//film.mp4", "out/../film.json", "film.json", "assets/stage.rvp"):
            self.command("--copy", self.copy, "--render", rel, fails=True)
        plan = self.command(*self.options)
        put(self.recipe, {"camera": "changed"})
        self.command(*self.options, "--confirm", plan["fingerprint"], fails=True)
        plan = self.command(*self.options)
        for base in (self.copy, self.root):
            put(base / self.model, b"changed")
            self.command(*self.options, "--confirm", plan["fingerprint"], fails=True)
        self.assertTrue((self.root / self.movie).exists())
        self.assertFalse(self.archive.exists())

    def test_missing_source_and_incomplete_document(self):
        self.imported.unlink()
        self.command(*self.options, fails=True)
        self.recipe.write_bytes(b'{"acts":')
        self.command("--archive", fails=True)
        self.assertFalse(self.archive.exists())

    def test_no_links_and_no_overwrite_of_unrelated_index(self):
        link = self.root / "out/copied.mp4"
        link.symlink_to(self.copy / self.movie)
        self.command(*self.options, fails=True)
        link.unlink()
        link.hardlink_to(self.root / self.movie)
        self.command(*self.options, fails=True)
        link.unlink()
        self.archive.symlink_to(self.copy, target_is_directory=True)
        self.command("--archive", fails=True)
        self.assertFalse((self.copy / "index.json").exists())
        self.archive.unlink()
        path = put(self.archive / "index.json", {"other": True})
        self.command("--archive", fails=True)
        self.assertEqual(json.loads(path.read_text()), {"other": True})

    def test_corrupted_snapshot_prevents_cleanup(self):
        info = self.command("--archive")
        f = self.archive / "snapshots" / info["revision"] / "files/film.json"
        put(f, {"camera": "edited"})
        plan = self.command(*self.options)
        self.command(*self.options, "--confirm", plan["fingerprint"], fails=True)
        self.assertTrue((self.root / self.movie).is_file())

    def test_selective_backup_is_non_destructive_and_reusable(self):
        target = self.base / "new"
        selected = ["--model", self.model, "--render", self.movie]
        self.command(*selected, "--backup-to", self.root / "bad", fails=True)
        self.command(*selected, "--backup-to", self.copy, fails=True)
        receipt = self.command(*selected, "--backup-to", target)
        self.assertEqual(receipt["action"], "copied")
        self.assertEqual(receipt["files"], [self.movie, self.model])
        self.assertTrue((self.root / self.movie).is_file())
        self.assertFalse(self.archive.exists())
        self.command(*selected, "--backup-to", target, fails=True)
        plan = self.command(*selected, "--copy", target)
        self.command(*selected, "--copy", target, "--confirm", plan["fingerprint"])
        self.assertFalse((self.root / self.movie).exists())
        self.assertEqual((target / self.movie).read_bytes(), b"example video")

    def test_changed_original_invalidates_plan(self):
        plan = self.command(*self.options)
        self.imported.write_bytes(b"edited")
        self.command(*self.options, "--confirm", plan["fingerprint"], fails=True)
        self.assertTrue((self.root / self.movie).exists())
        self.assertTrue((self.root / self.model).exists())
        self.assertFalse(self.archive.exists())
