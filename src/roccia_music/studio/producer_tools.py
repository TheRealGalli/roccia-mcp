"""Preview deterministic Studio edits, then publish the exact reviewed branch without rendering."""
from __future__ import annotations

import json
import shutil
import subprocess
from copy import deepcopy
from pathlib import Path

from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from ..engine import arrangement, inserts
from ..engine.project import publish_json
from ..engine.protections import assert_locks
from . import folder
from .live import _writer
from .multiverse import _buffers, _hash, _project, _read, _require, _scope, _span


def _window(bars, end, bpm):
    _require(isinstance(bars, list) and len(bars) == 2, "Use bars=[from,to]")
    _span(*bars, end)
    a, b = [round(t * 240 * SR / bpm) for t in bars]
    _require(a < b, "Selection shorter than a sample")


def _validate(arr, op, options):
    bpm = arr.get("bpm")
    _require(type(bpm) in (float, int) and bpm > 0 and type(arr.get("bars")) is int and arr["bars"] > 0, "Invalid tempo or bars")
    end = (arr.get("end") or {}).get("bar", arr["bars"])
    _require(type(end) in (float, int) and 0 < end <= arr["bars"], "Check end.bar")
    bars = options.get("bars")
    if bars is not None:
        _window(bars, end, bpm)
    if op == "shape":
        _require(type(options.get("adaptive", True)) is bool, "Use a boolean adaptive")
        _require(type(options["band"]) is int and options["band"] in range(4), "Use band 0..3")
        for key in ("x", "y", "width", "energy"):
            value = options[key]
            lo = -1 if key in ("x", "y") else 0
            _require(type(value) in (float, int) and lo <= value <= 1, f"Use {key} in {lo}..1")
        _require(type(options["eq_only"]) is bool and (options["x"] or options["y"]), "Choose a nonzero gesture and boolean eq_only")
    elif op == "automate":
        parameter, points = options["parameter"], options["points"]
        _require(parameter in arrangement.AUTOMATION_TYPES, "Use volume, pan, lp, hp or reverb")
        low, high, unit = arrangement.AUTOMATION_TYPES[parameter]
        start, stop = bars or [0, end]
        _require(isinstance(points, list) and points, "Supply points [[bar,value], ...]")
        last = -1
        for p in points:
            _require(isinstance(p, list) and len(p) == 2 and all(type(v) in (float, int) for v in p)
                     and start <= p[0] <= stop and last < p[0] and low <= p[1] <= high,
                     f"Use increasing bars {start}..{stop} and values {low}..{high} {unit}")
            last = p[0]
    else:
        _require(op == "chain" and isinstance(options["edits"], list) and options["edits"], "Supply ordered chain edits")
        for edit in options["edits"]:
            _require(isinstance(edit, dict) and isinstance(edit.get("action"), str), "Each edit needs an action")
            if "step" in edit:
                step = edit["step"]
                _require(isinstance(step, dict), "Each step needs an effect")
                if "bars" in step:
                    _window(step["bars"], end, bpm)
                # The engine skips disabled stages. Check proposed parameters even on a bypassed step.
                frames = int((arr["bars"] + 2) * 240 * SR / bpm)
                inserts.chain([step], bpm, frames)
                if step.get("bypass") or step.get("mix") == 0:
                    inserts.chain([{**step, "bypass": False, "mix": 1}], bpm, frames)


def _plan(root, arr, rows, tracks, op, options):
    node = shutil.which("node")
    _require(node, "Install Node.js 22.12+ on the Studio machine and restart the MCP client")
    buffers = {}
    if op == "shape" and (len(tracks) > 1 or options.get("adaptive", True)):
        refs = {tid: (rows[tid].get("stem") or arr["sounds"][rows[tid]["sound"]]["file"]) for tid in tracks}
        buffers = _buffers(root, refs.values())
    payload = dict(arr=arr, op=op, tracks=tracks, options=options, buffers=buffers)
    run = subprocess.run([node, str(Path(__file__).with_name("producer.mjs"))],
                         input=json.dumps(payload, allow_nan=False), capture_output=True, timeout=60, encoding="utf-8")
    _require(run.returncode == 0, run.stderr.strip()[:1000] or "Studio edit failed")
    return json.loads(run.stdout)


