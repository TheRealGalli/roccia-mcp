"""Dry cinematic low brass, throat and seismic transients. All sources are procedural."""
from __future__ import annotations

import numpy as np
from pedalboard import HighpassFilter, LowpassFilter, PeakFilter, Pedalboard

_TAU = 2 * np.pi


def _filter(signal, sr, *filters):
    return Pedalboard(list(filters))(np.ascontiguousarray(signal, dtype=np.float32), sr)


def _drift(rng, t, rate):
    """Bounded, aperiodic movement on a time grid independent of pitch."""
    knots = np.arange(int(t[-1] * rate) + 2)
    return np.interp(t * rate, knots, rng.uniform(-1, 1, len(knots)))


def _ramp(x):
    x = x.clip(0, 1)
    return x * x * (3 - 2 * x)


def _horns(t, sr, rng, freq, opening, motion, grit, color):
    # A lip reed with continuously variable edge softness. Its kth harmonic
    # falls as r**k/k. Limit the upper partials even as the pressure rises.
    pair = np.zeros((2, len(t)))
    edge_hz = (230 + color * 410) * (1 + opening * (3 + 3 * grit))
    for ch, direction in enumerate((-1, 1)):
        bend = direction * rng.uniform(.002, .008) + (.002 + motion * .014) * _drift(rng, t, 3.5)
        bend += (.003 + grit * .012) * _drift(rng, t, 59)
        voice = freq * (1 + bend)
        phase = np.cumsum(voice) * (_TAU / sr) + rng.uniform(-np.pi, np.pi)
        # One pressure pulse every other cycle destabilises the upper register.
        flutter = np.sin(.5 * phase + _drift(rng, t, 7))
        lip = phase + grit * (.16 * flutter + .11 * np.sin(2.013 * phase))
        r = np.exp(-voice / edge_hz)
        reed = np.arctan2(r * np.sin(lip), 1 - r * np.cos(lip))
        # Octave bell whose pitch locks in a little later than the reed.
        bell = 2 * phase - (2 + 5 * motion) * np.exp(-t / rng.uniform(.07, .24))
        bell += (.1 + grit * .65) * np.sin(phase * 2.98 + flutter)
        drive = (1 + grit * 1.8) * (.6 + .6 * opening)
        pair[ch] = np.tanh((reed + .49 * np.sin(bell)) * drive) * (1 + .21 * grit * flutter)
    # A dark throat gives way to the forward ring of the bell.
    dark = _filter(pair, sr, PeakFilter(330 + 240 * color, 6, 1.9), LowpassFilter(950 + 940 * color))
    bright = _filter(pair, sr, PeakFilter(790 + 800 * color, 8, 1.5), PeakFilter(2770, 5, 1.2))
    return dark + opening * (bright - dark)


def _fracture(t, sr, rng, hz, motion, color):
    """Inharmonic metal/stone modes and delayed, scattered fragments."""
    out = np.zeros((2, len(t)))
    for i in range(24):
        delay = 0 if i < 9 else rng.exponential(.12 + .45 * motion)
        start = int(delay * sr)
        decay = rng.uniform(.05, .28) * (1 if i < 9 else .4)
        local = t[:max(0, min(len(t) - start, int(6 * sr * decay)))]
        if not len(local):
            continue
        freq = rng.uniform(2, 8 + 10 * color) * np.clip(hz, 40, 100)
        bend = rng.uniform(.002, .019) * (1 - np.exp(-local / .035))
        wave = np.sin(_TAU * freq * (local + bend)) * np.exp(-local / decay)
        wave *= _ramp(local / .002) * (.42 if i >= 9 else 1)
        pan = rng.uniform(.04, .96)
        out[:, start:start + len(local)] += np.sqrt([[pan], [1 - pan]]) * wave
    return out


