"""Use small in-memory archives to check the public distribution boundaries."""
import io
import stat
from zipfile import ZipFile, ZipInfo

import pytest

from scripts import check_release as release


def verify(entries, tracked=(), label="site.zip"):
    data = io.BytesIO()
    with ZipFile(data, "w") as archive:
        for name, value in entries.items():
            archive.writestr(name, value)
    with ZipFile(data) as archive:
        release.check_archive(archive, label, set(tracked))


def starter():
    return {f"Roccia MCP/{name}": b"" for name in (
        ".studio/", ".studio/locale", "progetti/", "suoni-miei/", "motore/", "AGENTS.md", "CLAUDE.md", "LEGGIMI.md",
        "Roccia MCP.html", "motore/libreria.json",
    )}


def test_starter_requires_empty_workspace_and_recognized_inputs():
    verify(starter())
    for path in (".studio/locale", ".studio/stato.json", "progetti/titolo.json", "suoni-miei/", "motore/notes.txt", "notes.txt"):
        with pytest.raises(SystemExit):
            verify({**starter(), f"Roccia MCP/{path}": b"private"})
    with pytest.raises(SystemExit):
        verify({"Roccia MCP/progetti/": b""})
    with pytest.raises(SystemExit):
        verify({**starter(), "other.txt": b""})


def test_demo_matches_git_media_in_every_package(monkeypatch, tmp_path):
    monkeypatch.setattr(release, "ROOT", tmp_path)
    demo = "demo/supercastle-1.mp3"
    module = f"roccia_music/studio/web/{demo}"
    path = f"src/{module}"
    (tmp_path / path).parent.mkdir(parents=True)
    (tmp_path / path).write_bytes(b"fixture")
    for name, label, other in (
        (demo, "site.zip", {}), (module, "pkg.whl", {}), (f"Roccia MCP/motore/{path}", "bundle.zip", starter()),
    ):
        verify({**other, name: b"fixture"}, [path], label)
        with pytest.raises(SystemExit):
            verify({**other, name: b"fixture"}, [], label)
        with pytest.raises(SystemExit):
            verify({**other, name: b"other"}, [path], label)


@pytest.mark.parametrize("name", [
    "../other", "path/../../other", "/absolute", "C:/file", r"..\other", "a//b", "x/./y", "x/.. /y", "x:stream",
    "progetti/name", ".studio/locale", "new.mp3", "demo/supercastle-5.mp3", "name.performance.json", "a/.env",
])
def test_reject_unsafe_paths_and_private_files(name):
    with pytest.raises(SystemExit):
        verify({name: b""})


def test_reject_symlink_and_case_collisions():
    link = ZipInfo("index.html")
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    with pytest.raises(SystemExit):
        verify({link: b"file"})
    with pytest.raises(SystemExit):
        verify({"a.js": b"1", "A.js": b"2"})
