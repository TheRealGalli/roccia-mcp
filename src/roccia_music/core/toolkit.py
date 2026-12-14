"""Helpers for MCP tool wrappers (used by every <package>/mcp_tools.py).

    from ..core.toolkit import tool_result, todo

    def register(server):
        @server.tool()
        def measure_mix(path: str, bpm: float) -> dict:
            "docstring = tool description shown to the AI"
            return tool_result(report.measure_mix, path, bpm=bpm)
"""
from __future__ import annotations

import traceback
from collections.abc import Callable
from typing import Any

from .errors import NotImplementedYet, RocciaError


def todo(package: str, what: str = "") -> NotImplementedYet:
    """Raise this from skeleton stubs: `raise todo("A", "engine.render")`."""
    return NotImplementedYet(f"{what or 'this function'} is not implemented yet (work package {package})",
                             hint="the skeleton defines the contract; see docs/BUILD-PLAN.md")


def tool_result(fn: Callable[..., Any], *args, **kwargs) -> dict:
    """Call fn and normalise the outcome to a JSON dict: {"ok": True, ...result} or {"ok": False, "error", "hint"}.
    A dict result is merged; any other result is returned under "result"."""
    try:
        r = fn(*args, **kwargs)
    except RocciaError as e:
        return e.to_dict()
    except NotImplementedError as e:
        return {"ok": False, "error": f"not implemented: {e}", "hint": "skeleton stub", "type": "NotImplementedError"}
    except Exception as e:  # never crash the server; give the AI enough to fix its call
        return {"ok": False, "error": f"{type(e).__name__}: {e}", "hint": "check the arguments against the tool description",
                "trace": traceback.format_exc(limit=3)}
    if isinstance(r, dict):
        return {"ok": True, **r}
    return {"ok": True, "result": r}
