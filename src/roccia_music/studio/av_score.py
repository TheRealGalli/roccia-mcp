"""Exchange written timing and decisions with a Vision project. No song or Studio writes."""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import tempfile
from bisect import bisect_left
from datetime import datetime, timezone
from pathlib import Path

from ..core.errors import RocciaError
from ..engine import arrangement
from .master_files import _digest
from .multiverse import _project, _require

LIMIT = 4 * 1024 * 1024


def _identifier(name):
    _require(isinstance(name, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,60}", name),
             "Use a simple name, up to 61 letters, digits, _ or -")
    return name


def _dir(parent, child):
    path = parent / child
    _require(path.is_dir() and not path.is_symlink(), f"Missing or unsafe folder {child}")
    return path


def _read(path, limit=LIMIT, *, binding_only=False):
    _require(not path.is_symlink() and path.is_file() and path.stat().st_size <= limit,
             f"Missing, unsafe or oversized file {path.name}")
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if binding_only:
        # A reply needs only string identifiers in source. Still parse the entire
        # JSON and hash the original bytes, without retaining millions of floats.
        # The sentinel cannot match any string or enable the legacy path fallback.
        source = json.loads(raw, parse_float=lambda _: ...).get("source") or {}
        return source, digest
    return json.loads(raw), digest


def _encode(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def _encode_timing(timing):
    """Match _encode byte for byte without constructing millions of Python floats."""
    out = io.BytesIO()

    def write(chunk):
        _require(out.tell() + len(chunk) <= 8 * LIMIT, "Score exceeds exchange size limit")
        out.write(chunk)

    write(b"{")
    for pos, (key, value) in enumerate(timing.items()):
        if pos:
            write(b",")
        write(_encode(key) + b":")
        if key != "signals":
            write(_encode(value))
            continue
        write(b"{")
        for index, (name, curve) in enumerate(value.items()):
            if index:
                write(b",")
            write(_encode(name) + b':{"fps":' + _encode(curve["fps"]) + b',"values":[')
            points = curve["values"]
            for start in range(0, len(points), 16384):
                if start:
                    write(b",")
                write(_encode(points[start:start + 16384].tolist())[1:-1])
            write(b"]}")
        write(b"}")
    write(b"}")
    return out.getvalue()


def _publish(path, obj, reuse=False, *, before_commit=None):
    data = obj if isinstance(obj, bytes) else _encode(obj)
    _require(len(data) <= (8 * LIMIT if reuse else LIMIT), "Score exceeds exchange size limit")
    digest = hashlib.sha256(data).hexdigest()

    def verify_existing():
        _require(reuse and not path.is_symlink() and path.is_file() and path.stat().st_size == len(data)
                 and _digest(path) == digest, "Revision conflict or file changed. Read the score again.")

    # Repeating an immutable export must not require writing a second copy.
    if reuse and (path.is_symlink() or path.exists()):
        verify_existing()
        if before_commit is not None:
            before_commit()
        return digest
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".av-", delete=False)
    try:
        with tmp:
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
        if before_commit is not None:
            before_commit()
        try:
            os.link(tmp.name, path)
        except FileExistsError:
            verify_existing()
    finally:
        os.unlink(tmp.name)
    return digest


def _signal(track, sound):
    for text in (track.get("role"), sound.get("role"), track.get("id"), track.get("sound"), track.get("bus")):
        words = set(re.findall("[a-z]+|[0-9]+", str(text or "").lower()))
        for key, names in (("kick", {"kick", "cassa", "bd", "grancassa"}), ("snare", {"snare", "clap", "rullante"}),
                           ("hat", {"hat", "hats", "hihat", "hh", "charleston"}), ("impact", {"impact", "boom"}),
                           ("bassNote", {"bass", "sub", "808", "basso"}), ("vox", {"voice", "vocal", "voce", "vox"}),
                           ("perc", {"perc", "percussion", "drums", "tom"})):
            if words & names:
                return key
    return "scoreHit"


def _track_marks(arr, track_signals):
    """Reserve a namespace valid for timing readers, distinct from roles and formula names."""
    _require(isinstance(track_signals, dict) and 1 <= len(track_signals) <= 64,
             "Map 1 to 64 trk_ aliases to distinct written track IDs")
    for alias, tid in track_signals.items():
        _require(isinstance(alias, str) and re.fullmatch(r"trk_[A-Za-z0-9_]{1,27}", alias),
                 "Use trk_ followed by 1 to 27 ASCII letters, digits or underscores")
        _require(isinstance(tid, str) and tid.strip(), "Choose a saved track ID for each signal")
    pending = set(track_signals.values())
    _require(len(pending) == len(track_signals), "Use one alias per track and reuse its signal across shots")
    marks = {}
    for track in arr["tracks"]:
        tid = track.get("id")
        if tid in pending:
            _require(tid not in marks and not track.get("mute") and "stem" not in track and track.get("sound"),
                     "Use unique, unmuted written tracks for track_signals. Stems have no written attacks.")
            marks[tid] = []
    _require(len(marks) == len(pending), "Unknown track ID in track_signals. Check studio_rows on this version.")
    return marks


