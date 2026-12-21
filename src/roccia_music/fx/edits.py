"""Non-ripple edits on a track or file at 48 kHz. See docs/edits.md for the JSON format."""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from . import _dsp, time

_FIELDS = {
    "reverse": set(), "drop": set(), "tape_stop": set(),
    "keep": {"ranges_s"}, "copy": {"to"}, "gain": {"db"}, "fade": {"direction"},
    "stutter": {"grid", "gate"}, "chop": {"grid", "gate", "order"},
    "throw": {"grid", "repeats", "feedback", "level_db", "pan"},
}


def _number(name, value, lo, hi):
    if type(value) not in (float, int) or not lo <= value <= hi:
        raise RocciaError(f"{name} must be a number in {lo}..{hi}")
    return value


def _grid(grid, bpm):
    try:
        if not isinstance(grid, str) or len(grid) > 24:
            raise ValueError
        step = time.division_s(grid, bpm)
    except (ValueError, ZeroDivisionError):
        raise RocciaError("Invalid grid", hint="Use a note division like 1/16, 1/8d or 1/4t.") from None
    return _number("grid duration (s)", step, .005, 16) * SR


def _range(region, unit, scale, n_frames):
    if not isinstance(region, list) or len(region) != 2:
        raise RocciaError(f"Expected {unit} as [start, end].")
    start, stop = (_number(unit, t, 0, 1e7) * scale for t in region)
    if round(stop) <= round(start) or (n_frames is not None and round(stop) > n_frames):
        raise RocciaError(f"Invalid {unit} range {region}: select a non-empty region within the audio.")
    return start, stop


