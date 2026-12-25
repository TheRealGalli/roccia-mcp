"""Project folders. A project is where the AI keeps everything for one track:

<parent>/<slug>/
  project.json          {"schema": "roccia.project/1", "title", "bpm", "key", "genre", "created", "language"}
  arrangements/         arrangement JSONs, versioned: v1.json, v2.json ...
  parts/                rendered parts (instrument/synth/fx/drum renders) + their .roccia.json manifests
  compose/              the composer scripts the AI writes (Python that emits arrangements)
  renders/<version>/    engine outputs (mix, stems, report)
  references/           reference audio for ANALYSIS ONLY (never used in the music; never exported)
  export/               final deliverables (mix, slowed, stems, MIDI, CREDITS.txt)
  NOTES.md              form bar by bar, main sound, measurements, what to listen for (in the user's language)
"""
from __future__ import annotations

import datetime as _dt
import errno
import json
import os
import re
import tempfile
import unicodedata
from pathlib import Path

from ..core.errors import RocciaError

SCHEMA = "roccia.project/1"
FOLDERS = ("arrangements", "parts", "compose", "renders", "references", "export")

NOTES_TEMPLATE = """# {title}

Language for notes: {language}. Genre: {genre}. BPM: {bpm}. Key: {key}.

## Idea
(what the user asked for, the theme, the main sound)

## Form (bar by bar)
| bars | section | what happens |
|---|---|---|

## Sounds (casting)
(chosen sounds with refs and why; main sound presented, not spammed)

## Measurements
(LUFS, true peak, drop bands, bounce, intro growth: from render reports)

## What to listen for
(questions for the user at the final listen)
"""


def slugify(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    s = re.sub(r"[^A-Za-z0-9]+", "-", s).strip("-").lower()
    return s or "project"


def _paths(d: str) -> dict:
    p = {k: os.path.join(d, k) for k in FOLDERS}
    p["project_json"] = os.path.join(d, "project.json")
    p["notes"] = os.path.join(d, "NOTES.md")
    return p


def publish_file(source: Path, path: Path) -> None:
    """Exclusive publication. On volumes without hard links, reserve with x and replace with staged bytes."""
    try:
        os.link(source, path)
    except OSError as error:
        if error.errno not in (errno.ENOTSUP, errno.ENOSYS, errno.EPERM, errno.EOPNOTSUPP):
            raise
        with path.open("xb"):
            pass
        try:
            os.replace(source, path)
        except BaseException:
            path.unlink(missing_ok=True)
            raise


def publish_json(path: Path, data: dict) -> None:
    """Atomically expose complete JSON without replacing an existing project or version."""
    fd, temp = tempfile.mkstemp(prefix=".publish-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False, allow_nan=False)
            f.write("\n")
        publish_file(Path(temp), path)
    finally:
        Path(temp).unlink(missing_ok=True)


def new_project(name: str, parent_dir: str, bpm: float | None = None, key: str | None = None,
                genre: str | None = None, language: str | None = None) -> dict:
    """Create the layout above (idempotent: existing project -> returned unchanged). Returns {"project_dir", "paths": {...}}."""
    if not name or not str(name).strip():
        raise RocciaError("project name is empty", hint="give the piece a working title")
    d = os.path.join(os.path.abspath(os.path.expanduser(parent_dir)), slugify(name))
    paths = _paths(d)
    if os.path.exists(paths["project_json"]):
        info = open_project(d)
        return {"project_dir": d, "paths": paths, "created": False, "project": info["project"]}
    for k in FOLDERS:
        os.makedirs(paths[k], exist_ok=True)
    meta = {"schema": SCHEMA, "title": name, "bpm": bpm, "key": key, "genre": genre,
            "created": _dt.datetime.now().isoformat(timespec="seconds"), "language": language or "en"}
    try:
        publish_json(Path(paths["project_json"]), meta)
    except FileExistsError:  # Another client started the same project.
        return {"project_dir": d, "paths": paths, "created": False, "project": open_project(d)["project"]}
    if not os.path.exists(paths["notes"]):
        with open(paths["notes"], "x", encoding="utf-8") as f:
            f.write(NOTES_TEMPLATE.format(title=name, language=meta["language"], genre=genre or "?", bpm=bpm or "?", key=key or "?"))
    return {"project_dir": d, "paths": paths, "created": True, "project": meta}


def _list(d: str, exts: tuple[str, ...] | None = None) -> list[str]:
    if not os.path.isdir(d):
        return []
    return sorted(f for f in os.listdir(d) if not f.startswith(".") and (exts is None or f.lower().endswith(exts)))


def open_project(project_dir: str) -> dict:
    """Read project.json + list arrangements, parts and renders."""
    d = os.path.abspath(os.path.expanduser(project_dir))
    paths = _paths(d)
    if not os.path.exists(paths["project_json"]):
        raise RocciaError(f"not a project folder: {project_dir}", hint="create one with project_new")
    with open(paths["project_json"], encoding="utf-8") as f:
        meta = json.load(f)
    renders = {}
    for r in _list(paths["renders"]):
        rd = os.path.join(paths["renders"], r)
        if os.path.isdir(rd):
            renders[r] = _list(rd)
    files = _list(paths["arrangements"], (".json",))
    return {"project_dir": d, "paths": paths, "project": meta,
            "arrangements": [f for f in files if f != "live.json"],
            "live": "arrangements/live.json" if "live.json" in files else None,
            "parts": _list(paths["parts"], (".wav", ".flac", ".mp3", ".ogg")),
            "compose": _list(paths["compose"], (".py",)), "renders": renders,
            "export": _list(paths["export"]), "references": _list(paths["references"])}
