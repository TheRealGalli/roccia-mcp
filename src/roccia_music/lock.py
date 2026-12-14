"""Heavy-job lock: only one RAM-hungry job (render, CLAP, Demucs, big conversion) at a time on this machine.

Cross-platform (fcntl on POSIX, msvcrt on Windows). Every heavy tool wraps its work in `with heavy_job("render"):`.
Several AI agents / processes share the same lock file (core.paths.lock_path()).
Set ROCCIA_MUSIC_NO_LOCK=1 to disable (CI, big machines).
"""
from __future__ import annotations

import contextlib
import os
import sys
import time

from .core.paths import lock_path


@contextlib.contextmanager
def heavy_job(label: str = "job", timeout_s: float | None = None, poll_s: float = 0.5):
    """Block until the machine-wide heavy lock is free, hold it for the duration of the `with` block.
    Raises TimeoutError if `timeout_s` passes. Writes `label` + pid into the lock file for diagnostics."""
    if os.environ.get("ROCCIA_MUSIC_NO_LOCK"):
        yield
        return
    path = lock_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    f = open(path, "a+")
    t0 = time.monotonic()
    try:
        while True:
            try:
                _lock(f)
                break
            except OSError:
                if timeout_s is not None and time.monotonic() - t0 > timeout_s:
                    raise TimeoutError(f"heavy lock busy for {timeout_s}s ({holder()})") from None
                time.sleep(poll_s)
        f.seek(0); f.truncate(); f.write(f"{label} pid={os.getpid()} since={time.time():.0f}\n"); f.flush()
        yield
    finally:
        with contextlib.suppress(OSError):
            _unlock(f)
        f.close()


def holder() -> str:
    """Who holds (or last held) the lock, for messages."""
    try:
        return lock_path().read_text().strip() or "unknown"
    except OSError:
        return "nobody"


if sys.platform.startswith("win"):
    import msvcrt

    def _lock(f):
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)

    def _unlock(f):
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
else:
    import fcntl

    def _lock(f):
        fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    def _unlock(f):
        fcntl.flock(f.fileno(), fcntl.LOCK_UN)
