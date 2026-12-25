"""Granular instruments for the cinematic designer. All random choices use the recipe seed."""
from __future__ import annotations

import numpy as np
import soxr
from pedalboard import HighpassFilter, LowpassFilter, Pedalboard

from ..core.errors import RocciaError
from ._dsp import place


def _transpose(x, semitones):
    if not semitones:
        return x
    # Resample both channels together. Filtering before decimation matters for noisy radio material.
    return soxr.resample(np.ascontiguousarray(x.T), 2 ** (semitones / 12), 1.0, quality="HQ").T


def _material(source, sr, pitch):
    """Bound the working set, then locate active moments even in a very sparse recording."""
    if source.ndim != 2 or source.shape[0] != 2 or source.shape[1] < 2 or not np.isfinite(source).all():
        raise RocciaError("Expected finite stereo audio")
    x = source[:, :12 * sr].astype(np.float32, copy=True)
    x -= x.mean(axis=1, keepdims=True, dtype=np.float64)
    x = _transpose(np.pad(x, ((0, 0), (128, 128))), pitch)
    level = np.max(np.abs(x))
    if level < 1e-7:
        raise RocciaError("Granular source contains no usable signal", hint="Change offset_s or choose an active recording.")
    x /= level

    step = int(.012 * sr)
    blocks = np.pad(x, ((0, 0), (0, -x.shape[1] % step))).reshape(2, -1, step)
    power = (blocks ** 2).mean(axis=(0, 2))
    active = np.flatnonzero(power > power.max() * .004)
    # Centre windows on actual peaks, not the boundaries of the analysis blocks.
    peaks = np.argmax(np.abs(blocks).max(axis=0), axis=1)
    return x, active * step + peaks[active]