def _timing(arr, project, version, checksum, controls=None, *, track_marks=None):
    """Expand the same written patterns as the music renderer. Keep stem placements separate."""
    _, stop, tail, bar = arrangement.score_clock(arr)
    _require(30 <= arr["bpm"] <= 300, "Vision supports 30–300 BPM")
    end = stop * bar + tail
    _require(0 < end <= 36000, "Check song duration")
    if controls:
        from .control_score import control_signal, gain_at, hit_timestamp, mark_sample_time, render_stop_sample
        _require(end >= .001, "Vision needs at least 1 ms")
        end_sample = render_stop_sample(arr)
        empty_events = 0
    sections, hits, stems, tracks = [], {}, [], []
    labels = (arr.get("meta") or {}).get("roccia_scene") or {}
    for key, bounds in (arr.get("sections") or {}).items():
        a, b = max(0, bounds[0] * bar), min(end, bounds[1] * bar)
        if b > a:
            if controls:
                _require(isinstance(key, str) and key.strip() and 0 < len(key.encode("utf-16-le")) <= 256
                         and chr(0) not in key and round(b, 9) > round(a, 9), "Invalid timing section")
            sections.append({"name": key, "title": (labels.get(key) or {}).get("title", key),
                             "from": round(a, 9), "to": round(b, 9)})
    budget = 200000
    for i, track in enumerate(arr["tracks"]):
        if track.get("mute"):
            continue
        parts = track.get("parts") or []
        budget = arrangement.check_track_clock(track, bar, f"tracks[{i}]", budget)
        if "stem" in track:
            for part in parts:
                if controls:
                    start = max(0., part['from'] * bar)
                    stop = min(end, part['to'] * bar)
                    _require(math.isfinite(start) and math.isfinite(stop), 'Invalid stem bounds')
                    if stop > start:
                        stems.append(dict(id=track['id'], **{'from': round(start, 9), 'to': round(stop, 9)}))
                    continue
                stems.append({"id": track["id"], "from": round(part["from"] * bar, 9), "to": round(part["to"] * bar, 9)})
            continue
        if not track.get("sound"):
            continue
        for part in parts:
            if "hits" not in part:
                pattern = part["pattern16"]
                patterns = pattern if isinstance(pattern, list) else [pattern]
                _require(patterns and all(len(p) <= 16 for p in patterns + [part.get("last") or ""]), "Invalid pattern16")
                if controls:
                    _require(all(isinstance(p, str) and re.fullmatch(r'[xog.]{16}', p) for p in
                                 patterns + ([part['last']] if part.get('last') else [])), 'Invalid pattern16')
        sound = arr["sounds"].get(track["sound"], {})
        sound = sound if isinstance(sound, dict) else {}
        if controls:
            arrangement.event_gain(sound, f"tracks[{i}].sound")
            signal = control_signal(track, sound)
            gain = gain_at(track, sound, bar)
        else:
            signal = _signal(track, sound)
        tracks.append({"id": track["id"], "signal": signal})
        marks = track_marks.get(track["id"]) if track_marks else None
        events = arrangement.track_events(arr, {**track, "tuning": None})
        for index, event in enumerate(events):
            time, velocity = event["t"], event["vel"]
            _require(math.isfinite(time) and math.isfinite(velocity), "Invalid score event")
            if controls and not event["align_end"]:
                time = max(0., time)  # Only the absolute song origin clips a pickup.
            at_end = controls and event['align_end'] and abs(time-end) < 1e-10
            if not (0 <= time < end or at_end):
                continue
            if controls:
                mark = mark_sample_time(events, index, end_sample)
                if mark is None:
                    empty_events += 1
                    continue
                velocity = gain(mark, velocity)
            if velocity > 0:
                target = "riseEnd" if event["align_end"] else signal
                stamp = hit_timestamp(time) if controls and not at_end else round(time, 9)
                point = [stamp, round(min(1., velocity), 6)]
                hits.setdefault(target, []).append(point)
                if marks is not None:
                    marks.append(point)
    for values in hits.values():
        values.sort(key=lambda hit: hit[0])
    warnings = ["Written score only. Check the finished mix for gain automation, tape stops and recording attacks."]
    if controls:
        warnings = ["Hits use written placement and gain at the mark, before inserts and bus processing. "
                    "riseEnd is a landing, not an onset."]
        if empty_events:
            warnings.append(f"Skipped {empty_events} zero-length events after choke, duration or song cutoff.")
    if stems:
        warnings.append("Stems report placed regions only. No onset detection or transcription.")
    return {"schema": "roccia.timing/1", "title": arr["title"], "bpm": arr["bpm"], "seconds": round(end, 9),
            "offset": 0, "beatsPerBar": 4, "sections": sorted(sections, key=lambda x: x["from"]),
            "hits": hits, "signals": {}, "moments": [], "source": {"by": "Roccia Music", "how": "written",
            "version": version, "project": project.name, "arrangementSha256": checksum,
            "tracks": tracks, "stems": stems, "warnings": warnings}}


