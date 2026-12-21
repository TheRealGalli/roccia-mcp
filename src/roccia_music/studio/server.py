"""The local HTTP server of Roccia Studio (contract §2, §5): stdlib ThreadingHTTPServer bound to 127.0.0.1.

- /api/*: needs header X-Roccia-Key (random per run) and a Host of 127.0.0.1:<port> or localhost:<port>.
- everything else: static files, <folder>/interfaccia/<path> first, then the package's web/<path>. `?base=1` on any
  page (remembered by a session cookie, `?base=0` forgets it) always serves the package files. Host check applies.
- Range requests on files (audio seeking), HEAD, keep-alive (HTTP/1.1).

Never prints to stdout (inside the MCP process stdout is the protocol channel): logging goes to the
"roccia_music.studio" logger; the CLI entry writes its few lines to stderr.
"""
from __future__ import annotations

import atexit
import errno
import hmac
import json
import logging
import os
import re
import secrets
import signal
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from . import config
from . import folder as F
from .api import WEB_DIR, ApiError, FileReply, Studio, content_type

log = logging.getLogger("roccia_music.studio")

KEY_HEADER = "X-Roccia-Key"
BASE_COOKIE = "roccia_base"
CHUNK = 256 * 1024


class StudioHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    # POSIX SO_REUSEADDR only skips TIME_WAIT: a port another server listens on still fails (EADDRINUSE), so we move
    # to the next one. On Windows it would let two servers share a port: off there.
    allow_reuse_address = not sys.platform.startswith("win")

    def __init__(self, addr, handler, studio: Studio, key: str):
        super().__init__(addr, handler)
        self.studio = studio
        self.key = key
        self.port = self.server_address[1]
        self.allowed_hosts = {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}
        self.thread: threading.Thread | None = None
        self.run_info: dict | None = None

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/?k={self.key}"

    def stop(self) -> None:
        try:
            self.shutdown()
        finally:
            self.server_close()
            config.clear_run(os.getpid(), self.port)


