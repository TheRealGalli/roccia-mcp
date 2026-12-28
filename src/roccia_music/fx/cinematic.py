"""Reproducible, layered cinematic sound design. No model or external instrument required."""
from __future__ import annotations

import math

import numpy as np
import soundfile as sf

from ..core.audio import SR, resample, to_stereo
from ..core.errors import LicenceError, RocciaError
from ..core.manifest import read_manifest
from . import _dsp, _io

BRASS = ("braam", "impact", "growl")
SPECTRAL = ("choir", "texture", "signal")
GRAINS = ("freeze", "swarm", "fracture")
KINDS = BRASS + SPECTRAL + GRAINS + ("sample",)
DEFAULTS = dict(braam=33, impact=28, growl=36, choir=45, texture=38, signal=48, freeze=38, swarm=40, fracture=33, sample=48)
ROLES = dict(growl="bass", choir="choir", texture="pad", freeze="pad")
KNOBS = {"motion", "grit", "color"}
LAYER_KEYS = KNOBS | {"inserts", "modulation", "kind", "gain_db", "start_s", "duration_s", "pan",
                      "root_midi", "source", "offset_s", "pitch", "reverse"}


def _number(key, x, lo, hi):
    if type(x) not in (int, float) or not math.isfinite(x) or not lo <= x <= hi:
        raise RocciaError(f"{key} must be a finite number in [{lo}, {hi}]")
    return x


def _source(ref, offset, seconds=12):
    if not isinstance(ref, str) or not ref.strip():
        raise RocciaError("sample, freeze, swarm and fracture need a source", hint="Use a sound ref or a traced WAV with a manifest.")
    path, sources = _io.source_of(ref)
    if ref.startswith("user:"):
        manifest = read_manifest(path)
        if manifest and manifest.get("generator") == "roccia-cinematic":
            sources = manifest.get("sources")
    if not sources or any(s.get("licence") in (None, "", "unknown") or
                          s.get("music_use") in ("personal-only", "unknown") for s in sources):
        raise LicenceError("Source has no verified music use", hint="Choose an indexed sound or register your sample first.")
    # Read a bounded region even if the source is a long field recording.
    with sf.SoundFile(path) as f:
        start = round(offset * f.samplerate)
        if f.channels > 2 or f.samplerate > 384000 or f.frames - start < .02 * f.samplerate:
            raise RocciaError("Expected at least 20 ms of mono or stereo audio after offset_s (up to 384 kHz)")
        f.seek(start)
        x = resample(to_stereo(f.read(math.ceil(seconds * f.samplerate), always_2d=True).T), f.samplerate)
    if not np.isfinite(x).all() or np.max(np.abs(x)) < 1e-7:
        raise RocciaError("Source window is silent or invalid")
    return x.astype(np.float32), sources


def _sample(p, n):
    # A direct sample keeps its attack. Transpose like a sampler, then
    # pad the requested window. Reverse the audible region before padding.
    _number("root_midi", p["root_midi"], 0, 127)
    ratio = 2 ** (_number("pitch", p.get("pitch", 0), -24, 24) / 12)
    data, sources = _source(p.get("source"), _number("offset_s", p.get("offset_s", 0), 0, 86400),
                            n * ratio / SR + .01)
    data = resample(data, SR, SR / ratio)[:, :n]
    if p.get("reverse"):
        data = data[:, ::-1]
    if not np.isfinite(data).all() or np.max(np.abs(data)) < 1e-7:
        raise RocciaError("Sample is silent inside the requested window")
    data = _dsp.fade(data, 0, min(.003, data.shape[1] / SR / 4))
    return _dsp.fit(_dsp.normalize_peak(data, 0), n), sources