def _check_names(timing):
    """No empty hit aliases or ambiguous hit / continuous signal lookup."""
    hits = timing["hits"]
    _require(all(hits.values()), "Do not publish empty timing hit groups")
    _require(hits.keys().isdisjoint(timing["signals"]), "Timing hits and curves must have distinct names")


def _map(raw, music, version, checksum, controls, *, summary_only=False, signals=None, compact=False, track_signals=None):
    arr = arrangement.load(raw, project_dir=str(music))
    marks = _track_marks(arr, track_signals) if track_signals is not None else None
    timing = _timing(arr, music, version, checksum, controls, track_marks=marks)
    source = timing['source']
    if controls == 'score':
        from .control_score import score_controls
        track_hits = {name: marks[tid] for name, tid in (track_signals or {}).items()}
        timing['signals'] = score_controls(timing['hits'], timing['seconds'], summary_only=summary_only,
                                           signals=signals, compact=compact, track_hits=track_hits)
        aliases = {key: track_signals[key] for key in timing['signals'] if key in track_hits}
        if aliases:
            source['trackSignals'] = aliases
        source['warnings'].append("Estimated motion from written marks, not measured audio or note sustain.")
    if controls == 'mix':
        from .control_mix import measure_version
        result = measure_version(music, version, raw, timing['seconds'], summary_only=summary_only,
                                 signals=signals, compact=compact)
        timing['signals'] = result['signals']
        source['mixSha256'] = result['sha256']
        source['mixStats'] = result['stats']
        source['warnings'].extend(result['warnings'])
    if controls:
        source['controls'] = controls + '/1'
        saved = _dir(music, 'arrangements') / (version + '.json')
        _require(not saved.is_symlink() and saved.is_file() and saved.stat().st_size <= 8 * LIMIT
                 and _digest(saved) == checksum, 'The saved version changed. Read the version again.')
    _check_names(timing)
    return timing


def _summary(timing):
    out = {'version': timing['source']['version'], 'hits': {k: len(v) for k, v in timing['hits'].items()},
           'sections': len(timing['sections']), 'seconds': timing['seconds'], 'warnings': timing['source']['warnings']}
    if timing['signals']:
        out['signals'] = {}
        for key, curve in timing['signals'].items():
            if 'values' in curve:
                points = curve['values']
                peak = float(points.max()) if hasattr(points, 'max') else max(points)
                curve = dict(fps=curve['fps'], count=len(points), peak=peak)
            out['signals'][key] = curve
        out['controls'] = timing['source']['controls']
        if 'trackSignals' in timing['source']:
            out['trackSignals'] = timing['source']['trackSignals']
        if 'mixStats' in timing['source']:
            out['mixStats'] = timing['source']['mixStats']
            out['mixSha256'] = timing['source']['mixSha256']
    return out


