"""Resonator voice: "make any sample tuned". Two pitched resonators that ring at a chosen note when struck by
noise, a mallet, or ANY audio (a drum hit, a vocal chop, a texture):

(a) karplus()  - plucked string (Karplus-Strong, 1983): a delay line one period long whose output is fed back
    through a short linear-phase lowpass (brightness) and a Lagrange fractional delay (exact tuning), with the
    loop gain set from the wanted decay time. Pick position = a comb on the excitation.
(b) modal()    - a bank of N tuned, exponentially decaying modes (two-pole resonators, rendered as their impulse
    responses and applied by FFT convolution) with harmonic, stiff-string, bar, plate, membrane or bell partial
    ratios; brightness sets how fast and how loud the upper modes are, position sets a comb-like amplitude
    pattern over the modes; the note's mode stays centred, the upper modes alternate right/left (stereo).

Karplus-Strong is a published public algorithm (Karplus & Strong, "Digital Synthesis of Plucked-String and Drum
Timbres", Computer Music Journal 7(2), 1983; extended by Jaffe & Smith the same year); it is implemented here in our
own words. The modal bank follows the control structure (structure / brightness / damping / position, odd/even
stereo split, brightness-dependent damping of the upper modes) of the resonator of the open source "Rings" module
firmware; no code, lookup table or constant is copied, but the notice is kept for that design reference:

Original design reference: https://github.com/pichenettes/eurorack (rings/dsp/resonator.cc)

    Copyright 2015 Emilie Gillet.

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
    THE SOFTWARE.

    See http://creativecommons.org/licenses/MIT/ for more information.

USE (for an AI):
    from roccia_music.synth.voices import resonator
    x = resonator.render("bell", note="C5")                          # a preset, (2, n) float64 at SR
    x = resonator.karplus("A2", seconds=3, decay_s=2.5, brightness=0.4)
    hit = roccia_music.core.audio.load("snare.wav")
    x = resonator.modal("E3", excite=hit, partials="plate", decay_s=4)  # the snare now rings in E
    x = resonator.karplus("G3", excite="chop.wav", mix_dry=0.2)        # a vocal chop through a tuned string
    keys = resonator.render_multisample("bell", notes=[48, 55, 60, 67, 72])  # {midi: (2, n)} -> SFZ
Output: float64 stereo (2, n) at core.audio.SR, peak <= 1 (-1 dBFS when normalize=True), deterministic for a seed.
The fundamental is exactly the requested note (modal: the mode with ratio 1 is the note).
"""
from __future__ import annotations

import math

import numpy as np

from ...core.audio import SR, load, to_stereo
from ...core.errors import RocciaError
from ...core.notes import midi_to_hz, note_to_midi

_PEAK = 10 ** (-1 / 20)
_FMIN, _FMAX = 20.0, 4000.0

# Mode frequency ratios (textbook acoustics, own tables): ratio 1 is always the played note.
PARTIALS = {
    "harmonic": None,                                   # 1, 2, 3, ... (string / tube); `stretch` makes it stiff
    "bar": [1.0, 2.756, 5.404, 8.933, 13.345, 18.638, 24.813, 31.870],   # free-free beam (marimba bar, untuned)
    "tuned_bar": [1.0, 4.0, 9.93, 13.9, 17.0, 23.3],    # marimba bar with an undercut arch (overtone tuned 2 oct)
    # thin clamped circular plate (approximate, rising mode density -> metallic shimmer)
    "plate": [1.0, 2.081, 3.414, 3.893, 5.009, 5.977, 6.209, 7.103, 8.240, 8.689, 9.870, 10.65, 11.53, 12.32,
              13.08, 14.21, 15.04, 15.96, 17.10, 18.03, 19.22, 20.35, 21.17, 22.40],
    # ideal circular membrane: Bessel-function zeros j_mn / j_01
    "membrane": [1.000, 1.593, 2.136, 2.295, 2.653, 2.917, 3.155, 3.500, 3.599, 3.647, 4.059, 4.132,
                 4.230, 4.601, 4.610, 4.832, 4.903, 5.084, 5.131, 5.412,
                 5.540, 5.553, 5.651, 5.977, 6.019, 6.153, 6.163, 6.209],
    "bell": [0.5, 1.0, 1.183, 1.506, 2.0, 2.514, 2.662, 3.011, 4.166, 5.433, 6.796],  # hum, prime, tierce, ...
}

DEFAULTS_KS = {"seconds": 3.0, "decay_s": 2.0, "brightness": 0.6, "pick_position": 0.13, "excite_ms": 12.0,
               "width": 0.5, "mix_dry": 0.0}
