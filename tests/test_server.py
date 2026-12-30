"""Server wiring (work package E): every package registers its tools, structured output, background jobs, a real
stdio round trip with a clean channel, client registration (dry run + apply in a temp home), plugin plans."""
import asyncio
import json
import sys
from pathlib import Path

import numpy as np
import pytest

from roccia_music.server import build_server, jsonable

EXPECTED_TOOLS = {
    "guide", "doctor", "plugins_install", "client_register",
    "sounds_search", "sound_info", "sound_analyze", "sound_listen", "sounds_install", "sounds_status",
    "user_samples_add", "licence_audit", "reference_analyze",
    "instruments_list", "instrument_render", "sample_chop", "sample_resample",
    "synth_recipes", "synth_render", "synth_voice", "synth_recipe_save",
    "fx_apply", "sound_design", "drum_make", "drum_kit_build",
    "project_new", "arrangement_validate", "song_context", "vocal_finish", "vocal_produce", "vocal_plugins", "vocal_meter",
    "render", "measure_mix", "measure_compare", "export_track", "export_midi",
    "studio_inspect", "studio_compare", "studio_diagnose", "studio_shape", "studio_chain", "studio_automate",
    "studio_variations", "studio_masters", "studio_audition", "studio_processors",
    "job_start", "job_status", "jobs_list", "studio_constellation", "studio_montage", "studio_rows", "studio_live", "cinematic_sound",
    "studio_requests", "voice_idea", "project_commands", "studio_av_score", "project_finalize",
}


@pytest.fixture(scope="module")
def server():
    return build_server()


def test_all_tools_registered(server):
    names = {t.name for t in asyncio.run(server.list_tools())}
    assert EXPECTED_TOOLS <= names, EXPECTED_TOOLS - names


def test_every_tool_has_structured_output(server):
    tools = asyncio.run(server.list_tools())
    assert all(t.output_schema and t.output_schema.get("type") == "object" for t in tools), \
        [t.name for t in tools if not t.output_schema]


def test_jsonable():
    d = jsonable({"a": np.float64(1.5), "b": np.int64(3), "c": np.array([1.0, np.nan]), "d": (Path("x"), float("inf"))})
    assert d == {"a": 1.5, "b": 3, "c": [1.0, None], "d": ["x", None]}
    json.dumps(d, allow_nan=False)


def test_tool_errors_are_structured(server):
    r = asyncio.run(server.call_tool("sound_info", {"ref": "starter:does/not/exist"}))
    assert not r.is_error
    assert r.structured_content["ok"] is False and r.structured_content["error"]


def test_unknown_arguments_are_refused_by_name(server, tmp_path):
    from mcp.server.mcpserver.exceptions import ToolError
    project = asyncio.run(server.call_tool("project_new", {"name": "Args", "parent_dir": str(tmp_path)})).structured_content
    with pytest.raises(ToolError) as e:      # without the check this answered ok and wrote a 120 BPM draft
        asyncio.run(server.call_tool("studio_live", {"project_dir": project["project_dir"], "bpm": 92, "sections": {}}))
    assert "'bpm', 'sections'" in str(e.value) and "inside patch" in str(e.value) and "expected_revision" in str(e.value)
    assert not (tmp_path / "args/arrangements/live.json").exists()


def test_every_published_argument_is_accepted(server):
    from roccia_music.server import check_arguments
    for tool in asyncio.run(server.list_tools()):
        check_arguments(tool.name, server.roccia_functions[tool.name], tool.input_schema.get("properties", {}))


def test_job_start_checks_arguments_before_starting(server):
    def start(**arguments):
        return asyncio.run(server.call_tool("job_start", {"tool": "render", "arguments": arguments})).structured_content
    before = len(asyncio.run(server.call_tool("jobs_list", {})).structured_content["jobs"])
    wrong, short = start(path="x.json"), start(arrangement_path="x.json")
    assert not wrong["ok"] and "'path'" in wrong["error"] and "arrangement_path" in wrong["hint"]
    assert not short["ok"] and "'out_dir'" in short["error"]
    assert len(asyncio.run(server.call_tool("jobs_list", {})).structured_content["jobs"]) == before