def synth(kind, t, sr, hz, rng, motion, grit, color):
    """Return dry stereo float32. t is a seconds grid. All three macros are 0..1."""
    u = t / t[-1]
    pressure = _drift(rng, t, 4 + 5 * motion)
    jitter = _drift(rng, t, 29 + motion * 13)
    if kind == "braam":
        # The bottom speaks first. As the bell opens, power moves up the spectrum.
        bloom = rng.uniform(.98, 1.19)
        opening = .13 + .87 * _ramp(u * bloom + .068 * motion * pressure) ** rng.uniform(1, 1.92)
        contour = (1 - .16 * np.exp(-t / .047)) * (1 - motion * .08 * _ramp((u - .88) / .12))
        envelope = _ramp(t / min(.105, t[-1] * .18)) * _ramp((1 - u) / .075)
        sub = .98 - .51 * opening
        body = .47 + .38 * opening
        air = .05 + .215 * opening ** 2
    elif kind == "growl":
        # Independent paths for the pitch pass and the throat constriction.
        apex = rng.uniform(.40, .62)
        surge = _ramp((u - .04) / (apex - .04)) * (1 - .94 * _ramp((u - apex) / (.96 - apex)))
        contour = .97 + (.24 + .66 * motion) * surge + motion * .04 * pressure
        opening = (.04 + .28 * surge + .16 * motion * pressure).clip(0, 1)
        envelope = _ramp(u / .13) * _ramp((1 - u) / .31)
        sub = .78 - .14 * surge
        body = .68 + .05 * surge
        air = .028 + .08 * surge
    elif kind == "impact":
        # Keep the initial pitch dive clear of the upper partials at high roots.
        dive = min(1.3 + motion * 2.8, 460 / hz - 1.28)
        contour = 1 + dive * np.exp(-t / rng.uniform(.014, .029)) + .28 * np.exp(-t / .114)
        contour -= motion * .16 * u
        aftershock = np.exp(-((u - rng.uniform(.13, .33)) / rng.uniform(.1, .2)) ** 2)
        opening = (.84 * np.exp(-t / .135) + .83 * aftershock).clip(0, 1)
        envelope = _ramp(t / .0014) * np.exp(-2.2 * u) * _ramp((1 - u) / .31)
        sub = .80 + .23 * np.exp(-t / .085)
        body = .29 + .73 * opening
        air = .025 + .52 * np.exp(-t / .06) + .144 * opening
    else:
        raise ValueError(f"Unknown low brass voice: {kind}")

    freq = hz * contour
    phase = np.cumsum(freq) * (_TAU / sr)
    core = np.sin(phase) + (.18 + .21 * grit) * np.sin(2 * phase + .34)
    # An unstable upper growl sits over a stable, centred fundamental.
    choke = np.sin(phase * .254 + 1.7 * pressure)
    brass = _horns(t, sr, rng, 2 * freq, opening, motion, grit, color)
    brass *= body * (1 + grit * (.22 * jitter + .15 * choke))
    if kind == "growl":
        # Non-integer phase modulation for the snarling partials during the pass.
        bark = np.sin(3 * phase + (1.2 + 2.2 * grit) * np.sin(1.47 * phase + pressure))
        brass += (.24 + .21 * opening) * bark
        # A second, slower chamber wakes at the apex of the sweep.
        lag = _ramp((u - apex + .14) / .19) * _ramp((1 - u) / .35)
        chamber = phase * .501 + .18 * jitter + .07 * np.sin(.23 * phase)
        core += lag * (.89 * np.sin(chamber) + .27 * np.sin(3 * chamber))
        brass = _filter(brass, sr, LowpassFilter(1070 + 840 * color))
    elif kind == "impact":
        brass += (.15 + .18 * grit) * _fracture(t, sr, rng, hz, motion, color)
        # Compressed debris burst. A swept cluster re-emerges through the tail.
        shear = phase + 1.6 * jitter + 1.2 * motion * np.sin(.27 * phase)
        scrape = np.sin(shear * 3.05 + (1 + 4 * grit) * np.sin(.712 * shear))
        scrape += .7 * np.sin(4.49 * shear + 5.2 * np.sin(shear * 1.391 + jitter))
        scrape *= (.2 + .75 * grit) * opening * (1 + .6 * pressure)
        brass += _filter(np.tanh(scrape * 2.8), sr, PeakFilter(1060, 5, 1.4)) * .64
        core += .47 * np.sin(rng.uniform(1.995, 2.009) * phase + .34)
        brass = np.tanh(brass * 1.49)

    breath = _filter(rng.standard_normal(brass.shape), sr, HighpassFilter(270),
                     LowpassFilter(1200 + 5000 * color), LowpassFilter(2100 + 6000 * color))
    brass += breath * air * (.58 + grit) * (1 + .43 * choke + .29 * jitter)
    # Prevent a wide, drifting sub when the bells are strongly detuned.
    mid = .5 * (brass[0] + brass[1])
    side = _filter(.43 * (brass[0] - brass[1]), sr, HighpassFilter(129), HighpassFilter(129))
    mid += sub * core
    stereo = _filter(np.stack((mid + side, mid - side)), sr, HighpassFilter(16))
    stereo *= envelope
    stereo /= max(np.max(np.abs(stereo)), 1e-8)
    return stereo
