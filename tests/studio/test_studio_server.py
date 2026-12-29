"""Roccia MCP HTTP server and API (contract §2-§5, §8). Plain test functions (no fixtures, stdlib only): pytest can
collect them, and `python tests/studio/test_studio_server.py` runs them all. Every test starts its own server on a free
port over a temp studio folder; ROCCIA_STUDIO_CONFIG_DIR points at a temp dir, so nothing real is touched. Nothing here
renders or listens."""
import http.client
import json
import math
import os
import struct
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

_SRC = Path(__file__).resolve().parents[2] / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))          # works with `python -I` too (it ignores PYTHONPATH)

os.environ["ROCCIA_STUDIO_CONFIG_DIR"] = tempfile.mkdtemp(prefix="roccia-studio-cfg-")
os.environ.pop("ROCCIA_STUDIO_DIR", None)
os.environ.setdefault("ROCCIA_MUSIC_NO_LOCK", "1")

from roccia_music.studio import folder as F  # noqa: E402
from roccia_music.studio import server as S  # noqa: E402

# ---------------------------------------------------------------------------------------------- helpers

class Client:
    def __init__(self, srv):
        self.srv, self.port, self.key = srv, srv.port, srv.key

    def req(self, method, path, body=None, key=True, host=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        h = {"Host": host or f"127.0.0.1:{self.port}"}
        if key:
            h[S.KEY_HEADER] = self.key if key is True else key
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        conn.request(method, path, body=body, headers=h)
        r = conn.getresponse()
        data = r.read()
        conn.close()
        return r.status, {k.lower(): v for k, v in r.getheaders()}, data

    def json(self, method, path, body=None, **kw):
        st, h, data = self.req(method, path, body, **kw)
        return st, json.loads(data.decode()) if data else None


def start(create=True):
    """(server, client, studio folder, temp parent). The folder holds one project unless create=False."""
    tmp = Path(tempfile.mkdtemp(prefix="roccia-studio-test-"))
    root = tmp / "Roccia MCP"
    if create:
        F.create_layout(root)
    srv = S.start_in_thread(root, port=0, avviato_da="cli")
    srv.studio.projects.ttl = 0          # rescan on every call: tests create projects on disk directly
    return srv, Client(srv), root, tmp


def make_project(root, slug="brano", versions=("v1",), bpm=100):
    from roccia_music.engine.project import new_project
    d = Path(new_project(slug, str(root / "progetti"), bpm=bpm)["project_dir"])
    for v in versions:
        arr = F.empty_arrangement(slug, bpm)
        arr.pop("meta")
        (d / "arrangements" / f"{v}.json").write_text(json.dumps(arr, indent=1), encoding="utf-8")
    return d


def sine_wav(seconds=0.5, sr=44100, freq=440.0) -> bytes:
    import io
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        n = int(seconds * sr)
        w.writeframes(b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * freq * i / sr))) for i in range(n)))
    return buf.getvalue()


def no_abs_paths(data, *paths):
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)
    for p in paths:
        assert str(p) not in text, f"absolute path {p} leaked: {text[:300]}"


# ---------------------------------------------------------------------------------------------- security

def test_master_trials_read_only_route():
    import hashlib

    from roccia_music.studio.multiverse import _hash
    srv, c, root, tmp = start()
    try:
        project = make_project(root)
        url = "/api/prove-master?p=progetti/brano&version=v1"
        assert c.json("GET", url) == (200, {"manifest": None})
        assert c.req("GET", url, key=False)[0] == 403
        assert c.req("GET", url + "&key=potente")[0] == 400
        score = project / "arrangements/v1.json"
        wav = sine_wav()
        names = ["naturale", "definito", "potente"]
        doc = dict(schema="roccia.masters/1", version="v1", source_bytes_sha256=hashlib.sha256(score.read_bytes()).hexdigest(),
                   candidates=[dict(id=k, file=k+".wav", wav_sha256=hashlib.sha256(wav).hexdigest()) for k in names])
        doc["preview_id"] = token = _hash(doc)[:24]
        batch = project / "auditions/masters" / token
        batch.mkdir(parents=True)
        for k in names:
            (batch / (k+".wav")).write_bytes(wav)
        (batch / "manifest.json").write_text(json.dumps(doc))
        assert c.json("GET", url) == (200, {"manifest": doc})
        audio = url + "&preview=" + token + "&key=definito"
        status, _, data = c.req("GET", audio)
        assert status == 200 and data == wav
        score.write_bytes(score.read_bytes() + b"\n")
        assert c.req("GET", audio)[0] == 404
    finally:
        srv.stop()
        import shutil
        shutil.rmtree(tmp)


def test_rename_title():
    srv, client, root, _ = start()
    try:
        folder = make_project(root)
        path = folder / "project.json"
        original = json.loads(path.read_text())
        change = {"p": "progetti/brano", "previous": original["title"], "title": "Giro 2"}
        assert client.json("POST", "/api/titolo", change)[0] == 200
        assert client.json("POST", "/api/titolo", change)[0] == 409
        assert json.loads(path.read_text()) == {**original, "title": "Giro 2"}
    finally:
        srv.stop()


def test_key_and_host_refused():
    srv, c, root, tmp = start()
    try:
        st, body = c.json("GET", "/api/stato", key=False)
        assert st == 403 and "errore" in body
        st, _ = c.json("GET", "/api/stato", key="wrong-key")
        assert st == 403
        st, _ = c.json("GET", "/api/stato", host=f"evil.example:{c.port}")
        assert st == 403
        st, _ = c.json("GET", "/api/stato", host="127.0.0.1:1")       # right host, wrong port
        assert st == 403
        st, _, _ = c.req("GET", "/", key=False, host="rebind.example")  # static files: Host check too
        assert st == 403
        st, body = c.json("POST", "/api/richieste", {"testo": "x"}, key=False)
        assert st == 403
        st, body = c.json("GET", "/api/stato", host=f"localhost:{c.port}")
        assert st == 200 and body["cartella"]["esiste"] is True
        st, _, _ = c.req("GET", "/", key=False)                          # static: no key needed
        assert st == 200
    finally:
        srv.stop()