def _process_layer(y, layer, bpm, chain):
    # Reuse the track processor registry and the automation primitives.
    # Each curve spans the layer itself, independent of start time.
    controls = layer.get("modulation", {})
    ranges = {"gain_db": (-80, 12), "pan": (-1, 1), "cutoff_hz": (20, 20000)}
    if not isinstance(controls, dict) or set(controls) - ranges.keys():
        raise RocciaError("modulation accepts gain_db, pan and cutoff_hz")
    for key, values in controls.items():
        if not isinstance(values, list) or not 2 <= len(values) <= 64:
            raise RocciaError(f"modulation.{key} needs 2 to 64 evenly spaced values")
        for value in values:
            _number(key, value, *ranges[key])
    if "cutoff_hz" in controls:
        y = _dsp.moving_filter(y, controls["cutoff_hz"])
    if "inserts" in layer:
        y = _insert_chain(y, layer["inserts"], bpm, chain)
    if "gain_db" in controls:
        y *= 10 ** (_dsp.envelope(controls["gain_db"], y.shape[1]) / 20)
    if "pan" in controls:
        pan = _dsp.envelope(controls["pan"], y.shape[1])
        y *= np.sqrt(np.stack((1 - pan, 1 + pan)))
    return y


def _insert_chain(y, steps, bpm, chain):
    if not steps and isinstance(steps, list):
        return y
    if chain is None:
        raise RocciaError("Render recipes with inserts through studio.design.render")
    if not isinstance(steps, list) or len(steps) > 8:
        raise RocciaError("Use up to eight inserts per chain")
    return chain(steps, bpm, frames=y.shape[1], x=y)


def _voice(p, n, seed):
    from . import cine_brass, cine_grains, cine_spectral
    kind = p["kind"]
    if kind not in KINDS:
        raise RocciaError(f"Unknown kind {kind!r}", hint=", ".join(KINDS))
    if kind == "sample":
        return _sample(p, n)
    root = _number("root_midi", p["root_midi"], 16, 55)
    args = (kind, np.arange(n) / SR, SR, 440 * 2 ** ((root - 69) / 12), np.random.default_rng(seed),
            *(_number(k, p[k], 0, 1) for k in ("motion", "grit", "color")))
    sources = []
    if kind in GRAINS:
        pitch = _number("pitch", p.get("pitch", 0), -24, 24)
        data, sources = _source(p.get("source"), _number("offset_s", p.get("offset_s", 0), 0, 86400))
        y = cine_grains.synth(*args, data, pitch)
    else:
        if p.get("source") or p.get("offset_s") or p.get("pitch"):
            raise RocciaError("source, offset_s and pitch apply only to sample, freeze, swarm and fracture")
        y = (cine_brass if kind in BRASS else cine_spectral).synth(*args)
    if y.shape != (2, n) or not np.isfinite(y).all() or np.max(np.abs(y)) < 1e-7:
        raise RocciaError(f"{kind} did not yield usable stereo audio")
    return _dsp.normalize_peak(y, 0), sources


def _room(y, space, rng):
    """Sparse, asymmetric first reflections feeding a dense frequency-dependent diffuse field."""
    n = y.shape[1]
    m = min(n, round(SR * (.55 + 3.2 * space)))
    size = 1 << (n + m - 2).bit_length()
    t = np.arange(m) / SR
    early = .012 + .027 * space
    age = np.maximum(0, t - early)
    env = (1 - np.exp(-age * 65)) * np.exp(-6.91 * age / (.45 + 3.1 * space))
    noise = rng.normal(size=(2, m))
    ir = (_dsp.lp(noise, 1650) + .65 * noise * np.exp(-age * 7)) * env
    ir /= np.sqrt(np.sum(ir * ir, axis=1, keepdims=True))
    for ch in range(2):
        for delay, gain in ((.002, .54), (.013, -.39), (.029, .33), (.051, -.22), (.081, .14)):
            ir[ch, round(SR * (early + delay + rng.uniform(0, .006)))] += gain
    wet = _dsp.hp(_dsp.lp(y * .68 + y[::-1] * .32, 7800), 155)
    wet = np.fft.irfft(np.fft.rfft(wet, size) * np.fft.rfft(ir, size), size)[:, :n]
    return y + wet * (.68 * space)


