"""Roccia Studio: the browser interface of Roccia MCP (docs/studio-contract.md, docs/studio.md).

A local HTTP server (127.0.0.1 only, a random key per run) serves the page in web/ and a small JSON API over the
studio folder: projects, versions, renders, the `.studio/` files shared with the AI, the sound library, background
renders and effects. Start it with `roccia-mcp studio` or from the MCP with guide(topic="studio").

Modules: config (where things live), folder (layout, projects, versions, .studio files), library (sounds), jobs
(the job queue), api (the routes), server (HTTP, static files, CLI), guide (the MCP topic).
"""
from __future__ import annotations

__all__ = ["cli_main", "guide_studio", "start_in_thread"]


def __getattr__(name):     # lazy: importing the package must stay cheap (the MCP imports guide at call time)
    if name in ("cli_main", "start_in_thread"):
        from . import server
        return getattr(server, name)
    if name == "guide_studio":
        from .guide import guide_studio
        return guide_studio
    raise AttributeError(name)