def test_path_traversal_refused():
    srv, c, root, tmp = start()
    try:
        (tmp / "secret.txt").write_text("secret")
        (tmp / "secret.wav").write_bytes(sine_wav(0.05))
        make_project(root)
        bad = ["../secret.txt", "/etc/passwd", str(tmp / "secret.txt"), "%2e%2e/secret.txt",
               "progetti/%2e%2e/%2e%2e/secret.txt", "progetti/../../secret.txt", "..%2fsecret.txt", "~/x", "C:/x"]
        for p in bad:
            st, body = c.json("GET", f"/api/file?p={p}")
            assert st in (403, 404), (p, st)
            assert st == 403 or "secret" not in json.dumps(body), p
        for p in ["/%2e%2e/%2e%2e/secret.txt", "/..%2f..%2fsecret.txt", "/js/%2e%2e/%2e%2e/%2e%2e/api.py"]:
            st, _, data = c.req("GET", p, key=False)
            assert st in (403, 404) and b"secret" not in data and b"import" not in data, (p, st)
        st, _ = c.json("GET", "/api/suono?ref=../../../secret.wav&p=progetti/brano")
        assert st == 403
        st, _ = c.json("GET", f"/api/suono?ref={tmp / 'secret.wav'}")
        assert st == 403
        st, _ = c.json("GET", "/api/suono?ref=user:x/../../../../secret.wav")
        assert st == 403
        st, _ = c.json("GET", "/api/progetto?p=../x")
        assert st == 403
        st, _, data = c.req("GET", "/api/file?p=LEGGIMI.md")                 # a real file inside works
        assert st == 200 and b"Roccia MCP" in data
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- folder and projects

def test_folder_creation():
    srv, c, root, tmp = start(create=False)
    try:
        st, body = c.json("GET", "/api/stato")
        assert st == 200 and body["cartella"]["esiste"] is False and body["avviato_da"] == "cli"
        assert body["cartella"]["path"] == str(root) and body["cartella"]["nome"] == "Roccia MCP"
        assert set(body["capacita"]) == {"libreria", "render", "valida", "scolpisci", "registra", "interfaccia", "timbro"}
        assert body["mcp"]["versione"] and isinstance(body["mcp"]["pack"], list)
        st, body = c.json("GET", "/api/progetti")
        assert st == 200 and body == {"progetti": []}
        st, body = c.json("POST", "/api/cartella", {"azione": "crea"})
        assert st == 200 and body["cartella"]["esiste"] and body["cartella"]["configurata"]
        for d in ("progetti", "suoni-miei", ".studio"):
            assert (root / d).is_dir(), d
        text = (root / "LEGGIMI.md").read_text(encoding="utf-8")
        assert "progetti/" in text and "Claude" in text
        (root / "LEGGIMI.md").write_text("mio", encoding="utf-8")
        st, _ = c.json("POST", "/api/cartella", {"azione": "crea"})            # idempotent, never rewrites LEGGIMI
        assert st == 200 and (root / "LEGGIMI.md").read_text(encoding="utf-8") == "mio"
        other = tmp / "altra"
        st, body = c.json("POST", "/api/cartella", {"azione": "usa", "path": str(other)})
        assert st == 200 and body["cartella"]["path"] == str(other) and (other / "progetti").is_dir()
        from roccia_music.studio import config
        assert config.read_json(config.config_path())["folder"] == str(other)
        assert config.read_run()["folder"] == str(other)
        st, _ = c.json("POST", "/api/cartella", {"azione": "usa", "path": "relativa"})
        assert st == 400
    finally:
        srv.stop()


def test_project_creation_languages():
    srv, c, root, tmp = start()
    try:
        for i, (name, language) in enumerate([("夜の雨", "ja"), ("قمر", "ar"), ("静夜", "en-GB")], 1):
            st, body = c.json("POST", "/api/progetti", {"nome": name, "language": language, "inizio": "vuoto", "idea": "♪"})
            assert st == 200 and body["progetto"]["language"] == language
            assert body["p"] == "progetti/project" + (f"-{i}" if i > 1 else "")
            assert body["progetto"]["title"] == body["versioni"][0]["titolo"] == name
            assert body["note"].strip() == f"# {name}\n\n120 BPM"
        _, req = c.json("GET", "/api/richieste")
        assert sorted(r["testo"] for r in req["richieste"]) == ["first draft: ♪", "♪", "♪"]
    finally:
        srv.stop()


def test_project_creation_vuoto_validates():
    srv, c, root, tmp = start()
    try:
        st, body = c.json("POST", "/api/progetti", {"nome": "Tempesta", "bpm": 128, "tonalita": "G minor",
                                                    "genere": "hardtekk", "idea": "cassa dura", "inizio": "vuoto"})
        assert st == 200, body
        assert body["p"] == "progetti/tempesta" and body["ultima"] == "v1"
        assert body["progetto"]["bpm"] == 128 and body["progetto"]["title"] == "Tempesta"
        v1 = body["versioni"][0]
        assert v1["nome"] == "v1" and v1["file"] == "arrangements/v1.json" and v1["studio"] is True and v1["render"] is None
        arr = json.loads((root / "progetti/tempesta/arrangements/v1.json").read_text(encoding="utf-8"))
        assert arr["bars"] == 8 and {t["id"] for t in arr["tracks"]} == {"kick", "snare", "hat", "clap"}
        assert all(s["file"].startswith("starter:") for s in arr["sounds"].values())
        st, val = c.json("POST", "/api/valida", {"p": "progetti/tempesta", "arrangement": arr})
        assert st == 200 and val["errori"] == [], val
        st, req = c.json("GET", "/api/richieste")
        assert [r["testo"] for r in req["richieste"]] == ["prima bozza: cassa dura"]
        assert req["richieste"][0]["progetto"] == "progetti/tempesta" and req["richieste"][0]["versione"] == "v1"
        st, body2 = c.json("POST", "/api/progetti", {"nome": "Tempesta", "inizio": "claude"})   # same name: new folder
        assert st == 200 and body2["p"] == "progetti/tempesta-2" and body2["versioni"] == []
        st, lst = c.json("GET", "/api/progetti")
        assert {p["p"] for p in lst["progetti"]} == {"progetti/tempesta", "progetti/tempesta-2"}
        row = next(p for p in lst["progetti"] if p["p"] == "progetti/tempesta")
        assert row["versioni"] == 1 and row["ultima"] == "v1" and row["bpm"] == 128 and row["tonalita"] == "G minor"
        st, _ = c.json("POST", "/api/progetti", {"nome": " "})
        assert st == 400
        st, pr = c.json("GET", "/api/progetto?p=progetti/tempesta")
        assert st == 200 and pr["note"] and pr["parti"] == []
        no_abs_paths(pr, root, tmp)
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- versions

