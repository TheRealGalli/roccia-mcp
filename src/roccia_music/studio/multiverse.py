"""Branch an editable Studio score and interleave saved instrumental casts."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from ..core.errors import RocciaError
from ..core.paths import configured_program
from ..engine import arrangement
from . import folder, library

META = "roccia_constellation"


def _require(ok, message):
    if not ok:
        raise RocciaError(message)


def _project(project_dir: str) -> Path:
    root = Path(project_dir).expanduser().resolve()
    _require((root / "project.json").is_file() and (root / "arrangements").is_dir()
             and not any((root / d).is_symlink() for d in ("arrangements", "renders")), "Choose a Studio project folder")
    return root


def _read(root, version):
    _require(isinstance(version, str) and re.fullmatch(r"v[1-9]\d*", version), "Use a numbered version, e.g. v21")
    path = root / "arrangements" / f"{version}.json"
    _require(path.is_file() and not path.is_symlink(), f"Missing local version {version}")
    data = json.loads(path.read_text(encoding="utf-8"))
    _require(data.get("schema") == "roccia.arrangement/1" and data.get("tracks"), "Expected an editable Studio arrangement")
    return data


def _hash(arr):
    return hashlib.sha256(json.dumps(arr, sort_keys=True, allow_nan=False).encode()).hexdigest()


def node_path() -> str | None:
    """Node.js on PATH, else in the usual folders: an app opened from the Dock or the Start menu gets a short PATH."""
    if override := configured_program("ROCCIA_NODE"):
        return override[0]
    if found := shutil.which("node"):
        return found
    home = Path.home()
    managed = [*home.glob(".nvm/versions/node/v*/bin/node"),
               *home.glob(".local/share/fnm/node-versions/v*/installation/bin/node"),
               *home.glob("Library/Application Support/fnm/node-versions/v*/installation/bin/node")]
    managed.sort(key=lambda p: [int(n) for n in re.findall(r"\d+", next(x for x in p.parts if re.match(r"v\d", x)))], reverse=True)
    windows = [Path(os.environ[v]) / "nodejs/node.exe" for v in ("ProgramFiles", "ProgramW6432") if os.environ.get(v)]
    places = (Path("/opt/homebrew/bin/node"), Path("/usr/local/bin/node"), Path("/usr/bin/node"), home / ".volta/bin/node",
              *managed, *windows)
    return next((str(p) for p in places if p.is_file()), None)


def node() -> str:
    path = node_path()
    if not path:
        raise RocciaError("Node.js 22.12+ is not installed on this computer",
                          hint="Ask the user to install it from https://nodejs.org, then restart the MCP client")
    return path


def _bridge(op, **payload):
    run = subprocess.run([node(), str(Path(__file__).with_name("constellation.mjs"))],
                         input=json.dumps({"op": op, **payload}, allow_nan=False),
                         capture_output=True, text=True, timeout=60, encoding="utf-8")
    _require(run.returncode == 0, run.stderr.strip()[:1000] or "Studio planner failed")
    return json.loads(run.stdout)


def studio_rows(project_dir: str, version: str, number: int | None = None, notes: bool = False,
                bars: list[float] | None = None, cues: bool = False) -> dict:
    """Read the exact visual order in one snapshot, including grouped voice lanes. notes=True adds what each row plays."""
    root = _project(project_dir)
    _require(number is None or (type(number) is int and number > 0), "Use a positive Tela row number")
    info = {}
    if version == "live":
        draft = root / "arrangements" / "live.json"
        _require(draft.is_file() and not draft.is_symlink(), "Missing local live draft")
        arr = json.loads(draft.read_text(encoding="utf-8"))
        live = (arr.get("meta") or {}).get("roccia_live") or {}
        revision = live.get("revision")
        _require(arr.get("schema") == arrangement.SCHEMA and isinstance(arr.get("tracks"), list)
                 and type(revision) is int and revision > 0, "Unrecognized live draft")
        info["revision"] = revision
    else:
        arr = _read(root, version)
    if cues:
        _require(number is None and not notes, "Use cues=true with optional bars only. Read a row or notes separately.")
        from .cues import cue_map
        return dict(project=root.name, version=version, cues=cue_map(arr, bars), **info)
    notes = notes or bars is not None
    written = {}
    if notes and number is None and not node_path():
        rows, info["warning"] = [], "Row numbers need Node.js 22.12+. The notes below use track IDs."
    elif notes and any(t.get("stem") and t.get("bus") in ("music", "musica", "bass", "basso") for t in arr["tracks"]):
        try:
            files = _score_files(root, arr)
        except (OSError, RocciaError):
            files = {}
            info["warning"] = "Could not read the optional MIDI score. Check file permissions and the 2 MiB limit."
        snapshot = _bridge("rows", arr=arr, number=number, bars=bars, includeScore=True, **files)
        rows, written = snapshot["rows"], snapshot["parts"]
    else:
        rows = _bridge("rows", arr=arr) if arr["tracks"] else []
    _require(number is None or number <= len(rows), f"No row {number} in {version}. Read the current rows first.")
    total = len(rows)
    rows = rows if number is None else [rows[number - 1]]
    if notes:
        from . import score
        ids = None if number is None else [t["id"] for t in rows[0]["tracks"]]
        info.update(score.notes(root, arr, ids, bars, written=written))
    return dict(project=root.name, version=version, total=total, rows=rows, **info)


def _buffers(root, refs):
    import numpy as np
    import soundfile as sf

    result = {}
    for ref in dict.fromkeys(refs):
        if not ref:
            continue
        path = arrangement.resolve_ref(ref, str(root))
        try:
            with sf.SoundFile(path) as f:
                rate = f.samplerate
                data = f.read(round(rate * 1.5), dtype="float32", always_2d=True)[:, :2].T
        except sf.LibsndfileError:
            # Follow the engine fallback for Ogg/Opus, bounded to the analysis window.
            from ..core.audio import SR, ffmpeg
            rate = SR
            audio = subprocess.run([ffmpeg(), "-nostdin", "-v", "error", "-i", path, "-t", "1.5",
                                    "-f", "f32le", "-ac", "2", "-ar", str(rate), "pipe:1"],
                                   capture_output=True, check=True, timeout=15)
            data = np.frombuffer(audio.stdout, "<f4").reshape(-1, 2).T
        _require(data.size and np.isfinite(data).all(), f"Empty audio: {ref}")
        result[ref] = dict(rate=rate, channels=data.shape[0], data=base64.b64encode(data.astype("<f4").tobytes()).decode())
    return result


def _scope(ids):
    if ids is not None:
        _require(isinstance(ids, list) and ids and all(isinstance(i, str) and i for i in ids)
                 and len(set(ids)) == len(ids), "Expected distinct track IDs, or omit tracks for the whole ensemble")


def _span(lo, hi, bars):
    _require(type(lo) in (float, int) and type(hi) in (float, int) and 0 <= lo < hi <= bars, f"Use 0 <= from < to <= {bars}")


def _finish(root, source, base, result, title, save, render, meta):
    from ..engine.protections import assert_locks

    arr = result["arr"]
    assert_locks(base, arr)
    _require(not render or save, "Render requires save=true")
    _require(not save or title.strip(), "Give the new version a title")
    if title.strip():
        arr["title"] = title.strip()
    arr.setdefault("meta", {}).pop("studio", None)
    arr["meta"][META] = {"base": source, "base_hash": _hash(base), **meta}
    check = arrangement.validate(arrangement.load(arr, str(root)), str(root))
    _require(not check["errors"], "; ".join(check["errors"][:8]))
    response = dict(base=source, title=arr.get("title"), saved=False, changes=result["changes"],
                    summary=check["summary"], warnings=check["warnings"])
    if not save:
        return response
    _require(_hash(_read(root, source)) == _hash(base), "The source version changed. Preview again.")
    if render:
        _require(not (root / "renders" / folder.next_version_name(root)).exists(), "Destination already exists")
    version, path = folder.write_new_version(root, arr, base=source)
    response.update(version=version, saved=True, path=str(path), variant=arr["meta"]["roccia_variant"])
    if render:
        from ..engine.render import render as produce
        out = root / "renders" / version
        try:
            out.mkdir(parents=True, exist_ok=False)
            report = produce(str(path), str(out), project_dir=str(root), stems=True)
            response["render"] = {k: report[k] for k in ("mix", "mp3", "report", "master", "warnings", "stems")}
        except Exception as exc:
            response.update(ok=False, error=f"{version} saved, render failed: {exc}", hint="Keep this version. Check the render folder.")
    return response


def _score_files(root, arr):
    def read_score(name):
        midi = root / name
        if midi.is_file() and not midi.is_symlink() and not midi.parent.is_symlink():
            _require(midi.stat().st_size <= 2 * 1024 * 1024, "Score too large for Studio")
            return base64.b64encode(midi.read_bytes()).decode()
        return None

    score = read_score("compose/notes.mid")
    record = (arr.get("meta") or {}).get("roccia_score")
    name = record.get("file") if isinstance(record, dict) else None
    version_score = read_score(name) if isinstance(name, str) and re.fullmatch(r"compose/notes-v[1-9]\d*\.mid", name) else None
    return dict(score=score, versionScore=version_score)


def _plan(root, arr, **request):
    files = _score_files(root, arr)
    catalog = library.project_catalog(root)
    return _bridge("plan", arr=arr, **files, catalog=catalog, **request)


def constellation(project_dir, base, mode="search", query="", tracks=None, seed="", variation=0, overrides=None,
                  ranges=None, title="", save=False, limit=12, trims_db=None):
    root = _project(project_dir)
    arr = _read(root, base)
    _scope(tracks)
    _require(mode in ("search", "single", "ensemble"), "Use search, single or ensemble")
    _require(mode != "single" or tracks and len(tracks) == 1, "Single requires one track ID")
    _require(mode != "search" or not save, "Search is read-only")
    _require(not (mode == "search" and (seed or overrides or ranges or trims_db)), "Use single or ensemble to replace sounds")
    _require(mode == "search" or not query, "Search first, then pass the chosen ref as seed")
    _require(1 <= limit <= 100, "Limit must be 1..100")
    if ranges is not None:
        _require(ranges and all(len(r) == 2 for r in ranges), "Supply [from,to] pairs")
        for lo, hi in ranges:
            _span(lo, hi, arr["bars"])
    plan = _plan(root, arr, query=query, tracks=tracks, limit=limit, mode=mode,
                 seed=seed, variation=variation, overrides=overrides or {})
    if mode == "search":
        return {**plan, "versions": folder.version_names(root), "base": base, "title": arr.get("title"),
                "bpm": arr["bpm"], "bars": arr["bars"], "sections": arr.get("sections")}
    choices = plan["choices"]
    buffers = _buffers(root, [*plan["previous"], *(c["ref"] for c in choices)])
    result = _bridge("apply", arr=arr, choices=choices, buffers=buffers, ranges=ranges, trims=trims_db or {})
    meta = dict(mode=mode, seed=seed, variation=variation, ranges=ranges, trims_db=trims_db or {},
                tracks=[c["id"] for c in result["changes"]])
    return _finish(root, base, arr, result, title, save, False, meta)


def montage(project_dir, base, regions, title="", save=False, render=False):
    root = _project(project_dir)
    arr = _read(root, base)
    _require(regions, "Supply one or more regions with version, from, to and optional tracks")
    donors = {}
    for region in regions:
        _require(isinstance(region, dict) and {"version", "from", "to"} <= region.keys()
                 <= {"version", "from", "to", "tracks"}, "Expected version, from, to and optional tracks")
        _span(region["from"], region["to"], arr["bars"])
        _scope(region.get("tracks"))
        version = region["version"]
        if version in donors:
            continue
        donor = _read(root, version)
        info = donor.get("meta", {}).get(META, {})
        _require(info.get("base") == base and info.get("base_hash") == _hash(arr) and info.get("tracks")
                 and not info.get("ranges") and all(arr.get(k) == donor.get(k) for k in ("bpm", "bars", "key", "sections")),
                 f"{version} must be a full saved cast made from this exact {base}")
        donors[version] = donor
    result = _bridge("montage", arr=arr, donors=donors, regions=regions)
    meta = dict(mode="montage", sources=list(donors), regions=regions, changes=result["changes"])
    return _finish(root, base, arr, result, title, save, render, meta)
