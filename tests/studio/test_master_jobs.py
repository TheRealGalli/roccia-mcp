"""Authenticated local Studio trial jobs. Only temporary projects and synthetic test noise."""
import hashlib
import http.client
import json
import threading
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.studio import folder, master_trials, server
from roccia_music.studio.api import ApiError, Studio

ROUTE = "/api/prove-master"
P = "progetti/probe"


@pytest.fixture
def local(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_LOCK", str(tmp_path / "test.lock"))
    monkeypatch.delenv("ROCCIA_MUSIC_NO_LOCK", raising=False)
    root = tmp_path / "local"
    project = root / P
    project.mkdir(parents=True)
    (project / "project.json").write_text("{}")
    sf.write(project / "probe.wav", np.random.default_rng(42).standard_normal(SR * 2) * .03, SR)
    arr = dict(schema="roccia.arrangement/1", title="Probe", bpm=120, bars=1, end=dict(bar=1, tail_s=.1),
               tracks=[dict(id="probe", bus="music", stem="probe.wav", parts=[{"from": 0, "to": 1}])],
               master=dict(lufs=-12, ceiling_db=-1, console=False))
    _, score = folder.write_new_version(project, arr)
    app = Studio(root, True)
    args = dict(p=P, version="v1", source_bytes_sha256=hashlib.sha256(score.read_bytes()).hexdigest())
    yield app, args, score
    app.jobs.wait(15)


def test_authenticated_local_roundtrip(local):
    app, args, score = local
    with server.StudioHTTPServer(("127.0.0.1", 0), server.Handler, app, "test-key") as srv:
        worker = threading.Thread(target=srv.serve_forever, daemon=True)
        worker.start()

        def call(data=None, path=ROUTE, key=srv.key):
            conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=15)
            try:
                payload = json.dumps(data).encode() if data else None
                conn.request("POST" if data else "GET", path, payload, {server.KEY_HEADER: key})
                response = conn.getresponse()
                return response.status, json.loads(response.read())
            finally:
                conn.close()

        def run(body):
            status, job = call(body)
            assert status == 200 and job["tipo"] == "prove-master" and job["stato"] == "in coda"
            app.jobs.wait(60)
            status, response = call(path="/api/lavori")
            assert status == 200
            item = next(j for j in response["lavori"] if j["id"] == job["id"])
            assert item["stato"] == "fatto", item
            assert str(app.root) not in json.dumps(item)
            return item["risultato"]

        try:
            assert call(args, key="")[0] == 403
            assert not app.jobs.list()
            result = run({**args, "from_bar": 0, "to_bar": .5})
            assert not result["saved"] and result["version"] == "v1"
            status, response = call(path=ROUTE + f"?p={P}&version=v1")
            doc = response["manifest"]
            assert status == 200 and doc["preview_id"] == result["preview_id"] and doc["window"]["end_s"] == 1
            target = score.with_name("v2.json")
            assert not target.exists()
            choice = dict(**args, preview_id=result["preview_id"], choice="definito", title="Selected")
            assert call(choice)[0] == 400
            assert call({**choice, "save": True}, key="bad")[0] == 403
            assert not target.exists()
            saved = run({**choice, "save": True})
            assert saved == dict(version="v2", saved=True, preview_id=doc["preview_id"])
            assert json.loads(target.read_text())["master"] == doc["candidates"][1]["master"]
            assert hashlib.sha256(score.read_bytes()).hexdigest() == args["source_bytes_sha256"]
        finally:
            srv.shutdown()
            worker.join(5)