def test_versions_next_number_never_overwrite_422():
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano", versions=("v1", "v2", "alt"))
        before = {f.name: f.read_bytes() for f in (d / "arrangements").iterdir()}
        arr = json.loads((d / "arrangements/v2.json").read_text(encoding="utf-8"))
        arr["meta"] = {"autore": "claude"}
        arr["tracks"][0]["parts"] = [{"hits": [[0, 0, 1.0]]}]
        st, body = c.json("POST", "/api/versione", {"p": "progetti/brano", "da": "v2", "arrangement": arr,
                                                    "modifiche": ["cassa: aggiunto un colpo"]})
        assert st == 200, body
        assert body["nome"] == "v3" and body["file"] == "arrangements/v3.json" and isinstance(body["avvisi"], list)
        for name, data in before.items():
            assert (d / "arrangements" / name).read_bytes() == data, name
        v3 = json.loads((d / "arrangements/v3.json").read_text(encoding="utf-8"))
        assert v3["meta"]["autore"] == "claude"                              # merged, not replaced
        assert v3["meta"]["studio"]["da"] == "v2" and v3["meta"]["studio"]["modifiche"] == ["cassa: aggiunto un colpo"]
        assert "_loaded" not in v3
        st, body = c.json("POST", "/api/versione", {"p": "progetti/brano", "da": "v3", "arrangement": arr, "modifiche": []})
        assert body["nome"] == "v4"
        log = [json.loads(x) for x in (root / ".studio/registro.jsonl").read_text(encoding="utf-8").splitlines()]
        assert [e["a"] for e in log if e["azione"] == "versione"] == ["v3", "v4"] and all(e.get("quando") for e in log)
        bad = dict(arr, tracks=[dict(arr["tracks"][0], parts=[{"from": 0, "to": 4, "pattern16": "x...z..........."}])],
                   colore="blu")
        st, body = c.json("POST", "/api/versione", {"p": "progetti/brano", "da": "v4", "arrangement": bad})
        assert st == 422 and body["errore"] and len(body["errori"]) >= 2, body
        assert not (d / "arrangements/v5.json").exists()
        st, val = c.json("POST", "/api/valida", {"p": "progetti/brano", "arrangement": bad})
        assert st == 200 and val["errori"]
        st, pr = c.json("GET", "/api/progetto?p=progetti/brano")
        assert [v["nome"] for v in pr["versioni"]] == ["v1", "v2", "v3", "v4", "alt"]
        assert [v["studio"] for v in pr["versioni"]] == [False, False, True, True, False]
    finally:
        srv.stop()


def test_render_pairing_in_project():
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano", versions=("v1", "v2"))
        r1 = d / "renders" / "v1"
        (r1 / "stems").mkdir(parents=True)
        (r1 / "mix.wav").write_bytes(b"RIFF")
        (r1 / "mix.mp3").write_bytes(b"ID3")
        (r1 / "report.json").write_text("{}")
        (r1 / "stems" / "drums.wav").write_bytes(b"x")
        (r1 / "stems" / "drums-slowed.wav").write_bytes(b"x")
        other = d / "renders" / "prova-finale"
        other.mkdir()
        (other / "mix.wav").write_bytes(b"RIFF")
        (other / "mix.roccia.json").write_text(json.dumps({"params": {"arrangement": "/somewhere/else/arrangements/v2.json"}}))
        st, pr = c.json("GET", "/api/progetto?p=progetti/brano")
        v1, v2 = pr["versioni"]
        assert v1["render"] == {"dir": "renders/v1", "mix": "renders/v1/mix.mp3", "stems": {"drums": "renders/v1/stems/drums.wav"},
                                "report": "renders/v1/report.json", "modificato": v1["render"]["modificato"]}
        assert v2["render"]["dir"] == "renders/prova-finale" and v2["render"]["mix"] == "renders/prova-finale/mix.wav"
        assert v2["render"]["report"] is None
        st, h, data = c.req("GET", "/api/file?p=progetti/brano/renders/v1/mix.mp3")
        assert st == 200 and h["content-type"] == "audio/mpeg" and data == b"ID3"
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- .studio files

def test_requests_create_and_cancel():
    srv, c, root, tmp = start()
    try:
        st, body = c.json("POST", "/api/richieste", {"progetto": "progetti/x", "versione": "v13", "testo": "cassa più dura",
                                                     "contesto": {"tracce": ["kick"], "battute": [16, 24], "passo": None}})
        assert st == 200 and body["stato"] == "aperta" and body["id"].startswith("r-")
        assert body["risposta"] is None and body["versione_risposta"] is None and body["creata"]
        rid = body["id"]
        doc = json.loads((root / ".studio/richieste.json").read_text(encoding="utf-8"))
        assert doc["schema"] == "roccia.studio.requests/1" and doc["richieste"][0]["id"] == rid
        doc["extra"] = "kept"                         # Claude may add fields: the server keeps them
        doc["richieste"][0]["nota_claude"] = "ok"
        (root / ".studio/richieste.json").write_text(json.dumps(doc), encoding="utf-8")
        st, body = c.json("PATCH", "/api/richieste", {"id": rid, "stato": "annullata"})
        assert st == 200 and body["stato"] == "annullata"
        doc = json.loads((root / ".studio/richieste.json").read_text(encoding="utf-8"))
        assert doc["extra"] == "kept" and doc["richieste"][0]["nota_claude"] == "ok"
        assert doc["richieste"][0]["stato"] == "annullata"
        st, _ = c.json("PATCH", "/api/richieste", {"id": rid, "stato": "fatta"})
        assert st == 400
        st, _ = c.json("PATCH", "/api/richieste", {"id": "r-nope", "stato": "annullata"})
        assert st == 404
        st, _ = c.json("POST", "/api/richieste", {"testo": "  "})
        assert st == 400
        st, body = c.json("GET", "/api/richieste")
        assert len(body["richieste"]) == 1
        assert not list((root / ".studio").glob("*.tmp"))
    finally:
        srv.stop()


