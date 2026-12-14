"""Bus processing chain (order matters, keep the original): hp -> lp -> reverb (parallel send) -> eq bells ->
saturate -> density (Airwindows) -> OTT -> wide -> mono_below. Missing plugins are skipped with a warning
(returned, not printed). Reverb with "ir" uses fx.space.convolution_reverb (package B contract)."""
from __future__ import annotations

import numpy as np

from ..core import dsp
from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.stdio import quiet_stdout


def _pb(fx, x: np.ndarray) -> np.ndarray:
    return fx(np.ascontiguousarray(x, dtype=np.float32), SR).astype(np.float64)


def _airwindows(effect: str, key: str):
    from ..core import plugins
    from .juce_state import airwindows
    p = plugins.load("Airwindows Consolidated", key)
    airwindows(p, effect)
    return p


def reverb_send(x: np.ndarray, rv: dict) -> tuple[np.ndarray, list[str]]:
    """Parallel reverb: returns x + wet * reverb(hp(x)), same length as x (the tail past the buffer is cut)."""
    if rv.get("ir"):
        try:
            from ..fx import space
            y = space.convolution_reverb(x, ir=rv["ir"], mix=1.0, tail_s=rv.get("tail_s", 3.0),
                                         predelay_ms=rv.get("predelay_ms", 20.0), lowcut=rv.get("lowcut", 200.0),
                                         highcut=rv.get("highcut", 8000.0))
            return x + rv.get("wet", 0.2) * np.asarray(y, dtype=np.float64)[:, :x.shape[1]], []
        except RocciaError as e:
            return x, [f"IR reverb {rv['ir']!r} skipped: {e}"]
    from pedalboard import HighpassFilter, Reverb
    pad = np.zeros((2, int(4 * SR)))
    y = HighpassFilter(rv.get("hp", 250))(np.concatenate([x, pad], 1).astype(np.float32), SR)
    y = Reverb(room_size=rv.get("room", 0.85), damping=rv.get("damping", 0.4), wet_level=1.0, dry_level=0.0,
               width=rv.get("width", 0.9))(y, SR)
    return x + rv.get("wet", 0.25) * y.astype(np.float64)[:, :x.shape[1]], []


def process_bus(name: str, x: np.ndarray, cfg: dict) -> tuple[np.ndarray, list[str]]:
    """cfg: the settings of THIS bus (arrangement["buses"][name], may be empty). Returns (processed audio, warnings)."""
    from pedalboard import HighpassFilter, LowpassFilter, PeakFilter, Pedalboard
    c = cfg or {}
    warns: list[str] = []
    if c.get("hp"):
        x = _pb(HighpassFilter(c["hp"]), x)
    if c.get("lp"):
        x = _pb(LowpassFilter(c["lp"]), x)
    if c.get("reverb"):
        x, w = reverb_send(x, c["reverb"])
        warns += [f"bus {name}: {m}" for m in w]
    if c.get("eq"):
        x = _pb(Pedalboard([PeakFilter(cutoff_frequency_hz=f, gain_db=g, q=q) for f, g, q in c["eq"]]), x)
    if c.get("saturate") and c["saturate"] > 1:
        x = dsp.saturate(x, c["saturate"])
    if c.get("density"):
        try:
            p = _airwindows("Density2", f"density-{name}")
            p.density = float(c["density"])
            with quiet_stdout():   # plugin process: never on the MCP channel
                x = _pb(p, x)
        except Exception as e:  # missing plugin or a plugin that refuses the state: skip, never crash a render
            warns.append(f"bus {name}: density skipped ({e})")
    if c.get("ott"):
        try:
            from ..core import plugins
            p = plugins.load("OTT", f"ott-{name}")
            p.depth = float(c["ott"])
            with quiet_stdout():
                x = _pb(p, x)
        except Exception as e:
            warns.append(f"bus {name}: OTT skipped ({e})")
    if c.get("wide"):
        w = c["wide"]
        x = dsp.widen(x, w.get("db", 3), w.get("above", 1500))
    if c.get("mono_below"):
        x = dsp.mono_below(x, c["mono_below"])
    return x, warns
