"""Bus processing chain (order matters, keep the original): optional sum compressor -> hp -> lp -> reverb (parallel send) -> eq bells ->
saturate -> density (Airwindows) -> OTT -> wide -> mono_below. Airwindows comes with the package; a missing plugin is
skipped with a warning (returned, not printed). "ott" uses Xfer OTT when the user has it, otherwise Roccia's own
multiband (fx/multiband.py, preset "ott") at the same depth. Reverb with "ir" uses fx.space.convolution_reverb."""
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


def ott_depth(v) -> float:
    """OTT depth as a fraction 0..1 (values above 1 are percent): fx.multiband.depth_fraction."""
    from ..fx.multiband import depth_fraction
    return depth_fraction(v)


def ott(x: np.ndarray, depth, key: str = "ott") -> tuple[np.ndarray, list[str]]:
    """Multiband upward/downward compression at `depth` (0..1, or percent): Xfer OTT when it is installed (the plug-in's
    depth is in percent), otherwise Roccia's own multiband (fx.multiband.ott, preset "ott"), which needs no plug-in."""
    from ..core import plugins
    from ..core.errors import NotInstalled
    d = ott_depth(depth)
    try:
        p = plugins.load("OTT", key)
    except NotInstalled:
        from ..fx import multiband
        return multiband.ott(x, "ott", depth=d), []
    try:
        p.depth = d * 100.0
        with quiet_stdout():   # plugin process: never on the MCP channel
            return _pb(p, x), []
    except Exception as e:  # a plugin that refuses: skip, never crash a render
        return x, [f"OTT skipped ({e})"]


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


def compress_sum(x: np.ndarray, cfg: dict) -> np.ndarray:
    """Stereo-linked peak compressor. Same causal detector as bus-compressor.js.

    One peak across both channels per half millisecond. Ramp linearly to
    its smoothed target in the following frame with no lookahead or makeup.
    Work in bounded chunks even for long, high-resolution stems.
    """
    if cfg.get("ratio", 2) == 1:
        return x
    frame = max(1, int(SR * .0005 + .5))
    attack = 1 - np.exp(-1000 * frame / (SR * cfg.get("attack_ms", 20)))
    release = 1 - np.exp(-1000 * frame / (SR * cfg.get("release_ms", 120)))
    threshold = 10 ** (cfg.get("threshold_db", -18) / 20)
    slope = 1 / cfg.get("ratio", 2) - 1
    gain = target = 1.
    y = np.empty_like(x, dtype=np.float64)
    size = frame * 8192
    for start in range(0, x.shape[1], size):
        block = x[:, start:start + size]
        n = block.shape[1]
        edges = np.arange(0, n, frame)
        peaks = np.maximum.reduceat(np.max(np.abs(block), axis=0), edges)
        desired = np.maximum(peaks / threshold, 1.) ** slope
        curve = np.empty(len(edges) + 1)
        curve[0] = gain
        for i, level in enumerate(desired):
            gain = target
            curve[i + 1] = gain
            target += (level - gain) * (attack if level < gain else release)
        y[:, start:start + n] = block * np.interp(np.arange(1, n + 1), np.arange(len(curve)) * frame, curve)
    return y


def process_bus(name: str, x: np.ndarray, cfg: dict) -> tuple[np.ndarray, list[str]]:
    """cfg: the settings of THIS bus (arrangement["buses"][name], may be empty). Returns (processed audio, warnings)."""
    from pedalboard import HighpassFilter, LowpassFilter, PeakFilter, Pedalboard
    c = cfg or {}
    warns: list[str] = []
    if "compressor" in c:
        x = compress_sum(x, c["compressor"])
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
        x, w = ott(x, c["ott"], f"ott-{name}")
        warns += [f"bus {name}: {m}" for m in w]
    if c.get("wide"):
        w = c["wide"]
        x = dsp.widen(x, w.get("db", 3), w.get("above", 1500))
    if c.get("mono_below"):
        x = dsp.mono_below(x, c["mono_below"])
    return x, warns