DEFAULTS_MODAL = {"seconds": 4.0, "decay_s": 3.0, "partials": "harmonic", "n_modes": 24, "brightness": 0.5,
                  "position": 0.25, "stretch": 0.0, "hardness": 0.5, "width": 0.6, "mix_dry": 0.0}

PRESETS = {
    "pluck": {"engine": "karplus", "seconds": 2.5, "decay_s": 1.6, "brightness": 0.7, "pick_position": 0.18,
              "excite_ms": 8.0},                                       # bright nylon-ish pluck
    "dark_string": {"engine": "karplus", "seconds": 5.0, "decay_s": 4.5, "brightness": 0.25, "pick_position": 0.3,
                    "excite_ms": 20.0, "width": 0.7},                  # soft, long, muted koto/harp bass
    "tuned_chop": {"engine": "karplus", "seconds": 3.0, "decay_s": 2.5, "brightness": 0.55, "pick_position": 0.0},
    # ^ pass excite=<hit / chop>: it rings in key (broadband hits work best; a pitched chop rings only where
    #   its own partials meet the note's harmonics)
    "bell": {"engine": "modal", "seconds": 6.0, "decay_s": 5.0, "partials": "bell", "brightness": 0.75,
             "position": 0.1, "hardness": 0.8},                        # church/tubular bell
    "marimba": {"engine": "modal", "seconds": 2.0, "decay_s": 0.9, "partials": "tuned_bar", "brightness": 0.35,
                "position": 0.2, "hardness": 0.45},                    # wooden bar, round mallet
    "plate_gong": {"engine": "modal", "seconds": 7.0, "decay_s": 6.0, "partials": "plate", "brightness": 0.8,
                   "position": 0.37, "hardness": 0.3, "width": 0.9},  # metallic plate / gong shimmer
}


# ---------------------------------------------------------------- helpers

def _hz(note) -> float:
    try:
        f = midi_to_hz(float(note_to_midi(note)))
    except ValueError as e:
        raise RocciaError(str(e), hint="use a note name like 'C4', 'F#2' or a MIDI number") from e
    if not _FMIN <= f <= _FMAX:
        raise RocciaError(f"note {note!r} = {f:.1f} Hz is outside {_FMIN:.0f}..{_FMAX:.0f} Hz")
    return f


def _excitation(excite) -> np.ndarray | None:
    """None -> None (use the built-in exciter); path -> loaded file; array -> stereo float64 (2, n) at SR."""
    if excite is None:
        return None
    if isinstance(excite, str):
        x = load(excite)
    else:
        x = to_stereo(np.asarray(excite, dtype=np.float64))
    x = np.nan_to_num(x)
    if x.shape[1] == 0 or not np.any(x):
        raise RocciaError("excitation is empty or silent", hint="pass a non-silent sound, or excite=None for noise")
    return x - x.mean(1, keepdims=True)


def _finish(y: np.ndarray, normalize: bool) -> np.ndarray:
    y = np.nan_to_num(y)
    y[np.abs(y) < 1e-30] = 0.0                          # no denormals downstream
    pk = float(np.max(np.abs(y))) if y.size else 0.0
    if pk > 0 and (normalize or pk > 1.0):
        y *= (_PEAK if normalize else 1.0) / pk
    return y


def _fade_out(y: np.ndarray, ms: float = 30.0) -> np.ndarray:
    k = min(y.shape[1], int(ms * SR / 1000))
    if k:
        y[:, -k:] *= np.linspace(1.0, 0.0, k) ** 2
    return y


def _ms(x: np.ndarray, width: float) -> np.ndarray:
    """stereo width 0 (mono) .. 1 (as rendered)"""
    m = 0.5 * (x[0] + x[1])
    s = 0.5 * (x[0] - x[1]) * float(np.clip(width, 0.0, 1.0))
    return np.stack([m + s, m - s])


# ---------------------------------------------------------------- (a) Karplus-Strong

def _lagrange(d: float) -> np.ndarray:
    """4-tap Lagrange fractional delay, delay d (best for 1 <= d < 2)"""
    return np.array([math.prod((d - m) / (k - m) for m in range(4) if m != k) for k in range(4)])


def _phase_delay(h: np.ndarray, w: float) -> float:
    H = np.sum(h * np.exp(-1j * w * np.arange(len(h))))
    return float(-np.angle(H) / w)


