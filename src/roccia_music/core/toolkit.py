"""Helpers for MCP tool wrappers (used by every <package>/mcp_tools.py).

    from ..core.toolkit import tool_result, todo

    def register(server):
        @server.tool()
        def measure_mix(path: str, bpm: float) -> dict:
            "docstring = tool description shown to the AI"
            return tool_result(report.measure_mix, path, bpm=bpm)
"""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .errors import NotImplementedYet, RocciaError


def todo(package: str, what: str = "") -> NotImplementedYet:
    """Raise this from skeleton stubs: `raise todo("A", "engine.render")`."""
    return NotImplementedYet(f"{what or 'this function'} is not implemented yet (work package {package})",
                             hint="the skeleton defines the contract; see docs/BUILD-PLAN.md")


def tool_failure(error: Exception) -> dict:
    """Only domain errors have a message explicitly intended for the caller.
    Unexpected exceptions may contain a full command, local path or source text.
    """
    if isinstance(error, RocciaError):
        return error.to_dict()
    if isinstance(error, FileNotFoundError):
        message, hint = "File or folder not found", "Check the selected input and output folders."
    elif isinstance(error, FileExistsError):
        message, hint = "Output already exists", "Choose a new output name to preserve the original."
    elif isinstance(error, PermissionError):
        message, hint = "File access denied", "Check access to the selected file and destination."
    elif isinstance(error, TimeoutError):
        message, hint = "Operation timed out", "Check jobs_list and the current output before retrying."
    elif isinstance(error, OSError):
        message, hint = "I/O operation failed", "Check the file format, folder access and free space."
    elif isinstance(error, MemoryError):
        message, hint = "Insufficient memory", "Try a shorter range or fewer layers."
    elif isinstance(error, NotImplementedError):
        message, hint = "Operation unavailable", "Check the supported operations in the tool guide."
    elif isinstance(error, (ValueError, TypeError, LookupError, ArithmeticError)):
        message, hint = "Invalid input or calculation", "Check names, types, units and ranges against the tool guide."
    else:
        message, hint = "Unexpected tool failure", "Check the tool guide and any existing output before retrying."
    return {"ok": False, "error": message, "hint": hint, "type": type(error).__name__}


def tool_result(fn: Callable[..., Any], *args, **kwargs) -> dict:
    """Call fn and normalise the outcome to a JSON dict: {"ok": True, ...result} or {"ok": False, "error", "hint"}.
    A dict result is merged; any other result is returned under "result"."""
    try:
        r = fn(*args, **kwargs)
    except Exception as error:
        return tool_failure(error)
    if isinstance(r, dict):
        return {"ok": True, **r}
    return {"ok": True, "result": r}