def test_stato_studio_round_trip_and_registro():
    srv, c, root, tmp = start()
    try:
        st, body = c.json("GET", "/api/stato-studio")
        assert st == 200 and body["schema"] == "roccia.studio.state/1"
        s = {"schema": "roccia.studio.state/1", "aggiornato": "2026-12-20T15:30:12", "progetto": "progetti/tempesta",
             "versione": "v13", "vista": "tela",
             "selezione": {"tracce": ["kick"], "battute": [16, 24], "cella": {"traccia": "kick", "battuta": 17, "passo": 4}},
             "tenute": {"progetti/tempesta": "v12"}, "in_ascolto": {"modo": "render", "suona": False, "secondi": 41.2}}
        st, body = c.json("PUT", "/api/stato-studio", s)
        assert st == 200 and body == s
        st, body = c.json("GET", "/api/stato-studio")
        assert body == s
        st, body = c.json("POST", "/api/registro", {"azione": "tieni", "progetto": "progetti/tempesta", "versione": "v14"})
        assert st == 200 and body == {"ok": True}
        line = json.loads((root / ".studio/registro.jsonl").read_text(encoding="utf-8").splitlines()[-1])
        assert line["azione"] == "tieni" and line["quando"]
        st, _ = c.json("PUT", "/api/stato-studio", [1, 2])
        assert st == 400
        st, _, _ = c.req("PUT", "/api/stato-studio", b"{not json")
        assert st == 400
    finally:
        srv.stop()


def test_zero_cache_ttl_rescans_within_one_clock_tick():
    from unittest.mock import patch

    with tempfile.TemporaryDirectory() as tmp, patch.object(F.time, "monotonic", return_value=123.0):
        root = Path(tmp)
        cache = F.ProjectCache(ttl=0)
        assert cache.get(root) == []
        d = make_project(root, versions=())
        assert cache.get(root) == [d]


def test_cambiamenti_token_then_change():
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano")
        st, body = c.json("GET", "/api/cambiamenti")
        assert st == 200 and body["cambiati"] == [] and body["token"]
        t0 = body["token"]
        st, body = c.json("GET", f"/api/cambiamenti?dopo={t0}")
        assert body["cambiati"] == [] and body["token"] == t0                     # nothing changed: same token
        (d / "arrangements/v2.json").write_text("{}", encoding="utf-8")
        (d / "compose").mkdir(exist_ok=True)
        (d / "compose/x.py").write_text("# not watched", encoding="utf-8")
        st, body = c.json("GET", f"/api/cambiamenti?dopo={t0}")
        assert body["cambiati"] == ["progetti/brano/arrangements/v2.json"], body
        t1 = body["token"]
        c.json("POST", "/api/richieste", {"testo": "più basso"})
        (d / "renders/v2").mkdir(parents=True)
        (d / "renders/v2/mix.mp3").write_bytes(b"x")
        (d / "parts/voce.wav").write_bytes(b"x")
        (d / "parts/voce.roccia.json").write_text("{}")
        st, body = c.json("GET", f"/api/cambiamenti?dopo={t1}")
        assert body["cambiati"] == [".studio/richieste.json", "progetti/brano/parts/voce.wav",
                                    "progetti/brano/renders/v2/mix.mp3"], body
        t2 = body["token"]
        (d / "arrangements/v2.json").unlink()
        make_project(root, "nuovo", versions=())
        st, body = c.json("GET", f"/api/cambiamenti?dopo={t2}")
        assert body["cambiati"] == ["progetti/brano/arrangements/v2.json", "progetti/nuovo/project.json"], body
        st, body = c.json("GET", "/api/cambiamenti?dopo=unknown-token")
        assert body["cambiati"] == [] and body.get("reset") is True
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- static files

def test_interfaccia_overlay_and_base():
    srv, c, root, tmp = start()
    try:
        st, h, pkg = c.req("GET", "/", key=False)
        assert st == 200 and h["content-type"].startswith("text/html") and b"<canvas id=\"tela\"" in pkg
        st, h, _ = c.req("GET", "/js/store.js", key=False)
        assert st == 200 and h["content-type"].startswith("text/javascript")
        st, h, _ = c.req("GET", "/fonts/mono.woff2", key=False)
        assert st == 200 and h["content-type"] == "font/woff2"
        st, h, _ = c.req("GET", "/style.css", key=False)
        assert st == 200 and h["content-type"].startswith("text/css")
        st, body = c.json("GET", "/api/stato")
        assert body["interfaccia"]["personalizzata"] is False
        (root / "interfaccia").mkdir()
        (root / "interfaccia/index.html").write_text("<!doctype html><p>la mia pagina</p>", encoding="utf-8")
        st, h, data = c.req("GET", "/?k=abc", key=False)
        assert st == 200 and b"la mia pagina" in data
        st, h, _ = c.req("GET", "/js/store.js", key=False)                         # missing in the copy: package file
        assert st == 200
        st, h, data = c.req("GET", "/?base=1", key=False)
        assert data == pkg and "roccia_base=1" in h.get("set-cookie", "")
        st, h, data = c.req("GET", "/", key=False, headers={"Cookie": "roccia_base=1"})
        assert data == pkg
        st, h, data = c.req("GET", "/?base=0", key=False, headers={"Cookie": "roccia_base=1"})
        assert b"la mia pagina" in data and "Max-Age=0" in h.get("set-cookie", "")
        st, body = c.json("GET", "/api/stato")
        assert body["interfaccia"]["personalizzata"] is True
        st, body = c.json("POST", "/api/interfaccia/copia")
        assert st == 200 and body["copiati"] >= 3
        assert (root / "interfaccia/index.html").read_text(encoding="utf-8").startswith("<!doctype html><p>la mia")
        assert (root / "interfaccia/js/store.js").is_file()
        st, body = c.json("POST", "/api/interfaccia/copia")
        assert body["copiati"] == 0
        st, _, _ = c.req("GET", "/non-esiste.js", key=False)
        assert st == 404
    finally:
        srv.stop()


