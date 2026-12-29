"""Small-speaker stress tests. Generic responses, not device measurements or loudness predictions."""
from __future__ import annotations

import numpy as np

from .filters import as2d
from .spectrum import power_spectrum

# Cutoffs in Hz, then broad midrange peak gain in dB. The last curve deliberately
# exaggerates midrange dominance. No automatic make-up gain or volume matching.
PROFILES = {"wide": (160, 12000, 0), "compact": (250, 10000, 0), "thin": (350, 8000, 2.5)}


def response(f: np.ndarray, name: str) -> np.ndarray:
    """Linear magnitude, Butterworth HP4 and LP2 with an optional 2 kHz bell."""
    lo, hi, boost = PROFILES[name]
    hz = np.maximum(f, 1e-6)
    bell = boost * np.exp(-0.5 * (np.log2(hz / 2000) / .86) ** 2)
    return 10 ** (bell / 20) / np.sqrt((1 + (lo / hz) ** 8) * (1 + (hz / hi) ** 4))


def _ratio(numerator, denominator):
    if denominator <= 0:
        return None
    return round(10 * np.log10(max(1e-12, float(numerator / denominator))), 2)


def phone_check(x: np.ndarray) -> dict:
    """Compare the stereo channel average power to the fold-down and three filtered mono signals."""
    channels = as2d(x)
    return _phone_spectrum(channels, *power_spectrum(channels))


def _phone_spectrum(channels, f, mono):
    # For stereo, mean channel power is mid power + side power. Reuse
    # the exact mono spectrum already computed for the band's report.
    if len(channels) == 2:
        stereo = mono + power_spectrum((channels[0] - channels[1]) * .5)[1]
    elif len(channels) == 1:
        stereo = mono
    else:
        stereo = sum(power_spectrum(c)[1] for c in channels) / len(channels)
    audible = (f >= 20) & (f <= 20000)
    mids = (f >= 500) & (f < 2000)
    body = (f >= 180) & (f < 500)
    presence = (f >= 2000) & (f < 5000)
    total = mono[audible].sum()
    ref = stereo[audible].sum()
    result = {"mono_vs_stereo_db": _ratio(total, ref), "profiles": {}}
    for name, (lo, hi, boost) in PROFILES.items():
        p = mono * response(f, name) ** 2
        filtered = p[audible].sum()
        # Ratios of integrated band powers. Skip divisions by inaudible residuals.
        mid = p[mids].sum()
        valid = mid > ref * 1e-10
        result["profiles"][name] = {
            "hp_hz": lo, "lp_hz": hi, "boost_2k_db": boost,
            "filtered_vs_mono_db": _ratio(filtered, total) if total > ref * 1e-10 else None,
            "body_vs_mids_db": _ratio(p[body].sum(), mid) if valid else None,
            "presence_vs_mids_db": _ratio(p[presence].sum(), mid) if valid else None,
        }
    return result