def _finish(y, p, rng):
    # Split the side only. A fold-down retains the exact dry centre regardless of width.
    y = _dsp.hp(y, 16)
    if p["space"]:
        y = _room(y, p["space"], rng)
    mid, side = (y[0] + y[1]) * .5, (y[0] - y[1]) * .5
    low = _dsp.lp(_dsp.lp(mid, 110), 110)[0]
    # Zero-phase sub shelf so the lowest octave does not cancel against the dry path.
    low = _dsp.lp(_dsp.lp(low[::-1], 110), 110)[0, ::-1]
    mid += (2 ** ((p["sub"] - .5) * 2.4) - 1) * low
    side = _dsp.hp(_dsp.hp(side, 155), 155)[0] * p["width"] * 1.65
    side *= min(1., .85 * np.linalg.norm(mid) / max(np.linalg.norm(side), 1e-10))
    y = np.stack((mid + side, mid - side))
    fade = min(p["duration_s"] * .12, .025 + p["space"] * .4)
    y = _dsp.fade(y, .001, fade, curve=1.5)
    y = _dsp.normalize_peak(y, 0)
    # Round off the tallest transients, then check inter-sample peaks at 4x.
    y = np.tanh(y * 1.15)
    peak = float(np.max(np.abs(resample(y, SR, SR * 4))))
    if not math.isfinite(peak) or peak < 1e-7:
        raise RocciaError("Invalid or silent result")
    return y * min(10 ** (-1.6 / 20) / peak, 10 ** ((-15 - _dsp.lufs(y)) / 20))


def render(p, *, chain=None):
    """Render a saved recipe offline without publishing. Return audio and flattened licence sources."""
    duration = _number("duration_s", p["duration_s"], .4, 20)
    layers = p["layers"]
    if not isinstance(layers, list) or len(layers) > 4:
        raise RocciaError("Use up to four additional layers")
    for key in ("sub", "width", "space"):
        _number(key, p[key], 0, 1)
    if type(p["seed"]) is not int or not 0 <= p["seed"] < 2**32:
        raise RocciaError("seed must be an unsigned 32-bit integer")
    bpm = _number("bpm", p.get("bpm", 120), 20, 400)
    seeds = np.random.SeedSequence(p["seed"]).spawn(6)
    y, sources = _voice(p, round(SR * duration), seeds[0])
    y = _process_layer(y, p, bpm, chain)
    for i, layer in enumerate(layers):
        if not isinstance(layer, dict) or set(layer) - LAYER_KEYS or "kind" not in layer:
            raise RocciaError(f"Layer {i + 1} needs kind, allowed keys are {sorted(LAYER_KEYS)}")
        at = _number("start_s", layer.get("start_s", 0), 0, round(duration - .4, 9))
        length = _number("duration_s", layer.get("duration_s", round(duration - at, 9)), .4, round(duration - at, 9))
        pan = _number("pan", layer.get("pan", 0), -1, 1)
        db = _number("gain_db", layer.get("gain_db", -6), -60, 12)
        if type(layer.get("reverse", False)) is not bool:
            raise RocciaError("Layer reverse must be a boolean")
        local = {k: p[k] for k in KNOBS | {"root_midi"}}
        if p["kind"] == "sample" and layer["kind"] != "sample" and not 16 <= local["root_midi"] <= 55:
            local["root_midi"] = DEFAULTS.get(layer["kind"], 48)
        z, origins = _voice({**local, **layer}, round(SR * length), seeds[i + 1])
        sources.extend(origins)
        if layer.get("reverse") and layer["kind"] != "sample":
            z = z[:, ::-1]
        z = _process_layer(z, layer, bpm, chain)
        z = _dsp.fade(z, .002, .012) * np.sqrt([[1 - pan], [1 + pan]])
        _dsp.place(y, z, round(at * SR), 10 ** (db / 20))
    if "bus_inserts" in p:
        y = _insert_chain(y, p["bus_inserts"], bpm, chain)
    return _finish(y, p, np.random.default_rng(seeds[-1])), _io.dedupe(sources)
