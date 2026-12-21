"""One private synth note, rendered off the Studio process. No writes to the project."""
from __future__ import annotations

import base64
import io
import json
import math
import subprocess
import sys
import threading
from pathlib import Path

_slot = threading.Lock()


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


def preview(data):
    request = controls(data)
    if not _slot.acquire(blocking=False):
        return None
    try:
        # Some instruments print to stdout or require the main thread.
        src = str(Path(__file__).resolve().parents[2])
        code = ("import sys; sys.path.insert(0,sys.argv[1]); "
                "from roccia_music.studio.timbre import worker; worker()")
        proc = subprocess.run([sys.executable, "-I", "-c", code, src], input=json.dumps(request),
                              capture_output=True, timeout=32, text=True, errors="replace")
        for line in proc.stdout.splitlines():
            if line.startswith("ROCCIA_JSON "):
                return json.loads(line[12:])
        return None
    except subprocess.TimeoutExpired:
        return None
    finally:
        _slot.release()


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
    with heavy_job("studio-forma", timeout_s=.3), host.quiet_stdout():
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
