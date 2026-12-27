"""One private synth note, rendered off the Studio process. No writes to the project."""
from __future__ import annotations

import base64
import io
import json
import math
import os
import re
import subprocess
import sys
import threading
from collections import OrderedDict
from contextlib import contextmanager
from pathlib import Path

_slot = threading.Lock()
_cache_lock = threading.Lock()
_cache = OrderedDict()
_MAX_NOTES = 16
_MAX_WAV_BYTES = 16 * 1024 * 1024


def controls(data):
    preset = data.get("preset")
    if not isinstance(preset, str) or not preset.startswith(("surge:", "dexed:")) or len(preset) > 400:
        raise ValueError("preset")
    out = {"preset": preset}
    for key, lo, hi in (("note", 0, 127), ("at", 0, 1), ("tone", -1, 1), ("db", -15, 7), ("seconds", .01, 15)):
        v = float(data.get(key, 0))
        if not math.isfinite(v) or not lo <= v <= hi:
            raise ValueError(key)
        out[key] = v
    return out


def _stamp(path):
    s = path.stat()
    return str(path.resolve()), s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def _cache_key(request):
    """Track the preset and the VST3 binary, including in-place bundle updates."""
    from ..core import plugins
    from ..core.errors import MissingSound
    from ..synth import host, presets

    try:
        patch = presets.get(request["preset"])
        layer = patch["layer"]
        engine = patch["engine"]
        bundle = plugins.find(host.ENGINES[engine])
        if bundle is None:
            return None
        source = (host.find_surge_patch(layer["patch"]) if engine == "surge"
                  else host.find_cartridge(layer["cartridge"]))
        modules = tuple(_stamp(p) for p in sorted(bundle.glob("Contents/*/*")) if p.stem == bundle.stem)
        return (tuple(request.items()), _stamp(source), _stamp(bundle), modules, os.getenv("SURGE_DATA_HOME"))
    except (OSError, MissingSound):
        # A newly installed preset may only be known to the fresh worker.
        return None


def preview(data):
    request = controls(data)
    if not request["tone"] and not request["db"]:
        return None
    key = _cache_key(request)
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            wav, knobs = _cache[key]
            return {"wav": wav, "knobs": dict(knobs)}
        if not _slot.acquire(blocking=False):
            return None
    try:
        result = _run_worker(request)
        if not isinstance(result, dict):
            return None
        wav, knobs = result.get("wav"), result.get("knobs")
        if not isinstance(wav, str) or not wav or not isinstance(knobs, dict) or not knobs:
            return None
        if key is not None and key == _cache_key(request) and len(wav) <= _MAX_WAV_BYTES:
            with _cache_lock:
                _cache[key] = wav, dict(knobs)
                while len(_cache) > _MAX_NOTES or sum(len(entry[0]) for entry in _cache.values()) > _MAX_WAV_BYTES:
                    _cache.popitem(last=False)
        return result
    except (subprocess.TimeoutExpired, json.JSONDecodeError):
        return None
    finally:
        _slot.release()


def _run_worker(request):
    # Some instruments print to stdout or require the main thread.
    src = str(Path(__file__).resolve().parents[2])
    code = ("import sys; sys.path.insert(0,sys.argv[1]); "
            "from roccia_music.studio.timbre import worker; worker()")
    proc = subprocess.run([sys.executable, "-I", "-c", code, src], input=json.dumps(request),
                          capture_output=True, timeout=32, text=True, errors="replace")
    if not proc.returncode:
        for line in proc.stdout.splitlines():
            if line.startswith("ROCCIA_JSON "):
                return json.loads(line[12:])
    return None


@contextmanager
def _preview_parameters(names):
    """Only in the single-use worker. Skip Pedalboard's expensive range
    discovery for thousands of knobs we never use. Keep the public wrappers,
    including Dexed's program switch. Other versions can do the full scan.
    """
    try:
        from pedalboard._pedalboard import PARAMETER_NAME_REGEXES_TO_IGNORE as ignored
    except ImportError:
        ignored = None
    if not isinstance(ignored, set):
        yield
        return
    labels = "|".join(re.escape(name.replace("_", " ")) for name in (*names, "program"))
    skip = re.compile(rf"(?!(?:{labels})$)", re.IGNORECASE)
    ignored.add(skip)
    try:
        yield
    finally:
        ignored.discard(skip)


def worker():
    import numpy as np
    import soundfile as sf

    from ..core.audio import SR
    from ..lock import heavy_job
    from ..synth import host, presets, recipes

    p = controls(json.load(sys.stdin))
    patch = presets.get(p["preset"])
    engine = patch["engine"]
    hold = 1.65 if patch["role"] in ("pad", "strings") else .9
    x, y, at = p["tone"], p["db"]/15, p["at"]
    duration = p["seconds"]
    with heavy_job("studio-forma", timeout_s=.3), host.quiet_stdout(), _preview_parameters(host.KNOBS[engine]):
        plugin = host.load_layer(patch["layer"], key="studio", sync_controller=True)
        parameters = plugin.parameters
        base = {name: float(parameters[name].raw_value) for name in host.KNOBS[engine] if name in parameters}
        # Relative moves preserve the character of the actual preset.
        cutoff = .21*x + .18*y
        resonance = .12*abs(x) + .09*abs(y)
        delta = {"cutoff": cutoff, "resonance": resonance}
        if engine == "surge":
            delta = {"a_filter_1_cutoff": cutoff, "a_filter_1_resonance": resonance,
                     "a_amp_eg_attack": -.14*y*max(0, 1-3*at),
                     "a_amp_eg_release": .18*y*max(0, 3*at-2),
                     "a_osc_1_unison_detune": .05*x}
        values = {k: round(max(0., min(1., base[k]+d)), 5) for k, d in delta.items()
                  if k in base and abs(d) > .0001}
        # Read the controller state on the first instance. Rendering on a
        # fresh instance avoids retaining the host's controller-sync reset.
        curves = {k: ([0.], [v]) for k, v in values.items()}
        audio, info = recipes.render_info(p["preset"], [(0., round(p["note"]), hold, .82)],
                                          tail_s=max(1.3, duration-hold), automation=curves)
    if not values or not np.isfinite(audio).all() or np.max(np.abs(audio)) < .001:
        return
    if not info["automated"]:
        return
    buf = io.BytesIO()
    sf.write(buf, audio.T, SR, subtype="PCM_24", format="WAV")
    print("\nROCCIA_JSON " + json.dumps({"wav": base64.b64encode(buf.getvalue()).decode(), "knobs": values}), flush=True)
