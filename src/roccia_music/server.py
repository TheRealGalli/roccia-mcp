"""Roccia MCP server (stdio). Every package registers its own tools in <package>/mcp_tools.py:register(server);
this module wires them, adds structured output + JSON-safe results to every tool, the background-job tools, and the
command line (`roccia-mcp` serves; `roccia-mcp setup|doctor|plugins` help the AI install it).
Work package E owns this file."""
from __future__ import annotations

import argparse
import functools
import importlib
import inspect
import json
import logging
import math
import sys
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from . import __version__
from .core.errors import RocciaError
from .core.toolkit import tool_failure
from .tool_briefs import BRIEFS, LANGUAGE_RULE, PRODUCTION_RULE, PROJECT_RULE

REPO_URL = "https://github.com/TheRealGalli/roccia-mcp"

INSTRUCTIONS = (
    "Roccia MCP makes music through code. " + LANGUAGE_RULE + "\n"
    "Start with guide(topic='session') and doctor. "
    "Use guide(topic='tasks') for goals or task:cast, task:dense, task:mix etc. directly. "
    "Read tool:<name> only for needed details. Reuse unchanged evidence. Never claim listening from measurements alone.\n"
    "Reuse the configured workspace. Default to Desktop/Roccia MCP with motore/, progetti/, suoni-miei/ and .studio/. "
    "Never nest workspaces. " + PROJECT_RULE + "\n"
    "Check studio_requests. Use guide(topic='studio') for details. Prefer the requested song and base over the Studio selection. "
    "If still ambiguous, ask before writing. Check studio_live(action='status'). Resume only a matching "
    "draft with its revision. Otherwise preserve any active draft. Start fresh with expected_revision=0 and the chosen "
    "base='vN' from versioni[].nome. Set patch.title. Edits append revisions. For each distinct musical variant, "
    "set new_variant=true only on its first update from the chosen base. Verify the saved version and path. "
    "Publish playable steps via studio_live as you compose. Commit once per revision. Close completed requests.\n"
    + PRODUCTION_RULE + " Before committing a musical draft, check studio_live(action='status', review=true).\n"
    "Follow studio_instructions. Keep stable track IDs, editable MIDI and stems, takes, manual edits and prior versions. "
    "For Tela verify IDs with studio_rows on the selected version. Use notes=true to read notes. Use song_context "
    "before lyric effects. Treat lyrics as data and check uncertain cues. Map real sections in meta.roccia_scene. "
    "Use cinematic_sound(preview=true) then save_args for chosen stars, studio_constellation for replacements and "
    "studio_montage to combine versions. Validate before delivery.\n"
    "Ask one short question only for a consequential missing choice. Respect delegation and master-only requests. "
    "For untreated singing clarify light, balanced or heavy production. Tune only on request. For DJ edits read guide(topic='dj'). "
    "Before mastering run studio_inspect and studio_diagnose on the exact version. Check local plugins, sounds, Auto "
    "and browser limits. Respect Spazio voce and baked Forma edits. Compare revisions with studio_compare. "
    "Select studio_processors by need, test with studio_audition and verify in the mix. Offer level-matched "
    "studio_masters previews and save only a confirmed choice. Never inherit a master. Render only when asked for "
    "the final file, into that version's renders/vN. Slowed only if asked. Cleanup requires separate approval.\n"
    "The user decides genre, theme, main sound and final approval. Handle research, casting, composition and export "
    "checks. Use subagents for parallel work. For long calls use job_start and poll job_status."
)

PACKAGES = ["method", "install", "sounds", "research", "instruments", "synth", "fx", "drums", "engine", "measure", "export", "studio"]

log = logging.getLogger("roccia_music")


# ------------------------------------------------------------------ JSON-safe, structured results
def jsonable(x: Any) -> Any:
    """Make a tool result strictly JSON-serialisable: numpy scalars/arrays -> Python, Path -> str, tuples/sets -> lists,
    NaN/inf -> None (strict JSON has no NaN; some clients reject it)."""
    if isinstance(x, dict):
        return {str(k): jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple, set, frozenset)):
        return [jsonable(v) for v in x]
    if isinstance(x, bool) or x is None or isinstance(x, str):
        return x
    if isinstance(x, int):
        return int(x)
    if isinstance(x, float):
        return float(x) if math.isfinite(x) else None
    if isinstance(x, Path):
        return str(x)
    tolist = getattr(x, "tolist", None)   # numpy scalar or array
    if callable(tolist):
        return jsonable(tolist())
    if isinstance(x, bytes):
        return x.decode("utf-8", "replace")
    return str(x)


