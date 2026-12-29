import json

import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.studio.project_commands import run


@pytest.fixture
def root(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(tmp_path))
    return tmp_path


def save(name, **kwargs):
    return run("save", name, title="Title "+name, aliases=["shared", "A "+name], commands={"mix": name}, **kwargs)


def test_scopes_and_aliases(root, monkeypatch):
    assert run()["total"] == 0 and not (root / ".studio").exists()
    save("a")
    save("b")
    assert run("resolve", "  A   B ")["project"]["commands"] == {"mix": "b"}
    assert "commands" not in json.dumps(run())
    assert run("resolve", "shared")["status"] == "ambiguous"
    assert run("resolve", "title")["status"] == "missing"
    assert run("resolve", "a")["project_dir"] is None
    assert not (root / ".studio/stato.json").exists()
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(root / "different"))
    assert run()["total"] == 0


def test_revisions_and_bad_data(root):
    save("a")
    with pytest.raises(RocciaError):
        save("a")
    assert save("a", expected_revision=1)["revision"] == 2
    with pytest.raises(RocciaError):
        save("shared")
    path = root / ".studio/commands.json"
    path.write_text("{", encoding="utf-8")
    with pytest.raises(RocciaError):
        save("b")
    assert path.read_text() == "{"


def test_bound_song(root):
    path = root / "progetti/song"
    path.mkdir(parents=True)
    (path / "project.json").write_text("{}")
    with pytest.raises(RocciaError):
        save("wrong", song="../song")
    save("right", song="progetti/song")
    assert run("resolve", "right")["project_dir"] == str(path)
    path.rename(path.with_name("moved"))
    with pytest.raises(RocciaError):
        run("resolve", "right")


def test_no_cross_workspace_links(root):
    other = root / "other"
    other.mkdir()
    try:
        (root / ".studio").symlink_to(other, target_is_directory=True)
    except OSError:
        pytest.skip("symlink unavailable")
    with pytest.raises(RocciaError):
        save("linked")
    assert not list(other.iterdir())


def test_mcp_session_discovers_without_loading_command_text(root):
    import asyncio

    from roccia_music.server import build_server
    server = build_server()

    async def call(tool, **kw):
        return (await server.call_tool(tool, kw)).structured_content

    async def check():
        assert "project_commands" not in await call("guide", topic="session")
        result = await call("project_commands", action="save", project="demo", title="Example",
                            commands={"review": "Local preferences only"})
        assert result["revision"] == 1
        status = await call("guide", topic="session")
        assert "project_commands" in status and "Local preferences only" not in json.dumps(status)
        result = await call("project_commands", action="resolve", project="example")
        assert result["project"]["commands"]["review"] == "Local preferences only"
        assert not (await call("project_commands", action="resolve", project="other"))["ok"]

    asyncio.run(check())