def test_validation_rejects_bad_requests_before_queuing(local, tmp_path):
    app, args, score = local
    alias = app.root / "alias"
    alias.symlink_to(app.root / "progetti", target_is_directory=True)
    for change, code in [
        ({"p": "alias/probe"}, 403), ({"p": "../escape"}, 403), ({"p": str(score.parent.parent)}, 403),
        ({"version": "live"}, 400), ({"version": "../v1"}, 400), ({"source_bytes_sha256": None}, 400),
        ({"source_bytes_sha256": "f" * 64}, 409), ({"save": 1}, 400), ({"choice": "potente"}, 400),
        ({"save": True, "preview_id": "f" * 24, "choice": "naturale"}, 409),
        ({"save": True, "preview_id": "../x", "choice": "potente"}, 400),
        ({"from_bar": -1, "to_bar": 0}, 400), ({"from_bar": 0}, 400), ({"to_bar": True, "from_bar": 0}, 400),
        ({"from_bar": 0, "to_bar": float("inf")}, 400), ({"project_dir": str(tmp_path)}, 400),
    ]:
        with pytest.raises(ApiError) as error:
            app.r_prepara_master({}, {**args, **change})
        assert error.value.status == code
    with pytest.raises(ApiError) as error:
        app.r_prove_master({"p": "alias/probe", "version": "v1"})
    assert error.value.status == 403
    original = tmp_path / "score"
    score.rename(original)
    score.symlink_to(original)
    with pytest.raises(ApiError) as error:
        app.r_prepara_master({}, args)
    assert error.value.status == 409 and not app.jobs.list()


@pytest.mark.parametrize("stale", ["root", "bytes", "project"])
def test_competing_requests_and_changed_source_in_queue(local, tmp_path, monkeypatch, stale):
    app, args, score = local
    gate = threading.Event()
    app.jobs.submit("test", "another-project", lambda: gate.wait(30))
    ran = threading.Event()
    monkeypatch.setattr(master_trials, "masters", lambda *a, **k: ran.set())

    def submit(_):
        try:
            return app.r_prepara_master({}, args)["id"]
        except ApiError as exc:
            assert exc.status == 409
            return None

    try:
        with ThreadPoolExecutor(max_workers=8) as pool:
            submitted = [uid for uid in pool.map(submit, range(16)) if uid]
        assert len(submitted) == 1
        if stale == "root":
            root = app.root
            app.set_folder(tmp_path / "new")
            app.set_folder(root)
        elif stale == "project":
            project = score.parent.parent
            project.rename(tmp_path / "previous")
            score.parent.mkdir(parents=True)
            (project / "project.json").write_text("{}")
            score.write_bytes((tmp_path / "previous/arrangements/v1.json").read_bytes())
        else:
            score.write_bytes(score.read_bytes() + b"\n")
    finally:
        gate.set()
    app.jobs.wait(10)
    assert app.jobs.get(submitted[0])["stato"] == "errore" and not ran.is_set()


def test_root_switch_before_publication_cancels_job(local, tmp_path, monkeypatch):
    app, args, score = local
    project = score.parent.parent

    def change_root(*_):
        app.set_folder(tmp_path / "elsewhere")
        return {}, {}

    monkeypatch.setattr(master_trials, "_auditions", change_root)
    job = app.r_prepara_master({}, args)
    app.jobs.wait(10)
    assert app.jobs.get(job["id"])["stato"] == "errore"
    assert not (project / "auditions").exists() and not app.root.exists()


def test_switch_during_save_leaves_both_projects_untouched(local, tmp_path, monkeypatch):
    app, args, score = local
    pdir = score.parent.parent
    trial = master_trials.masters(pdir, "v1", 0, .5)
    digest = master_trials._audio_hash

    def change_root(*a):
        result = digest(*a)
        app.set_folder(tmp_path / "elsewhere")
        return result

    monkeypatch.setattr(master_trials, "_audio_hash", change_root)
    job = app.r_prepara_master({}, {**args, "save": True, "choice": "definito", "preview_id": trial["preview_id"]})
    app.jobs.wait(10)
    assert app.jobs.get(job["id"])["stato"] == "errore"
    assert not score.with_name("v2.json").exists() and not app.root.exists()


@pytest.mark.parametrize("reason", ["changed", "existing"])
def test_checked_render_preserves_versions(local, reason):
    app, args, score = local
    output = score.parent.parent / "renders" / "v1"
    if reason == "changed":
        score.write_bytes(score.read_bytes() + b"\n")
    else:
        output.mkdir(parents=True)
        (output / "notes.txt").write_text("keep")
    with pytest.raises(ApiError) as err:
        app.r_render({}, dict(p=P, versione="v1", source_bytes_sha256=args["source_bytes_sha256"]))
    assert err.value.status == 409
    if reason == "existing":
        assert (output / "notes.txt").read_text() == "keep"
    else:
        assert not output.exists()