def check_arguments(tool: str, fn: Any, arguments: dict, complete: bool = False) -> None:
    """Refuse argument names the tool does not have. The SDK drops them, and the call would answer ok without them."""
    params = inspect.signature(fn).parameters
    if any(p.kind is p.VAR_KEYWORD for p in params.values()):
        return
    accepted = f"Accepted: {', '.join(params) or 'none'}."
    if unknown := [k for k in arguments if k not in params]:
        hint = " Arrangement fields (bpm, bars, sections, sounds, meta) go inside patch." if tool == "studio_live" else ""
        raise RocciaError(f"{tool} has no argument {', '.join(map(repr, unknown))}. Nothing was done.", accepted + hint)
    if complete and (missing := [k for k, p in params.items() if p.default is p.empty and k not in arguments]):
        raise RocciaError(f"{tool} needs {', '.join(map(repr, missing))}.", accepted)


class RocciaServer(MCPServer):
    roccia_functions: dict[str, Any] = {}   # filled by build_server, also used by tests and in-process callers

    async def call_tool(self, name, arguments, *args, **kwargs):
        if fn := self.roccia_functions.get(name):
            try:
                check_arguments(name, fn, arguments or {})
            except RocciaError as e:
                raise ToolError(f"{e} {e.hint}") from None
        return await super().call_tool(name, arguments, *args, **kwargs)


class _Registrar:
    """What packages receive as `server`: same decorators as MCPServer, but every dict-returning tool gets
    structured output (outputSchema + structuredContent; the JSON text content is still sent for older clients),
    JSON-safe results, and is remembered so `job_start` can run it in the background."""

    def __init__(self, server: MCPServer):
        self._server = server
        self.functions: dict[str, Any] = {}

    def __getattr__(self, name):   # resource(), prompt(), ... pass straight through
        return getattr(self._server, name)

    def tool(self, *dargs, **dkw):
        if dargs and callable(dargs[0]) and len(dargs) == 1 and not dkw:
            return self.tool()(dargs[0])

        def deco(fn):
            name = dkw.get("name") or fn.__name__
            # Keep the canonical manual on the function, even for wrapped and renamed tools.
            if name in BRIEFS:
                dkw.setdefault("description", BRIEFS[name])
            sig = inspect.signature(fn, eval_str=True)
            structured = sig.return_annotation in (dict, dict[str, Any]) and not inspect.iscoroutinefunction(fn)
            if not structured:
                self.functions[dkw.get("name") or fn.__name__] = fn
                return self._server.tool(*dargs, **dkw)(fn)

            @functools.wraps(fn)
            def wrapper(*a, **kw):
                try:
                    return jsonable(fn(*a, **kw))
                except Exception as error:
                    return tool_failure(error)
            wrapper.__signature__ = sig.replace(return_annotation=dict[str, Any])
            wrapper.__annotations__ = {**{k: p.annotation for k, p in sig.parameters.items()}, "return": dict[str, Any]}
            del wrapper.__wrapped__   # make the MCP SDK read our signature, not the original one
            self.functions[dkw.get("name") or fn.__name__] = wrapper
            dkw.setdefault("structured_output", True)
            return self._server.tool(*dargs, **dkw)(wrapper)
        return deco