def test_file_range_requests():
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano")
        data = bytes(range(256)) * 40
        (d / "renders/v1").mkdir(parents=True)
        (d / "renders/v1/mix.mp3").write_bytes(data)
        p = "/api/file?p=progetti/brano/renders/v1/mix.mp3"
        st, h, got = c.req("GET", p, headers={"Range": "bytes=100-199"})
        assert st == 206 and got == data[100:200] and h["content-range"] == f"bytes 100-199/{len(data)}"
        assert h["accept-ranges"] == "bytes" and h["content-type"] == "audio/mpeg"
        st, h, got = c.req("GET", p, headers={"Range": "bytes=10000-"})
        assert st == 206 and got == data[10000:]
        st, h, got = c.req("GET", p, headers={"Range": "bytes=-16"})
        assert st == 206 and got == data[-16:]
        st, h, got = c.req("GET", p, headers={"Range": f"bytes={len(data)}-"})
        assert st == 416 and h["content-range"] == f"bytes */{len(data)}"
        st, h, got = c.req("GET", p)
        assert st == 200 and got == data
        st, h, got = c.req("HEAD", p)
        assert st == 200 and got == b"" and int(h["content-length"]) == len(data)
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- recording

def test_recording_upload_writes_manifest():
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano")
        from urllib.parse import urlencode
        wav = sine_wav(0.5, 44100)
        capture = {"version": "v1", "from": 2.125, "to": 3.125, "bpm": 120,
                   "start_s": 4.25, "frames": 22050, "sample_rate": 44100}
        query = urlencode({"p": "progetti/brano", "nome": "voce take", "capture": json.dumps(capture)})
        st, body = c.json("POST", "/api/registrazione?" + query, wav,
                          headers={"Content-Type": "audio/wav"})
        assert st == 200, body
        assert body["file"] == "parts/voce-take.wav" and abs(body["durata_s"] - 0.5) < 0.01, body
        man = json.loads((d / "parts/voce-take.roccia.json").read_text(encoding="utf-8"))
        assert man["generator"] == "studio-record"
        assert man["params"]["capture"] == capture
        invalid = urlencode({"p": "progetti/brano", "capture": json.dumps({**capture, "frames": 1})})
        assert c.json("POST", "/api/registrazione?" + invalid, wav)[0] == 400
        src = man["sources"][0]
        assert src["licence"] == "user-declared:own-recording" and src["music_use"] == "free"
        import soundfile as sf
        info = sf.info(str(d / "parts/voce-take.wav"))
        assert info.samplerate == 48000 and info.channels == 2
        st, body = c.json("POST", "/api/registrazione?p=progetti/brano&nome=voce%20take", wav)
        assert st == 200 and body["file"] == "parts/voce-take-2.wav"          # never overwrites
        st, body = c.json("POST", "/api/registrazione?p=progetti/brano&nome=x", b"not a wav at all")
        assert st == 400
        st, pr = c.json("GET", "/api/progetto?p=progetti/brano")
        assert pr["parti"] == ["parts/voce-take-2.wav", "parts/voce-take.wav"]
    finally:
        srv.stop()


def test_recording_is_written_outside_the_studio_lock(monkeypatch):
    from roccia_music.fx import _io
    srv, c, root, tmp = start()
    write, seen = _io.write_part, []
    try:
        d = make_project(root, "brano")

        def slow(x, path, *a, **k):          # another thread must be able to save while a long take is written
            free = threading.Thread(target=lambda: F._io_lock.acquire(timeout=1) and (seen.append(1), F._io_lock.release()))
            free.start()
            free.join()
            assert Path(path).exists() and F.unique_file(d / "parts", "take", ".wav").name == "take-2.wav"
            return write(x, path, *a, **k)

        def full(x, path, *a, **k):
            Path(path).write_bytes(b"half")
            raise OSError(28, "No space left on device")
        monkeypatch.setattr(_io, "write_part", slow)
        url = "/api/registrazione?p=progetti/brano&nome=take"
        assert c.json("POST", url, sine_wav(0.2, 44100))[0] == 200 and seen == [1]
        monkeypatch.setattr(_io, "write_part", full)
        assert c.json("POST", url, sine_wav(0.2, 44100))[0] == 500
        assert sorted(f.name for f in (d / "parts").iterdir()) == ["take.roccia.json", "take.wav"]
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- library (starter set)

