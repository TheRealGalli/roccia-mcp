"""Read-only checks, with synthetic modules. No engine, Node or MCP client needed."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import roccia


def put(path, content=""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return path


def make_audio(root, marker=True, venv=".venv"):
    if marker:
        put(root / ".studio/locale")
    put(root / "Roccia MCP.html")
    put(root / "motore/libreria.json", '{"suoni":[]}')
    put(root / "motore/pyproject.toml")
    package = root / "motore/src/roccia_music"
    put(package / "__init__.py", '__version__ = "0.14.0"\nraise RuntimeError("Do not import")')
    put(package / "__main__.py")
    put(package / "server.py")
    if venv:
        put(root / "motore" / venv / roccia.PYTHON).chmod(0o755)


def make_vision(root):
    put(root / "package.json", '{"name":"roccia-visions","version":"0.7.0"}')
    put(root / "mcp/server.js")
    put(root / "engine/project.js")
    put(root / "guides/start.md")
    put(root / "node_modules/@napi-rs/canvas/package.json")


def run(*args):
    out, err = StringIO(), StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = roccia.main([str(arg) for arg in args])
    return code, out.getvalue(), err.getvalue()


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        base = tempfile.TemporaryDirectory()
        self.addCleanup(base.cleanup)
        self.root = Path(base.name).resolve() / "Roccia MCP"
        self.root.mkdir()
        self.audio = self.root / "Roccia Audio"
        self.vision = self.root / "Roccia Vision"
        self.node = str(self.root.parent / "Node runtime/node")
        node = patch("roccia.shutil.which", return_value=self.node)
        node.start()
        self.addCleanup(node.stop)
        env = patch.dict(os.environ, {}, clear=True)
        env.start()
        self.addCleanup(env.stop)

    def servers(self, *args):
        code, stdout, stderr = run("claude", self.root, *args)
        self.assertEqual(code, 0, stderr)
        return json.loads(stdout)["mcpServers"]

    def rejected(self):
        code, stdout, stderr = run("claude", self.root)
        self.assertNotEqual(code, 0)
        self.assertEqual(stdout, "")
        self.assertTrue(stderr)
        return stderr

    def write_manifest(self, **kwargs):
        module = dict(root="Roccia Audio", version="0.14.0")
        module.update(kwargs)
        put(self.root / "roccia.json", json.dumps({"schema": "roccia.workspace/1", "modules": {"audio": module}}))

    def test_vision_profiles(self):
        make_audio(self.audio)
        make_vision(self.vision)
        self.assertNotIn("ROCCIA_VISION_TOOLS", self.servers()["roccia-visions"]["env"])
        for profile in ("ai", "full"):
            servers = self.servers("--vision-profile", profile)
            self.assertEqual(servers["roccia-visions"]["env"]["ROCCIA_VISION_TOOLS"], profile)
            self.assertNotIn("ROCCIA_VISION_TOOLS", servers["roccia-mcp"]["env"])
        with patch.dict(os.environ, {"ROCCIA_VISION_TOOLS": "director"}):
            self.assertEqual(run("claude", self.root, "--vision-profile", "full")[0], 1)

    def test_empty_and_missing(self):
        self.rejected()
        self.assertEqual(run("doctor", self.root)[0], 1)
        self.assertEqual(run("doctor", self.root / "missing")[0], 1)

    def test_manifest_is_declarative(self):
        self.write_manifest(command="/invalid", args=["untrusted"], env={"SECRET": "ignore"})
        self.rejected()
        make_audio(self.audio)
        report = json.loads(run("doctor", self.root)[1])
        self.assertEqual(report["modules"]["audio"]["declaredVersion"], "0.14.0")
        self.assertEqual(report["modules"]["audio"]["version"], "0.14.0")
        self.assertEqual(report["warnings"], [])
        self.assertEqual(report["clientConnection"], "not-tested")
        servers = self.servers()
        self.assertEqual(list(servers), ["roccia-mcp"])
        audio = servers["roccia-mcp"]
        self.assertEqual(audio["command"], str(self.audio / "motore/.venv" / roccia.PYTHON))
        self.assertEqual(audio["args"], ["-m", "roccia_music"])
        self.assertNotIn("SECRET", audio["env"])
        self.assertNotIn("VISIONS_HOME", audio["env"])

    def test_invalid_manifest_is_rejected(self):
        make_audio(self.audio)
        for root in ("..", "../Roccia Audio", "/tmp/tool", "C:\\Audio", None):
            with self.subTest(root=root):
                self.write_manifest(root=root)
                self.rejected()
        for data in ("{}", "[]", "{", '{"schema":"roccia.workspace/2"}', " " * 65537):
            put(self.root / "roccia.json", data)
            self.rejected()

    def test_vision_only_does_not_create_projects_or_require_audio(self):
        make_vision(self.vision)
        servers = self.servers()
        self.assertEqual(list(servers), ["roccia-visions"])
        vision = servers["roccia-visions"]
        self.assertEqual(vision["command"], self.node)
        self.assertEqual(vision["args"], [str(self.vision / "mcp/server.js")])
        self.assertEqual(vision["env"], {"ROCCIA_VISION_DIR": str(self.vision),
                                         "VISIONS_HOME": str(self.vision / "projects")})
        self.assertFalse((self.vision / "projects").exists())

    def test_moved_pair_keeps_a_single_workspace(self):
        make_audio(self.audio)
        make_vision(self.vision)
        self.write_manifest(version="0.12.0")
        data = put(self.audio / "progetti/demo/project.json", "untouched")
        self.assertTrue(json.loads(run("doctor", self.root)[1])["warnings"])
        old = self.root
        self.root = old.rename(old.parent / "Moved workspace è")
        servers = self.servers()
        self.assertEqual(len(servers), 2)
        self.assertNotIn(str(old), json.dumps(servers))
        for server in servers.values():
            self.assertEqual(server["env"]["ROCCIA_MUSIC_DIR"], str(self.root / "Roccia Audio"))
            self.assertEqual(server["env"]["VISIONS_HOME"], str(self.root / "Roccia Vision/projects"))
        self.assertEqual(servers["roccia-mcp"]["env"]["PYTHONPATH"], str(self.root / "Roccia Audio/motore/src"))
        self.assertEqual((self.root / data.relative_to(old)).read_text(), "untouched")

    def test_legacy_pair_and_conflict_resolution(self):
        make_audio(self.root, marker=False, venv="venv")
        make_vision(self.root.parent / "Roccia Vision")
        legacy = self.servers()
        self.assertEqual(legacy["roccia-mcp"]["env"]["ROCCIA_STUDIO_DIR"], str(self.root))
        self.assertEqual(legacy["roccia-visions"]["env"]["ROCCIA_MUSIC_DIR"], str(self.root))
        make_audio(self.audio)
        make_vision(self.vision)
        self.rejected()
        self.assertEqual(self.servers("--layout", "legacy"), legacy)
        modular = self.servers("--layout", "modules")
        self.assertEqual(modular["roccia-visions"]["env"]["ROCCIA_MUSIC_DIR"], str(self.audio))

    def test_setup_required_offline_only(self):
        make_audio(self.audio, venv=None)
        report = json.loads(run("doctor", self.root)[1])
        self.assertTrue(report["modules"]["audio"]["offlineFiles"])
        self.assertEqual(report["modules"]["audio"]["status"], "setup-required")
        self.rejected()
        make_vision(self.vision)
        self.assertEqual(list(self.servers()), ["roccia-visions"])
        with patch("roccia.shutil.which", return_value=None):
            self.rejected()
        (self.vision / "node_modules/@napi-rs/canvas/package.json").unlink()
        self.rejected()

    def test_modular_audio_does_not_borrow_legacy_vision(self):
        make_audio(self.audio)
        make_vision(self.root.parent / "Roccia Vision")
        (self.audio / "motore/libreria.json").unlink()
        report = json.loads(run("doctor", self.root)[1])
        self.assertFalse(report["modules"]["audio"]["offlineFiles"])
        self.assertTrue(any("libreria.json" in message for message in report["warnings"]))
        self.assertEqual(list(self.servers()), ["roccia-mcp"])

    def test_marker_and_server_required(self):
        make_audio(self.audio, marker=False)
        self.rejected()
        put(self.audio / ".studio/locale")
        (self.audio / "motore/src/roccia_music/server.py").unlink()
        self.rejected()
        self.assertEqual(run("doctor", self.root)[0], 1)
        make_vision(self.vision)
        (self.vision / "mcp/server.js").unlink()
        self.rejected()

    def test_existing_override_must_match(self):
        make_audio(self.audio)
        os.environ["ROCCIA_STUDIO_DIR"] = str(self.audio)
        self.servers()
        for key in roccia.ENV_KEYS:
            with patch.dict(os.environ, {key: str(self.root / "Other")}):
                self.assertIn(key, self.rejected())
                self.assertEqual(os.environ[key], str(self.root / "Other"))

    def test_conflicting_python_environments(self):
        make_audio(self.audio)
        put(self.audio / "motore/venv" / roccia.PYTHON).chmod(0o755)
        self.rejected()

    @unittest.skipIf(os.name == "nt", "Symlinks require additional permissions on Windows")
    def test_redirected_server_is_incomplete(self):
        make_vision(self.vision)
        server = self.vision / "mcp/server.js"
        server.unlink()
        server.symlink_to(put(self.root.parent / "other/server.js"))
        self.rejected()

    @unittest.skipIf(os.name == "nt", "Symlinks require additional permissions on Windows")
    def test_venv_interpreter_symlink_is_preserved(self):
        make_audio(self.audio, venv=None)
        target = put(self.root.parent / "host-python")
        target.chmod(0o755)
        python = self.audio / "motore/.venv" / roccia.PYTHON
        python.parent.mkdir(parents=True)
        python.symlink_to(target)
        self.assertEqual(self.servers()["roccia-mcp"]["command"], str(python))


if __name__ == "__main__":
    unittest.main()