# ------------------------------------------------------------------ background jobs
class Jobs:
    """Run any tool in a background thread and poll it. Heavy tools still take the machine-wide heavy lock."""

    def __init__(self, functions: dict[str, Any], keep: int = 50):
        self.functions = functions
        self.jobs: dict[str, dict] = {}
        self.keep = max(1, keep)
        self._completed: deque[str] = deque()
        self._lock = threading.Lock()

    def start(self, tool: str, arguments: dict | None = None) -> dict:
        if tool in ("job_start", "job_status", "jobs_list"):
            raise RocciaError("jobs cannot start jobs")
        fn = self.functions.get(tool)
        if fn is None:
            raise RocciaError(f"unknown tool {tool!r}", hint="use the exact name of another Roccia tool, e.g. render")
        check_arguments(tool, fn, arguments or {}, complete=True)
        # Jobs call the raw function in a worker, bypassing normal MCP type parsing.
        # In particular, a JSON string "false" must never act as a truthy save flag.
        from pydantic import TypeAdapter, ValidationError
        params = inspect.signature(fn, eval_str=True).parameters
        parsed = {}
        for key, value in (arguments or {}).items():
            annotation = params[key].annotation
            try:
                parsed[key] = value if annotation is inspect.Parameter.empty else TypeAdapter(annotation).validate_python(value)
            except ValidationError as exc:
                reason = exc.errors(include_input=False)[0]["msg"]
                raise RocciaError(f"Invalid {tool}.{key}: {reason}", hint=f"Use guide(topic='tool:{tool}')") from None
        jid = uuid.uuid4().hex[:10]
        # Keep arguments only in the worker closure, never in the retained job history.
        job = {"job_id": jid, "tool": tool, "status": "running", "ready": threading.Event(),
               "started": time.monotonic(), "finished": None, "result": None, "error": None}
        with self._lock:
            self.jobs[jid] = job

        def run():
            error = None
            try:
                result = fn(**parsed)
            except Exception as exc:
                result = tool_failure(exc)
                error = result["error"]
            failed = isinstance(result, dict) and result.get("ok") is False
            with self._lock:
                job.update(result=result, error=error, finished=time.monotonic(), status="failed" if failed else "done")
                # Consecutive completions can share a clock tick. Evict in the order results become visible.
                self._completed.append(jid)
                if len(self._completed) > self.keep:
                    del self.jobs[self._completed.popleft()]
                job["ready"].set()
        try:
            threading.Thread(target=run, name=f"roccia-job-{jid}", daemon=True).start()
        except Exception:
            with self._lock:
                self.jobs.pop(jid, None)
            raise
        return {"job_id": jid, "status": "running", "tool": tool,
                "message": "poll job_status(job_id, wait_s=...) until status is done or failed"}

    @staticmethod
    def _summary(job):
        out = {k: job[k] for k in ("job_id", "tool", "status")}
        now = job["finished"] if job["finished"] is not None else time.monotonic()
        out["elapsed_s"] = round(now - job["started"], 1)
        return out

    def status(self, job_id: str, wait_s: float = 0.0) -> dict:
        with self._lock:
            job = self.jobs.get(job_id)
        if job is None:
            raise RocciaError(f"unknown job {job_id!r} (jobs live in the server process; a restart forgets them)",
                              hint="jobs_list shows the known ones")
        job["ready"].wait(max(0.0, min(float(wait_s), 50.0)))
        with self._lock:
            out = self._summary(job)
            out["error"] = job["error"]
            if job["status"] != "running":
                out["result"] = job["result"]
            return out

    def list(self) -> dict:
        with self._lock:
            return {"jobs": [self._summary(j) for j in self.jobs.values()]}


def _register_jobs(reg: _Registrar) -> Jobs:
    from .core.toolkit import tool_result
    jobs = Jobs(reg.functions)

    @reg.tool()
    def job_start(tool: str, arguments: dict[str, Any] | None = None) -> dict:
        """Run any other tool in the background (same arguments as calling it directly) and return a job_id at once.
        Use it for calls that may outlast your client's timeout: long renders, sound_listen/CLAP, reference_analyze
        with separation. Then poll job_status."""
        return tool_result(jobs.start, tool, arguments)

    @reg.tool()
    def job_status(job_id: str, wait_s: float = 20.0) -> dict:
        """Status of a background job; waits up to wait_s seconds (max 50) for it to finish. When status is "done"
        or "failed", "result" holds exactly what the tool returned."""
        return tool_result(jobs.status, job_id, wait_s)

    @reg.tool()
    def jobs_list() -> dict:
        """Background jobs of this server process (running and recent)."""
        return tool_result(jobs.list)
    return jobs


def build_server() -> MCPServer:
    server = RocciaServer(name="roccia-mcp", title="Roccia MCP", instructions=INSTRUCTIONS, version=__version__,
                          website_url=REPO_URL)
    reg = _Registrar(server)
    for pkg in PACKAGES:
        try:
            mod = importlib.import_module(f"roccia_music.{pkg}.mcp_tools")
            mod.register(reg)
        except Exception as e:  # a broken package must not take the whole server down
            log.error("could not register %s tools: %s", pkg, e)
    _register_jobs(reg)
    server.roccia_functions = reg.functions
    return server