def test_project_instructions(server, tmp_path):
    args = {"name": "Luna", "parent_dir": str(tmp_path), "language": "it"}
    for created in (True, False):
        result = asyncio.run(server.call_tool("project_new", args)).structured_content
        assert result["created"] is created
        assert ("Existing project" in result["next"]) is not created
        guide = result["studio_instructions"]
        assert "same project_dir" in guide and "patch.title" in guide
        assert all(term in guide for term in ("meta.roccia_scene", "compose/notes.mid", "arrangement_validate"))


def test_background_job(server):
    r = asyncio.run(server.call_tool("job_start", {"tool": "sounds_status", "arguments": {}})).structured_content
    assert r["ok"] and r["job_id"]
    s = asyncio.run(server.call_tool("job_status", {"job_id": r["job_id"], "wait_s": 20})).structured_content
    assert s["status"] == "done", s
    assert s["result"]["ok"] is True
    bad = asyncio.run(server.call_tool("job_start", {"tool": "nope"})).structured_content
    assert bad["ok"] is False
    assert any(j["job_id"] == r["job_id"] for j in asyncio.run(server.call_tool("jobs_list", {})).structured_content["jobs"])


def test_doctor_fields(server):
    d = asyncio.run(server.call_tool("doctor", {})).structured_content
    for k in ("python", "ffmpeg", "plugins", "sounds", "lock", "ram", "disk_free_gb", "skill", "next_steps"):
        assert k in d, k
    assert d["skill"], "skill folder not found"


def test_stdio_roundtrip():
    """A real client over stdio: initialize, list, call. Any stray byte on stdout would break the session."""
    from mcp.client.session import ClientSession
    from mcp.client.stdio import StdioServerParameters, stdio_client

    async def run():
        # The child should exercise this checkout even if the venv also contains a release.
        params = StdioServerParameters(command=sys.executable, args=["-m", "roccia_music"],
                                       env={"PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src")})
        async with stdio_client(params) as (r, w):
            async with ClientSession(r, w) as s:
                init = await s.initialize()
                assert "meta.roccia_scene" in init.instructions
                tools = await s.list_tools()
                res = await s.call_tool("doctor", {})
                g = await s.call_tool("guide", {"topic": "start"})
                return {t.name for t in tools.tools}, res, g
    names, res, g = asyncio.run(run())
    assert EXPECTED_TOOLS <= names
    assert not res.is_error
    assert json.loads(res.content[0].text)["ok"] is True
    assert res.structured_content["ok"] is True
    assert g.structured_content["ok"] is True


def test_quiet_stdout_redirects_fd1(capfd):
    import os

    from roccia_music.core.stdio import quiet_stdout
    with quiet_stdout():
        os.write(1, b"native junk\n")
        print("python junk")
    out, err = capfd.readouterr()
    assert "junk" not in out and "native junk" in err and "python junk" in err


def test_host_reexports():
    from roccia_music.core import paths, stdio
    from roccia_music.synth import host
    assert host.quiet_stdout is stdio.quiet_stdout
    assert host.dexed_cartridge_dirs is paths.dexed_cartridge_dirs