def test_library_routes_no_absolute_paths():
    srv, c, root, tmp = start()
    try:
        st, body = c.json("GET", "/api/suoni?q=kick&limite=5")
        assert st == 200 and body["risultati"] and body["totale"] == len(body["risultati"])
        assert all("path" not in s for s in body["risultati"])
        st, m = c.json("GET", "/api/suoni/mappa?ruolo=kick&limite=50")
        assert st == 200 and m["punti"] and set(m["assi"]) == {"x", "y"}
        assert all(0 <= p["x"] <= 1 and 0 <= p["y"] <= 1 and "path" not in p for p in m["punti"])
        assert all(p["bands"] is None or len(p["bands"]) == 7 and all(math.isfinite(b) for b in p["bands"])
                   for p in m["punti"])
        ref = m["punti"][0]["ref"]
        st, s = c.json("GET", f"/api/suoni/simili?ref={ref}&limite=5")
        assert st == 200 and 0 < len(s["simili"]) <= 5 and all("distanza" in x for x in s["simili"])
        assert all(x["ref"] != ref for x in s["simili"])
        st, cats = c.json("GET", "/api/suoni/categorie")
        assert st == 200 and any(x["categoria"] == "drums" for x in cats["categorie"])
        st, h, data = c.req("GET", f"/api/suono?ref={ref}")
        assert st == 200 and h["content-type"].startswith("audio/") and len(data) > 100
        kick = F.STARTER_DRUMS[0][1]
        st, h, data = c.req("GET", f"/api/suono?ref={kick}", headers={"Range": "bytes=0-3"})
        assert st == 206 and len(data) == 4
        st, _ = c.json("GET", "/api/suono?ref=starter:drums/kick/does-not-exist")
        assert st == 404
        st, _ = c.json("GET", "/api/suoni/simili?ref=pack:nope/x")
        assert st == 404
        home = str(Path.home())
        from roccia_music.core.paths import packs_dir, starter_dir
        for body in (m, s, cats):
            no_abs_paths(body, home, starter_dir(), packs_dir(), root)
    finally:
        srv.stop()


# ---------------------------------------------------------------------------------------------- jobs through the API

def test_jobs_route_with_fake_job():
    srv, c, root, tmp = start()
    try:
        make_project(root, "brano")
        job = srv.studio.jobs.submit("render", "progetti/brano", lambda: {"versione": "v1"})
        srv.studio.jobs.wait(5)
        st, body = c.json("GET", "/api/lavori")
        assert st == 200 and body["lavori"][0]["id"] == job["id"] and body["lavori"][0]["stato"] == "fatto"
        assert body["lavori"][0]["risultato"] == {"versione": "v1"}
        st, body = c.json("POST", "/api/render", {"p": "progetti/brano", "versione": "v9"})
        assert st == 404
        st, body = c.json("POST", "/api/render", {"p": "progetti/brano", "versione": "../v1"})
        assert st == 400
        st, body = c.json("POST", "/api/scolpisci", {"p": "progetti/brano", "ref": "../../../x.wav", "effetto": "reverse",
                                                     "nome": "x"})
        assert st == 403
    finally:
        srv.stop()


def test_scolpisci_cut_and_chain_keeps_licence_trail():
    """A real but tiny fx job: 1 s sine, cut 0.25-0.75 s, reverse then saturate (a slice and a tanh)."""
    import numpy as np
    import soundfile as sf
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano")
        (d / "parts").mkdir(exist_ok=True)
        (d / "parts/voce.wav").write_bytes(sine_wav(1.0, 48000, 220.0))
        trail = [{"id": "studio-record:voce.wav", "licence": "user-declared:own-recording", "music_use": "free",
                  "credit": "", "redistributable": True}]
        (d / "parts/voce.roccia.json").write_text(json.dumps({"schema": "roccia.part/1", "generator": "studio-record",
                                                               "params": {}, "sources": trail}), encoding="utf-8")
        body = {"p": "progetti/brano", "ref": "parts/voce.wav", "nome": "voce rev",
                "taglio": {"inizio_s": 0.25, "fine_s": 0.75},
                "catena": [{"effetto": "reverse"}, {"effetto": "saturate", "parametri": {"drive": 1.5}}]}
        st, job = c.json("POST", "/api/scolpisci", body)
        assert st == 200 and job["tipo"] == "scolpisci" and job["stato"] in ("in coda", "in corso", "fatto"), job
        srv.studio.jobs.wait(30)
        done = srv.studio.jobs.get(job["id"])
        assert done["stato"] == "fatto", done
        assert done["risultato"] == {"file": "parts/voce-rev.wav", "durata_s": 0.5}, done["risultato"]
        y, sr = sf.read(str(d / "parts/voce-rev.wav"), always_2d=True)
        x, _ = sf.read(str(d / "parts/voce.wav"), always_2d=True)
        from roccia_music.core import dsp
        from roccia_music.studio import sculpt as SC
        want = dsp.saturate(SC.cut(np.vstack([x[:, 0], x[:, 0]]), {"inizio_s": 0.25, "fine_s": 0.75}, 48000)[:, ::-1], 1.5)
        assert sr == 48000 and y.shape == (24000, 2) and np.max(np.abs(y.T - want)) < 1e-3
        man = json.loads((d / "parts/voce-rev.roccia.json").read_text(encoding="utf-8"))
        assert man["generator"] == "studio-scolpisci" and man["sources"] == trail
        assert man["params"]["input"] == "parts/voce.wav" and man["params"]["taglio"] == {"inizio_s": 0.25, "fine_s": 0.75}
        assert [s["effetto"] for s in man["params"]["catena"]] == ["reverse", "saturate"]
        assert man["params"]["catena"][1]["parametri"] == {"drive": 1.5}
        st, job = c.json("POST", "/api/scolpisci", {"p": "progetti/brano", "ref": "parts/voce.wav", "nome": "voce rev",
                                                    "effetto": "reverse"})                 # old form still works
        srv.studio.jobs.wait(30)
        done = srv.studio.jobs.get(job["id"])
        assert done["risultato"] == {"file": "parts/voce-rev-2.wav", "durata_s": 1.0}, done   # never overwrites
        st, job = c.json("POST", "/api/scolpisci", {"p": "progetti/brano", "ref": "parts/voce.wav", "nome": "oltre",
                                                    "taglio": {"inizio_s": 5}, "effetto": "reverse"})
        srv.studio.jobs.wait(30)
        done = srv.studio.jobs.get(job["id"])
        assert done["stato"] == "errore" and "after the end" in done["errore"] and not (d / "parts/oltre.wav").exists()
        for bad in [{"effetto": "nope"}, {"taglio": {"inizio_s": 2, "fine_s": 1}, "effetto": "reverse"}, {},
                    {"catena": [{"effetto": "reverse", "parametri": "x"}]}]:
            st, _ = c.json("POST", "/api/scolpisci", {"p": "progetti/brano", "ref": "parts/voce.wav", **bad})
            assert st == 400, bad
    finally:
        srv.stop()


