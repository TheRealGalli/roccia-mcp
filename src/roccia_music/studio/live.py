"""One editable, atomic arrangement snapshot per project, separate from saved versions and masters."""
from __future__ import annotations

import json
import tempfile
from contextlib import contextmanager, nullcontext
from copy import deepcopy
from pathlib import Path

from ..core.errors import RocciaError
from ..engine import arrangement
from ..engine.project import publish_file, publish_json
from ..lock import _lock, _unlock
from . import folder
from .config import read_json, write_json_atomic
from .multiverse import _hash, _project, _read, _require

LIVE = "roccia_live"


@contextmanager
def _writer(root: Path):
    # Clients can run in separate MCP processes. A render must not block live updates.
    path = root / "arrangements" / ".live.lock"
    _require(not path.is_symlink(), "Invalid live lock")
    with folder._io_lock, folder.move_guard(root), path.open("a+b") as lock:
        try:
            _lock(lock)
        except OSError as error:
            raise RocciaError("Another project update is in progress. Read studio_live status and retry.") from error
        try:
            yield lock
        finally:
            _unlock(lock)


def _revision(lock, current):
    # Never accept a stale revision from a previous draft after a commit or discard.
    lock.seek(0)
    revision = max(current, int(lock.read() or 0)) + 1
    lock.seek(0)
    lock.truncate()
    lock.write(str(revision).encode("ascii"))
    lock.flush()
    return revision


def _start(root, base):
    head = folder.next_version_name(root)
    if base:
        arr = _read(root, base)
        fingerprint = _hash(arr)
    else:
        _require(not any(folder._VNUM.fullmatch(n) for n in folder.version_names(root)),
                 "Start from the user's selected version. Pass base='vN'.")
        project = read_json(root / "project.json")
        _require(isinstance(project, dict) and project.get("title"), "Invalid project.json")
        arr = {k: project[k] for k in ("title", "key", "genre") if project.get(k)}
        arr.update(schema=arrangement.SCHEMA, bpm=project.get("bpm") or 120, bars=8, tracks=[], sounds={})
        fingerprint = None
    return arr, {"base": base, "base_hash": fingerprint, "next": head}


def _merge(target, patch):
    """Preserve unrelated sounds, mix controls and manual edits. Lists replace, section maps are one unit."""
    for key, value in patch.items():
        if key not in ("sections", "roccia_scene") and isinstance(value, dict) and isinstance(target.get(key), dict):
            _merge(target[key], value)
        else:
            target[key] = deepcopy(value)


def _edit(arr, patch, tracks, remove, hits):
    _require(not ({"_loaded", "tracce", "battute", "suoni"} & patch.keys()), "Use roccia.arrangement/1 English keys")
    _require("tracks" not in patch or not tracks, "Supply tracks once")
    patch = dict(patch)
    updates = patch.pop("tracks", tracks)
    _require(isinstance(updates, list) and all(isinstance(t, dict) and isinstance(t.get("id"), str)
                                              and t["id"].strip() for t in updates), "Each updated track needs an id")
    ids = [t["id"] for t in updates]
    _require(len(ids) == len(set(ids)) and not set(ids).intersection(remove), "Update or remove each ID only once")
    rows = {t["id"]: t for t in arr["tracks"]}
    _require(len(rows) == len(arr["tracks"]), "Duplicate track IDs in source")
    for tid in remove:
        _require(tid in rows, f"Unknown track to remove: {tid}")
        del rows[tid]
    for track in updates:
        tid = track["id"]
        row = rows.setdefault(tid, {})
        if ("sound" in track) != ("stem" in track):
            row.pop("stem" if "sound" in track else "sound", None)
        row.update(deepcopy(track))
    for tid, notes in hits.items():
        _require(tid in rows and "sound" in rows[tid] and notes, f"Append hits to a sound track: {tid}")
        rows[tid].setdefault("parts", []).append({"hits": deepcopy(notes)})
    arr["tracks"] = list(rows.values())
    _merge(arr, patch)
    _require(isinstance(arr.get("meta", {}), dict), "meta must be an object")
    meta = arr.setdefault("meta", {})
    meta.pop("studio", None)
    for name in ("production", "auto_master"):
        if isinstance(meta.get(name), dict):
            meta[name].pop("print", None)  # old rendered vocals must not replace the live source
    sound_ids = patch.get("sounds") or {}
    return list(dict.fromkeys([*ids, *remove, *hits, *(k for k, row in rows.items() if row.get("sound") in sound_ids)]))