class Handler(BaseHTTPRequestHandler):
    server: StudioHTTPServer
    server_version = "RocciaStudio/1"
    protocol_version = "HTTP/1.1"
    timeout = 60                      # idle keep-alive connections close by themselves

    def log_message(self, fmt, *args):   # never to stdout
        log.debug("%s %s", self.address_string(), fmt % args)

    # ------------------------------------------------------------------------------------------ verbs
    def do_GET(self):
        self._handle("GET")

    def do_HEAD(self):
        self._handle("HEAD")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")

    def do_OPTIONS(self):
        self._handle("OPTIONS")

    # ------------------------------------------------------------------------------------------ dispatch
    def _handle(self, method: str) -> None:
        try:
            url = urlsplit(self.path)
            query = {k: v[-1] for k, v in parse_qs(url.query, keep_blank_values=True).items()}
            if self.headers.get("Host", "").lower() not in self.server.allowed_hosts:
                self._drain()
                return self._json(403, {"errore": "Host non permesso: apri lo studio da 127.0.0.1"})
            if url.path.startswith("/api/") or url.path == "/api":
                return self._api(method, url.path, query)
            if method not in ("GET", "HEAD"):
                self._drain()
                return self._json(405, {"errore": "Metodo non permesso"})
            return self._static(url.path, query, head=method == "HEAD")
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception as e:   # never let one request take the server down
            log.exception("studio: request failed")
            try:
                self._json(500, {"errore": "Errore interno dello studio", "dettagli": self.server.studio.scrub(e)})
            except Exception:
                self.close_connection = True

    def _drain(self) -> None:
        n = self._length()
        if n is None:
            return
        if n > 1024 * 1024:
            self.close_connection = True
            return
        if n:
            self.rfile.read(n)

    def _length(self) -> int | None:
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        return max(0, n)

    def _api(self, method: str, path: str, query: dict) -> None:
        studio = self.server.studio
        got = self.headers.get(KEY_HEADER) or ""
        if not hmac.compare_digest(got.encode(), self.server.key.encode()):
            self._drain()
            return self._json(403, {"errore": "Chiave mancante o sbagliata: riapri lo studio dal suo link"})
        body = b""
        if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():
            self.close_connection = True
            return self._json(411, {"errore": "Serve Content-Length (corpo a pezzi non supportato)"})
        if method in ("POST", "PUT", "PATCH"):
            n = self._length()
            if n is None:
                self.close_connection = True
                return self._json(400, {"errore": "Content-Length non valido"})
            if n > studio.body_limit(method, path):
                self.close_connection = True
                return self._json(413, {"errore": "Richiesta troppo grande"})
            body = self.rfile.read(n) if n else b""
        else:
            self._drain()
        try:
            res = studio.dispatch(method, path, query, body)
        except ApiError as e:
            return self._json(e.status, e.payload())
        if isinstance(res, FileReply):
            return self._file(res.path, res.ctype, head=method == "HEAD")
        status, payload = res
        self._json(status, payload, head=method == "HEAD")

    # ------------------------------------------------------------------------------------------ static
    def _use_base(self, query: dict) -> tuple[bool, str | None]:
        """(serve the package files, Set-Cookie value or None)."""
        b = query.get("base")
        if b == "1":
            return True, f"{BASE_COOKIE}=1; Path=/; SameSite=Strict"
        if b == "0":
            return False, f"{BASE_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict"
        cookies = self.headers.get("Cookie") or ""
        return bool(re.search(rf"(?:^|;\s*){BASE_COOKIE}=1(?:;|$)", cookies)), None

    def _static(self, raw_path: str, query: dict, head: bool) -> None:
        rel = unquote(raw_path).lstrip("/") or "index.html"
        if rel.endswith("/"):
            rel += "index.html"
        try:
            F.safe_path(WEB_DIR, rel)
        except F.PathError:
            return self._json(403, {"errore": "Percorso non permesso"})
        base, cookie = self._use_base(query)
        candidates = []
        root = self.server.studio.root
        if not base:
            candidates.append(F.safe_path(root / "interfaccia", rel))
        candidates.append(F.safe_path(WEB_DIR, rel))
        for c in candidates:
            if c.is_file():
                extra = {"Set-Cookie": cookie} if cookie else {}
                return self._file(str(c), content_type(c.name), head=head, extra=extra)
        self._json(404, {"errore": "Pagina non trovata"}, head=head)

    # ------------------------------------------------------------------------------------------ replies
    def _common_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-cache")

    def _json(self, status: int, payload, head: bool = False) -> None:
        data = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._common_headers()
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def _file(self, path: str, ctype: str, head: bool = False, extra: dict | None = None) -> None:
        try:
            f = open(path, "rb")
        except OSError:
            return self._json(404, {"errore": "File non trovato"}, head=head)
        with f:
            size = os.fstat(f.fileno()).st_size
            start, end, status = 0, size - 1, 200
            rng = self.headers.get("Range")
            if rng:
                parsed = parse_range(rng, size)
                if parsed == "unsatisfiable":
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self._common_headers()
                    self.end_headers()
                    return
                if parsed is not None:
                    start, end = parsed
                    status = 206
            length = max(0, end - start + 1)
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Last-Modified", self.date_time_string(int(os.fstat(f.fileno()).st_mtime)))
            if status == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self._common_headers()
            self.end_headers()
            if head or length == 0:
                return
            f.seek(start)
            left = length
            while left > 0:
                chunk = f.read(min(CHUNK, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)


def parse_range(header: str, size: int):
    """'bytes=a-b' | 'bytes=a-' | 'bytes=-n' -> (start, end) inclusive; None = ignore (serve everything);
    'unsatisfiable' -> 416. Several ranges are not supported: the whole file is served."""
    m = re.fullmatch(r"\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*", header)
    if not m or (not m.group(1) and not m.group(2)):
        return None
    a, b = m.group(1), m.group(2)
    if not a:                                  # suffix: the last n bytes
        n = int(b)
        if n == 0 or size == 0:
            return "unsatisfiable"
        return max(0, size - n), size - 1
    start = int(a)
    end = int(b) if b else size - 1
    if start >= size or (b and end < start):
        return "unsatisfiable"
    return start, min(end, size - 1)


# ---------------------------------------------------------------------------------------------- start and find

def make_server(folder: str | os.PathLike | None = None, port: int = config.DEFAULT_PORT, avviato_da: str = "cli",
                tries: int = 30) -> StudioHTTPServer:
    """Bind 127.0.0.1:<port>, moving to the next port while busy (port 0 = any free port). Writes studio-run.json."""
    if folder is not None:
        root, configured = Path(os.path.abspath(os.path.expanduser(str(folder)))), True
    else:
        root, configured = config.folder()
    studio = Studio(root, configured, avviato_da=avviato_da)
    key = secrets.token_urlsafe(24)
    last: OSError | None = None
    for i in range(1 if port == 0 else tries):
        try:
            srv = StudioHTTPServer(("127.0.0.1", port + i if port else 0), Handler, studio, key)
            break
        except OSError as e:
            if e.errno not in (errno.EADDRINUSE, errno.EACCES, getattr(errno, "WSAEADDRINUSE", -1)):
                raise
            last = e
    else:
        raise OSError(f"no free port from {port} to {port + tries - 1}: {last}")
    info = {"port": srv.port, "key": key, "pid": os.getpid(), "folder": str(studio.root),
            "started": time.strftime("%Y-%m-%dT%H:%M:%S"), "avviato_da": avviato_da}
    srv.run_info = info

    def folder_changed(new_root: Path) -> None:
        info["folder"] = str(new_root)
        config.write_run(info)
    studio.on_folder_change = folder_changed
    try:
        config.write_run(info)
    except OSError as e:
        log.warning("studio: could not write the run file: %s", e)
    atexit.register(config.clear_run, os.getpid(), srv.port)
    return srv


def start_in_thread(folder=None, port: int = config.DEFAULT_PORT, avviato_da: str = "mcp") -> StudioHTTPServer:
    srv = make_server(folder, port, avviato_da)
    t = threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.5}, name="roccia-studio-http",
                         daemon=True)
    t.start()
    srv.thread = t
    return srv