def _ks_loop(f0: float, decay_s: float, brightness: float):
    """-> (L0, taps g*h): y[n] = x[n] + sum_j taps[j] * y[n - L0 - j], tuned to f0 at the fundamental.

    Loop filter = 3-tap [c, b, c] (brightness) * q binomial [1/4, 1/2, 1/4] stages * Lagrange fractional delay.
    q is chosen per note so that a partial at the absolute frequency fb (300 Hz dark .. 12 kHz bright, at least
    4 * f0) dies about 4x faster than the fundamental, i.e. damping in Hz, like a real string: without it low
    notes keep all their harmonics (buzzy, never dark) because the filter only acts once per period."""
    P = SR / f0
    w0 = 2 * math.pi * f0 / SR
    br = float(np.clip(brightness, 0.0, 1.0))
    wb = max(2 * math.pi * 300.0 * 40.0 ** br / SR, 4 * w0)  # never below the 4th harmonic: keep the note itself
    loss = 3.0 * 6.907755 / max(decay_s, 0.02)                  # extra nepers/s wanted at fb
    q = int(np.clip(round(4 * loss / (f0 * wb * wb)), 0, max(0, int(math.floor(P)) - 6)))
    L0 = int(math.floor(P)) - 2 - q
    target = P - L0 - 1.0 - q                                   # what the fractional delay must add, in [1, 2)
    d = target
    for _ in range(4):                                          # correct the Lagrange phase error at f0
        d += target - _phase_delay(_lagrange(d), w0)
    lag = _lagrange(d)
    for _ in range(q):
        lag = np.convolve(lag, [0.25, 0.5, 0.25])               # each binomial stage adds delay exactly 1
    G = 10 ** (-3.0 / (max(decay_s, 0.02) * f0))               # loop gain per period for T60 = decay_s
    b = 0.5 + 0.5 * br                                          # 3-tap lowpass [c, b, c], delay exactly 1
    while True:
        h = np.convolve([(1 - b) / 2, b, (1 - b) / 2], lag)
        gain = G / abs(np.sum(h * np.exp(-1j * w0 * np.arange(len(h)))))
        if gain <= 0.99999 or b >= 1.0:                         # high dark notes: open the lowpass until the
            break                                               # fundamental's loss can still be made up
        b = min(1.0, b + 0.02)
    return L0, min(gain, 0.99999) * h


def _ks_run(x: np.ndarray, L0: int, taps: np.ndarray) -> np.ndarray:
    """Recursive comb run block-wise: every block of L0 samples depends only on earlier blocks (vectorised)."""
    n, k = len(x), len(taps)
    pad = L0 + k
    y = np.zeros(pad + n)
    y[pad:] = x
    for s in range(pad, pad + n, L0):
        e = min(s + L0, pad + n)
        y[s:e] += np.convolve(y[s - L0 - k + 1:e - L0], taps, "valid")
    return y[pad:]


def karplus(note="A2", seconds: float = 3.0, excite=None, *, decay_s: float = 2.0, brightness: float = 0.6,
            pick_position: float = 0.13, excite_ms: float = 12.0, width: float = 0.5, mix_dry: float = 0.0,
            seed: int = 0, normalize: bool = True) -> np.ndarray:
    """Plucked / struck string tuned to `note`.

    note: name ('A2', 'F#3') or MIDI number, 20 Hz..4 kHz. seconds: output length.
    excite: None = a noise burst `excite_ms` long (lowpassed relative to the note by brightness), or ANY audio:
        a (n,)/(2, n) array at SR or a file path. The sound is fed through the string, so it comes out tuned to
        `note` (a hit becomes a pluck, a vocal chop becomes a singing string). Each stereo channel gets its own
        excitation.
    decay_s: time (s) for the fundamental to fall 60 dB (the "damping"). brightness 0..1: loop lowpass + exciter
        colour (0 = dull/muted, 1 = bright/metallic). pick_position 0..0.5: fraction of the string where it is
        plucked (comb on the excitation; 0 = off, 0.5 = hollow). width 0..1 stereo. mix_dry 0..1: dry excitation.
    seed: noise seed (same seed -> identical output). normalize: peak -1 dBFS (else only clipped to <= 1).
    Returns float64 (2, n) at SR.
    """
    f0 = _hz(note)
    n = int(round(float(seconds) * SR))
    if n <= 0:
        raise RocciaError("seconds must be > 0")
    rng = np.random.default_rng(4111 + int(seed))
    ex = _excitation(excite)
    if ex is None:
        m = max(2, int(excite_ms * SR / 1000))
        ex = rng.uniform(-1, 1, (2, m))
        # exciter colour follows the note (dark = ~3 harmonics, bright = ~90), 120 Hz .. 16 kHz, 12 dB/oct:
        # a fixed cutoff left low notes buzzy (flat harmonics up to the cutoff) and high notes dull
        fc = float(np.clip(f0 * 2 ** (1.5 + 5.0 * float(np.clip(brightness, 0, 1))), 120.0, 16000.0))
        tau = SR / (2 * np.pi * fc)
        kern = np.exp(-np.arange(int(5 * tau) + 1) / tau)              # one-pole lowpass as a short FIR
        kern = np.convolve(kern, kern)                                  # two poles
        ex *= np.hanning(m + 2)[1:-1] ** 0.25                         # window first, filter after: smooth edges
        ex -= ex.mean(1, keepdims=True)             # no DC: the loop gain at DC is ~1, so DC would pile up
        ex = np.stack([np.convolve(c, kern / kern.sum()) for c in ex])
        ex /= np.max(np.abs(ex)) + 1e-12
    ex = ex[:, :n]
    if ex.shape[1] < n:
        ex = np.concatenate([ex, np.zeros((2, n - ex.shape[1]))], 1)
    P = SR / f0
    p = int(round(float(np.clip(pick_position, 0, 0.5)) * P))
    drive = ex.copy()
    if p > 0:
        drive[:, p:] -= ex[:, :-p]
    L0, taps = _ks_loop(f0, decay_s, brightness)
    y = np.stack([_ks_run(c, L0, taps) for c in drive])
    y = y / (np.max(np.abs(y)) + 1e-12)
    if mix_dry > 0:
        y = (1 - mix_dry) * y + mix_dry * ex / (np.max(np.abs(ex)) + 1e-12)
    return _finish(_fade_out(_ms(y, width)), normalize)