# ------------------------------------------------------------------ client registration
@pytest.fixture
def fake_home(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    monkeypatch.setenv("APPDATA", str(tmp_path / "AppData"))
    return tmp_path


@pytest.mark.parametrize("client", ["claude-desktop", "cursor", "vscode", "windsurf", "codex"])
def test_register_dry_run_then_apply(fake_home, client):
    from roccia_music.install import clients
    r = clients.register(client)
    path = Path(r["config_file"])
    assert r["dry_run"] and "roccia-mcp" in r["diff"] and not path.exists()
    if client != "codex":
        path.parent.mkdir(parents=True, exist_ok=True)
        key = "servers" if client == "vscode" else "mcpServers"
        path.write_text(json.dumps({key: {"other": {"command": "x"}}, "keep": 1}))
    clients.register(client, dry_run=False)
    text = path.read_text()
    if client == "codex":
        assert "[mcp_servers.roccia-mcp]" in text and json.dumps(sys.executable) in text
        clients.register(client, dry_run=False)   # idempotent: still one block
        assert path.read_text().count("[mcp_servers.roccia-mcp]") == 1
    else:
        data = json.loads(text)
        key = "servers" if client == "vscode" else "mcpServers"
        assert data[key]["other"] == {"command": "x"} and data["keep"] == 1
        assert data[key]["roccia-mcp"]["args"] == ["-m", "roccia_music"]
        assert Path(str(path) + ".bak").exists()
        assert clients.register(client)["diff"].startswith("(no change")


def test_register_claude_code_dry_run(fake_home):
    from roccia_music.install import clients
    r = clients.register("claude-code")
    assert r["command"][:6] == ["claude", "mcp", "add", "--scope", "user", "roccia-mcp"]
    assert r["skill"]["to"].startswith(str(fake_home))
    assert clients.command_line("uvx")[:2] == ["uvx", "--from"]


def test_register_rejects_unknown_client():
    from roccia_music.core.errors import RocciaError
    from roccia_music.install import clients
    with pytest.raises(RocciaError):
        clients.register("notepad")


# ------------------------------------------------------------------ plugins
def test_extras_plan_offline_has_official_sources():
    """OTT and TDR Nova are not part of the package: only their makers' pages and installers, never ours."""
    from roccia_music.core.errors import RocciaError
    from roccia_music.install import plugins
    p = plugins.plan(["OTT", "TDR Nova"], online=False)
    assert p["confirmed"] is False and [i["name"] for i in p["plan"]] == ["OTT", "TDR Nova"]
    for item in p["plan"]:
        assert item["page"].startswith("https://")
        assert item["url"] is None or item["url"].startswith("https://")
    assert "not part of the package" in p["message"]
    with pytest.raises(RocciaError):          # the five come with the package: there is no installer to resolve
        plugins.resolve("Dexed", "mac", online=False)


def test_extras_need_confirmation_and_the_five_need_none(monkeypatch):
    from roccia_music.core.errors import RocciaError
    from roccia_music.install import plugins
    monkeypatch.setattr(plugins, "_download_file", lambda *a, **k: pytest.fail("downloaded without confirmation"))
    monkeypatch.setattr(plugins, "_size", lambda url: None)
    monkeypatch.setattr(plugins, "_links", lambda url: [])
    calls = []
    monkeypatch.setattr(plugins, "install_bundled", lambda *a, **k: calls.append("bundled") or {"installed": []})
    r = plugins.install(["surge", "ott"], user_confirmed=False)
    assert calls == ["bundled"] and r["extras"]["confirmed"] is False
    assert "extras" not in plugins.install()
    with pytest.raises(RocciaError):
        plugins.canonical("some other plugin")


def test_cli_setup_dry_run(fake_home, capsys):
    from roccia_music.server import main
    main(["setup", "cursor"])
    out = capsys.readouterr().out
    assert "roccia-mcp" in out and not (fake_home / ".cursor/mcp.json").exists()


def test_tool_manual_and_grouped_discovery(server):
    from roccia_music.tool_briefs import BRIEFS

    def guide(topic):
        return asyncio.run(server.call_tool("guide", {"topic": topic})).structured_content

    tools = {t.name: t for t in asyncio.run(server.list_tools())}
    groups = guide("tools")["groups"]
    assert sorted(n for group in groups.values() for n in group) == sorted(tools)
    assert BRIEFS.keys() <= tools.keys()
    for name in BRIEFS:
        tool = tools[name]
        assert tool.description == BRIEFS[name]
        manual = guide("tool:" + name)
        assert manual["ok"] and manual["text"]
        assert manual["required"] == tool.input_schema.get("required", [])
        assert set(manual["defaults"]) | set(manual["required"]) == set(tool.input_schema["properties"])
    assert "cutoff_hz" in guide("tool:cinematic_sound")["text"]
    assert guide("tool:cinematic_sound")["defaults"]["preview"] is False
    assert "expected_revision" in guide("tool:studio_live")["text"]
    assert not guide("tool:unknown")["ok"]
    assert "phone" in tools["vocal_produce"].input_schema["properties"]["cleanup"]["enum"]


def test_shortlist_inspection_keeps_order_rights_and_actions(server, monkeypatch, tmp_path):
    import soundfile as sf

    from roccia_music.sounds import search
    wav = tmp_path / "source.wav"
    x = np.full(12000, .2)
    sf.write(wav, np.stack((x, -x), axis=1), 48000)

    def fake_search(*args, **kwargs):
        hits = [dict(ref=f"test:{i}", kind="oneshot", path=str(wav), licence="CC0") for i in range(7)]
        hits[1]["path"] = str(tmp_path / "missing.wav")
        hits[2]["kind"] = "multisample"
        return dict(results=hits, warnings=["original warning"])

    monkeypatch.setattr(search, "search_ex", fake_search)

    def call(tool, **args):
        return asyncio.run(server.call_tool(tool, args)).structured_content

    full = call("sounds_search", inspect=True)
    small = call("sounds_search", inspect=True, compact=True)
    assert full["ok"] and small["ok"] and len(json.dumps(small)) < len(json.dumps(full))
    assert small["warnings"] == full["warnings"] and len(small["warnings"]) == 2
    assert small["warnings"][0] == "original warning"
    for i, row in enumerate(small["results"]):
        assert row["ref"] == f"test:{i}" and row["licence"] == "CC0" and "path" not in row
        if i >= 6:
            assert "quality" not in row
        elif i in (1, 2):
            assert row["quality"]["coverage"] == "unavailable"
        else:
            q = row["quality"]
            assert q["coverage"] == "full" and "check_mono" in q["flags"]
            assert [small["checks"][flag] for flag in q["flags"]] == full["results"][i]["quality"]["actions"]
    sound = call("sound_analyze", ref_or_path=str(wav), quality=True, clap=False, gate_ms=80, transpose=12)
    assert sound["ok"] and sound["articulation"]["source_ms"] == 125
    assert "check_mono" in sound["quality"]["flags"]
    assert any("note-off" in action for action in sound["quality"]["actions"])


def test_task_guides_cover_the_server_and_resolve_sections(server):
    def guide(topic, **kwargs):
        return asyncio.run(server.call_tool("guide", {"topic": topic, **kwargs})).structured_content

    tools = {t.name for t in asyncio.run(server.list_tools())}
    covered = {"guide"}
    for key in guide("tasks")["tasks"]:
        result = guide("task:" + key)
        assert result["ok"] and result["text"] and len(result["text"]) < 500
        covered.update(result["tools"])
        assert guide(**result["guide"])["ok"]
    assert covered == tools
    assert not guide("task:missing")["ok"]
    topic = "genre:neurofunk"
    original = guide(topic)
    assert "targets" in guide(topic, section="?")["sections"]
    excerpt = guide(topic, section="mix, targets")
    assert excerpt["template"] == {k: original["template"][k] for k in ("mix", "targets")}
    assert "text" not in excerpt and guide(topic, section="text")["text"] == original["text"]
    assert not guide(topic, section="mix,missing")["ok"]


def test_background_arguments_obey_the_tool_contract(server):
    def start(name, args):
        return asyncio.run(server.call_tool("job_start", {"tool": name, "arguments": args})).structured_content
    invalid = start("studio_live", {"project_dir": "unused", "action": "typo"})
    assert not invalid["ok"] and "studio_live.action" in invalid["error"]
    result = start("guide", {"topic": "tool:studio_rows"})
    assert result["ok"]
    status = asyncio.run(server.call_tool("job_status", {"job_id": result["job_id"]})).structured_content
    assert status["result"]["name"] == "studio_rows"


def test_background_false_does_not_save():
    from roccia_music.server import Jobs

    def preview(save: bool = True):
        return {"ok": True, "saved": save}

    jobs = Jobs({"trial": preview})
    started = jobs.start("trial", {"save": "false"})
    assert jobs.status(started["job_id"], wait_s=2)["result"]["saved"] is False


@pytest.mark.parametrize("data", [None, "invalid", "[]", '{"private-field":"private-value"}'])
def test_av_cli_errors_keep_paths_and_contents_private(data, tmp_path, capsys):
    from roccia_music.server import main

    request = tmp_path / "private-request.json"
    if data is not None:
        request.write_text(data, encoding="utf-8")
    with pytest.raises(SystemExit) as exc:
        main(["av-score", str(request)])
    assert exc.value.code == 1
    captured = capsys.readouterr()
    assert not captured.out and captured.err.startswith("error:")
    assert "private" not in captured.err and str(tmp_path) not in captured.err
