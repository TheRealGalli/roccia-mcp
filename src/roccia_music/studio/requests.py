"""The requests written in Studio, read and answered by the assistant. The file is shared with the browser and loops.py:
every change goes through folder.update_request, under one lock across processes."""
from __future__ import annotations

import re

from ..core.errors import RocciaError
from . import config
from . import folder as F


def studio_requests(action: str = "list", id: str = "", answer: str = "", version: str = "") -> dict:
    root = config.folder()[0]
    if action == "list":
        return {"open": F.open_requests(root)}
    if action != "done":
        raise RocciaError(f"Unknown action {action!r}", hint="Use list or done")
    row = next((r for r in F.read_requests(root)["richieste"] if isinstance(r, dict) and r.get("id") == id), None)
    if row is None:
        raise RocciaError(f"No request {id!r}", hint="Read the ids with action='list'")
    text = answer.strip()
    if not text or len(text) > 500:
        raise RocciaError("answer is one sentence for the user, up to 500 characters")
    if version:
        _check_version(root, row, version)
    done = F.update_request(root, id, "fatta", risposta=text, versione_risposta=version or None)
    if done is None:
        raise RocciaError(f"Request {id!r} is no longer available", hint="Refresh with action='list'")
    return {"done": done, "open": len(F.open_requests(root))}


def _check_version(root, row: dict, version: str) -> None:
    try:
        project = F.project_dir(root, row.get("progetto"))
    except (ValueError, OSError):
        raise RocciaError(f"The project of this request is missing: {row.get('progetto')}") from None
    if not re.fullmatch(r"v[1-9]\d*", version) or version not in F.version_names(project):
        raise RocciaError(f"{version} is not saved in {row.get('progetto')}", hint="Commit it first with studio_live action='commit'")
    old = re.fullmatch(r"v(\d+)", row.get("versione") or "")
    if old and int(version[1:]) <= int(old[1]):
        raise RocciaError(f"The request is about {old[0]}. Save the change as a newer version", hint="studio_live(base='" + old[0] + "')")
