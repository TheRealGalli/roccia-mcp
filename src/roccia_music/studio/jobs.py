"""Background jobs of the studio (render, scolpisci): a FIFO queue with ONE worker thread, so one job runs at a time
in this process. Across processes the heavy work is serialised by roccia_music.lock.heavy_job: engine.render.render
and fx.api.fx_apply take that lock themselves, so their jobs are submitted with heavy=False (taking it twice in one
process would deadlock: flock locks belong to the open file). A job function that does not take the lock itself is
submitted with heavy=True and runs inside heavy_job(label)."""
from __future__ import annotations

import datetime as _dt
import errno
import logging
import queue
import secrets
import threading
from collections.abc import Callable
from typing import Any

log = logging.getLogger("roccia_music.studio")

STATES = ("in coda", "in corso", "fatto", "errore")


def _now() -> str:
    return _dt.datetime.now().isoformat(timespec="seconds")


class ProjectBusy(Exception):
    """The project already has a queued or running job."""


class JobQueue:
    def __init__(self, on_done: Callable[[dict], None] | None = None, keep: int = 40,
                 scrub: Callable[[str], str] | None = None):
        self.on_done = on_done
        self.keep = keep
        self.scrub = scrub or (lambda s: s)
        self._q: queue.Queue = queue.Queue()
        self._jobs: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._worker: threading.Thread | None = None

    def submit(self, tipo: str, p: str | None, fn: Callable[[], Any], *, heavy: bool = False,
               label: str | None = None, require_idle: bool = False) -> dict:
        job = {"id": f"j-{secrets.token_hex(4)}", "tipo": tipo, "p": p, "stato": "in coda", "creato": _now(),
               "inizio": None, "fine": None, "risultato": None, "errore": None}
        with self._lock:
            if require_idle and any(other["p"] == p and other["stato"] in ("in coda", "in corso")
                                    for other in self._jobs.values()):
                raise ProjectBusy
            self._jobs[job["id"]] = job
            done = [j for j in self._jobs.values() if j["stato"] in ("fatto", "errore")]
            for old in done[:max(0, len(self._jobs) - self.keep)]:
                self._jobs.pop(old["id"], None)
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(target=self._run, name="roccia-studio-jobs", daemon=True)
                self._worker.start()
            self._q.put((job, fn, heavy, label or tipo))
            return dict(job)

    def _run(self) -> None:
        while True:
            job, fn, heavy, label = self._q.get()
            with self._lock:
                job["stato"], job["inizio"] = "in corso", _now()
            res, error = None, None
            try:
                if heavy:
                    from ..lock import heavy_job
                    with heavy_job(f"studio:{label}"):
                        res = fn()
                else:
                    res = fn()
            except Exception as e:   # a failed job must never stop the worker
                full = getattr(e, "errno", None) == errno.ENOSPC
                msg = "Spazio su disco esaurito. Libera spazio e riprova." if full else str(e)
                hint = getattr(e, "hint", None)
                error = self.scrub(f"{msg} ({hint})" if hint else msg or type(e).__name__)
                log.warning("studio job %s (%s) failed: %s", job["id"], job["tipo"], e)
            with self._lock:
                job.update(risultato=res, errore=error, stato="errore" if error is not None else "fatto", fine=_now())
            if self.on_done:
                try:
                    self.on_done(job)
                except Exception as e:
                    log.warning("studio job callback failed: %s", e)
            self._q.task_done()

    def list(self) -> list[dict]:
        with self._lock:
            return [dict(j) for j in reversed(list(self._jobs.values()))]

    def get(self, jid: str) -> dict | None:
        with self._lock:
            j = self._jobs.get(jid)
            return dict(j) if j else None

    def wait(self, timeout: float | None = None) -> None:
        """Block until the queue is empty (tests)."""
        done = threading.Event()

        def waiter():
            self._q.join()
            done.set()
        threading.Thread(target=waiter, daemon=True).start()
        done.wait(timeout)