def _validate(root, arr):
    _require(arr.get("schema") == arrangement.SCHEMA, "Expected roccia.arrangement/1")
    _require(isinstance(arr.get("title"), str) and arr["title"].strip(), "Give the arrangement a title")
    try:
        json.dumps(arr, allow_nan=False)
        for row in arr["tracks"]:
            for part in row.get("parts", []):
                if "length_bars" in part:
                    length = part["length_bars"]
                    _require(type(length) in (float, int) and length > 0
                             and (part["to"] - part["from"]) / length <= 65536, "Invalid stem loop length")
                if "hits" in part:
                    _require("sound" in row, "Only sound tracks accept hits")
                for hit in part.get("hits", []):
                    _require(isinstance(hit, list) and 3 <= len(hit) <= 5
                             and all(type(v) in (float, int) for v in hit[:3]) and hit[2] >= 0
                             and (len(hit) < 4 or hit[3] is None or type(hit[3]) in (float, int) and 0 <= hit[3] <= 127)
                             and (len(hit) < 5 or hit[4] is None or type(hit[4]) in (float, int) and hit[4] > 0),
                             f"Invalid hit on {row['id']}: expected [bar, step16, velocity, midi?, durationSteps?]")
        check = arrangement.validate(arrangement.load(arr, str(root)), str(root))
    except (AttributeError, ArithmeticError, KeyError, TypeError, ValueError) as error:
        raise RocciaError(f"Invalid arrangement: {error}") from error
    _require(not check["errors"], "; ".join(check["errors"][:8]))
    return {"summary": check["summary"], "warnings": check["warnings"]}


def _stem_notes(root, arr):
    """Use exactly the loop, trim and manifest timing used by MIDI export. Never infer a voice pitch."""
    from ..export.midi import StemBudget, _notes_for_track

    rows = {}
    budget = StemBudget()
    for i, track in enumerate(arr["tracks"]):
        if not track.get("stem") or track.get("mute") or track["bus"] not in ("music", "musica", "bass", "basso"):
            continue
        notes, _ = _notes_for_track(arr, track, i, str(root), budget=budget)
        if notes:
            rows[track["id"]] = notes
    return rows


def _publish(root, version, arr, result):
    """Prepare a per-version score before exposing the new JSON. Preserve any manual project MIDI."""
    from ..export.midi import arrangement_to_midi

    path = root / "arrangements" / f"{version}.json"
    directory = root / "compose"
    _require(not directory.is_symlink(), "Use a local compose directory")
    directory.mkdir(exist_ok=True)
    master = directory / "notes.mid"
    score = directory / f"notes-{version}.mid"
    _require(not score.exists() and not score.is_symlink(), f"{score.name} already exists. Draft preserved.")
    with tempfile.TemporaryDirectory(dir=directory, prefix=".live-") as tmp:
        output = Path(tmp) / "notes.mid"
        midi = arrangement_to_midi(arr, str(output), str(root))
        arr["meta"]["roccia_score"] = {
            "file": f"compose/{score.name}",
            "stems": {t["id"]: t["stem"] for t in arr["tracks"] if t.get("stem")},
        }
        publish_file(output, score)
        created = score.stat()
        try:
            publish_json(path, arr)
        except BaseException:
            if score.exists() and created == score.stat():
                score.unlink()
            raise
        result.update(score=str(score), notes=midi["notes"])
        result["warnings"].extend(midi["warnings"])
        if not master.exists() and not master.is_symlink():
            try:
                # A musician can edit notes.mid in place without modifying a numbered score.
                copy = Path(tmp) / "project.mid"
                copy.write_bytes(score.read_bytes())
                publish_file(copy, master)
            except OSError as error:
                result["warnings"].append(f"Version saved. Could not create compose/notes.mid: {error}")
    return path