def _slice(x, center, size):
    out = np.zeros((2, size), dtype=np.float32)
    place(out, x, size // 2 - int(center))
    return out


def _unit(x):
    return x / max(float(np.sqrt(np.mean(x ** 2))), 1e-8)


def _freeze(x, centers, n, sr, hz, rng, motion, color):
    """Hold several spectra. Walk phases over time, sharing motion across L/R."""
    size = 8192
    hop = size // 4
    window = np.hanning(size)
    freq = np.fft.rfftfreq(size, 1 / sr)
    # An adjustable comb of broad formants gives each frozen texture a tonal centre.
    harmonics = .68 + .32 * np.cos(2 * np.pi * freq / hz)
    tint = (1 + freq / 350) ** (.8 * color - .45) * harmonics
    spectra = []
    for center in rng.choice(centers, size=4):
        frame = np.fft.rfft(window * _slice(x, center, size))
        mag = np.abs(frame) * tint
        spectra.append(_unit(mag))
    spectra = np.asarray(spectra)
    phase = rng.uniform(-np.pi, np.pi, len(freq))
    side = rng.uniform(-.6, .6, len(freq)) * np.minimum(1, freq / 400)
    diffusion = (.19 + .52 * motion) * (1 + np.minimum(1, freq / 1000))
    advance = 2 * np.pi * hop * freq / sr
    out = np.zeros((2, n), dtype=np.float32)
    for at in range(-size + hop, n, hop):
        progress = max(0, at + size // 2) / n
        pos = progress * (1 + motion * 2.8) + max(at, 0) / sr * motion * .35
        i = int(pos)
        blend = .5 - .5 * np.cos(np.pi * (pos - i))
        mag = (1 - blend) * spectra[i % 4] + blend * spectra[(i + 1) % 4]
        phase += advance + rng.normal(size=len(freq)) * diffusion
        phasor = np.exp(1j * np.stack((phase + side, phase - side)))
        frame = np.fft.irfft(mag * phasor)
        place(out, window * frame, at)
    return _unit(out)


def _scatter(x, centers, n, sr, rng, motion, color):
    """Orbit a moving read head with overlapping grains, glints and a lower octave."""
    out = np.zeros((2, n), dtype=np.float32)
    at = -int(.08 * sr)
    offset = rng.random()
    while at < n:
        u = max(0, at / n)
        arc = np.sin(np.pi * u)
        speed = .6 + .4 * arc + motion * u
        duration = rng.uniform(.045, .18) / speed
        pos = offset + (.1 + motion) * (u + at / sr * .13) + rng.normal(0, .035 + .08 * motion)
        center = centers[int((pos % 1) * len(centers))]
        semis = rng.normal(0, .16 + motion ** 2 * 1.7) + motion * (8 * arc - 6 * u)
        layer = rng.random()
        if layer < .25:
            semis -= 12
        elif layer > 1 - .43 * color:
            semis += 12
        size = int(sr * duration * 2 ** (semis / 12))
        grain = _transpose(_slice(x, center, size), semis)
        if rng.random() < .12 + .38 * motion:
            grain = grain[:, ::-1]
        pan = .49 * np.sin(2 * np.pi * pos) + rng.uniform(-.43, .43)
        level = np.sqrt([[1 - pan], [1 + pan]]) * rng.uniform(.5, 1)
        shape = np.hanning(grain.shape[1])
        place(out, grain * shape * level, at)
        at += int(sr * rng.uniform(.011, .024) / speed)
    return _unit(out)


def _ratchet(x, centers, n, sr, rng, motion, grit):
    """Cut groups from a transient. Retrigger each with a bend and a shortening gate."""
    out = np.zeros((2, n), dtype=np.float32)
    at = 0
    while at < n:
        center = rng.choice(centers)
        count = int(rng.integers(3, 6)) + round(3 * motion)
        interval = min(.29 * n / sr, rng.uniform(.13, .22)) / (.75 + motion * .5)
        direction = rng.choice([-1, 1])
        # Include the onset, even if the source is just a single hit.
        raw = _slice(x, center, int(.76 * sr))
        raw = raw[:, raw.shape[1] // 2 - int(.008 * sr):]
        for j in range(count):
            if at >= n:
                break
            u = j / (count - 1)
            step = int(sr * interval * (1 - .76 * motion * u))
            bend = direction * (1 + 8 * motion) * u ** 1.5
            sample = _transpose(raw, bend)[:, :int(step * (1 - .38 * grit + .12 * (1 - u)))]
            gate = np.ones(sample.shape[1])
            attack = min(len(gate) // 2, int(.003 * sr))
            release = min(len(gate) // 2, int(.022 * sr))
            gate[:attack] = np.sin(np.linspace(0, np.pi / 2, attack)) ** 2
            gate[-release:] = np.cos(np.linspace(0, np.pi / 2, release)) ** 2
            pan = direction * (-1) ** j * (.08 + .58 * motion * u)
            level = np.sqrt([[1 - pan], [1 + pan]]) * (1 - .48 * u)
            place(out, sample * gate * level, at)
            at += step
        at += int(sr * rng.uniform(.04, .18))
    return _unit(out)


def synth(kind, t, sr, hz, rng, motion, grit, color, source, pitch):
    """Return a dry stereo voice. `pitch` transposes the recording, `hz` tunes the resonances."""
    if kind not in {"freeze", "swarm", "fracture"}:
        raise RocciaError(f"Unknown granular instrument: {kind}")
    n = len(t)
    x, centers = _material(source, sr, pitch)
    bed = _freeze(x, centers, n, sr, hz, rng, motion, color)
    u = t / (n / sr)
    arc = np.sin(np.pi * u)
    if kind == "fracture":
        y = _ratchet(x, centers, n, sr, rng, motion, grit)
        y += (.07 + .12 * (1 - u)) * bed
        attack, release = .005, .08
    elif kind == "freeze":
        y = bed * (.53 + .47 * np.sin(np.pi * u ** 1.6))
        attack, release = .4, .65
    else:
        cloud = _scatter(x, centers, n, sr, rng, motion, color)
        # Tighten the pulse as the cloud passes, leaving a slower spectral wake.
        pulse = np.cos(2 * np.pi * t * (2.1 + 6 * motion * u)) ** 2
        y = cloud * (1 - .62 * motion * pulse) + (.16 + .28 * u) * bed
        y *= .38 + .62 * arc
        attack, release = .09, .32

    # Modulate at audio rate for sidebands, and oversample the nonlinear stage.
    y *= 1 + .34 * grit * np.sin(2 * np.pi * hz * t + 3 * motion * arc)
    if grit:
        over = _transpose(y, -12)
        sat = _transpose(np.tanh((.3 + .82 * grit) * over), 12)
        y = (1 - .73 * grit) * y + 1.32 * grit * sat[:, :n]
    cutoff = min(.43 * sr, 900 * 21 ** color)
    shape = Pedalboard([HighpassFilter(22), LowpassFilter(cutoff), LowpassFilter(cutoff)])
    y = shape(np.ascontiguousarray(y, dtype=np.float32), sr)
    for edge, seconds in ((y, attack), (y[:, ::-1], release)):
        count = min(n // 4, round(seconds * sr))
        edge[:, :count] *= np.sin(np.linspace(0, np.pi / 2, count)) ** 2
    return y / max(float(np.max(np.abs(y))), 1e-8)