# ---------------------------------------------------------------- (b) modal bank

def mode_ratios(partials="harmonic", n_modes: int = 24, stretch: float = 0.0) -> np.ndarray:
    """Frequency ratios of the modes. partials: a PARTIALS name or a list of ratios. stretch 0..1 (harmonic only):
    stiffness, f_k = k * sqrt(1 + B k^2) normalised so the first mode stays at 1 (piano-like -> bell-like)."""
    if isinstance(partials, str):
        if partials not in PARTIALS:
            raise RocciaError(f"unknown partials {partials!r}; choose from {sorted(PARTIALS)} or pass a list")
        r = PARTIALS[partials]
        if r is None:
            k = np.arange(1, int(n_modes) + 1, dtype=np.float64)
            B = 0.02 * float(np.clip(stretch, 0, 1)) ** 2
            return k * np.sqrt(1 + B * k * k) / math.sqrt(1 + B)
        return np.array(r[:max(1, int(n_modes))], dtype=np.float64)
    r = np.asarray(partials, dtype=np.float64).ravel()
    if not len(r) or np.any(r <= 0):
        raise RocciaError("partials list must hold positive ratios")
    return r


def _mallet(hardness: float, rng) -> np.ndarray:
    """half-sine pulse (6 ms soft .. 0.3 ms hard) + a little noise for hard mallets"""
    h = float(np.clip(hardness, 0, 1))
    m = max(3, int((6.0 - 5.7 * h) * SR / 1000))
    pulse = np.sin(np.pi * (np.arange(m) + 0.5) / m)
    noise = rng.uniform(-1, 1, (2, m)) * pulse * 0.3 * h
    return pulse[None, :] + noise


