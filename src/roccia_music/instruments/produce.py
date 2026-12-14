""""Produced" chains per instrument family (port of produci/_produci_coro/_produci_anni80): piano, strings/brass,
rhodes, clean/distorted guitar, choir (a / oh / war), all pedalboard built-ins (no third-party plugin required).
The choir halls are our synthetic convolution IRs (fx.space), not third-party IRs. Output length = input length:
reverb tails go into the render padding (render with pad_s >= 2 for choirs)."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError

STYLES = ["none", "piano", "strings", "brass", "rhodes", "guitar_clean", "guitar_distorted", "choir", "choir_oh", "choir_war"]


def tremolo(x: np.ndarray, hz: float, depth: float = 0.35, stereo: bool = True) -> np.ndarray:
    """Suitcase-Rhodes tremolo; stereo=True puts the channels in antiphase (autopan)."""
    t = np.arange(x.shape[1]) / SR
    left = 1 - depth * (0.5 + 0.5 * np.sin(2 * np.pi * hz * t))
    right = 1 - depth * (0.5 + 0.5 * np.sin(2 * np.pi * hz * t + (np.pi if stereo else 0)))
    return x * np.stack([left, right]) / (1 - depth / 2)


def _choir(x: np.ndarray, style: str, wet: float | None = None) -> np.ndarray:
    from pedalboard import Compressor, HighpassFilter, HighShelfFilter, LowpassFilter, PeakFilter, Pedalboard

    from ..fx.space import reverb_wet
    x = x.astype(np.float32)
    if style == "choir":
        y = Pedalboard([HighpassFilter(70), PeakFilter(300, -1.5, 0.8), PeakFilter(3000, 1.5, 0.8), HighShelfFilter(8000, 2.0, 0.7),
                        Compressor(threshold_db=-22, ratio=2.0, attack_ms=25, release_ms=200)])(x, SR)
        space, length, w = "church", 4.4, 0.42
    elif style == "choir_oh":      # formants pulled down with EQ: a dark horror "oh" (a filter, not a real "o")
        y = Pedalboard([HighpassFilter(60), PeakFilter(450, 3.0, 0.9), PeakFilter(1100, -6.0, 0.9), PeakFilter(2600, -5.0, 0.8),
                        LowpassFilter(3800), Compressor(threshold_db=-22, ratio=2.0, attack_ms=25, release_ms=200)])(x, SR)
        space, length, w = "church", 4.9, 0.45
    else:                          # choir_war: drier, direct, compressed
        y = Pedalboard([HighpassFilter(70), PeakFilter(250, 1.5, 0.8), PeakFilter(1200, 2.0, 0.9),
                        Compressor(threshold_db=-24, ratio=3.0, attack_ms=8, release_ms=90), HighShelfFilter(6000, 1.0, 0.7)])(x, SR)
        space, length, w = "bottle-hall", 2.8, 0.30
    y = y.astype(np.float64)
    r = reverb_wet(y, space, tail_s=length, predelay_ms=30, lowcut=120, highcut=6000)[:, :y.shape[1]]
    w = w if wet is None else wet
    return (1 - 0.5 * w) * y + w * 1.6 * r


def _eighties(x: np.ndarray, style: str, bpm: float = 108) -> np.ndarray:
    from pedalboard import (
        Chorus,
        Compressor,
        Delay,
        Distortion,
        Gain,
        HighpassFilter,
        HighShelfFilter,
        LowpassFilter,
        PeakFilter,
        Pedalboard,
        Reverb,
    )
    x = x.astype(np.float32)
    d8p = 60 / bpm * 0.75
    if style == "rhodes":
        y = Pedalboard([HighpassFilter(45), PeakFilter(300, -1.5, 0.8), PeakFilter(1200, 1.0, 0.7),
                        Compressor(threshold_db=-20, ratio=2.5, attack_ms=8, release_ms=120),
                        Chorus(rate_hz=0.6, depth=0.15, centre_delay_ms=8, feedback=0.0, mix=0.28)])(x, SR)
        y = tremolo(y.astype(np.float64), bpm / 60 * 2, depth=0.16).astype(np.float32)   # eighth-note tremolo
        y = Pedalboard([HighShelfFilter(6000, -1.5, 0.7),
                        Reverb(room_size=0.35, damping=0.55, wet_level=0.12, dry_level=1.0, width=1.0)])(y, SR)
    elif style == "guitar_clean":
        y = Pedalboard([HighpassFilter(90), Compressor(threshold_db=-22, ratio=4, attack_ms=3, release_ms=100),
                        Gain(6), Distortion(drive_db=3), Gain(-6),
                        PeakFilter(220, -2, 0.8), PeakFilter(2800, 3, 0.9), HighShelfFilter(6000, 2, 0.7), LowpassFilter(9000),
                        Chorus(rate_hz=0.9, depth=0.25, centre_delay_ms=7, feedback=0.1, mix=0.5),
                        Delay(delay_seconds=d8p, feedback=0.3, mix=0.22),
                        Reverb(room_size=0.55, damping=0.45, wet_level=0.18, dry_level=1.0, width=1.0)])(x, SR)
    else:   # guitar_distorted
        y = Pedalboard([HighpassFilter(110), PeakFilter(800, 6, 0.9),
                        Compressor(threshold_db=-24, ratio=6, attack_ms=2, release_ms=80), Gain(12), Distortion(drive_db=26), Gain(-22),
                        HighpassFilter(90), PeakFilter(400, -4, 1.0), PeakFilter(1600, 3, 0.8), PeakFilter(3200, 2, 1.2),
                        LowpassFilter(5200), LowpassFilter(7000),                                   # 4x12 cabinet
                        Chorus(rate_hz=0.5, depth=0.12, centre_delay_ms=9, feedback=0.0, mix=0.25),
                        Delay(delay_seconds=d8p, feedback=0.35, mix=0.25),
                        Reverb(room_size=0.75, damping=0.4, wet_level=0.22, dry_level=1.0, width=1.0)])(x, SR)
    return y.astype(np.float64)


def produce(x: np.ndarray, style: str = "piano", bpm: float | None = None) -> np.ndarray:
    """style: one of STYLES. piano: hp, light compression, parallel saturation, air, small room. strings/brass: legato
    body and air. rhodes / guitar_*: 80s chains with a dotted-eighth delay at bpm (default 108). choir*: big hall."""
    if style in (None, "none", ""):
        return x
    if style not in STYLES:
        raise RocciaError(f"unknown style {style!r}", hint=f"styles: {STYLES}")
    from pedalboard import (
        Compressor,
        Distortion,
        Gain,
        HighpassFilter,
        HighShelfFilter,
        LowShelfFilter,
        PeakFilter,
        Pedalboard,
        Reverb,
    )
    if style in ("rhodes", "guitar_clean", "guitar_distorted"):
        return _eighties(x, style, bpm or 108)
    if style.startswith("choir"):
        return _choir(x, style)
    x = x.astype(np.float32)
    if style == "piano":
        pre = Pedalboard([HighpassFilter(120), LowShelfFilter(250, -2.0, 0.7), PeakFilter(450, -2.0, 1.0),
                          Compressor(threshold_db=-20, ratio=3.0, attack_ms=4, release_ms=90)])
        sat = Pedalboard([Gain(9), Distortion(drive_db=10), Gain(-16)])
        post = Pedalboard([HighShelfFilter(3800, 3.5, 0.7), PeakFilter(1800, 1.5, 0.8),
                           Reverb(room_size=0.18, damping=0.6, wet_level=0.07, dry_level=1.0, width=0.9)])
    else:   # strings / brass: legato, some body and air
        pre = Pedalboard([HighpassFilter(140), PeakFilter(350, -2.5, 0.9),
                          Compressor(threshold_db=-22, ratio=2.5, attack_ms=12, release_ms=140)])
        sat = Pedalboard([Gain(6), Distortion(drive_db=6), Gain(-14)])
        post = Pedalboard([HighShelfFilter(4500, 2.5, 0.7), PeakFilter(2500, 1.5, 0.8),
                           Reverb(room_size=0.25, damping=0.5, wet_level=0.10, dry_level=1.0, width=1.0)])
    y = pre(x, SR)
    y = y + 0.35 * sat(y, SR)        # parallel saturation: warmth without losing transients
    return post(y, SR).astype(np.float64)
