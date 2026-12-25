"""Dry cinematic sources. All excitation, including the 'voices', is synthesized.

The same moving resonator bank shapes glottal pulses, friction and radio
interference. Frequencies are continuous curves, independent of the pitch
of the excitation. No voice recordings, samples, or external models.
"""
from __future__ import annotations

import numpy as np

_TAU = 2 * np.pi


def _drift(t, rate, rng):
    """Irregular smooth movement in [-1, 1] with stationary endpoints per segment."""
    pos = t * rate + rng.random()
    nodes = rng.uniform(-1, 1, int(pos[-1]) + 2)
    # Render one segment at a time instead of gathering three audio-rate
    # copies of the control points for each oscillator.
    ends = np.searchsorted(pos, np.arange(1, len(nodes)))
    start = 0
    for i, stop in enumerate(ends):
        f = pos[start:stop] - i
        pos[start:stop] = nodes[i] + (nodes[i + 1] - nodes[i]) * f * f * (3 - 2 * f)
        start = stop
    return pos


def _phase(freq, sr):
    return (_TAU / sr) * np.cumsum(freq)


def _pan(out, voice, position):
    out[0] += voice * np.sqrt(1 - position)
    out[1] += voice * np.sqrt(1 + position)


def _resonate(source, sr, peaks, floor=.035):
    """Time-varying spectral envelope. Peaks are (centre curve, half-width, gain).

    A Hann window at 4x overlap sums to a constant after analysis and synthesis.
    Batching bounds workspace even on long beds.
    """
    size = 2048
    hop = size // 4
    window = np.hanning(size + 1)[:-1]
    padded = np.pad(source, size // 2)
    frames = np.lib.stride_tricks.sliding_window_view(padded, size)[::hop]
    out = np.zeros_like(padded)
    freq = np.fft.rfftfreq(size, 1 / sr)
    tilt = (freq / np.hypot(freq, 80)) ** 2 / (1 + (freq / 7200) ** 4)
    for start in range(0, len(frames), 48):
        batch = frames[start:start + 48]
        idx = np.minimum(np.arange(start, start + len(batch)) * hop, len(source) - 1)
        gain = np.full((len(batch), len(freq)), floor)
        for centre, width, weight in peaks:
            gain += weight / (1 + ((freq - centre[idx, None]) / width) ** 2)
        spectra = np.fft.rfft(batch * window, axis=1)
        waves = np.fft.irfft(spectra * (gain * tilt), axis=1) * (window / 1.5)
        for phase in range(4):
            offset = (start + phase) * hop
            block = waves[phase::4].reshape(-1)
            out[offset:offset + len(block)] += block
    return out[size // 2:size // 2 + len(source)]


def _choir(t, sr, hz, rng, motion, grit, color, sweep):
    """A low throat with two detuned, differently shaped shadow voices."""
    out = np.zeros((2, len(t)))
    # Keep the pulses in vocal range while retaining the requested root.
    register = hz * 2 ** max(0, int(np.ceil(np.log2(64 / hz))))
    open_mouth = .43 + .32 * sweep + .21 * _drift(t, .45 + motion, rng)
    glide = 2 ** ((.025 + .11 * motion) * (sweep - .89))
    for pan, shift, scale in ((0, 0, .84), (-.88, -.017, .99), (.88, .014, 1.13)):
        throat = scale * rng.uniform(.87, 1.08) * (.8 + .34 * color)
        vowel = open_mouth + .13 * _drift(t, 1.2 + motion, rng)
        tongue = _drift(t, .38 + motion, rng)
        jitter = .017 * _drift(t, 3.2, rng) + .032 * grit * _drift(t, 70, rng)
        vibrato = np.sin(_TAU * rng.uniform(3.9, 5.3) * t + 2 * tongue)
        freq = register * (1 + shift + jitter + .009 * motion * vibrato) * glide
        ph = _phase(freq, sr) + rng.uniform(0, _TAU)
        # A rounded glottal edge with alternating closures (vocal fry).
        edge = np.exp(-_TAU * freq * (.00010 - .000065 * color))
        pulses = np.arctan2(edge * np.sin(ph), 1 - edge * np.cos(ph))
        pulses *= 1 + .56 * grit * np.sin(.5 * ph + tongue)
        air = rng.standard_normal(len(t)) * (.22 + .26 * grit) * (1.4 - vowel)
        voice = _resonate(pulses + air, sr, [
            (throat * (210 + 580 * vowel), 76, 1),
            (throat * (980 + 260 * vowel + 520 * tongue), 100, .81),
            (throat * (2460 + 300 * tongue), 158, .61 + .29 * color),
            (throat * (3350 - 480 * vowel), 235, .31),
        ])
        amplitude = (1 + .28 * _drift(t, 1.6, rng)) * (1 if pan == 0 else .59)
        _pan(out, voice * amplitude, pan)
    out += .18 * np.sin(_TAU * hz * t)
    return out


def _crackle(t, rng, density):
    """Short, irregular trains of impulses for friction and interference."""
    arrivals = rng.random(len(t)) < density
    return 2.5 * arrivals * np.tanh(.4 * rng.standard_normal(len(t)) * (1.2 + _drift(t, 18, rng)) ** 2)


def _texture(t, sr, hz, rng, motion, grit, color, sweep):
    """Bowed metal. Modes separate as tension increases, then drift back."""
    out = np.zeros((2, len(t)))
    pressure = .5 + .4 * sweep + .18 * _drift(t, 2.4, rng)
    tension = (1 + .046 * motion * (sweep - .85) + .021 * _drift(t, 1.2, rng))
    out += .26 * np.sin(_TAU * hz * t)
    for side in (-1, 1):
        slip = _drift(t, 12 + motion * 13, rng)
        bend = _drift(t, .5 + motion, rng)
        # A plate has non-integer mode ratios. Excite the upper modes
        # more strongly at high pressure and modulate their phase by friction.
        bow = _phase(hz * tension * (1 + .007 * side + .02 * bend), sr)
        bow = (.12 + grit) * (pressure * np.sin(bow) + .6 * slip)
        for i, ratio in enumerate((2.02, 3.21, 5.41, 8.86, 13.72, 22.83)):
            strain = .032 * (1 + i) * motion * (sweep + bend)
            freq = hz * ratio * (tension + strain + .004 * slip)
            ph = _phase(freq, sr) + rng.uniform(0, _TAU)
            ph += bow
            partial = np.sin(ph) * (.65 + .35 * _drift(t, 1.2, rng))
            gain = .24 * ((.59 + .32 * color) * (.7 + .31 * pressure)) ** i
            _pan(out, partial * gain, side * rng.uniform(.31, .88))
        friction = .21 * rng.standard_normal(len(t)) + (1 + grit) * _crackle(t, rng, .004)
        haze = _resonate(friction, sr, [
            (155 + 160 * pressure, 55, 1),
            (410 + 520 * pressure + 190 * bend, 90, 1.3),
            ((820 + 1670 * pressure + 600 * bend) * (.6 + color), 186, .4 + color),
        ])
        _pan(out, np.tanh((1.05 + grit) * haze * pressure), side * .81)
        # High, slowly beating steel resonances emerge at full pressure.
        mode = rng.uniform(830, 1580) * (.63 + color)
        glass = _phase(mode * (1 + bend * .028 + .006 * slip), sr)
        shimmer = np.sin(glass) + .66 * np.sin(glass * 1.004 + 1.9 * slip)
        _pan(out, .046 * shimmer * pressure ** 3, side * .73)
    return out


def _signal(t, sr, hz, rng, motion, grit, color, sweep):
    """Dispersive whistlers, scanning radio noise and a drifting beat frequency."""
    out = np.zeros((2, len(t)))
    field = _drift(t, .61 + motion, rng)
    speed = .38 + motion
    hum = _phase(hz * (1 + .06 * field), sr)
    pulse = _phase(6.7 + 4.6 * field + 7.1 * motion * sweep, sr)
    gate = .52 + .48 * np.cos(pulse + .7 * np.sin(.53 * pulse))
    out += .27 * np.sin(hum) + (.17 + .09 * gate) * np.sin(2 * hum + 1.8 * sweep)
    out += (.07 + .22 * gate) * np.sin(3 * hum + (1 + 2 * grit) * np.cos(1.02 * hum + sweep))
    for side in (-1, 1):
        scintillation = _drift(t, 8 + 26 * motion, rng)
        scan = _drift(t, 1.7 * speed, rng)
        noise = rng.standard_normal(len(t)) + (2 + 3 * grit) * _crackle(t, rng, .003)
        band = (510 + 290 * scan + 160 * field) * (.73 + .59 * color)
        plasma = _resonate(noise, sr, [
            (band, 41, 1.3),
            (band * 2.68 + 115 * scintillation, 61, .71),
            (band * 5.12, 150, .13 + .36 * color),
        ])
        amp = (.74 + .28 * scintillation) * (.75 + grit) * (.69 + .54 * gate)
        _pan(out, np.tanh(plasma * amp), side * .83)
        carrier = _phase(hz * (4 + .05 * scan + .35 * field), sr)
        _pan(out, .095 * np.sin(carrier + grit * scintillation + pulse), side * .6)

    # Falling frequency follows inverse-square dispersion. Scatter each
    # burst into adjacent, less intense trails travelling across the field.
    at = .04 * t[-1]
    while at < t[-1]:
        span = rng.uniform(.38, 1.18) / speed
        pitch = rng.uniform(640, 2180) * (.69 + .65 * color)
        pan = rng.uniform(-.72, .72)
        slope = rng.uniform(.26, 1.4)
        pulse_rate = rng.uniform(8, 24)
        for j in range(6):
            start = int(sr * (at + .018 * j))
            if start >= len(t):
                break
            length = min(len(t) - start, int(sr * span))
            u = t[:length] / span
            env = np.sin(np.pi * u) ** 1.3
            f = pitch * (1 + .018 * j) / (1 + u * (slope + .06 * j)) ** 2
            flutter = _drift(t[:length], 35, rng)
            chirp = np.sin(_phase(f, sr) + (2 + 2 * grit) * flutter)
            env *= (.6 + .4 * np.cos(_TAU * pulse_rate * u + flutter)) * rng.uniform(.47, 1.0)
            _pan(out[:, start:start + length], .064 * .88 ** j * env * chirp, pan * (1 - 2 * u))
        at += rng.uniform(.32, 1.02) / speed
    return out


def synth(kind, t, sr, hz, rng, motion, grit, color):
    """Render a seeded stereo source, channels first, with controls in [0, 1]."""
    renderer = {"choir": _choir, "texture": _texture, "signal": _signal}[kind]
    u = t / t[-1]
    peak = rng.uniform(.45, .79)
    sweep = np.sin(np.pi * np.interp(u, [0, peak, 1], [0, .5, 1])) ** 2
    out = renderer(t, sr, hz, rng, motion, grit, color, sweep)
    swell = .69 + .31 * sweep + (.05 + .14 * motion) * _drift(t, 1 + motion, rng)
    attack = min(.38, (.16 if kind == "choir" else .09) * t[-1])
    release = min(.87, .28 * t[-1])
    fade = np.minimum(1, np.minimum(t / attack, (t[-1] - t) / release))
    out *= swell * np.sin(.5 * np.pi * fade) ** 2
    return (out / max(1e-12, np.max(np.abs(out)))).astype(np.float32)