def modal(note="C4", seconds: float = 4.0, excite=None, *, partials="harmonic", n_modes: int = 24,
          decay_s: float = 3.0, brightness: float = 0.5, position: float = 0.25, stretch: float = 0.0,
          hardness: float = 0.5, width: float = 0.6, mix_dry: float = 0.0, seed: int = 0,
          normalize: bool = True) -> np.ndarray:
    """Bank of tuned decaying modes (bar, bell, plate, string...) ringing at `note`, struck by a mallet or ANY audio.

    note: name or MIDI (20 Hz..4 kHz); the mode with ratio 1 sounds exactly at it. seconds: output length.
    excite: None = mallet of `hardness` 0..1 (soft thud .. hard click), or any audio array/path (drum hit, chop...).
    partials: "harmonic" | "bar" | "tuned_bar" | "plate" | "membrane" | "bell" or a list of ratios (see PARTIALS);
        n_modes caps the count; stretch 0..1 detunes the harmonic series upward (stiffness / inharmonicity).
    decay_s: T60 (s) of the note's mode (the "damping"). brightness 0..1: how loud and how long-ringing the upper
        modes are (0 = they die fast and quiet, 1 = they ring as long as the fundamental). position 0..0.5:
        strike position, a comb over the mode amplitudes (0 = off, 0.5 = odd modes favoured). width 0..1: the
        note's mode (and any below it) centred, the modes above alternate right/left.
        mix_dry 0..1 adds the excitation. seed: noise seed. normalize: peak -1 dBFS.
    Modes below 20 Hz or above 0.45 * SR are dropped. Returns float64 (2, n) at SR.
    """
    f0 = _hz(note)
    n = int(round(float(seconds) * SR))
    if n <= 0:
        raise RocciaError("seconds must be > 0")
    rng = np.random.default_rng(7333 + int(seed))
    ratios = mode_ratios(partials, n_modes, stretch)
    br = float(np.clip(brightness, 0, 1))
    pos = float(np.clip(position, 0, 0.5))
    ex = _excitation(excite)
    if ex is None:
        ex = _mallet(hardness, rng)
    ex = ex[:, :n]
    t = np.arange(n) / SR
    irs = np.zeros((2, n))
    tilt = 2.0 * (1.0 - br)                     # amplitude falls as ratio^-tilt
    dpow = 0.3 + 1.2 * (1.0 - br)               # decay shortens as ratio^-dpow
    pan = float(np.clip(width, 0, 1))
    side = 0                                    # modes above the note alternate R/L; the note (and below) is centred
    for i, r in enumerate(ratios):
        f = f0 * r
        if f >= 0.45 * SR or f < _FMIN:
            continue
        T = max(0.01, decay_s * (1.0 / r) ** dpow if r >= 1 else decay_s * 1.2)
        amp = r ** -tilt if r >= 1 else 0.6
        if pos > 0:
            amp *= 0.15 + 0.85 * abs(math.sin(math.pi * (i + 1) * pos))
        env = np.exp(-6.907755 * t / T)
        live = int(min(n, math.ceil(T * 1.2 * SR)))           # past -72 dB: skip
        ir = amp * env[:live] * np.sin(2 * np.pi * f * t[:live])     # sine phase: click-free onset
        if r <= 1.0 + 1e-9:
            left = 0.5
        else:
            left = 0.5 + 0.5 * pan * (1 if side % 2 else -1)
            side += 1
        irs[0, :live] += left * ir
        irs[1, :live] += (1 - left) * ir
    m = ex.shape[1] + n - 1
    nfft = 1 << (m - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(irs, nfft) * np.fft.rfft(ex, nfft), nfft)[:, :n]
    y = y / (np.max(np.abs(y)) + 1e-12)
    if mix_dry > 0:
        d = np.zeros((2, n))
        d[:, :ex.shape[1]] = ex / (np.max(np.abs(ex)) + 1e-12)
        y = (1 - mix_dry) * y + mix_dry * d
    return _finish(_fade_out(y), normalize)


# ---------------------------------------------------------------- presets

def presets() -> dict:
    """Preset name -> full parameter dict (engine + every parameter)."""
    return {k: (DEFAULTS_KS if v["engine"] == "karplus" else DEFAULTS_MODAL) | v for k, v in PRESETS.items()}


def render(preset: str | dict = "pluck", note="C4", seconds: float | None = None, excite=None, seed: int = 0,
           normalize: bool = True, **overrides) -> np.ndarray:
    """Render one note with a preset (name in PRESETS, or a dict with "engine": "karplus"|"modal" + parameters).
    Keyword overrides replace preset values (e.g. decay_s=1.0, brightness=0.9). Returns float64 (2, n) at SR."""
    if isinstance(preset, str):
        if preset not in PRESETS:
            raise RocciaError(f"unknown resonator preset {preset!r}; choose from {sorted(PRESETS)}")
        p = dict(PRESETS[preset])
    else:
        p = dict(preset)
    eng = p.pop("engine", "karplus")
    if eng not in ("karplus", "modal"):
        raise RocciaError(f"engine must be 'karplus' or 'modal', not {eng!r}")
    p.update({k: v for k, v in overrides.items() if v is not None})
    if seconds is not None:
        p["seconds"] = seconds
    fn = karplus if eng == "karplus" else modal
    return fn(note, excite=excite, seed=seed, normalize=normalize, **p)


def render_multisample(preset: str | dict = "pluck", notes: list | None = None, excite=None, seed: int = 0,
                       **overrides) -> dict[float, np.ndarray]:
    """{midi: (2, n)} rendered natively at every note (default C2..C6 every 3 semitones) -> ready to write as an
    SFZ multisample (same shape as fx.pitched.multisample, but no resampling artefacts)."""
    notes = notes if notes is not None else list(range(36, 85, 3))
    return {float(note_to_midi(k)): render(preset, k, excite=excite, seed=seed, **overrides) for k in notes}