def test_onda_envelope_known_level_and_cache():
    """1 s stereo: 0.5 s of a 0.5-amplitude sine on the left only (RMS of both channels = 0.25 -> -12.04 dB -> byte
    204), then 0.5 s of silence (byte 0). 10 ms hops at 48 kHz = 480 samples = 10 periods of 1 kHz: exact."""
    import base64
    import io
    cache = tempfile.mkdtemp(prefix="roccia-onda-cache-")
    os.environ["ROCCIA_STUDIO_CACHE_DIR"] = cache
    srv, c, root, tmp = start()
    try:
        d = make_project(root, "brano")
        (d / "parts").mkdir(exist_ok=True)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(48000)
            frames = []
            for i in range(48000):
                left = int(round(0.5 * 32767 * math.sin(2 * math.pi * 1000 * i / 48000))) if i < 24000 else 0
                frames.append(struct.pack("<hh", left, 0))
            w.writeframes(b"".join(frames))
        (d / "parts/tono.wav").write_bytes(buf.getvalue())
        st, o = c.json("GET", "/api/onda?ref=parts/tono.wav&p=progetti/brano&hop_ms=10")
        assert st == 200, o
        assert o["sr"] == 48000 and o["durata_s"] == 1.0 and abs(o["hop_s"] - 0.01) < 1e-9
        db = base64.b64decode(o["db"])
        assert len(db) == 100
        assert all(abs(v - 204) <= 1 for v in db[:50]), list(db[:50])
        assert all(v == 0 for v in db[50:])
        assert len(list(Path(cache, "studio-onda").glob("*.json"))) == 1          # cached on disk
        st, o2 = c.json("GET", "/api/onda?ref=parts/tono.wav&p=progetti/brano")   # hop_ms defaults to 10: same key
        assert o2 == o and len(list(Path(cache, "studio-onda").glob("*.json"))) == 1
        st, o3 = c.json("GET", "/api/onda?ref=parts/tono.wav&p=progetti/brano&hop_ms=100")
        assert st == 200 and len(base64.b64decode(o3["db"])) == 10
        assert len(list(Path(cache, "studio-onda").glob("*.json"))) == 2
        (d / "parts/tono.wav").write_bytes(sine_wav(0.2, 48000))                  # changed file: new key, new answer
        st, o4 = c.json("GET", "/api/onda?ref=parts/tono.wav&p=progetti/brano")
        assert o4["durata_s"] == 0.2 and len(base64.b64decode(o4["db"])) == 20
        kick = F.STARTER_DRUMS[0][1]
        st, ok = c.json("GET", f"/api/onda?ref={kick}")                            # library refs work too
        assert st == 200 and ok["durata_s"] > 0 and max(base64.b64decode(ok["db"])) > 150
        (tmp / "fuori.wav").write_bytes(sine_wav(0.1))
        for bad in ["../../../fuori.wav", str(tmp / "fuori.wav"), "user:x/../../fuori.wav"]:
            st, _ = c.json("GET", f"/api/onda?ref={bad}&p=progetti/brano")
            assert st == 403, bad
        st, _ = c.json("GET", "/api/onda?ref=parts/tono.wav&p=progetti/brano&hop_ms=0")
        assert st == 400
        st, _ = c.json("GET", "/api/onda?ref=project.json&p=progetti/brano")
        assert st == 415
    finally:
        srv.stop()
        os.environ.pop("ROCCIA_STUDIO_CACHE_DIR", None)


# ---------------------------------------------------------------------------------------------- guide topic

def test_guide_studio_starts_and_reuses():
    from roccia_music.method.mcp_tools import guide_text
    from roccia_music.studio import config, guide
    tmp = Path(tempfile.mkdtemp(prefix="roccia-studio-guide-"))
    root = tmp / "Roccia MCP"
    F.create_layout(root)
    song = root / "progetti/x"
    (song / "renders/v1").mkdir(parents=True)
    (song / "project.json").write_text('{"title":"Test"}')
    F.write_new_version(song, {"title": "Originale"})
    F.write_new_version(song, {"title": "Variante", "meta": {"studio": {"da": "v1"}}})
    (song / "renders/v1/mix.wav").write_bytes(b"test")
    (song / "renders/v1/report.json").write_text("{}")
    F.add_request(root, "progetti/x", "v1", "più basso", {})
    F.write_state(root, {"progetto": "progetti/x", "versione": "v1", "vista": "tela"})
    old = {k: os.environ.get(k) for k in ("ROCCIA_STUDIO_DIR", "ROCCIA_STUDIO_PORT")}
    os.environ["ROCCIA_STUDIO_DIR"], os.environ["ROCCIA_STUDIO_PORT"] = str(root), "0"
    try:
        config.run_path().unlink(missing_ok=True)
        g = guide_text("studio")
        assert g["topic"] == "studio" and g["url"].startswith("http://127.0.0.1:") and "?k=" in g["url"]
        assert g["cartella"] == str(root) and len(g["richieste_aperte"]) == 1 and g["stato"]["versione"] == "v1"
        assert [(v["nome"], v["titolo"], v["da"], v["master"]) for v in g["versioni"]] == [
            ("v1", "Originale", None, "renders/v1/mix.wav"), ("v2", "Variante", "v1", None)]
        assert "project_new" in g["text"] and "richieste.json" in g["text"] and g["url"] in g["text"]
        assert "`<id>-2`" in g["text"] and "`<id>-fx-N`" in g["text"] and "studio-scolpisci" in g["text"]
        run = config.read_run()
        assert run["avviato_da"] == "mcp" and run["folder"] == str(root)
        st = S.probe(run["port"], run["key"])
        assert st and st["avviato_da"] == "mcp"
        assert guide_text("studio")["url"] == g["url"]                   # reused, not a second server
    finally:
        guide.stop_here()
        for k, v in old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def test_chat_reply_is_a_validated_new_version_and_only_answers_once():
    srv, c, root, tmp = start()
    try:
        d = make_project(root)
        p = "progetti/brano"
        original = (d / "arrangements/v1.json").read_bytes()
        req = F.add_request(root, p, "v1", "Crea un ritmo", {})
        data = {"p": p, "id": req["id"], "da": "v1", "ultima": "v1", "risposta": "Pronto"}
        arr = F.empty_arrangement("brano", 100)
        arr["tracks"][0]["parts"] = [{"from": 0, "to": 8, "pattern16": "x...x...x...x..."}]
        data["arrangement"] = arr
        url = "/api/proposta"
        assert c.json("POST", url, {**data, "arrangement": {}})[0] == 422
        assert c.json("POST", url, {**data, "ultima": "v9"})[0] == 409
        assert c.json("POST", url, {**data, "da": "v2"})[0] == 409
        assert F.open_requests(root)
        status, reply = c.json("POST", url, data)
        assert status == 200 and reply["nome"] == "v2"
        assert (d / "arrangements/v1.json").read_bytes() == original
        assert not F.list_versions(d)[-1]["studio"]
        assert F.read_requests(root)["richieste"][0]["versione_risposta"] == "v2"
        assert c.json("POST", url, data)[0] == 409
        assert c.json("PATCH", "/api/richieste", {"id": req["id"], "stato": "annullata"})[0] == 409
        assert len(F.list_versions(d)) == 2
    finally:
        srv.stop()