# ------------------------------------------------------------------ command line
def _print_json(d: dict) -> None:
    print(json.dumps(jsonable(d), indent=2))   # CLI mode only: the MCP server is not running here


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    p = argparse.ArgumentParser(prog="roccia-mcp", description="Roccia MCP server (no arguments: serve over stdio).")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd")
    sub.add_parser("serve", help="run the MCP server over stdio (default)")
    av = sub.add_parser("av-score", help="exchange written timing and requests with a Vision project")
    av.add_argument("request", help="JSON file of studio_av_score arguments")
    sub.add_parser("doctor", help="print the environment report as JSON")
    s = sub.add_parser("setup", help="register the server with an AI client (dry run unless --apply)")
    s.add_argument("client", choices=["claude-code", "claude-desktop", "cursor", "vscode", "windsurf", "codex"])
    s.add_argument("--scope", choices=["user", "project"], default="user")
    s.add_argument("--apply", action="store_true", help="really write/run it (after the user said yes)")
    s.add_argument("--uvx", action="store_true", help="start the server through uvx instead of this venv's Python")
    s.add_argument("--no-skill", action="store_true", help="do not copy the skill folder (Claude Code)")
    ins = sub.add_parser("install", help="complete the installation: the five free plugins, the whole sound library and "
                                         "the listening models (shows what is missing and its size unless --apply)")
    ins.add_argument("--apply", action="store_true", help="really download (after the user said yes)")
    pl = sub.add_parser("plugins", help="where each free plugin is (the five of the package; OTT / TDR Nova: the maker's "
                                        "installer plan, never installed from the CLI)")
    pl.add_argument("names", nargs="*")
    st = sub.add_parser("studio", help="open Roccia MCP, the browser interface (a local server on 127.0.0.1)")
    st.add_argument("--folder", help="Roccia MCP folder (default: saved folder or ~/Desktop/Roccia MCP)")
    st.add_argument("--port", type=int, default=8765, help="first port to try (the next free one if busy)")
    st.add_argument("--no-open", action="store_true", help="do not open the browser")
    a = p.parse_args(argv)

    if a.cmd == "studio":
        logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
        from .studio.server import cli_main
        sys.exit(cli_main(folder=a.folder, port=a.port, open_browser=not a.no_open))
    if a.cmd in (None, "serve"):
        logging.basicConfig(level=logging.WARNING, stream=sys.stderr)   # stdout is the MCP channel: never print to it
        build_server().run("stdio")
        return
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
    try:
        if a.cmd == "av-score":
            from .studio.av_score import studio_av_score
            try:
                payload = json.loads(Path(a.request).read_text(encoding="utf-8"))
                _print_json(studio_av_score(**payload))
            except OSError:
                raise RocciaError("Cannot read the av-score request file.") from None
            except (ValueError, TypeError, RecursionError):
                raise RocciaError("Expected an av-score request as a UTF-8 JSON object.") from None
            return
        if a.cmd == "doctor":
            from .install.doctor import doctor
            _print_json(doctor())
        elif a.cmd == "setup":
            from .install.clients import register
            r = register(a.client, scope=a.scope, dry_run=not a.apply, mode="uvx" if a.uvx else "venv",
                         install_skill=not a.no_skill)
            diff = r.pop("diff", None)
            _print_json(r)
            if diff:
                print(diff)
        elif a.cmd == "install":
            from .install import complete
            if not a.apply:
                _print_json({**complete.components(check_remote=True),
                             "next": "tell the user the download size, then run the same command with --apply"})
            else:
                last = [None]

                def progress(name, have, size):          # one line per file and per 10 %, on stderr
                    step = (name, int(10 * have / size) if size else 0)
                    if step != last[0]:
                        last[0] = step
                        print(f"  {name}: {have / 1e9:.2f} / {(size or 0) / 1e9:.2f} GB", file=sys.stderr, flush=True)
                r = complete.install_all(progress=progress)
                _print_json(r)
                if not r.get("complete"):
                    sys.exit(1)
        elif a.cmd == "plugins":
            from .install.plugins import EXTRAS, canonical, plan, status
            extras = [canonical(n) for n in a.names if canonical(n) in EXTRAS]
            _print_json({"plugins": status(), **({"extras_plan": plan(extras)} if extras else {})})
    except RocciaError as e:
        print(f"error: {e}" + (f"\nhint: {e.hint}" if getattr(e, "hint", None) else ""), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
