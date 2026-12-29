"""Deterministic, pre-mix control curves for roccia.timing/1. No sample reads."""
from __future__ import annotations

import math
from bisect import bisect_right

import numpy as np

from ..core.audio import SR
from ..core.control_clock import FPS, frame_count, pack_curve, select_signals
from ..core.errors import RocciaError
from ..engine.arrangement import bars_to_seconds, written_gate
from ..engine.roles import GM_DRUMS, written_role

# Release in seconds. All groups share a fixed gain reference.
GROUPS = {
    'scoreDrums': (('kick', 'snare', 'hat', 'perc'), .095),
    'scoreBass': (('bassNote',), .195),
    'scoreMusic': (('scoreHit',), .255),
    'scoreEffects': (('impact', 'riseEnd'), .205),
    'scoreVoice': (('vox',), .155),
}


def control_signal(track, sound):
    """Classify written metadata without reading source paths."""
    role = written_role(track, sound)
    if role in GM_DRUMS:
        return {"kick": "kick", "snare": "snare", "clap": "snare",
                "hat_open": "hat", "hat_closed": "hat", "hat": "hat"}.get(role, "perc")
    return {"bass": "bassNote", "voice": "vox", "impact": "impact"}.get(role, "scoreHit")


def _number(x):
    if type(x) not in (int, float) or not math.isfinite(x):
        raise RocciaError("Expected finite written gain, velocity or time")
    return x


def render_stop_sample(arr):
    """Exclusive normal render bound, preserving engine.render's order of rounding."""
    end = arr.get("end") or {}
    stop = bars_to_seconds(arr, end["bar"] if "bar" in end else arr["bars"])
    return int(stop * SR + end.get("tail_s", 0) * SR)


def hit_timestamp(seconds):
    """Keep the original mixer sample for both ties-to-even and JS half-up readers."""
    stamp = round(seconds, 9)
    # A nanosecond can be exactly on a half sample. Keep the stamp strictly
    # inside the intended sample even if float multiplication hides that tie.
    ns = round(stamp * 1_000_000_000)
    error = ns * SR - round(seconds * SR) * 1_000_000_000
    if abs(error) >= 500_000_000:
        return (ns - (1 if error > 0 else -1)) / 1_000_000_000
    return stamp


def mark_sample_time(events, index, stop_sample):
    """Match the mixer clock without reading or estimating source lengths.

    A normal event must occupy at least one sample. An aligned end is a
    written marker, whose onset depends on the source length and pitch.
    """
    event = events[index]
    time = event["t"]
    if event["align_end"]:
        return time
    start = max(0, round(time * SR))
    if start >= stop_sample or written_gate(events, index, SR) == 0:
        return None
    return start / SR


def gain_at(track, sound, bar):
    """Replicate the mixer's static gains and linear interpolation of dB at each mark."""
    static = _number(track.get('gain_db', 0)) + _number(sound.get('gain_db', 0))
    lanes = []
    for lane in track.get('automation') or []:
        if lane['type'] != 'volume':
            continue
        points = sorted((_number(t) * bar, _number(db)) for t, db in lane['points'])
        if not points:
            raise RocciaError('Empty volume automation')
        lanes.append(tuple(zip(*points, strict=True)))

    def gain(seconds, velocity):
        if not velocity:
            return 0.
        db = static + 20 * math.log10(abs(_number(velocity)))
        for times, levels in lanes:
            i = bisect_right(times, seconds)
            if i == 0:
                db += levels[0]
            elif i == len(times):
                db += levels[-1]
            else:
                u = (seconds - times[i-1]) / (times[i] - times[i-1])
                db += levels[i-1] + u * (levels[i] - levels[i-1])
        _number(db)
        # A ramp landing on -60 dB must stay closed with or without fused multiply-add.
        return 0. if db <= -60. + 1e-10 else 10 ** (min(0., db) / 20)
    return gain


def _curve(peaks, release, attack):
    """Follow the strongest event. Fixed attack and decay, independent of output video FPS."""
    decay = math.exp(-1 / (FPS * release))
    follow = 1 - math.exp(-1 / (FPS * attack)) if attack else 1.
    v = y = 0.
    result = np.empty_like(peaks)
    for i, x in enumerate(peaks):
        v = max(float(x), v * decay)
        y += (v - y) * follow
        result[i] = y if y > .00005 else 0
    return result


def signal_size(seconds, count):
    return frame_count(seconds, FPS, count)


def _add_peaks(peaks, marks, seconds):
    for t, amplitude in marks:
        if 0 <= t < seconds:
            # Events on the same mixer sample must hit the same envelope
            # tick, even when the written times straddle a frame edge.
            sample = round(t * SR)
            i = min(len(peaks) - 1, (sample * FPS + SR - 1) // SR)
            peaks[i] = max(peaks[i], math.sqrt(amplitude))


def score_controls(hits, seconds, *, summary_only=False, signals=None, compact=False, track_hits=None):
    track_hits = track_hits or {}
    groups = {k: (roles, release) for k, (roles, release) in GROUPS.items()
              if any(hits.get(role) for role in roles)}
    selected = select_signals(signals, (*groups, 'scorePulse', 'scoreDrive', *sorted(track_hits)))
    size = signal_size(seconds, len(selected))
    curves = {}

    def add(name, values):
        curves[name] = pack_curve(values, FPS, 5, summary_only=summary_only, compact=compact)

    all_peaks = np.zeros(size) if 'scorePulse' in selected else None
    drive = np.zeros(size) if 'scoreDrive' in selected else None
    for name, (roles, release) in groups.items():
        # Drive depends on every group's envelope. Pulse only needs the union of attacks.
        need_curve = name in selected or drive is not None
        if not need_curve and all_peaks is None:
            continue
        peaks = np.zeros(size) if need_curve else all_peaks
        for role in roles:
            _add_peaks(peaks, hits.get(role, ()), seconds)
        if not need_curve:
            continue
        if all_peaks is not None:
            np.maximum(all_peaks, peaks, out=all_peaks)
        values = _curve(peaks, release, .019)
        if drive is not None:
            drive += values * values
        if name in selected:
            add(name, values)
        del values, peaks
    if all_peaks is not None:
        add('scorePulse', _curve(all_peaks, .055, 0))
    if drive is not None:
        add('scoreDrive', _curve(np.minimum(1., np.sqrt(drive)), .174, .042))
    # Independent scorePulse envelopes must never feed back into the group mix.
    for name in selected:
        if name in track_hits:
            peaks = np.zeros(size)
            _add_peaks(peaks, track_hits[name], seconds)
            add(name, _curve(peaks, .055, 0))
    return curves
