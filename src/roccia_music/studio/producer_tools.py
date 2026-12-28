"""Preview deterministic Studio edits, then publish the exact reviewed branch without rendering."""
from __future__ import annotations

import json
import subprocess
import tempfile
from contextlib import contextmanager
from copy import deepcopy
from functools import lru_cache
from pathlib import Path

from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from ..engine import arrangement, inserts
from ..engine.project import publish_json
from ..engine.protections import assert_locks
from . import folder
from .live import _writer
from .multiverse import _buffers, _hash, _project, _read, _require, _scope, _span, node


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


def _source_windows(arr, row, bars, rate, frames, placements=None):
    """Union of raw file intervals used in the song window, before track gain or FX."""
    duration = frames / rate
    bar = arrangement.bars_to_seconds(arr, 1)
    end = (arr.get("end") or {}).get("bar", arr["bars"])
    lo, hi = (value * bar for value in (bars or (0, end)))
    if not bars:
        hi += (arr.get("end") or {}).get("tail_s", arrangement.DEFAULT_TAIL_S)
    windows = []

    def add(start, until, offset=0, speed=1, gain=1):
        a, b = max(start, lo), min(hi, until) if until is not None else hi
        if b <= a:
            return
        left = max(0, round((offset + (a - start) * speed) * rate))
        right = min(frames, round((offset + (b - start) * speed) * rate))
        if left < right:
            windows.append((left, right))
            if placements is not None:
                placements.append((a - lo, left, right, speed, gain))

    if "stem" in row:
        for part in row.get("parts") or ():
            length = part.get("length_bars")
            _require(length is None or length > 0, "Invalid stem loop length")
        for loop in arrangement.stem_loops(arr, row, duration):
            add(loop["t"], loop["cut_at"], loop.get("offset_s", 0), gain=loop["gain"])
    else:
        root = arr["sounds"][row["sound"]].get("root_midi")
        events = arrangement.track_events(arr, row)
        for i, event in enumerate(events):
            if not event["vel"]:
                continue
            note = event["note"]
            speed = 2 ** ((note - root) / 12) if note is not None and root is not None else 1
            start = event["t"] - (duration / speed if event["align_end"] else 0)
            stop = min(hi, events[i + 1]["t"]) if event["choke"] and i + 1 < len(events) else hi
            if event["max_s"]:
                stop = min(stop, start + event["max_s"])
            add(max(0, start), stop, speed=speed, gain=event["vel"])

    merged = []
    for a, b in sorted(windows):
        if merged and a <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
        else:
            merged.append((a, b))
    return tuple(merged)


@contextmanager
def _open_source(path):
    import soundfile as sf
    try:
        audio = sf.SoundFile(path)
    except sf.LibsndfileError:
        # Keep the engine fallback seekable for offset stems. No project files.
        from ..core.audio import ffmpeg
        with tempfile.TemporaryDirectory() as tmp:
            wav = str(Path(tmp) / "source.wav")
            subprocess.run([ffmpeg(), "-nostdin", "-v", "error", "-i", path, "-vn", "-ac", "2",
                            "-ar", str(SR), "-c:a", "pcm_f32le", wav], timeout=60, check=True, capture_output=True)
            with sf.SoundFile(wav) as audio:
                yield audio
        return
    with audio:
        yield audio


_BLOCK = 16384


@lru_cache(maxsize=12)
def _band_weights(rate):
    """Squared frequency responses of the four Studio bands in profilo.js."""
    import numpy as np
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(_BLOCK))
    g = np.tan(np.pi * np.minimum(.45, np.array([200, 1000, 4000]) / rate))[:, None]
    low, middle, high = g * (1 + z) / (1 - z + g * (1 + z))
    weights = np.abs(np.array([low, middle - low, high - middle, 1 - high])) ** 2
    weights[:, 1:-1] *= 2
    return weights


def _measure_source(audio, windows, envelope=None):
    """Read selected frames once, optionally collecting coarse dry energy."""
    import numpy as np
    rate = audio.samplerate
    count = sum(b - a for a, b in windows)
    info = dict(source_seconds=count / rate, source_windows=len(windows))
    if not count:
        return dict(**info, status="no_events")
    weights = _band_weights(rate)
    bands = np.zeros(4)
    power = side = peak = 0.
    peak_frame = 0
    channels = min(audio.channels, 2)
    for start, end in windows:
        audio.seek(start)
        for pos in range(start, end, _BLOCK):
            size = min(_BLOCK, end - pos)
            x = audio.read(size, dtype="float64", always_2d=True)[:, :channels].T
            _require(x.shape[1] == size and np.isfinite(x).all(), "Unreadable audio in selected interval")
            absolute = np.abs(x)
            level = float(absolute.max())
            if not level:
                continue
            if level > peak:
                peak, peak_frame = level, pos + int(absolute.argmax()) % size
            squares = (x * x).sum(axis=0)
            power += float(squares.sum())
            if envelope is not None:
                # Carry partial 10 ms bins across FFT blocks without rereading the file.
                step, levels = envelope
                first = pos // step
                offsets = np.r_[0, np.arange(step - pos % step, size, step, dtype=int)]
                sums = np.add.reduceat(squares, offsets)
                levels[first:first + len(sums)] += sums / (channels * step)
            if channels == 2:
                side += float(np.square(x[0] - x[1]).sum())
            energy = np.square(np.abs(np.fft.rfft(x, n=_BLOCK, axis=1))).sum(axis=0)
            bands += (weights * energy).sum(axis=1)
    if peak <= 1e-6:
        return dict(**info, status="silent")
    return dict(**info, status="measured", peak=peak, peak_at_s=peak_frame / rate,
                rms=(power / (count * channels)) ** .5, width=min(1., side / (2 * power)),
                bands=(bands / bands.sum()).tolist())


