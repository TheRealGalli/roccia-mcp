"""Bounded pre-master phrase comparison, using the renderer's native processing order."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..engine.buses import process_bus
from ..engine.inserts import chain
from ..engine.mixer import Mixer
from ..engine.vocal_layers import sculpt_indices
from .multiverse import _require

CONTEXT = 4 * SR
NATIVE = {"gain", "eq", "highpass", "lowpass", "compressor", "gate", "delay", "reverb", "saturate", "widen", "mono_below"}
FALLBACK = "Use the track-only check or verify an existing complete render."


def _supported(rv):
    _require(not (rv or {}).get("ir"), f"External impulse response. {FALLBACK}")


def inserts(reader, track):
    """Split at the same Forma rack boundary as Mixer.add_track. Never open external processors."""
    meta = reader.arr.get("meta") or {}
    rack = (meta.get("roccia_rack") or {}).get(track["id"]) or {}
    steps = track.get("inserts") or []
    block = sculpt_indices(reader.arr, track)
    split = block.start if block and rack.get("order") == "post_eq" else len(steps)
    _require(isinstance(steps, list) and len(steps) <= 32, "Invalid insert list")
    before, after = [], []
    for i, step in enumerate(steps):
        if step.get("bypass") is True or step.get("mix", 1) == 0:
            continue
        if "bars" in step:
            lo, hi = [round(b * 240 * SR / reader.arr["bpm"]) for b in step["bars"]]
            if hi <= reader.first or lo >= reader.last:
                continue
        _require(step["effect"] in NATIVE, f"{track['id']} needs {step['effect']}. {FALLBACK}")
        if step["effect"] == "reverb":
            _supported(step.get("params"))
        (before if i < split else after).append(step)
    for au in track.get("automation") or []:
        if au["type"] == "reverb":
            _supported(au.get("reverb"))
    return before, after


def apply_chain(reader, x, steps):
    if not steps:
        return x
    reader._charge(len(steps) * x.shape[1])
    timeline = int((reader.arr["bars"] + 2) * reader.bar * SR)
    return chain(steps, reader.arr["bpm"], frames=timeline, x=x, origin=reader.first)


def _duck(reader, rules, muted):
    """Keep triggers just outside both edges. Preserve the renderer's integer sample grid."""
    mix = Mixer(reader.arr)
    release = max(rule.get("release_ms", 140) for rule in rules)
    _require(all(0 < r.get("release_ms", 140) <= 3000 for r in rules), f"Sidechain release out of range. {FALLBACK}")
    origin = max(0, reader.first - int(4 * SR * release / 1000) - SR//500 - 2)
    # A hit at or just beyond the cut still ducks the final 2 ms.
    end = reader.last + SR//500
    mix.n = end - origin
    for key in {key for rule in rules for key in rule["from"]} - muted:
        # sidechain_curve truncates times. Move to the interior of each sample.
        mix.hits[key] = [(n-origin+.25)/SR for n in reader.trigger_frames.get(key, ()) if origin <= n < end]
    gain = np.ones(reader.last-reader.first)
    for rule in rules:
        curve = mix.sidechain_curve(rule)
        if curve is not None:
            gain *= curve[reader.first-origin:reader.last-origin]
    return gain


def compare(reader, rows, focus, omit, read):
    """Mix one bus at a time. Recompute only changed inputs to each nonlinear processor."""
    arr = reader.arr
    for stop in arr.get("tape_stops") or []:
        at = stop["bar"]*reader.bar + stop.get("step", 0)*reader.step
        end = at + (stop.get("steps", 4)+stop.get("silence_steps", 0))*reader.step
        _require(round(at*SR) >= reader.last or round(end*SR) <= reader.first, f"Tape stop near the phrase. {FALLBACK}")
    rules = arr.get("sidechain") or []
    _require(len(rules) <= 16, f"Too many sidechains. {FALLBACK}")
    triggers = {key for rule in rules for key in rule["from"]}
    by_bus = {}
    for track in rows:
        by_bus.setdefault(track["bus"], []).append(track)
        if track["id"] in triggers and "sound" in track:
            reader.trigger_events[track["id"]] = reader.events(track)
    n = reader.last-reader.first
    sums = np.zeros((4, 2, n-reader.trim))
    direct = np.zeros((2, n-reader.trim))
    for name, tracks in by_bus.items():
        cfg = (arr.get("buses") or {}).get(name) or {}
        _require(not (cfg.get("density") or cfg.get("ott")), f"Bus {name} requires external processing. {FALLBACK}")
        _supported(cfg.get("reverb"))
        dry, lead, layer = np.zeros((3, 2, n))
        for track in tracks:
            audio = read(track)
            if audio is None:
                continue
            key = track["id"]
            if key in focus:
                direct += reader.direct
                lead += audio
            elif key in omit:
                layer += audio
            else:
                dry += audio
        relevant = [r for r in rules if name in r.get("to", [])]
        removes_key = any(omit.intersection(r["from"]) for r in relevant)
        gains = [_duck(reader, relevant, set()) if relevant else 1]
        if removes_key:
            gains.append(_duck(reader, relevant, omit))
        has_lead, has_layer = np.any(lead), np.any(layer)
        cache = {}
        # For focus isolation keep its key signal running. A real A/B mute removes the key too.
        for dest, (no_focus, muted) in zip(sums, ((False, False), (False, True), (True, False), (True, True)), strict=True):
            key = (not no_focus and has_lead, not muted and has_layer, muted and removes_key)
            if key not in cache:
                x = dry.copy()
                if key[0]:
                    x += lead
                if key[1]:
                    x += layer
                x *= gains[int(key[2])]
                if np.any(x):
                    y, warnings = process_bus(name, x, cfg)
                    _require(not warnings and np.isfinite(y).all(), f"Incomplete bus {name}. {FALLBACK}")
                    cache[key] = y[:, reader.trim:].copy()
                else:
                    cache[key] = 0
            dest += cache[key]
    full, reduced, base_a, base_b = sums
    info = dict(post_bus=True, context_s=round(reader.trim/SR, 3), buses=len(by_bus), sidechains=len(rules),
                muted_triggers=sorted(omit & triggers),
                scope="48 kHz pre-master estimate. Native inserts, automation, sidechain and buses. "
                      "Finite history can change tails, dynamics and saturation. Focus activity follows direct notes. "
                      "The contribution is a bus difference with focus triggers held. No master or artistic rating.")
    return full, reduced, full-base_a, base_b, base_a-base_b, direct, info