def _window(timing, bars, hit_groups):
    """Bound the preview payload. Preserve absolute positions in the full timing map."""
    _require(isinstance(bars, list) and len(bars) == 2
             and all(type(b) in (float, int) and math.isfinite(b) for b in bars)
             and 0 <= bars[0] < bars[1], "Give bars=[start,end) from bar zero")
    bar = 60 * timing["beatsPerBar"] / timing["bpm"]
    start, end = [round(b * bar + timing["offset"], 9) for b in bars]
    _require(start < end <= timing["seconds"], "Keep the preview inside this version's duration")
    hits = timing["hits"]
    groups = sorted(hits)[:8] if hit_groups is None else hit_groups
    _require(hit_groups is None or (isinstance(groups, list) and 1 <= len(groups) <= 8
             and all(isinstance(k, str) and k in hits for k in groups) and len(set(groups)) == len(groups)),
             "Select up to eight distinct hit_groups from preview hits: " + ", ".join(sorted(hits)))
    sections = [s for s in timing["sections"] if s["from"] < end and start < s["to"]]
    out = {"schema": "roccia.cue-window/1", "arrangementSha256": timing["source"]["arrangementSha256"],
           "bpm": timing["bpm"], "offset": timing["offset"], "beatsPerBar": timing["beatsPerBar"],
           "bars": bars, "from": start, "to": end, "sections": sections[:16],
           "sectionsOmitted": max(0, len(sections) - 16), "hits": {}, "groupsOmitted": len(hits) - len(groups)}
    if "controls" in timing["source"]:
        # Match the mixer's rounding at half-sample ties on either edge.
        from .control_score import hit_timestamp
        left, right = (hit_timestamp(b * bar + timing["offset"]) for b in bars)
    else:
        left, right = start, end
    for name in groups:
        points = hits[name]
        a, b = (start, end) if name == "riseEnd" else (left, right)
        lo = bisect_left(points, a, key=lambda p: p[0])
        hi = bisect_left(points, b, key=lambda p: p[0])
        out["hits"][name] = {"firstIndex": lo, "count": hi - lo, "points": points[lo:min(hi, lo + 16)],
                             "omitted": max(0, hi - lo - 16)}
    return out


def _check_revision(folder, name, version):
    # A spurious revision zero must not mask a hole in the sequence.
    count = last = 0
    with os.scandir(folder) as entries:
        for entry in entries:
            if re.fullmatch(r"[0-9]{8}\.json", entry.name):
                number = int(entry.name[:8])
                _require(number > 0 and entry.is_file(follow_symlinks=False), "Invalid AV revision file")
                last = max(number, last)
                count += 1
    _require(last and last == count, "Missing or incomplete AV score")
    score, digest = _read(folder / f"{last:08d}.json")
    _require(isinstance(score, dict) and score.get("schema") == "roccia.av/1" and score.get("name") == name
             and type(score.get("revision")) is int and score["revision"] == last
             and score.get("version") == version, "Wrong AV score, revision or song version")
    # Validate response fields before a reply can become an immutable revision.
    _require(all(isinstance(score.get(k), dict) for k in ("music", "clock", "usage", "budget"))
             and all(isinstance(score.get(k), list) for k in ("clips", "events", "requests")), "Incomplete AV revision")
    return score, digest


def _unchanged(path, expected, limit):
    _require(path.is_file() and not path.is_symlink() and path.stat().st_size <= limit and _digest(path) == expected,
             "AV inputs changed or the revision chain is incomplete. Verify the score before replying.")