def _activity(envelope, placements, row, arr, rate, bins):
    """Project source energy into song time. Keep a bounded, phase-independent envelope."""
    import base64

    import numpy as np
    step, levels = envelope
    sound = arr["sounds"][row["sound"]] if "stem" not in row else {}
    gain = 10 ** ((row.get("gain_db", 0) + sound.get("gain_db", 0)) / 20)
    power = np.zeros(bins)
    work = 0
    for start, left, right, speed, velocity in placements:
        end = start + (right - left) / (rate * speed)
        lo, hi = max(0, int(start * 100)), min(bins, int(np.ceil(end * 100 - 1e-8)))
        if hi <= lo:
            continue
        work += hi - lo
        if work > 8 * bins + 8192:
            return None
        times = np.arange(lo, hi) / 100
        a, b = np.maximum(start, times), np.minimum(end, times + .01)
        positions = (left + ((a + b) * .5 - start) * rate * speed) / step
        index = np.clip(positions.astype(int), left // step, (right - 1) // step)
        power[lo:hi] += levels[index] * (gain * velocity) ** 2 * np.maximum(0, (b - a) * 100)
    # Internal MCP planner request only. No raw samples in responses or saved arrangements.
    return base64.b64encode(np.sqrt(power).astype("<f4")).decode("ascii")


def _measure_tracks(root, arr, tracks, bars):
    loaded = arrangement.load(arr, str(root))
    import math

    import numpy as np
    end = loaded.get("end") or {}
    seconds = arrangement.bars_to_seconds(loaded, bars[1] - bars[0] if bars else end.get("bar", loaded["bars"]))
    if not bars:
        seconds += end.get("tail_s", arrangement.DEFAULT_TAIL_S)
    bins = math.ceil(seconds * 100)
    timed = len(tracks) > 1 and 0 < bins * len(tracks) <= 2_000_000
    by_ref = {}
    for row in loaded["tracks"]:
        if row["id"] in tracks:
            ref = row.get("stem") or loaded["sounds"][row["sound"]]["file"]
            by_ref.setdefault(ref, []).append(row)
    result = {}
    for ref, rows in by_ref.items():
        path = arrangement.resolve_ref(ref, str(root))
        with _open_source(path) as audio:
            _require(audio.frames > 0, f"Empty audio: {ref}")
            rate = audio.samplerate
            step = max(1, round(rate / 100))
            size = (audio.frames + step - 1) // step
            can_time = timed and size <= 1_000_000
            cache = {}
            for row in rows:
                placements = [] if can_time else None
                windows = _source_windows(loaded, row, bars, rate, audio.frames, placements)
                if windows not in cache:
                    env = (step, np.zeros(size)) if can_time and (len(cache) + 1) * size <= 2_000_000 else None
                    cache[windows] = _measure_source(audio, windows, env), env
                measurement, env = cache[windows]
                result[row["id"]] = dict(measurement)
                if env and measurement["status"] == "measured":
                    result[row["id"]]["activity"] = _activity(env, placements, row, loaded, rate, bins)
    return result


def _plan(root, arr, rows, tracks, op, options):
    buffers, measurements = {}, {}
    if op == "shape" and options.get("adaptive", True):
        measurements = _measure_tracks(root, arr, tracks, options.get("bars"))
    elif op == "shape" and len(tracks) > 1:
        refs = {tid: (rows[tid].get("stem") or arr["sounds"][rows[tid]["sound"]]["file"]) for tid in tracks}
        buffers = _buffers(root, refs.values())
    payload = dict(arr=arr, op=op, tracks=tracks, options=options, buffers=buffers, measurements=measurements)
    run = subprocess.run([node(), str(Path(__file__).with_name("producer.mjs"))],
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
    fingerprint = [str(root), target, arr, options]
    if op == "shape" and options.get("adaptive", True):
        for change in changes:
            status = change.get("measurement", {}).get("status")
            if status in ("no_events", "silent"):
                why = "No active source" if status == "no_events" else "No measurable signal"
                check["warnings"].append(f"{change['id']}: {why} in selection. Using standard response.")
        fingerprint.append(changes)
    token = _hash(fingerprint)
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
            response["variant"] = folder.assign_variant(root, arr, base)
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
        Adaptive mode measures the raw source intervals played in bars (or the song), counting repeated audio
        once. Group previews estimate overlap from 10 ms dry activity, score gains and broad spectral bands.
        Check adaptive.overlapMode for fallback to source-only comparison. Excludes FX, pan and automation.
        Review measurement.status for silent or absent events. With no signal the default response still
        applies. Set adaptive=false for the legacy response. These are dry sample levels, not master loudness.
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