def test_render_does_not_expose_a_partial_mix():
    srv, c, root, tmp = start()
    try:
        d = make_project(root)
        mix = d / "renders/v1"
        mix.mkdir(parents=True, exist_ok=True)
        marker = mix / ".studio-render"
        marker.touch()
        (mix / "mix.mp3").write_bytes(b"partial")
        assert not F.list_versions(d)[0]["render"]
        assert not any(k.endswith("mix.mp3") for k in F.snapshot(root, [d]))
        marker.unlink()
        assert F.list_versions(d)[0]["render"]
        assert any(k.endswith("mix.mp3") for k in F.snapshot(root, [d]))
    finally:
        srv.stop()


def test_guide_studio_never_raises():
    from roccia_music.studio import config, guide
    from roccia_music.studio import server as srvmod
    orig = srvmod.start_in_thread

    def boom(*a, **k):
        raise OSError("port exploded")
    srvmod.start_in_thread = boom
    try:
        config.run_path().unlink(missing_ok=True)
        g = guide.guide_studio(port=0)
        assert g["topic"] == "studio" and g["url"] is None and "could not start" in g["text"]
    finally:
        srvmod.start_in_thread = orig


def test_timbre_validates_before_opening_a_plugin():
    srv, c, root, tmp = start(create=False)
    try:
        for preset, tone in (("bad", 0), ("dexed:test", 2), ("surge:test", "inf")):
            status, _ = c.json("POST", "/api/timbro", {"preset": preset, "seconds": .45, "tone": tone})
            assert status == 400
    finally:
        srv.stop()


def test_version_trash_restore_and_protected_versions():
    srv, c, root, tmp = start()
    try:
        p = make_project(root, versions=("v1", "v2", "v3"))
        (p / ".studio-final.json").write_text(json.dumps({"base": "v1", "final": "v2"}))
        source = p / "arrangements/v3.json"
        original = source.read_bytes()
        render = p / "renders/v3"
        render.mkdir(parents=True)
        (render / "mix.wav").write_bytes(b"audio")

        def move(name, restore=False, mtime=None):
            path = p / "arrangements" / (name + ".json")
            return c.json("POST", "/api/cestino", {"p": "progetti/brano", "nome": name, "ripristina": restore,
                                                   "modificato": mtime if restore or mtime is not None else path.stat().st_mtime})[0]

        assert move("../v1", True) == 400
        assert move("v3", mtime=0) == 409
        assert move("v1") == move("v2") == 409
        assert move("v3") == 200 and not source.exists()
        assert F.trashed_versions(p) == ["v3"] and F.next_version_name(p) == "v4"
        assert F.version_names(p) == ["v1", "v2"]
        source.write_text("changed")
        assert move("v3", True) == 409 and source.read_text() == "changed"
        source.unlink()
        assert move("v3", True) == 200 and source.read_bytes() == original
        assert (render / "mix.wav").read_bytes() == b"audio"
        assert not F.trashed_versions(p)
    finally:
        srv.stop()


if __name__ == "__main__":
    import traceback
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_") and callable(f)]
    failed = []
    t0 = time.time()
    for name, fn in tests:
        try:
            fn()
            print(f"ok    {name}")
        except Exception:
            failed.append(name)
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - len(failed)} passed, {len(failed)} failed ({time.time() - t0:.1f} s)")
    sys.exit(1 if failed else 0)


def test_recovery_copy_is_version_scoped_and_conflicts_do_not_overwrite():
    srv, c, root, tmp = start()
    try:
        project = make_project(root)
        file = project / "arrangements/v1.json"
        original = file.read_bytes()
        key = {"p": "progetti/brano", "versione": "v1"}
        url = "/api/bozza?p=progetti/brano&versione=v1"
        assert c.json("GET", url) == (200, {"bozza": None})
        draft = dict(schema="roccia.studio.draft/1", versione="v1", modificato=file.stat().st_mtime,
                     id="one", arrangement=json.loads(original))
        draft["arrangement"]["title"] = "Una modifica"
        change = dict(key, precedente=None, bozza=draft)
        assert c.json("PUT", "/api/bozza", change)[0] == 200
        assert c.json("GET", url) == (200, {"bozza": draft})
        assert c.json("PUT", "/api/bozza", dict(change, bozza=None))[0] == 409
        assert c.json("PUT", "/api/bozza", dict(change, versione="live"))[0] == 400
        assert c.json("GET", url.replace("=v1", "=../v1"))[0] == 400
        assert c.json("GET", url.replace("=v1", "=v2"))[0] == 404
        assert c.json("PUT", "/api/bozza", dict(change, precedente="one", bozza=None))[0] == 200
        assert c.json("GET", url) == (200, {"bozza": None})
        assert file.read_bytes() == original
        assert list(file.parent.glob("*.json")) == [file]
    finally:
        srv.stop()
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)