def _run(project_dir, version, vision_project="", action="read", name="main", actor="", expected_revision=None,
         request_id="", decision="", message="", controls=None, signals=None, track_signals=None,
         bars=None, hit_groups=None):
    music = _project(project_dir)
    _require(isinstance(version, str) and re.fullmatch(r"v[1-9][0-9]*", version), "Give a saved technical version vN")
    raw, checksum = _read(music / "arrangements" / (version + ".json"), 8 * LIMIT)
    _require(raw.get("schema") == "roccia.arrangement/1" and isinstance(raw.get("tracks"), list),
             "Expected a saved Studio arrangement")
    _require(action in {"read", "reply", "export", "preview"}, "Use preview, export, read or reply")
    _require(controls in (None, "score", "mix") and (controls is None or action in ("preview", "export")),
             "Use controls=score or mix for preview or export")
    _require(signals is None or controls is not None, "Select signals with controls=score or mix")
    _require(track_signals is None or controls == "score", "Use track_signals only with controls=score")
    _require(bars is None or action == "preview", "bars only applies to preview. Export the complete timing map.")
    _require(hit_groups is None or bars is not None, "Select preview bars before filtering hit_groups")
    if action == "preview":
        timing = _map(raw, music, version, checksum, controls, summary_only=True, signals=signals,
                      track_signals=track_signals)
        out = _summary(timing)
        if bars is not None:
            out["window"] = _window(timing, bars, hit_groups)
        return out
    _identifier(name)
    home = os.environ.get("VISIONS_HOME")
    if not home:
        workspace = os.environ.get("ROCCIA_MUSIC_DIR")
        package = Path(__file__).resolve().parents[3]
        engine = os.environ.get("ROCCIA_VISION_DIR")
        if not engine and (workspace or package.name == "motore"):
            root = Path(workspace).expanduser().resolve() if workspace else package.parent
            candidates = (root.parent / "Roccia Vision", root.parent / "MCP Vision", root / "MCP Vision")
            engine = next((p for p in candidates if (p / "mcp/server.js").is_file()), None)
        _require(engine, "Set VISIONS_HOME to your Vision projects folder")
        home = Path(engine).expanduser() / "projects"
    vision = _dir(Path(home).expanduser().resolve(), _identifier(vision_project))
    _require(vision != music and music not in vision.parents and vision not in music.parents,
             "Keep Vision and Music projects separate")
    assets = _dir(vision, "assets")
    _dir(vision, "versions")
    _dir(vision, "out")
    if action == "export":
        timing = _map(raw, music, version, checksum, controls, signals=signals, compact=True, track_signals=track_signals)
        payload = _encode_timing(timing) if controls else _encode(timing)
        suffix = ""
        if controls:
            suffix = "-" + controls + "-" + hashlib.sha256(payload).hexdigest()[:12]
        file = assets / f"{name}-{version}-{checksum[:12]}{suffix}.timing.json"
        def check_version():
            _unchanged(_dir(music, "arrangements") / (version + ".json"), checksum, 8 * LIMIT)

        sha = _publish(file, payload, reuse=True, before_commit=check_version if controls else None)
        return {"timing": "assets/" + file.name, "sha256": sha, **_summary(timing)}
    folder = _dir(_dir(vision, "av"), name)
    score, parent = _check_revision(folder, name, version)
    revision = score["revision"]
    key = score["timingSha256"]
    _require(re.fullmatch(r"[a-f0-9]{64}", key) and score["music"]["timing"] == f"av/{name}/timing-{key}.json",
             "Invalid timing reference")
    source, sha = _read(folder / f"timing-{key}.json", 8 * LIMIT, binding_only=True)
    _require(sha == key and source.get("version") == version and source.get("by") == "Roccia Music", "Wrong timing source")
    if source.get("arrangementSha256"):
        _require(source["arrangementSha256"] == checksum and source["project"] == music.name,
                 "Different project or arrangement changed. Export a fresh map and start a new AV score.")
    else:
        _require(source.get("path") == str(music), "Timing is bound to another music project")
    if action == "reply":
        _identifier(actor)
        _identifier(request_id)
        _require(type(expected_revision) is int and revision == expected_revision,
                 f"Revision conflict. Read current revision {revision} before replying.")
        _require(decision in {"accepted", "declined", "question"} and isinstance(message, str) and len(message) <= 500
                 and message.replace("\ufeff", "").strip() and "\x00" not in message and len(message.encode("utf-16-le")) <= 1000,
                 "Give a decision and a short message (up to 500 UTF-16 units)")
        matches = [q for q in score["requests"] if q["id"] == request_id]
        _require(len(matches) == 1, "Expected exactly one request with this ID")
        q = matches[0]
        _require(q["to"] == "music" and q["status"] == "open" and isinstance(q.get("replies"), list),
                 "No open request for music with this ID")
        used, maximum = score["usage"]["events"], score["budget"]["maxEvents"]
        _require(type(used) is int and type(maximum) is int and 0 <= used < maximum <= 200000,
                 "Event budget exhausted or invalid")
        _require(revision < 99999999, "AV revision limit reached")
        previous = score.get("parentSha256")

        def check_inputs():
            # Check the immediate parent and the files used for this decision after
            # staging, before the no-replace link. Full history verification belongs to Vision.
            head = expected_revision
            if head > 1:
                _unchanged(folder / f"{head-1:08d}.json", previous, LIMIT)
            else:
                _require(previous is None, "Invalid first AV revision")
            _unchanged(folder / f"{head:08d}.json", parent, LIMIT)
            _unchanged(folder / f"timing-{key}.json", key, 8 * LIMIT)
            _unchanged(_dir(music, "arrangements") / (version + ".json"), checksum, 8 * LIMIT)

        score["usage"]["events"] += 1
        revision += 1
        q["replies"].append({"actor": actor, "role": "music", "decision": decision, "message": message,
                              "revision": revision})
        if decision != "question":
            q["status"] = decision
        score.update(revision=revision, parentSha256=parent,
                     change={"action": "reply", "actor": actor, "role": "music", "date": datetime.now(timezone.utc).isoformat()})
        parent = _publish(folder / f"{revision:08d}.json", score, before_commit=check_inputs)
    return {"version": version, "name": name, "revision": revision, "sha256": parent, "clock": score["clock"],
            "budget": score["budget"], "usage": score["usage"], "clips": score["clips"], "events": score["events"],
            "requests": score["requests"], "song_changed": False}


def studio_av_score(*args, **kwargs):
    try:
        return _run(*args, **kwargs)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, IndexError, OverflowError, RecursionError):
        raise RocciaError("Check the local AV exchange files and arguments.") from None
