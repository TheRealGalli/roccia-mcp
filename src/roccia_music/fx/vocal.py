"""Offline processors for isolated vocals. Same length in and out, stereo-linked, 48 kHz.

All controls are JSON scalars except the optional custom pitch scale. Work in windows
so intermediate audio buffers stay bounded even on full song-length tracks.
"""
from __future__ import annotations

import math
import re

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.notes import parse_key
from ..research.melody import pitch_curve
from .stretch import pitch_shift

_BLOCK = SR * 8


def _check(**params):
    for name, (value, low, high) in params.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
            raise RocciaError(f"{name} must be a number in [{low}, {high}]")


def _windows(n, block=_BLOCK):
    for i in range(0, n, block):
        yield i, min(i + block, n)


def _frame_db(x, hop):
    """Linked RMS (dBFS), averaging power over the two channels."""
    n = x.shape[1]
    result = np.empty((n + hop - 1) // hop)
    for i, j in _windows(n, (_BLOCK // hop) * hop):
        z = x[:, i:j]
        padded = np.pad(z, ((0, 0), (0, (i - j) % hop))) if (j-i) % hop else z
        power = (padded ** 2).reshape(2, -1, hop).mean(axis=(0, 2))
        result[i // hop:i // hop + len(power)] = 10 * np.log10(np.maximum(power, 1e-14))
    return result


def _curve(db, hop, i, j):
    """Interpolate frame-centred gain in dB."""
    a, b = max(0, i // hop - 1), min(len(db), j // hop + 2)
    return 10 ** (np.interp(np.arange(i, j), (np.arange(a, b) + .5) * hop, db[a:b]) / 20)


def deess(x, hz: float = 5500, threshold_db: float = -30, max_db: float = 6, release_ms: float = 65):
    """Split-band de-esser. Only attenuate the high band as its RMS crosses threshold_db."""
    _check(hz=(hz, 2000, 12000), threshold_db=(threshold_db, -90, 0), max_db=(max_db, 0, 24), release_ms=(release_ms, 5, 500))
    y = np.array(x, dtype=np.float64, copy=True)
    if not max_db or not y.size:
        return y
    # Symmetric FIR centred on each sample, no filter delay. Keep just the high
    # band in the output buffer while measuring its envelope.
    radius = 64
    kernel = np.sinc(2 * hz / SR * np.arange(-radius, radius + 1)) * np.hanning(2 * radius + 1)
    kernel /= -kernel.sum()
    kernel[radius] += 1
    for i, j in _windows(y.shape[1]):
        a, b = max(0, i - radius), min(y.shape[1], j + radius)
        for channel in range(2):
            start = radius + i - a
            y[channel, i:j] = np.convolve(x[channel, a:b], kernel)[start:start + j - i]
    hop = SR // 500
    reduction = np.clip((_frame_db(y, hop) - threshold_db) * .75, 0, max_db)
    decay = math.exp(-2 / release_ms)
    for k in range(1, len(reduction)):
        reduction[k] = max(reduction[k], reduction[k - 1] * decay)
    for i, j in _windows(y.shape[1]):
        y[:, i:j] *= _curve(-reduction, hop, i, j) - 1
    y += x
    return y


def vocal_level(x, target_db: float = -20, max_gain_db: float = 6, floor_db: float = -50, smooth_ms: float = 160):
    """Slow, bounded clip gain before a compressor. Below the activity floor, taper to unity."""
    _check(target_db=(target_db, -48, -6), max_gain_db=(max_gain_db, 0, 18), floor_db=(floor_db, -96, -20),
           smooth_ms=(smooth_ms, 20, 1500))
    y = np.array(x, dtype=np.float64, copy=True)
    if not y.size or not max_gain_db:
        return y
    hop = SR // 50
    level = _frame_db(y, hop)
    gain = np.clip(target_db - level, -max_gain_db, max_gain_db) * np.clip((level - floor_db) / 8, 0, 1)
    half = round(smooth_ms / 20)
    weights = np.hanning(2 * half + 3)[1:-1]
    gain = np.convolve(np.pad(gain, half, mode="edge"), weights / weights.sum(), "valid")
    for i, j in _windows(y.shape[1]):
        y[:, i:j] *= _curve(gain, hop, i, j)
    return y


def _pitches(key, scale):
    if not isinstance(key, str) or not re.fullmatch(r"[a-gA-G][#b♯♭]?", key):
        raise RocciaError("key must be a tonic such as 'F#' or 'Eb'", hint="set the mode separately in scale")
    if isinstance(scale, list):
        if not 1 <= len(scale) <= 12 or not all(type(v) is int and 0 <= v <= 11 for v in scale):
            raise RocciaError("scale must contain 1..12 integer semitone offsets in 0..11")
        tonic = parse_key(key)[0]
        pcs = {(tonic + v) % 12 for v in scale}
    elif isinstance(scale, str) and scale.lower() == "chromatic":
        pcs = range(12)
    elif isinstance(scale, str) and scale.strip():
        try:
            pcs = parse_key(f"{key} {scale}")[2]
        except ValueError as exc:
            raise RocciaError("unknown scale", hint="use major, minor, chromatic, a mode, or semitone offsets") from exc
    else:
        raise RocciaError("invalid scale", hint="try 'chromatic', 'major' or 'minor'")
    return np.array([note for note in range(128) if note % 12 in pcs])


def _marks(hz, t):
    """Place a grain centre at each completed cycle, preserving cumulative phase."""
    phase = np.r_[0., np.cumsum((hz[:-1] + hz[1:]) * .5 * np.diff(t) / SR)]
    return np.interp(np.arange(0., phase[-1]), phase, t)


def _retune(y, x, t, hz, allowed, amount, retune_ms, max_cents):
    """Pitch-synchronous overlap-add on one voiced run. Borrow the nearest input
    period at every output cycle, preserving the original duration and timbre."""
    midi = 69 + 12 * np.log2(hz / 440)
    centre = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(midi, 1, mode="edge"), 3), axis=1)
    nearest = allowed[np.abs(centre[:, None] - allowed).argmin(axis=1)]
    delta = np.clip(nearest - midi, -max_cents / 100, max_cents / 100) * amount
    if retune_ms:
        smooth = 1 - math.exp(-10 / retune_ms)
        for k in range(1, len(delta)):
            delta[k] = delta[k - 1] + smooth * (delta[k] - delta[k - 1])
    if np.max(np.abs(delta)) < .01:
        return

    # Avoid a doubled attack at the first period and fade back to the untouched
    # recording at both ends. Don't let grains cross a consonant or breath.
    start, stop = int(t[0]), int(t[-1])
    src = _marks(hz, t)
    dst = _marks(hz * 2 ** (delta / 12), t)
    idx = np.clip(np.searchsorted(src, dst), 1, len(src) - 1)
    idx -= (dst - src[idx - 1] <= src[idx] - dst)
    radii = np.round(SR / np.interp(src[idx], t, hz)).astype(int)
    # Reuse y for accumulation, normalising in short windows for long vowels.
    for i, j in _windows(stop - start):
        i, j = i + start, j + start
        y[:, i:j] = 0
        weight = np.zeros(j - i)
        for k in range(np.searchsorted(dst, i - 800), np.searchsorted(dst, j + 800)):
            s, d, r = round(src[idx[k]]), round(dst[k]), int(radii[k])
            lo, hi = max(-r, i - d, start - s), min(r + 1, j - d, stop - s)
            if lo >= hi:
                continue
            win = .5 + .5 * np.cos((np.pi / r) * np.arange(lo, hi))
            weight[d + lo - i:d + hi - i] += win
            y[:, d + lo:d + hi] += x[:, s + lo:s + hi] * win
        pos = np.arange(i, j)
        blend = np.minimum(np.minimum(pos - start, stop - pos) / (.012 * SR), 1)
        blend *= np.clip(weight * 4, 0, 1)
        y[:, i:j] *= blend / np.maximum(weight, 1e-9)
        y[:, i:j] += (1 - blend) * x[:, i:j]


def pitch_correct(x, key: str = "C", scale: str | list[int] = "chromatic", amount: float = .65,
                  retune_ms: float = 60, max_cents: float = 100):
    """Guide sustained, confidently pitched notes toward the nearest scale tone on a solo take."""
    _check(amount=(amount, 0, 1), retune_ms=(retune_ms, 0, 500), max_cents=(max_cents, 0, 200))
    allowed = _pitches(key, scale)
    y = np.array(x, dtype=np.float64, copy=True)
    if not amount or not max_cents or y.shape[1] < .05 * SR or not y.any():
        return y
    seconds, hz, confidence = pitch_curve(y.mean(axis=0), SR)
    voiced = np.flatnonzero((hz > 0) & (confidence >= .8))
    # Split on unreliable frames and abrupt octave or register changes.
    jumps = np.abs(np.diff(np.log2(hz[voiced]))) > .45
    for group in np.split(voiced, np.flatnonzero((np.diff(voiced) > 1) | jumps) + 1):
        if len(group) >= 6:
            _retune(y, x, np.rint(seconds[group] * SR), hz[group], allowed, amount, retune_ms, max_cents)
    return y


def vocal_double(x, delay_ms: float = 20, cents: float = 7, mix: float = .25):
    """Independent slow pitch and time variations on the left and right delayed copies."""
    _check(delay_ms=(delay_ms, 5, 80), cents=(cents, 0, 30), mix=(mix, 0, 1))
    y = np.array(x, dtype=np.float64, copy=True)
    if not mix or not y.size:
        return y
    for channel, (factor, rate) in enumerate(((.86, .39), (1.14, .31))):
        base = SR * delay_ms * factor / 1000
        # Derivative of the delay gives the instantaneous detune ratio.
        amplitude = min(base * .7, SR * (2 ** (cents / 1200) - 1) / (2 * np.pi * rate))
        for i, j in _windows(y.shape[1]):
            pos = np.arange(i, j)
            read = pos - base - amplitude * np.sin(pos * (2 * np.pi * rate / SR) + channel * np.pi)
            a = max(0, int(read.min()) - 1)
            wet = np.interp(read, np.arange(a, j), x[channel, a:j], left=0.)
            y[channel, i:j] = (1 - mix) * x[channel, i:j] + mix * wet
    return y


def harmony(x, semitones: float = 7, mix: float = .25, keep_formants: bool = True):
    """Blend a fixed parallel interval with the dry take. mix=1 for a separate harmony stem."""
    _check(semitones=(semitones, -24, 24), mix=(mix, 0, 1))
    if not isinstance(keep_formants, bool):
        raise RocciaError("keep_formants must be true or false")
    y = np.array(x, dtype=np.float64, copy=True)
    if not mix or not semitones or not y.size:
        return y
    # Context on each side prevents cold-start artefacts. Crossfade adjacent
    # renders so the pitch shifter can restart with bounded working memory.
    overlap = SR // 10
    fade = np.linspace(0, 1, overlap)
    n = y.shape[1]
    previous = None
    for i, j in _windows(n):
        end = min(j + overlap, n)
        a, b = max(0, i - overlap), min(end + overlap, n)
        if not x[:, a:b].any():
            previous = None
            continue
        chunk = np.pad(x[:, a:b], ((0, 0), (a - i + overlap, end + overlap - b)))
        shifted = pitch_shift(chunk, semitones, keep_formants=keep_formants)
        # Re-align the wet carrier within ±5 ms at each restart. Unaligned
        # periods can otherwise cancel during a crossfade on a held vowel.
        offset = overlap
        if previous is not None and end - i >= overlap:
            radius = SR // 200
            left = previous.mean(axis=0)
            right = shifted[:, overlap - radius:2 * overlap + radius].mean(axis=0)
            corr = np.correlate(right, left, mode="valid")
            norm = np.linalg.norm(left) * np.linalg.norm(right[radius:-radius])
            if norm > 1e-10 and corr.max() > .5 * norm:
                offset += int(np.argmax(corr - .1 * norm * np.linspace(-1, 1, len(corr)) ** 2)) - radius
        wet = shifted[:, offset:offset + end - i]
        if previous is not None:
            k = min(overlap, end - i)
            wet[:, :k] = (1 - fade[:k]) * previous[:, :k] + fade[:k] * wet[:, :k]
        previous = wet[:, j-i:].copy()
        y[:, i:end] = (1 - mix) * x[:, i:end] + mix * wet
    return y


PROCESSORS = {fn.__name__: fn for fn in (deess, vocal_level, pitch_correct, vocal_double, harmony)}


def apply(x: np.ndarray, effect: str, params: dict | None = None) -> np.ndarray:
    """Apply one vocal step in memory using the same parameter checks as fx_apply."""
    from .api import _call
    if not isinstance(effect, str) or effect not in PROCESSORS:
        raise RocciaError("unknown vocal processor", hint=f"choose from {list(PROCESSORS)}")
    if params is not None and (not isinstance(params, dict) or "x" in params):
        raise RocciaError("expected an object of vocal processor parameters")
    return _call(PROCESSORS[effect], x, params or {}, None)
