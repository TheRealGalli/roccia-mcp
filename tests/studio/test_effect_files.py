"""Loopback HTTP reads of the local processor A/B pointer and WAVs."""
import http.client
import json
import threading
import wave
from urllib.parse import urlencode

import pytest

from roccia_music.studio import folder, server
from roccia_music.studio.api import Studio

P = "progetti/probe"


@pytest.fixture
def local(tmp_path):
    root = tmp_path / "studio"
    project = root / P
    project.mkdir(parents=True)
    (project / "project.json").write_text("{}")
    for title in ("one", "two"):
        folder.write_new_version(project, folder.empty_arrangement(title, 120))
    with server.StudioHTTPServer(("127.0.0.1", 0), server.Handler, Studio(root, True), "test-key") as srv:
        worker = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": .05}, daemon=True)
        worker.start()

        def request(path, key=True, **query):
            conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=10)
            try:
                conn.request("GET", "/api/" + path + "?" + urlencode(query),
                             headers={server.KEY_HEADER: srv.key} if key else {})
                r = conn.getresponse()
                return r.status, r.read()
            finally:
                conn.close()

        try:
            yield project, request
        finally:
            srv.shutdown()
            worker.join(2)


def test_read_and_watch_pointer_and_media(local):
    project, get = local

    def flags():
        status, data = get("progetto", p=P)
        assert status == 200
        return [v["prove_effetti"] for v in json.loads(data)["versioni"]]

    assert flags() == [False, False]
    directory = project / "auditions/ab-xyz"
    directory.mkdir(parents=True)
    clip = directory / "A.wav"
    with wave.open(str(clip), "wb") as w:
        w.setparams((2, 3, 48000, 0, "NONE", ""))
        w.writeframes(bytes(48 * 6))
    rel = P + "/auditions/latest-v1.json"
    assert get("file", p=rel)[0] == 404
    token = json.loads(get("cambiamenti")[1])["token"]
    pointer = directory.parent / "latest-v1.json"
    for label in ("first", "next"):
        incoming = directory.parent / ".update"
        incoming.write_text(json.dumps({"base": "v1", "folder": directory.name, "label": label}))
        incoming.replace(pointer)
        assert flags() == [True, False]
        assert get("file", p=rel) == (200, pointer.read_bytes())
        changed = json.loads(get("cambiamenti", dopo=token)[1])
        assert rel in changed["cambiati"]
        token = changed["token"]
    assert get("file", p=rel, key=False)[0] == 403
    assert get("file", p=P + "/auditions/ab-xyz/A.wav") == (200, clip.read_bytes())
    pointer.unlink()
    assert flags() == [False, False]
    assert rel in json.loads(get("cambiamenti", dopo=token)[1])["cambiati"]


def test_audition_paths_reject_links_and_traversal(local, tmp_path):
    project, get = local
    outside = tmp_path / "separate"
    outside.mkdir()
    target = outside / "A.wav"
    target.write_bytes(b"outside-content")
    trials = project / "auditions"
    trials.mkdir()
    (trials / "latest-v1.json").symlink_to(target)
    (trials / "ab-dir").symlink_to(outside, target_is_directory=True)
    (trials / "ab-clip").mkdir()
    (trials / "ab-clip/A.wav").symlink_to(target)
    (project.parent / "alias").symlink_to(project, target_is_directory=True)
    assert not json.loads(get("progetto", p=P)[1])["versioni"][0]["prove_effetti"]
    for path in (P + "/auditions/latest-v1.json", P + "/auditions/ab-dir/A.wav", P + "/auditions/ab-clip/A.wav",
                 P + "/auditions/../project.json", "progetti/alias/auditions/latest-v1.json",
                 P + r"\auditions\..\project.json", str(target)):
        status, data = get("file", p=path)
        assert status == 403 and b"outside-content" not in data
    assert get("file", p=P + "/project.json") == (200, b"{}")
