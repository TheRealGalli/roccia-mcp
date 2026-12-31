"""Small synthetic ZIPs only. Never fetch, run or import the Vision module."""
from hashlib import sha256
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

import roccia
from test_workspace import make_audio, make_vision, put, run


class OptionalVision(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "Roccia MCP"
        self.audio = self.root / "Roccia Audio"
        self.slot = self.root / "Roccia Vision"
        self.slot.mkdir(parents=True)
        make_audio(self.audio)
        self.song = put(self.audio / "progetti/sample/track.txt", "keep")
        self.zip = self.base / "RocciaVision.zip"
        env = patch.dict(os.environ, {}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.lock = roccia.vision_release()
        self.package()

    def package(self, extra=None, omit=None, version=None):
        data = {"name": "roccia-visions", "version": version or self.lock["version"]}
        entries = {"package.json": json.dumps(data), "guides/start.md": "guide",
                   "mcp/server.js": "throw Error()", "engine/project.js": "throw Error()"}
        with ZipFile(self.zip, "w") as archive:
            archive.writestr("Roccia Vision/", b"")
            for name, body in entries.items():
                if name != omit:
                    archive.writestr("Roccia Vision/" + name, body)
            if extra is not None:
                archive.writestr(extra, b"test")
        data = self.zip.read_bytes()
        self.lock.update(bytes=len(data), sha256=sha256(data).hexdigest())

    def install(self):
        with patch("roccia.vision_release", return_value=self.lock):
            return run("install-vision", self.root, "--archive", self.zip)

    def test_starter_through_install(self):
        from scripts.build import build, ROOT, ENTRIES
        source = self.base / "audio.zip"
        with ZipFile(source, "w") as archive:
            for name in (*ENTRIES, ".studio/locale", "motore/libreria.json",
                         "motore/src/roccia_music/server.py", "motore/src/roccia_music/__main__.py"):
                archive.writestr("Roccia Audio/" + name, b"")
            archive.writestr("Roccia Audio/motore/pyproject.toml", 'version = "1.0"')
            archive.writestr("Roccia Audio/motore/src/roccia_music/__init__.py", '__version__ = "1.0"')
        staging = self.base / "toolkit"
        for name in ENTRIES:
            put(staging / "workspace" / name, (ROOT / "workspace" / name).read_text())
        data = source.read_bytes()
        audio = dict(version="1.0", bytes=len(data), sha256=sha256(data).hexdigest())
        put(staging / "catalog.json", json.dumps({"modules": {"audio": audio}}))
        out = self.base / "output"
        with patch("scripts.build.ROOT", staging), patch("builtins.print"):
            build(source, out, starter_only=True)
        self.assertEqual(sorted(f.name for f in out.iterdir()), ["Roccia MCP.zip", "SHA256SUMS.txt"])
        with ZipFile(out / "Roccia MCP.zip") as package:
            package.extractall(out)
        self.root = out / "Roccia MCP"
        self.assertEqual(run("doctor", self.root)[0], 0)
        self.assertTrue(roccia.inspect(self.root)["modules"]["vision"]["prepared"])
        self.assertEqual(self.install()[0], 0)
        self.assertEqual(roccia.inspect(self.root)["modules"]["vision"]["status"], "setup-required")

    def test_prepared_absent_and_partial(self):
        code, stdout, _ = run("doctor", self.root)
        self.assertEqual(code, 0)
        report = json.loads(stdout)
        self.assertEqual(report["warnings"], [])
        self.assertEqual(report["modules"]["vision"], {
            "status": "absent", "optional": True, "prepared": True, "root": str(self.slot)})
        servers = json.loads(run("claude", self.root)[1])["mcpServers"]
        self.assertEqual(list(servers), ["roccia-mcp"])
        self.assertNotIn("VISIONS_HOME", servers["roccia-mcp"]["env"])
        put(self.slot / ".hidden")
        self.assertEqual(run("doctor", self.root)[0], 1)
        self.assertEqual(roccia.inspect(self.root)["modules"]["vision"]["status"], "incomplete")
        self.assertEqual(self.install()[0], 1)

    def test_legacy_and_declared_missing(self):
        legacy = self.base / "older"
        make_audio(legacy, marker=False)
        (legacy / "Roccia Vision").mkdir()
        (self.base / "Roccia Vision").mkdir()
        make_vision(self.base / "MCP Vision")
        info = roccia.inspect(legacy)["modules"]["vision"]
        self.assertEqual(info["root"], str(self.base / "MCP Vision"))
        self.assertEqual(run("install-vision", legacy, "--archive", self.zip)[0], 1)
        put(self.root / "roccia.json", json.dumps({"schema": "roccia.workspace/1", "modules": {
            "vision": {"root": "Roccia Vision", "version": "0.10.0"}}}))
        self.assertEqual(run("doctor", self.root)[0], 1)
        self.assertEqual(self.install()[0], 1)

    def test_only_empty_slot_never_counts_as_an_installation(self):
        other = self.base / "empty"
        (other / "Roccia Vision").mkdir(parents=True)
        self.assertEqual(run("doctor", other)[0], 1)
        self.assertEqual(run("claude", other)[0], 1)

    def test_install_once_preserves_audio_and_declared_layout(self):
        manifest = put(self.root / "roccia.json", json.dumps({"schema": "roccia.workspace/1", "modules": {
            "audio": {"root": "Roccia Audio", "version": "0.14.0"}}}))
        original = manifest.read_bytes()
        code, output, error = self.install()
        self.assertEqual(code, 0, error)
        self.assertEqual(json.loads(output)["status"], "setup-required")
        self.assertEqual((self.slot / "mcp/server.js").read_text(), "throw Error()")
        self.assertFalse((self.slot / "Roccia Vision").exists())
        self.assertFalse((self.slot / "node_modules").exists())
        self.assertEqual(self.install()[0], 1)
        self.assertEqual(self.song.read_text(), "keep")
        self.assertEqual(manifest.read_bytes(), original)
        self.assertEqual(list(self.root.glob(".vision-*")), [])

    def test_requires_explicit_local_archive_and_portal_pin(self):
        put(self.root / "catalog.json", json.dumps({"schema": "roccia.catalog/1", "modules": {"vision": self.lock}}))
        self.assertEqual(run("install-vision", self.root)[0], 1)
        self.assertEqual(run("doctor", self.root, "--archive", self.zip)[0], 1)
        self.assertEqual(run("install-vision", self.root, "--archive", self.zip)[0], 1)
        self.lock["sha256"] = "0" * 64
        self.assertEqual(self.install()[0], 1)
        self.assertEqual(list(self.slot.iterdir()), [])

    def test_rejects_bad_entries_and_incomplete_module(self):
        link = ZipInfo("Roccia Vision/link")
        link.external_attr = 0o120777 << 16
        for kwargs in ({"extra": link}, {"extra": "other/file"}, {"extra": "Roccia Vision/../file"},
                       {"extra": "Roccia Vision/X\\file"}, {"extra": "Roccia Vision/PACKAGE.json"},
                       {"omit": "mcp/server.js"}, {"omit": "guides/start.md"}, {"version": "0.0.1"}):
            with self.subTest(kwargs=kwargs):
                self.package(**kwargs)
                self.assertEqual(self.install()[0], 1)
                self.assertEqual(list(self.slot.iterdir()), [])
                self.assertEqual(list(self.root.glob(".vision-*")), [])

    def test_concurrent_project_and_existing_data_block_writes(self):
        project = self.slot / "projects/demo/test.txt"
        unpack = roccia.unpack_vision

        def race(package, folder):
            unpack(package, folder)
            put(project, "keep")

        with patch("roccia.unpack_vision", side_effect=race):
            self.assertEqual(self.install()[0], 1)
        self.assertEqual(self.install()[0], 1)
        self.assertEqual(project.read_text(), "keep")
        self.assertFalse((self.slot / "package.json").exists())

    @unittest.skipIf(os.name == "nt", "Windows symlinks may require special permissions")
    def test_no_redirected_destination(self):
        self.slot.rmdir()
        self.assertEqual(self.install()[0], 1)
        target = self.base / "elsewhere"
        target.mkdir()
        self.slot.symlink_to(target)
        self.assertEqual(self.install()[0], 1)
        self.assertEqual(list(target.iterdir()), [])