def _edit(project_dir, base, tracks, op, options, title, save, preview_id):
    root = _project(project_dir)
    _require(type(save) is bool and (not save or preview_id), "Preview first. Repeat with save=true and the returned preview_id.")
    _scope(tracks)
    _require(tracks, "Choose explicit track IDs from studio_rows")
    original = _read(root, base)
    source = _hash(original)
    arr = deepcopy(original)
    target = folder.next_version_name(root)
    rows = {r["id"]: r for r in arr["tracks"]}
    _require(len(rows) == len(arr["tracks"]), "Duplicate track IDs in source")
    for tid in tracks:
        _require(tid in rows and not rows[tid].get("mute"), f"Unknown or muted track {tid}")
    _validate(arr, op, options)
    changes = []
    meta = arr.setdefault("meta", {})
    for change in _plan(root, arr, rows, tracks, op, options):
        tid = change["id"]
        before, after = {}, {}
        for key, value in change["patch"].items():
            rack = key in ("roccia_sculpt", "roccia_rack")
            dest, field = (meta.setdefault(key, {}), tid) if rack else (rows[tid], key)
            if dest.get(field) != value:
                before[key], after[key] = dest.get(field), value
                dest[field] = value
        _require(after, f"No change on {tid}")
        changes.append(dict(id=tid, before=before, after=after, **change["info"]))

    # A branch is a fresh AI proposal. An old vocal print must not mask its changes.
    meta.pop("studio", None)
    for name in ("production", "auto_master"):
        if isinstance(meta.get(name), dict):
            meta[name].pop("print", None)
    meta["roccia_producer"] = {"base": base, "base_hash": source, "operation": op, "tracks": tracks}
    label = {"shape": "Forma", "automate": "Auto", "chain": "Catena"}[op]
    arr["title"] = title.strip() or f"{arr.get('title') or root.name} · {label}"
    assert_locks(original, arr)
    check = arrangement.validate(arrangement.load(arr, str(root)), str(root))
    _require(not check["errors"], "; ".join(check["errors"][:8]))
    if op == "automate" and options.get("bars"):
        parameter = options["parameter"]
        if parameter in ("lp", "hp"):
            check["warnings"].append("Filter curves are joined at the cuts. A new lane runs continuously at its rest cutoff outside.")
        elif parameter == "reverb":
            check["warnings"].append("Only the send is automated. Reverb tails can continue after the selection.")
    token = _hash([str(root), target, arr, options])
    response = dict(base=base, title=arr["title"], saved=False, preview_id=token, changes=changes,
                    summary=check["summary"], warnings=check["warnings"])
    if not save:
        return response

    stale = "The source, edit or next version changed. Preview again."
    _require(preview_id == token, stale)
    with _writer(root):
        _require(_hash(_read(root, base)) == source and folder.next_version_name(root) == target, stale)
        path = root / "arrangements" / f"{target}.json"
        try:
            # Even an unrelated writer racing us must invalidate the preview, never silently renumber it.
            publish_json(path, arr)
        except FileExistsError as exc:
            raise RocciaError(stale) from exc
    return {**response, "saved": True, "version": target, "path": str(path)}


def register(server):
    @server.tool()
    def studio_shape(project_dir: str, base: str, tracks: list[str], band: int, x: float = 0, y: float = 0,
                     width: float = .5, energy: float = .5, bars: list[float] | None = None,
                     eq_only: bool = False, title: str = "", save: bool = False, preview_id: str | None = None,
                     adaptive: bool = True) -> dict:
        """Preview Forma EQ and dynamics on explicit track IDs in a numbered vN. Preserve sources, notes and locked stages.
        band 0 bass, 1 warmth, 2 attack, 3 air. x shifts tone and y cuts/boosts (-1..1), width and energy 0..1.
        Adaptive mode uses the first 1.5 s of each raw source for peak, crest and spectral balance, even for
        a bars window. Set adaptive=false for the original response. This is not a master loudness measurement.
        Small gestures or eq_only only change EQ. Optional zero-based bars [from,to) append native-only windowed
        inserts instead of changing the whole rack. Review changes, then repeat identical arguments with save=true
        and preview_id to create a new editable version. No render. Requires Node.js 22.12+."""
        opts = dict(band=band, x=x, y=y, width=width, energy=energy, bars=bars, eq_only=eq_only, adaptive=adaptive)
        return tool_result(_edit, project_dir, base, tracks, "shape", opts, title, save, preview_id)

    @server.tool()
    def studio_chain(project_dir: str, base: str, track: str, edits: list[dict], title: str = "",
                     save: bool = False, preview_id: str | None = None) -> dict:
        """Preview ordered insert edits on a track ID in vN. Numbers are 1-based after preceding edits.
        Example [{"action":"append","step":{"effect":"gain","params":{"db":-2},"bars":[2,4]}}].
        Also insert/replace with number + step, remove with number, move with number + to, bypass with number + boolean value.
        Optional bars are zero-based [from,to). Keep Forma together, replace managed steps with the same effect.
        Native processors require local rendering to hear. Repeat identical arguments with save=true and preview_id
        for a new editable version. No render. Requires Node.js 22.12+."""
        return tool_result(_edit, project_dir, base, [track], "chain", dict(edits=edits), title, save, preview_id)

    @server.tool()
    def studio_automate(project_dir: str, base: str, tracks: list[str], parameter: str, points: list[list[float]],
                        bars: list[float] | None = None, title: str = "", save: bool = False, preview_id: str | None = None) -> dict:
        """Preview Auto on explicit track IDs in vN. Use increasing absolute [[bar,value],...] points, zero-based bars.
        volume -80..12 dB, pan -1..1, lp/hp 20..22000 Hz, reverb send 0..1. Pass bars=[from,to] to splice a region
        while preserving the previous curve outside it. Omit bars to replace the whole lane. Repeat identical
        arguments with save=true and preview_id for a new editable version. No render. Requires Node.js 22.12+."""
        opts = dict(parameter=parameter, points=points, bars=bars)
        return tool_result(_edit, project_dir, base, tracks, "automate", opts, title, save, preview_id)