def studio_live(project_dir: str, action="update", base=None, expected_revision=0,
                patch=None, tracks=None, remove=None, hits=None, message="", review=False, new_variant=False):
    """Read, update, commit or discard arrangements/live.json using revision-checked writes."""
    root = _project(project_dir)
    draft = root / "arrangements" / "live.json"
    _require(not (root / "project.json").is_symlink() and not draft.is_symlink(), "Use a local project and live file")
    _require(type(review) is bool and (not review or action == "status"), "Use review=true with action='status' only")
    _require(action in ("status", "update", "commit", "discard"), "Use status, update, commit or discard")
    _require(action == "update" or not any((patch, tracks, remove, hits, message)), "Send changes in an update first")
    with (nullcontext() if action == "status" else _writer(root)) as lock:
        arr = read_json(draft) if draft.exists() else None
        info = (arr.get("meta") or {}).get(LIVE) if isinstance(arr, dict) else None
        if draft.exists():
            _require(isinstance(info, dict) and type(info.get("revision")) is int and info["revision"] > 0,
                     "Unrecognized live.json. Preserve it and inspect the file before continuing.")
        revision = info["revision"] if info else 0
        _require(type(new_variant) is bool and (not new_variant or (action == "update" and not info)),
                 "Set new_variant=true only on the first update of an independent alternative.")
        if action == "status":
            audit = {}
            if review and info:
                from .arrangement_review import review as examine
                draft_score = arrangement.load(arr, str(root))
                analysis = examine(root, draft_score)
                audit["arrangement_review"] = analysis[0]
                if info.get("base"):
                    base_score = _read(root, info["base"])
                    if _hash(base_score) == info["base_hash"]:
                        old, used = examine(root, arrangement.load(base_score, str(root)), audio=False)
                        audit["base_activity"] = old.get("activity")
                        audit["shared_source_paths"] = len(used & analysis[1])
                        audit["base_review_status"] = old["status"]
                    else:
                        audit["base_review_status"] = "changed"
            return {**audit, "active": bool(info), "revision": revision, "path": str(draft), "versions": folder.version_names(root),
                    "tracks": [t["id"] for t in arr["tracks"]] if info else [],
                    **{k: info[k] for k in ("base", "new_variant", "message", "updated", "changed") if info and k in info}}
        _require(expected_revision == revision,
                 f"Expected revision {expected_revision}, current revision {revision}. Read studio_live status before retrying.")
        _require(info or action == "update", "No live draft")
        if info:
            _require(base is None or base == info["base"], "Another base is active. Check studio_live status.")
        else:
            arr, info = _start(root, base)
            info["new_variant"] = new_variant
        if action == "discard":
            draft.unlink()
            return {"active": False, "revision": 0, "discarded": True}
        if action == "update":
            from ..engine.protections import assert_locks
            previous = deepcopy(arr)
            changed = _edit(arr, patch or {}, tracks or [], remove or [], hits or {})
            arr["meta"].pop(LIVE, None)
            result = _validate(root, arr)
            assert_locks(previous, arr)
            stem_notes = _stem_notes(root, arr)
            info.pop("stem_notes", None)
            info.update(revision=_revision(lock, revision), updated=folder.now_iso(), message=message.strip()[:240], changed=changed)
            arr["meta"][LIVE] = {**info, "stem_notes": stem_notes}
            try:
                json.dumps(arr["meta"][LIVE], allow_nan=False)
            except ValueError as error:
                raise RocciaError(f"Invalid stem score: {error}") from error
            write_json_atomic(draft, arr)
            return {"active": True, "path": str(draft), **info, **result}
        _require(arr["tracks"], "Add tracks before committing")
        del arr["meta"][LIVE]
        result = _validate(root, arr)
        if info["base"]:
            if info["base"] not in folder.version_names(root):
                raise RocciaError(f"The base {info['base']} was moved to the bin or removed. Draft preserved.",
                                  hint=f"Ask the user to restore {info['base']} from the bin in Studio, then commit again")
            _require(_hash(_read(root, info["base"])) == info["base_hash"],
                     "The base changed. Draft preserved. Review the manual edits before starting a new branch.")
        version = folder.next_version_name(root)
        if version != info["next"]:   # the user saved while the AI was composing. Versions are branches: keep both
            result["warnings"].append(f"The user saved another version meanwhile. {version} continues "
                                      f"{info['base'] or 'the first draft'} and does not include their latest changes: tell them.")
        _require(not (root / "renders" / version).exists(), "Destination already has a render. Draft preserved.")
        result["variant"] = folder.assign_variant(root, arr, info["base"], new_variant=info.get("new_variant", False))
        path = _publish(root, version, arr, result)
        try:
            draft.unlink()
        except OSError as error:
            result["warnings"].append(f"{version} saved but could not retire live.json: {error}")
        return {"active": draft.exists(), "revision": 0, "version": version, "path": str(path), **result}
