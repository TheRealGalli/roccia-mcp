"""Public errors and background work on synthetic MCP functions only."""
import json
import threading
import unittest
from unittest.mock import patch

from roccia_music.core.errors import RocciaError
from roccia_music.core.toolkit import tool_result
from roccia_music.server import Jobs, _Registrar


class FailureResponses(unittest.TestCase):
    def assert_private(self, reply):
        encoded = json.dumps(reply, allow_nan=False)
        for marker in ("synthetic-private", "traceback", "toolkit.py", "test_mcp_failures", "server.py"):
            self.assertNotIn(marker, encoded.lower())

    def test_explicit_error_and_remedy_remain_actionable(self):
        def refuse():
            raise RocciaError("Missing version", hint="Pass a saved version")
        self.assertEqual(tool_result(refuse), dict(ok=False, error="Missing version",
                                                  hint="Pass a saved version", type="RocciaError"))

    def test_implicit_exceptions_hide_text_and_trace(self):
        def broken(exc):
            raise exc("synthetic-private: /tmp/synthetic-private.wav")
        for exc in (FileNotFoundError, FileExistsError, PermissionError, TimeoutError, OSError, ArithmeticError,
                    RuntimeError, TypeError, ValueError, MemoryError, KeyError, NotImplementedError):
            result = tool_result(broken, exc)
            self.assertFalse(result["ok"])
            self.assertTrue(result["hint"] and result["error"])
            self.assertEqual(result["type"], exc.__name__)
            self.assertNotIn("trace", result)
            self.assert_private(result)

    def test_wrapped_and_background_exceptions_agree(self):
        class Fake:
            def tool(self, *args, **kwargs):
                return lambda fn: fn
        registry = _Registrar(Fake())

        @registry.tool()
        def fail(secret: str) -> dict:
            raise RuntimeError(secret)

        direct = fail("synthetic-private")
        self.assert_private(direct)
        jobs = Jobs({"wrapped": fail, "bare": lambda secret: (_ for _ in ()).throw(RuntimeError(secret))})
        for tool in jobs.functions:
            jid = jobs.start(tool, dict(secret="synthetic-private"))["job_id"]
            s = jobs.status(jid, 2)
            self.assertEqual(s["status"], "failed")
            self.assertEqual(s["result"], direct)
            self.assertNotIn("arguments", jobs.jobs[jid])
            self.assert_private(s)
            self.assert_private(jobs.list())


class JobState(unittest.TestCase):
    @patch("roccia_music.server.time")
    def test_paused_job_is_not_evicted_and_last_completion_wins(self, clock):
        clock.monotonic.return_value = 123.456
        release = threading.Event()

        def run(index: int):
            if index == 0:
                release.wait(5)
            return {"ok": True, "value": index}
        jobs = Jobs({"fixture": run}, keep=2)
        ids = []
        try:
            for i in range(5):
                jid = jobs.start("fixture", {"index": i})["job_id"]
                ids.append(jid)
                if i:
                    self.assertEqual(jobs.status(jid, 2)["result"]["value"], i)
            running = jobs.status(ids[0])
            self.assertEqual(running["status"], "running")
            self.assertNotIn("result", running)
            self.assertEqual(set(jobs.jobs), {ids[0], ids[3], ids[4]})
        finally:
            release.set()
        final = jobs.status(ids[0], 2)
        self.assertEqual(final["result"]["value"], 0)
        self.assertEqual(set(jobs.jobs), {ids[0], ids[4]})
        self.assertTrue(all(j["status"] == "done" for j in jobs.list()["jobs"]))

    def test_success_and_failure_share_one_bounded_history(self):
        def run(index: int):
            if index % 2:
                raise ValueError("synthetic")
            return {"ok": True, "value": index}

        jobs = Jobs({"trial": run}, keep=3)
        ids = []
        for i in range(12):
            jid = jobs.start("trial", {"index": i})["job_id"]
            ids.append(jid)
            self.assertEqual(jobs.status(jid, 2)["status"], "failed" if i % 2 else "done")
            self.assertEqual(list(jobs._completed), ids[-3:])
            self.assertEqual(set(jobs.jobs), set(ids[-3:]))
        with self.assertRaises(RocciaError):
            jobs.status(ids[0])

    def test_worker_launch_failure_leaves_no_phantom_job(self):
        jobs = Jobs({"trial": lambda: {"ok": True}})
        with patch.object(threading.Thread, "start", side_effect=RuntimeError("no worker")):
            with self.assertRaises(RuntimeError):
                jobs.start("trial")
        self.assertFalse(jobs.list()["jobs"])
        self.assertFalse(jobs._completed)

    def test_wait_uses_completion_event_not_an_unconditional_sleep(self):
        jobs = Jobs({"trial": lambda: {"ok": False, "error": "Test refusal"}})
        with patch("roccia_music.server.time.sleep", side_effect=AssertionError("polled")):
            jid = jobs.start("trial")["job_id"]
            s = jobs.status(jid, wait_s=1)
        self.assertEqual(s["status"], "failed")
        self.assertEqual(s["result"], {"ok": False, "error": "Test refusal"})
