"""Offline speech-to-synth vocoder. Fixed pitch, full wet return, no external plugins."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from .inserts import CONTROLS, _settings

_SIZE = 2048
_HOP = 256
_BATCH = 64
_TABLE = 16384


def _carrier(f0, bands):
    """Band-limited periodic excitation. Spread harmonic phases to keep the crest factor low."""
    harmonics = np.arange(1, int(16000 / f0) + 1)
    phases = np.pi * harmonics * (harmonics - 1) / len(harmonics)
    spectrum = np.zeros(_TABLE // 2 + 1, dtype=np.complex128)
    spectrum[harmonics] = np.exp(1j * phases) / np.sqrt(harmonics)
    table = np.fft.irfft(spectrum)
    table /= np.sqrt(np.mean(table ** 2))
    # Place auditory band edges halfway between harmonics. At high pitches,
    # merge empty bands so quiet vowels never amplify numerical noise.
    edges = np.geomspace(320., 16320., bands + 1)[1:-1] - 320
    boundaries = np.unique((np.floor(edges / f0) + .5) * f0)
    boundaries = boundaries[(boundaries > f0) & (boundaries < harmonics[-1] * f0)]
    starts = np.r_[0, np.rint(boundaries * _SIZE / SR).astype(int)]
    band = np.searchsorted(starts[1:], np.arange(_SIZE // 2 + 1), side="right")
    return np.r_[table, table[0]], starts, band


def _frames(x, window):
    return np.fft.rfft(np.lib.stride_tricks.sliding_window_view(x, _SIZE)[::_HOP] * window)


def _gate_pauses(source, output):
    # Centred spectral windows see future samples. Suppress pre-echo before
    # syllables and fade the return within 2 ms of a digital cut.
    hold = SR // 500
    for start in range(0, len(source), 8 * SR):
        stop = min(start + 8 * SR, len(source))
        lo = max(0, start - hold)
        counts = np.r_[0, np.cumsum(source[lo:stop] != 0)]
        idx = np.arange(start - lo + 1, stop - lo + 1)
        active = counts[idx] - counts[np.maximum(0, idx - hold)]
        wet = output[start:stop]
        wet *= np.minimum(active / 16, 1.)
        # A narrow input can concentrate phase-aligned synth partials. Round
        # off only exceptionally hot peaks without normalising quiet syllables.
        hot = np.abs(wet) > .9
        wet[hot] = np.sign(wet[hot]) * (.9 + .1 * np.tanh((np.abs(wet[hot]) - .9) * 10))


def vocoder(x, midi=48, bands=24, clarity=.6):
    """Transfer each channel's changing band powers to a shared phase-continuous oscillator."""
    _settings("vocoder", dict(midi=midi, bands=bands, clarity=clarity), CONTROLS["vocoder"])
    x = np.asarray(x)
    if x.ndim != 2 or x.shape[0] != 2 or x.dtype.kind not in "fi":
        raise RocciaError("vocoder needs stereo audio at 48 kHz")
    y = np.zeros_like(x, dtype=np.float64)
    n = x.shape[1]
    if not n:
        return y
    f0 = 440 * 2 ** ((midi - 69) / 12)
    table, starts, band = _carrier(f0, bands)
    # Periodic Hann analysis and synthesis sum to a constant at 8x overlap.
    window = np.hanning(_SIZE + 1)[:-1]
    synth = window / (3 * _SIZE / (8 * _HOP))
    consonants = clarity * np.clip((np.fft.rfftfreq(_SIZE, 1 / SR) - 2600) / 2600, 0, 1)
    voiced = np.sqrt(1 - consonants ** 2)
    for first in range(_HOP - _SIZE, n, _BATCH * _HOP):
        count = min(_BATCH, (n - first + _HOP - 1) // _HOP)
        end = first + (count - 1) * _HOP + _SIZE
        a, b = max(0, first), min(end, n)
        source = x[:, a:b]
        if not np.isfinite(source).all():
            raise RocciaError("vocoder needs finite audio samples")
        if not source.any():
            continue
        # Absolute phase also spans skipped silent batches. No circular audio reads.
        phase = (np.arange(first, end) * (f0 / SR) % 1) * _TABLE
        pos = phase.astype(int)
        carrier = table[pos] + (phase - pos) * (table[pos + 1] - table[pos])
        excitation = _frames(carrier, window)
        energy = np.add.reduceat(np.abs(excitation) ** 2, starts, axis=1)
        excitation *= voiced / np.sqrt(np.maximum(energy[:, band], 1e-20))
        for channel in range(2):
            data = source[channel]
            if not data.any():
                continue
            padded = np.pad(data, (a - first, end - b))
            speech = _frames(padded, window)
            envelope = np.sqrt(np.add.reduceat(np.abs(speech) ** 2, starts, axis=1))
            signal = excitation * envelope[:, band] + speech * consonants
            frames = np.fft.irfft(signal) * synth
            for k, frame in enumerate(frames):
                offset = first + k * _HOP
                lo, hi = max(0, offset), min(n, offset + _SIZE)
                y[channel, lo:hi] += frame[lo - offset:hi - offset]
    for channel in range(2):
        _gate_pauses(x[channel], y[channel])
    return y