def _compile(edit, bpm, n_frames):
    if not isinstance(edit, dict) or not isinstance(edit.get("op"), str) or edit["op"] not in _FIELDS:
        raise RocciaError("Unknown edit op", hint=f"Choose one of {', '.join(_FIELDS)}.")
    op = edit["op"]
    coordinates = set() if op == "keep" else {"beats", "seconds"}
    extra = edit.keys() - {"op", "edge_ms"} - coordinates - _FIELDS[op]
    if extra:
        raise RocciaError(f"Unknown parameter(s) for {op}: {', '.join(map(str, extra))}")
    edge = _dsp.ns(.001 * _number("edge_ms", edit.get("edge_ms", 4), 0, 100))
    if op == "keep":
        ranges = edit.get("ranges_s")
        if not isinstance(ranges, list) or not 1 <= len(ranges) <= 1024:
            raise RocciaError("keep needs 1..1024 ranges_s")
        spans = []
        for region in ranges:
            start, end = _range(region, "ranges_s", SR, n_frames)
            if spans and round(start) < spans[-1][1]:
                raise RocciaError("ranges_s must be sorted without overlaps")
            spans.append((round(start), round(end)))
        return op, 0, n_frames, edge, {"spans": spans}
    unit = "beats" if "beats" in edit else "seconds"
    region = edit.get(unit)
    if len(edit.keys() & coordinates) != 1:
        raise RocciaError("Specify exactly one range: beats or seconds, as [start, end].")
    scale = SR * 60 / bpm if unit == "beats" else SR
    start, stop = _range(region, unit, scale, n_frames)
    a, b = round(start), round(stop)
    edge = min((b - a) // 2, edge)
    p = {}
    if op == "copy":
        p["to"] = round(_number("to", edit.get("to"), 0, 1e7) * scale)
        if n_frames is not None and p["to"] + b - a > n_frames:
            raise RocciaError("copy would run past the end of the audio")
    elif op == "gain":
        p["db"] = _number("db", edit.get("db"), -96, 24)
    elif op == "fade":
        if edit.get("direction") not in ("in", "out"):
            raise RocciaError("fade needs direction 'in' or 'out'")
        p["direction"] = edit["direction"]
    elif op in ("throw", "tape_stop") and b - a < SR // 1000:
        raise RocciaError(f"{op} needs at least 1 ms")
    elif op == "throw":
        p["step"] = _grid(edit.get("grid", "1/8d"), bpm)
        if n_frames is not None and a + round(p["step"]) >= n_frames:
            raise RocciaError("The first echo would fall past the end of the audio")
        p["repeats"] = _number("repeats", edit.get("repeats", 3), 1, 16)
        if not isinstance(p["repeats"], int):
            raise RocciaError("repeats must be a whole number")
        p["feedback"] = _number("feedback", edit.get("feedback", .45), 0, .95)
        p["level_db"] = _number("level_db", edit.get("level_db", -9), -96, 0)
        p["pan"] = _number("pan", edit.get("pan", .6), -1, 1)
    elif op in ("stutter", "chop"):
        step = _grid(edit.get("grid", "1/16"), bpm)
        cells = math.floor((stop - start) / step)
        if round(start + cells * step) < b:
            cells += 1
        if not 2 <= cells <= 8192:
            raise RocciaError(f"{op} needs 2..8192 grid cells within the selection")
        order = edit.get("order") if op == "chop" else [0]
        if not isinstance(order, list) or not 1 <= len(order) <= cells:
            raise RocciaError(f"order must be a list of 1..{cells} slice indices or nulls")
        if any(i is not None and (type(i) is not int or not 0 <= i < cells) for i in order):
            raise RocciaError(f"order entries must be null (rest) or slice indices 0..{cells - 1}")
        p.update(start=start, step=step, cells=cells, order=order, gate=_number("gate", edit.get("gate", 1), .01, 1))
    return op, a, b, edge, p


def _plan(edits, bpm, n_frames):
    _number("bpm", bpm, 1, 1000)
    if not isinstance(edits, list) or not 1 <= len(edits) <= 256:
        raise RocciaError("edits must be a list of 1..256 operations")
    plan = []
    for i, edit in enumerate(edits):
        try:
            plan.append(_compile(edit, bpm, n_frames))
        except RocciaError as e:
            raise RocciaError(f"edits[{i}]: {e}", hint=e.hint) from e
    return plan


def validate_edits(edits: list[dict], bpm: float, n_frames: int | None = None) -> None:
    """Check all operations without rendering. Supply the frame count to check timeline bounds too."""
    _plan(edits, bpm, n_frames)


def _slices(src, edge, start, step, cells, order, gate):
    """Round absolute positions once per cut. A fractional sample per beat must not accumulate."""
    out = np.zeros_like(src)
    bounds = [round(start + k * step) - round(start) for k in range(cells)] + [src.shape[1]]
    for k in range(cells):
        idx = order[k % len(order)]
        if idx is None:
            continue
        a, b = bounds[k:k + 2]
        start, stop = bounds[idx:idx + 2]
        n = min(stop - start, round((b - a) * gate))
        fade = min(edge, n // 2) / SR
        out[:, a:a + n] = _dsp.fade(src[:, start:start + n], fade, fade)
    return out


def _throw(out, src, start, edge, step, repeats, feedback, level_db, pan):
    """A filtered send. The dry region is already in out, so only add delayed taps."""
    wet = _dsp.hp(src, 180)
    for k in range(1, repeats + 1):
        at = start + round(k * step)
        if at >= out.shape[1]:
            break
        wet = _dsp.lp(wet, max(1200, 6000 * .8 ** (k - 1)))
        n = min(wet.shape[1], out.shape[1] - at)
        fade = min(edge, n // 2) / SR
        tap = _dsp.fade(wet[:, :n], fade, fade)
        tap[0] *= min(1., 1 - pan)
        tap[1] *= min(1., 1 + pan)
        _dsp.place(out, tap, at, 10 ** (level_db / 20) * feedback ** (k - 1))
        pan = -pan


def edit_audio(x: np.ndarray, bpm: float, edits: list[dict]) -> np.ndarray:
    """Apply ordered operations to a private stereo buffer. Coordinates start at zero and end is exclusive."""
    out = _dsp.st2(x)
    for op, a, b, edge, params in _plan(edits, bpm, out.shape[1]):
        if op == "keep":
            last = 0
            for lo, hi in params["spans"]:
                out[:, last:lo] = 0
                fade = min(edge, (hi - lo) // 2) / SR
                out[:, lo:hi] = _dsp.fade(out[:, lo:hi], fade, fade)
                last = hi
            out[:, last:] = 0
            continue
        src = out[:, a:b]
        n = b - a
        if op == "throw":
            _throw(out, src, a, edge, **params)
            continue
        if op == "copy":
            a = params["to"]
            wet = src.copy()  # overlapping destination
        elif op == "reverse":
            wet = time.reverse(src)
        elif op == "tape_stop":
            wet = time.tape_stop(src, duration_s=n / SR)
        elif op == "drop":
            wet = np.zeros_like(src)
        elif op == "gain":
            wet = src * 10 ** (params["db"] / 20)
        elif op == "fade":
            ramp = np.linspace(0, 1, n)
            wet = src * (ramp if params["direction"] == "in" else ramp[::-1])
        else:
            wet = _slices(src, edge, **params)

        # Crossfade inside the destination only. At a file boundary there is no adjacent clip.
        dst = out[:, a:a + n]
        if edge:
            ramp = np.linspace(0, 1, edge)
            if a:
                wet[:, :edge] = dst[:, :edge] * (1 - ramp) + wet[:, :edge] * ramp
            if a + n < out.shape[1]:
                wet[:, -edge:] = dst[:, -edge:] * ramp + wet[:, -edge:] * (1 - ramp)
        dst[:] = wet
    return out
