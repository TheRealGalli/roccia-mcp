"""Effects on the wave (contract §10.6-7): cut a section of a sound or part, run a chain of fx_apply effects on it, write
a new part with its manifest. The licence trail comes from fx._io.source_of (a part brings its own manifest's sources),
the part is written with fx._io.write_part, and the manifest params record the cut and every step of the chain.

    {"taglio": {"inizio_s": 12.5, "fine_s": 15.0},          seconds in the SOURCE file's own time (optional)
     "catena": [{"effetto": "reverse", "parametri": {}},     effects in order (fx_apply names and params)
                {"effetto": "convolution_reverb", "parametri": {"ir": "plate-long", "mix": 0.4}}]}
"""
from __future__ import annotations

import math
from typing import Any

GENERATOR = "studio-scolpisci"
MAX_STEPS = 12
EDGE_FADE_S = 0.002          # a cut inside the sound gets 2 ms fades at the cut, so it does not click


class SculptError(ValueError):
    """Bad request (Italian message for the browser)."""


def processors() -> list[str] | None:
    """The fx_apply effect names, or None if the fx package cannot be imported here."""
    try:
        from ..fx.api import PROCESSORS
        return list(PROCESSORS)
    except Exception:
        return None


def parse_chain(body: dict) -> list[dict]:
    """`catena` (a list of {"effetto", "parametri"}) or the single `effetto`/`parametri` -> [{"effetto", "parametri"}]."""
    raw = body.get("catena")
    if raw is None or raw == []:
        if body.get("effetto") is None:
            return []
        raw = [{"effetto": body.get("effetto"), "parametri": body.get("parametri")}]
    if not isinstance(raw, list):
        raise SculptError("catena deve essere una lista di effetti")
    if len(raw) > MAX_STEPS:
        raise SculptError(f"troppi effetti in fila (massimo {MAX_STEPS})")
    out = []
    known = processors()
    for i, step in enumerate(raw):
        if not isinstance(step, dict):
            raise SculptError(f"effetto {i + 1}: serve un oggetto {{effetto, parametri}}")
        name, params = step.get("effetto"), step.get("parametri")
        if not isinstance(name, str) or not name or not name.replace("_", "").isalpha() or not name.islower():
            raise SculptError(f"effetto {i + 1}: nome non valido")
        if known is not None and name not in known:
            raise SculptError(f"effetto sconosciuto: {name}")
        if params is None:
            params = {}
        if not isinstance(params, dict):
            raise SculptError(f"effetto {i + 1} ({name}): parametri deve essere un oggetto")
        out.append({"effetto": name, "parametri": params})
    return out


def _num(v: Any, what: str) -> float | None:
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise SculptError(f"taglio: {what} deve essere un numero di secondi")
    return float(v)


def parse_cut(t: Any) -> dict | None:
    if t is None:
        return None
    if not isinstance(t, dict):
        raise SculptError("taglio deve essere {inizio_s, fine_s}")
    a = _num(t.get("inizio_s"), "inizio_s") or 0.0
    b = _num(t.get("fine_s"), "fine_s")
    if a < 0:
        raise SculptError("taglio: inizio_s non può essere negativo")
    if b is not None and b <= a:
        raise SculptError("taglio: fine_s deve venire dopo inizio_s")
    return {"inizio_s": a, "fine_s": b}


def cut(x, taglio: dict | None, sr: int):
    """(2, n) -> the section [inizio_s, fine_s) with short fades where the cut falls inside the sound."""
    import numpy as np

    from ..core.errors import RocciaError
    if not taglio:
        return x
    n = x.shape[1]
    a = int(round(taglio["inizio_s"] * sr))
    b = n if taglio.get("fine_s") is None else min(n, int(round(taglio["fine_s"] * sr)))
    if a >= n:
        raise RocciaError(f"the cut starts after the end of the sound ({n / sr:.2f} s)",
                          hint="inizio_s is in seconds of the source file")
    y = x[:, a:b].copy()
    f = min(int(EDGE_FADE_S * sr), y.shape[1] // 2)
    if f > 0:
        ramp = np.linspace(0.0, 1.0, f, endpoint=False)
        if a > 0:
            y[:, :f] *= ramp
        if b < n:
            y[:, -f:] *= ramp[::-1]
    return y


def run_chain(x, catena: list[dict], bpm: float | None):
    """Apply the effects in order (the same processors and argument handling as fx_apply). Returns (audio, out bpm)."""
    from ..fx import api as fx
    out_bpm = bpm
    for step in catena:
        kw = dict(step["parametri"])
        if step["effetto"] == "stretch" and kw.get("to_bpm") is not None:
            if kw.get("from_bpm") is None and out_bpm:
                kw["from_bpm"] = out_bpm
            out_bpm = float(kw["to_bpm"])
        x = fx._call(fx._PROC[step["effetto"]], x, kw, out_bpm)
    return x, out_bpm


def sculpt(source: str, label: str, catena: list[dict], taglio: dict | None, bpm: float | None, out_path: str) -> dict:
    """source = a sound ref or an absolute file path; label = how the source is written in the manifest (the ref, or
    the path relative to the project). Returns write_part's result."""
    from ..core.audio import SR, load
    from ..fx import _io
    path, sources = _io.source_of(source)
    x = load(path, cache=False)
    x = cut(x, taglio, SR)
    y, out_bpm = run_chain(x, catena, bpm)
    params = {"input": label, "taglio": taglio, "catena": catena, "bpm": bpm, "via": "roccia-studio"}
    return _io.write_part(y, out_path, GENERATOR, params, sources, bpm=out_bpm)