def probe(port: int, key: str, timeout: float = 1.0) -> dict | None:
    """GET /api/stato on a running studio; None if nobody answers with that key."""
    req = urllib.request.Request(f"http://127.0.0.1:{int(port)}/api/stato", headers={KEY_HEADER: key})
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=timeout) as r:
            if r.status == 200:
                return json.loads(r.read().decode("utf-8"))
    except Exception:
        return None
    return None


def find_running(timeout: float = 1.0) -> dict | None:
    """The run file of a live studio server (pid alive and /api/stato answers with its key), else None."""
    r = config.read_run()
    if not r or not config.pid_alive(r.get("pid")):
        return None
    st = probe(r["port"], r["key"], timeout)
    if st is None:
        return None
    r = dict(r)
    r["url"] = f"http://127.0.0.1:{r['port']}/?k={r['key']}"
    if isinstance(st.get("cartella"), dict) and st["cartella"].get("path"):
        r["folder"] = st["cartella"]["path"]
    return r


# ---------------------------------------------------------------------------------------------- command line

def cli_main(folder: str | None = None, port: int = config.DEFAULT_PORT, open_browser: bool = True) -> int:
    """`roccia-mcp studio`: foreground server. A second start finds the running one and just opens it."""
    def say(msg: str) -> None:
        print(msg, file=sys.stderr, flush=True)

    running = find_running()
    if running:
        if folder and os.path.abspath(os.path.expanduser(folder)) != running.get("folder"):
            say(f"Roccia Studio is already running (pid {running['pid']}) on another folder: {running.get('folder')}. "
                "Stop it (Ctrl-C in its terminal) to open a different folder.")
        say(f"Roccia Studio is already running: {running['url']}")
        if open_browser:
            _open(running["url"])
        return 0
    try:
        srv = make_server(folder, port, avviato_da="cli")
    except OSError as e:
        say(f"Roccia Studio could not start: {e}")
        return 1
    if port and srv.port != port:
        say(f"port {port} is busy: using {srv.port}")
    say(f"Roccia Studio: {srv.url}")
    say(f"folder: {srv.studio.root}" + ("" if srv.studio.root.is_dir() else " (not created yet: the page creates it)"))
    say("Ctrl-C to stop.")
    if open_browser:
        threading.Timer(0.3, _open, args=(srv.url,)).start()

    def on_term(signum, frame):          # `kill` cleans up like Ctrl-C (the run file goes away)
        raise KeyboardInterrupt
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, on_term)
    try:
        srv.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        config.clear_run(os.getpid(), srv.port)
    return 0


def _open(url: str) -> None:
    try:
        import webbrowser
        webbrowser.open(url)
    except Exception as e:
        log.warning("studio: could not open the browser: %s", e)
