"""Keep the MCP channel clean. stdout (file descriptor 1) carries the MCP JSON-RPC stream when the server runs over
stdio: a single stray byte written there (by Python code or by native plugin code, e.g. Dexed's sysex logging)
breaks the client. Two layers of protection:

  * the MCP SDK (`mcp` >= 2.3) points fd 1 at stderr while `stdio_server()` runs and serves the wire from a private
    duplicate, so anything a tool writes to fd 1 lands on stderr;
  * `quiet_stdout()` does the same locally around every plugin load / plugin process, so the guarantee also holds
    when the package is used as a library, by a test client, or by an older SDK.
"""
from __future__ import annotations

import contextlib
import io
import os
import sys
import threading

_REDIRECT = threading.RLock()


@contextlib.contextmanager
def quiet_stdout():
    """Send everything written to file descriptor 1 (also by native code) to stderr inside the block.
    Re-entrant and thread-safe (one process-wide lock: plugin calls are serialised while redirected)."""
    with _REDIRECT:
        try:
            sys.stdout.flush()
            saved = os.dup(1)
        except (OSError, ValueError, AttributeError):
            with contextlib.redirect_stdout(io.StringIO()):
                yield
            return
        try:
            os.dup2(2, 1)
            with contextlib.redirect_stdout(sys.stderr):
                yield
        finally:
            with contextlib.suppress(OSError, ValueError):
                sys.stderr.flush()
            os.dup2(saved, 1)
            os.close(saved)
