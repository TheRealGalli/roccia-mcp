"""Modelled drum voices: numpy ports of the DaisySP "Drums" modules, which are themselves ports of the Plaits drum
models (analog / synthetic bass drum, analog / synthetic snare drum, hi-hat), plus the Peaks sine FM drum (zaps, toms).

Every voice returns float64 stereo (2, n) at ``sr`` (default core SR), mono-centred, deterministic for a seed, peak <= 1,
no NaN/denormals, tail trimmed at about -70 dB with a short fade. Parameters are 0..1 knobs (like the modules) plus a
frequency in Hz. The models run internally at 48 kHz (the rate their constants are defined at) and are resampled with
soxr if another ``sr`` is asked for. Linear filters run as FFT convolutions with their exact impulse responses; only the
truly non-linear feedback loops (analog kick resonator with self-FM, synthetic snare phase resets, FM drum feedback) are
per-sample Python loops, a fraction of a second per hit. Identical calls are cached (a small LRU), so a bar of
repeated hits is cheap.

Use them as layers (sub, body, click, noise) alongside sampled drums in the factory, or on their own when nothing
sampled fits. Quick start::

    from roccia_music.drums import voices
    k = voices.kick(48.0, decay=0.55, attack_fm=0.6)          # analog kick (resonator), tuned tail at 48 Hz
    s = voices.snare(185.0, model="synthetic", snappy=0.7)
    h = voices.hat(decay=0.15)                                 # closed hat; decay=0.6 for an open one
    z = voices.fm_drum(330.0, fm_amount=0.8, decay=0.2)        # zap
    x = voices.preset("hardtekk_kick", freq=52.0)              # see PRESETS

-----------------------------------------------------------------------------------------------------------------------
Licence of the ported algorithms (MIT). Both notices are kept as the licences require.

DaisySP, Copyright (c) 2020 Electrosmith, Corp.
Plaits drum models, Peaks FM drum and the stmlib filters they use, Copyright 2013-2016 Emilie Gillet.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
-----------------------------------------------------------------------------------------------------------------------
Differences from the originals (deliberate): no "sustain" mode (one-shots only); the analog kick tail is retuned so its
steady pitch equals ``freq`` (the self-FM offset and resonator damping are compensated); both hat noise sources use
polyBLEP oscillators rendered at 2x and decimated (the 808 square bank is naive in the original and aliases); the
synthetic kick accepts the analog engine's overdrive (``drive``); the DC blocker / trim / normalise stage is written
here; the Peaks lookup tables are evaluated from their generating formulas instead of being stored.
"""
from __future__ import annotations

import math
from collections import OrderedDict

import numpy as np

from ..core.audio import SR, resample

_FS = 48000.0                  # rate the models' constants are defined at
_CACHE: OrderedDict = OrderedDict()
_CACHE_MAX = 64


# ------------------------------------------------------------------ small linear-system toolkit (exact, vectorised)
def _ss_ir(M, B, C, D, n: int) -> np.ndarray:
    """Impulse response (length n) of s' = M s + B x, y = C s + D x, by doubling the powers of M (no eigen tricks)."""
    M = np.asarray(M, float); B = np.asarray(B, float); C = np.asarray(C, float)
    k = M.shape[0]
    v = np.zeros((max(n - 1, 1), k))
    v[0] = B
    m, P = 1, M.copy()
    while m < n - 1:
        take = min(m, n - 1 - m)
        v[m:m + take] = v[:take] @ P.T
        m += take
        P = P @ P
    h = np.empty(n)
    h[0] = D
    if n > 1:
        h[1:] = v[:n - 1] @ C
    return h


def _conv(x: np.ndarray, h: np.ndarray) -> np.ndarray:
    """Causal linear convolution cut to len(x)."""
    n = len(x)
    N = 1 << (2 * n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, N) * np.fft.rfft(h[:n], N), N)[:n]


def _one_pole(x: np.ndarray, coef: float) -> np.ndarray:
    """y += coef * (x - y), from y = 0 (the ONE_POLE macro)."""
    n = len(x)
    return _conv(x, coef * (1.0 - coef) ** np.arange(n))


def _tan(f: float, approx: str = "exact") -> float:
    """stmlib frequency warping: tan(pi f) or its polynomial approximations ("dirty", "fast")."""
    if approx == "dirty":
        return f * (math.pi + 0.3736 * math.pi ** 3 * f * f)
    if approx == "fast":
        return f * (math.pi + f * f * (0.326 * math.pi ** 3 + 0.1823 * math.pi ** 5 * f * f))
    return math.tan(math.pi * min(f, 0.497))


def _svf(x: np.ndarray, f: float, q: float, mode: str = "bp", approx: str = "exact") -> np.ndarray:
    """Zero-delay-feedback state-variable filter (stmlib Svf) with fixed f (cycles/sample) and Q, as a convolution."""
    g, r = _tan(f, approx), 1.0 / q
    h = 1.0 / (1.0 + r * g + g * g)
    a = 1.0 - g * h * (r + g)
    M = [[1.0 - 2 * g * h * (r + g), -2 * g * h], [2 * g * a, 1.0 - 2 * g * g * h]]
    B = [2 * g * h, 2 * g * g * h]
    if mode == "hp":
        C, D = [-h * (r + g), -h], h
    elif mode == "bp":
        C, D = [a, -g * h], g * h
    else:
        C, D = [g * a, 1.0 - g * g * h], g * g * h
    return _conv(x, _ss_ir(M, B, C, D, len(x)))


def _tpt_one_pole(x: np.ndarray, f: float, mode: str = "lp", approx: str = "exact") -> np.ndarray:
    """stmlib OnePole (topology-preserving one-pole) low/high-pass with fixed f, as a convolution."""
    g = _tan(f, approx)
    gi = 1.0 / (1.0 + g)
    # lp = gi*g*x + gi*s ; s' = 2*lp - s  ->  s' = (2gi - 1) s + 2 gi g x
    h_lp = _ss_ir([[2 * gi - 1.0]], [2 * gi * g], [gi], gi * g, len(x))
    lp = _conv(x, h_lp)
    return lp if mode == "lp" else x - lp


def _soft_clip(x: np.ndarray) -> np.ndarray:
    y = np.clip(x, -3.0, 3.0)
    return y * (27.0 + y * y) / (27.0 + 9.0 * y * y)


def _diode(x):
    """Plaits analog bass drum diode: identity above 0, soft compressed below."""
    if isinstance(x, float):
        if x >= 0.0:
            return x
        x *= 2.0
        return 0.7 * x / (1.0 + abs(x))
    neg = 2.0 * np.minimum(x, 0.0)
    return np.where(x >= 0.0, x, 0.7 * neg / (1.0 + np.abs(neg)))


def _st2r(st: float) -> float:
    return 2.0 ** (st / 12.0)


def _pulse(n: int, height: float, decay_samples: float) -> np.ndarray:
    """Trigger pulse of the analog models: 1 ms at `height` (last sample height - 1), then an exponential fall."""
    p = np.zeros(n)
    w = int(1.0e-3 * _FS)
    p[:w - 1] = height
    p[w - 1] = height - 1.0
    k = np.arange(1, n - w + 1)
    p[w:] = (height - 1.0) * (1.0 - 1.0 / decay_samples) ** k
    return p


def _rng(seed: int) -> np.random.Generator:
    return np.random.default_rng([4021, int(seed)])


# ------------------------------------------------------------------ finishing
def _finish(y: np.ndarray, sr: int, normalize: bool, gain: float, dc_hz: float = 5.0) -> np.ndarray:
    y = np.nan_to_num(np.asarray(y, float))
    if dc_hz:
        y = _tpt_one_pole(y, dc_hz / _FS, "hp")
    y = y * gain
    if sr != int(_FS):
        y = resample(np.stack([y, y]), int(_FS), sr)[0]
    pk = float(np.abs(y).max()) if len(y) else 0.0
    if pk > 0:
        above = np.nonzero(np.abs(y) > pk * 10 ** (-70 / 20))[0]
        end = min(len(y), int(above[-1]) + int(0.01 * sr) + 1)
        cut_short = end == len(y)
        y = y[:end].copy()
        nf = min(end // 4, int(0.005 * sr))
        if cut_short and np.abs(y[-int(0.05 * sr):]).max() > pk * 10 ** (-60 / 20):    # still ringing at max_s: long fade
            nf = min(end // 3, int(0.5 * sr))
        if nf:
            y[-nf:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, nf))
    if normalize and pk > 0:
        y *= 10 ** (-1 / 20) / pk
    else:
        y /= max(1.0, float(np.abs(y).max()) / 0.999 if len(y) else 1.0)
    y[np.abs(y) < 1e-20] = 0.0
    return np.stack([y, y])


def _cached(key, fn):
    if key in _CACHE:
        _CACHE.move_to_end(key)
        return _CACHE[key].copy()
    y = fn()
    _CACHE[key] = y
    if len(_CACHE) > _CACHE_MAX:
        _CACHE.popitem(last=False)
    return y.copy()


def _knob(v: float) -> float:
    return float(min(max(v, 0.0), 1.0))


# ------------------------------------------------------------------ analog bass drum (Plaits AnalogBassDrum)
def _analog_kick(f_hz, tone, decay, accent, attack_fm, self_fm, drive, max_s):
    n = int(max_s * _FS)
    # retune: the steady self-FM offset (punch = 0.7 + diode(-1)) and the damped-resonance shift would sit sharp/flat
    steady = 1.0 + 0.08 * (0.7 + _diode(-1.0)) * self_fm
    f0 = f_hz / _FS / steady
    q = 1500.0 * _st2r(decay * 80.0)
    Q0 = 1.0 + q * f0
    f0 /= math.sqrt(max(1.0 - 1.0 / (4.0 * Q0 * Q0), 0.25))
    f0 = min(max(f0, 0.0), 0.5)
    scale = 0.001 / f0
    tone_f = min(4.0 * f0 * _st2r(tone * 108.0), 1.0)
    leak = 0.08 * (tone + 0.25)

    pulse = _pulse(n, 3.0 + 7.0 * accent, 0.2e-3 * _FS)
    pulse = _diode((pulse - _one_pole(pulse, 1.0 / (0.1e-3 * _FS))) + pulse * 0.044)
    fm_w = int(6.0e-3 * _FS)
    fm_pulse = np.zeros(n); fm_pulse[:fm_w] = 1.0
    afm = _one_pole(fm_pulse, 1.0 / (0.1e-3 * _FS)) * 1.7 * attack_fm
    retrig = np.zeros(n)
    retrig[fm_w - 1:] = -0.8 * (1.0 - 1.0 / (0.05 * _FS)) ** np.arange(n - fm_w + 1)
    exc = ((pulse - retrig * 0.2) * scale).tolist()
    afm_l = afm.tolist()

    # the non-linear part: resonator whose frequency follows its own low-pass output (self-FM "punch")
    out = [0.0] * n
    s1 = s2 = lp = 0.0
    sfm = 0.08 * self_fm
    a3 = 0.3736 * math.pi ** 3
    pi = math.pi
    peak, stop = 0.0, n
    for i in range(n):
        u = 10.0 * lp - 1.0
        if u >= 0.0:
            punch = 0.7 + u
        else:
            u *= 2.0
            punch = 0.7 + 0.7 * u / (1.0 - u)
        f = f0 * (1.0 + afm_l[i] + punch * sfm)
        f = 0.4 if f > 0.4 else (0.0 if f < 0.0 else f)
        g = f * (pi + a3 * f * f)
        r = 1.0 / (1.0 + q * f)
        h = 1.0 / (1.0 + r * g + g * g)
        hp = (exc[i] - r * s1 - g * s1 - s2) * h
        bp = g * hp + s1
        s1 = g * hp + bp
        lp = g * bp + s2
        s2 = g * bp + lp
        out[i] = bp
        a = bp if bp >= 0 else -bp
        if a > peak:
            peak = a
        if (i & 2047) == 2047 and i > 0.1 * _FS:
            if max(map(abs, out[i - 2047:i + 1])) < peak * 1e-4:
                stop = i + 1
                break
    res = np.asarray(out[:stop])
    return _overdrive(_one_pole(pulse[:stop] * leak + res, tone_f), drive)


def _overdrive(y: np.ndarray, drive: float) -> np.ndarray:
    """Plaits bass drum engine overdrive at 0.5 + 0.5 * drive (drive 0 = the module's gentle default)."""
    d = 0.5 + 0.5 * drive
    d2 = d * d
    pre_a, pre_b = d * 0.5, d2 * d2 * d * 24.0
    pre = pre_a + (pre_b - pre_a) * d2
    ds = d * (2.0 - d)
    post = 1.0 / float(_soft_clip(np.array([0.33 + ds * (pre - 0.33)]))[0])
    return _soft_clip(pre * y) * post


# ------------------------------------------------------------------ synthetic bass drum (Plaits SyntheticBassDrum)
def _synthetic_kick(f_hz, tone, decay, accent, dirtiness, fm_amount, fm_decay, drive, seed, max_s):
    n = int(max_s * _FS)
    rng = _rng(seed)
    f0 = min(f_hz / _FS, 0.5)
    decay *= decay
    fm_decay *= fm_decay
    dirt = dirtiness * max(1.0 - 8.0 * f0, 0.0)
    fm_k = 1.0 - 1.0 / (0.008 * (1.0 + fm_decay * 4.0) * _FS)
    body_k = 1.0 - 1.0 / (0.02 * _FS) * _st2r(-decay * 60.0)
    trans_k = 1.0 - 1.0 / (0.005 * _FS)
    tone_f = min(4.0 * f0 * _st2r(tone * 108.0), 1.0)
    e0 = 0.3 + 0.7 * accent
    bw, fw = int(_FS * 0.001), int(_FS * 0.0013)
    i = np.arange(n)

    fm = np.where(i < fw, 1.0, fm_k ** np.maximum(i - fw + 1, 0))
    fm_lp = _one_pole(fm, 0.1)
    inc = np.minimum(f0 * (1.0 + fm_amount * 3.5 * np.concatenate([[0.0], fm_lp[:-1]])), 0.5)
    inc[:fw] = 0.0
    phase = (0.25 + np.cumsum(inc)) % 1.0
    phase_noise = _one_pole(rng.random(n) - 0.5, 0.002)
    body_env = np.where(i < bw, e0, e0 * body_k ** np.maximum(i - bw + 1, 0))
    trans_env = np.where(i < bw, e0, e0 * trans_k ** np.maximum(i - bw + 1, 0))
    body_lp, trans_lp = _one_pole(body_env, 0.1), _one_pole(trans_env, 0.1)

    ph = (phase + phase_noise * dirt) % 1.0                       # distorted sine
    tri = np.where(ph < 0.5, ph, 1.0 - ph) * 4.0 - 1.0
    shaped = 2.0 * tri / (1.0 + np.abs(tri))
    body = shaped + (1.0 - dirt) * (np.sin(2 * np.pi * (ph + 0.75)) - shaped)

    step = (i >= bw - 1).astype(float)                            # click: slope-limited step, HP, 5 kHz LP
    c_lp = _one_pole(step, 0.5)
    click = _svf(c_lp - _one_pole(c_lp, 0.04), 5000.0 / _FS, 2.0, "lp", "fast")
    nz = _one_pole(rng.random(n), 0.05)
    noise = nz - _one_pole(nz, 0.005)

    s = (body - 0.6) * body_lp                                    # transistor VCA
    vca = 3.0 * s / (2.0 + np.abs(s)) + body_lp * 0.3
    mix = -vca - (click + noise) * trans_lp * tone
    y = _one_pole(mix, tone_f)
    return _overdrive(y, drive) if drive > 0.0 else y    # extension: the module leaves this voice undriven


# ------------------------------------------------------------------ analog snare drum (Plaits AnalogSnareDrum)
_SNARE_MODES = (1.00, 2.00, 3.18, 4.16, 5.62)


def _analog_snare(f_hz, tone, decay, snappy, accent, seed, max_s):
    n = int(max_s * _FS)
    rng = _rng(seed)
    f0 = f_hz / _FS
    dxt = decay * (1.0 + decay * (decay - 1.0))
    q = 2000.0 * _st2r(dxt * 84.0)
    noise_k = 1.0 - 0.0017 * _st2r(-decay * (50.0 + snappy * 10.0))
    leak = snappy * (2.0 - snappy) * 0.1
    sn = min(max(snappy * 1.1 - 0.05, 0.0), 1.0)
    if tone < 0.666667:
        t = tone * 1.5
        gains = [1.5 + (1.0 - t) ** 2 * 4.5, 2.0 * t + 0.15, 0.0, 0.0, 0.0]
    else:
        t = (tone - 0.666667) * 3.0
        gains = [1.5 - t * 0.5, 2.15 - t * 0.7]
        for _ in range(3):
            gains.append(t); t *= t
    pulse = _pulse(n, 3.0 + 7.0 * accent, 0.1e-3 * _FS)
    plp = _one_pole(pulse, 0.75)
    shell = np.zeros(n)
    for k, ratio in enumerate(_SNARE_MODES):
        if gains[k] == 0.0:
            continue
        fk = min(f0 * ratio, 0.499)
        exc = (pulse - plp) + 0.006 * pulse if k == 0 else 0.026 * pulse
        res = _svf(exc, fk, 1.0 + fk * (q if k == 0 else q * 0.25), "bp", "fast")
        shell += gains[k] * (res + exc * leak)
    shell = _soft_clip(shell)
    noise = np.maximum(2.0 * rng.random(n) - 1.0, 0.0) * (2.0 * noise_k ** np.arange(1, n + 1)) * sn * 2.0
    fn = min(max(f0 * 16.0, 0.0), 0.499)
    return _svf(noise, fn, 1.0 + fn * 1.5, "bp", "fast") + shell * (1.0 - sn)


# ------------------------------------------------------------------ synthetic snare drum (Plaits SyntheticSnareDrum)
def _synthetic_snare(f_hz, fm_amount, decay, snappy, accent, seed, max_s):
    n = int(max_s * _FS)
    rng = _rng(seed)
    f0 = f_hz / _FS
    dxt = decay * (1.0 + decay * (decay - 1.0))
    fm_amount *= fm_amount
    drum_k = 1.0 - 1.0 / (0.015 * _FS) * _st2r(-dxt * 72.0 - fm_amount * 12.0 + snappy * 7.0)
    snare_k = 1.0 - 1.0 / (0.01 * _FS) * _st2r(-decay * 60.0 - snappy * 7.0)
    fm_k = 1.0 - 1.0 / (0.007 * _FS)
    sn = min(max(snappy * 1.1 - 0.05, 0.0), 1.0)
    drum_level, snare_level = math.sqrt(1.0 - sn), math.sqrt(sn)
    rna = min(max((0.125 - f0) * 8.0, 0.0), 1.0) ** 2 * fm_amount
    reset = rna > 0.1
    amp0 = 0.3 + 0.7 * accent
    da = sa = amp0
    fm = 1.0
    hold = hold0 = int((0.04 + decay * 0.03) * _FS)
    p0 = p1 = 0.0
    drum = [0.0] * n
    s_amp = [0.0] * n
    for i in range(n):
        if da > 0.03 or (i & 1):
            da *= drum_k
        if hold:
            hold -= 1
        else:
            sa *= snare_k
        fm *= fm_k
        rn = ((-1.0 if p0 > 0.5 else 1.0) + (-1.0 if p1 > 0.5 else 1.0)) * rna * 0.025
        f = f0 * (1.0 + fm_amount * 4.0 * fm)
        p0 += f
        p1 += f * 1.47
        if reset:
            if p0 >= 1.0 + rn:
                p0 = 1.0 - p0
            if p1 >= 1.0 + rn:
                p1 = 1.0 - p1
        else:
            if p0 >= 1.0:
                p0 -= 1.0
            if p1 >= 1.0:
                p1 -= 1.0
        t0 = (p0 if p0 < 0.5 else 1.0 - p0) * 4.0 - 1.3
        t1 = (p1 if p1 < 0.5 else 1.0 - p1) * 4.0 - 1.3
        drum[i] = (-0.1 + 0.6 * 2.0 * t0 / (1.0 + abs(t0)) + 0.25 * 2.0 * t1 / (1.0 + abs(t1))) * da * drum_level
        s_amp[i] = sa + fm
        if i > hold0 + 4800 and da < 1e-5 and sa < 1e-5 and fm < 1e-5:
            n = i + 1
            break
    drum_a = _tpt_one_pole(np.asarray(drum[:n]), 3.0 * f0, "lp", "fast")
    snare = _svf(rng.random(n), min(35.0 * f0, 0.5), 0.5 + 2.0 * sn, "lp", "fast")
    snare = _tpt_one_pole(snare, min(10.0 * f0, 0.5), "hp", "fast")
    return (snare + 0.1) * np.asarray(s_amp[:n]) * snare_level + drum_a


# ------------------------------------------------------------------ hi-hat (Plaits HiHat, both variants)
def _square_noise(f0: float, n: int) -> np.ndarray:
    """Six square oscillators at inharmonic ratios, summed (the 808 metallic noise). The originals are naive squares,
    which at hat pitches (6-16 kHz) alias badly; here they are polyBLEP squares rendered at 2x and decimated with soxr
    (aliases about -43 dB instead of -7 dB)."""
    m = 2 * n
    acc = np.zeros(m)
    for r in (1.0, 1.304, 1.466, 1.787, 1.932, 2.536):
        acc += 0.5 + 0.5 * _square(min(f0 * r, 0.499) * 0.5, m)
    return _decimate2(0.33 * acc - 1.0, n)


def _decimate2(x: np.ndarray, n: int) -> np.ndarray:
    return resample(np.stack([x, x]), int(2 * _FS), int(_FS))[0, :n]


def _blep(t: np.ndarray, dt: float) -> np.ndarray:
    """polyBLEP residual for a unit step at phase 0 (t in [0, 1))."""
    out = np.zeros_like(t)
    a = t < dt
    x = t[a] / dt
    out[a] = x + x - x * x - 1.0
    b = t > 1.0 - dt
    x = (t[b] - 1.0) / dt
    out[b] = x * x + x + x + 1.0
    return out


def _saw(f: float, n: int) -> np.ndarray:
    t = (np.arange(1, n + 1) * f) % 1.0
    return 2.0 * t - 1.0 - _blep(t, f)


def _square(f: float, n: int) -> np.ndarray:
    t = (np.arange(1, n + 1) * f) % 1.0
    return np.where(t < 0.5, -1.0, 1.0) - _blep(t, f) + _blep((t + 0.5) % 1.0, f)


def _ring_noise(f0: float, n: int) -> np.ndarray:
    """Three square x saw ring-mod pairs, polyBLEP, rendered at 2x and decimated (the products fold otherwise)."""
    ratio = f0 / (0.01 + f0)
    m = 2 * n
    out = np.zeros(m)
    for fa, fb in ((200.0, 7530.0), (510.0, 8075.0), (730.0, 10500.0)):
        out += _square(fa / _FS * ratio * 0.5, m) * _saw(fb / _FS * ratio * 0.5, m)
    return _decimate2(out, n)


def _hat(f_hz, tone, decay, noisiness, accent, model, seed, max_s):
    n = int(max_s * _FS)
    rng = _rng(seed)
    f0 = f_hz / _FS
    ring = model == "ring"
    env_k = 1.0 - 0.003 * _st2r(-decay * 84.0)
    cut_k = 1.0 - 0.0025 * _st2r(-decay * 36.0)
    e0 = (1.5 + 0.5 * (1.0 - decay)) * (0.3 + 0.7 * accent)
    # render only as long as the envelope needs (to -80 dB of its start), not the whole max_s
    need = math.log(1e-4) / math.log(cut_k if ring else env_k)
    if ring and e0 > 0.5:
        need += math.log(0.5 / e0) / math.log(env_k)
    n = min(n, int(need) + 2048)
    x = _ring_noise(2.0 * f0, n) if ring else _square_noise(2.0 * f0, n)
    cutoff = min(150.0 / _FS * _st2r(tone * 72.0), 16000.0 / _FS)
    x = _svf(x, cutoff, 1.0 if ring else 3.0 + 3.0 * tone, "bp")
    nz = noisiness * noisiness
    noise_f = min(max(f0 * (16.0 + 16.0 * (1.0 - nz)), 0.0), 0.5)
    clock = np.floor(np.arange(1, n + 1) * noise_f + 1e-9).astype(np.int64)
    vals = np.concatenate([[0.0], rng.random(int(clock[-1]) + 1) - 0.5])
    x = x + nz * (vals[clock] - x)
    i = np.arange(1, n + 1, dtype=float)
    if ring:                                                      # two-stage envelope: decay, then a faster cut below 0.5
        n1 = 0 if e0 <= 0.5 else int(math.floor(math.log(0.5 / e0) / math.log(env_k))) + 1
        env = np.where(i <= n1, e0 * env_k ** i, e0 * env_k ** n1 * cut_k ** np.maximum(i - n1, 0))
        x = x * env
    else:                                                         # "swing" VCA
        env = e0 * env_k ** i
        s = x * np.where(x > 0.0, 4.0, 0.1)
        x = (s / (1.0 + np.abs(s)) + 0.1) * env
    keep = int(np.searchsorted(-env, -e0 * 1e-4)) + 64
    x = x[:min(n, keep)]
    return _svf(x, cutoff, 0.5, "hp")


# ------------------------------------------------------------------ sine FM drum (Peaks FmDrum)
def _peaks_env_samples(x: float) -> float:
    """Length in samples of a Peaks envelope for a 0..1 decay control (its env_increments table formula)."""
    g, inc_max, inc_min = 0.175, 2 ** 32 / (0.0005 * _FS), 2 ** 32 / (8.0 * _FS)
    rate = inc_max ** -g + x * (inc_min ** -g - inc_max ** -g)
    return 2 ** 32 / rate ** (-1.0 / g)


def _peaks_expo_env(n: int, length: float) -> np.ndarray:
    u = np.minimum(np.arange(1, n + 1) / length, 1.0)
    return np.maximum(1.0 - (1.0 - np.exp(-4.0 * u)) / (1.0 - math.exp(-4.0 * 255 / 256)), 0.0)


def _fm_drum(f_hz, fm_amount, decay, noise, seed, max_s):
    rng = _rng(seed)
    note = 69.0 + 12.0 * math.log2(max(f_hz, 1.0) / 440.0)
    knob = min(max((note - 24.0) / 72.0, 0.0), 1.0)
    aux_st = 16.0 if knob <= 0.25 else (max(0.0, 2048 - knob * 4096) / 64.0)
    fm_st = 96.0 * fm_amount
    am_len = _peaks_env_samples(0.25 + 0.5 * decay)
    fm_len = _peaks_env_samples(0.125 + 0.25 * decay)
    n = int(min(max_s * _FS, am_len + 1))
    am = _peaks_expo_env(n, am_len)
    pitch = note + _peaks_expo_env(n, fm_len) * fm_st + _peaks_expo_env(n, 960.0) * aux_st
    base = (440.0 / _FS * 2.0 ** ((pitch - 69.0) / 12.0)).tolist()
    nz = 0.625 * (2.0 * noise - 1.0) ** 2 if noise > 0.5 else 0.0
    od = (1.0 - 2.0 * noise) ** 2 if noise < 0.5 else 0.0
    rnd = (2.0 * rng.random(n) - 1.0).tolist()
    am_l = am.tolist()
    out = [0.0] * n
    phase, inc, prev = 0.0, 0.0, 0.0
    t5 = math.tanh(5.0)
    two_pi = 2.0 * math.pi
    for i in range(n):
        if (i & 3) == 0:                                           # pitch re-computed every 4 samples, like the original
            inc = min(base[i] * 2.0 ** (prev * 4.0 / 12.0), 0.49)
        phase += inc
        if phase >= 1.0:
            phase -= 1.0
        m = math.sin(two_pi * phase)
        if nz:
            m += (rnd[i] - m) * nz
        m *= am_l[i]
        if od:
            m += (math.tanh(5.0 * m) / t5 - m) * od
        prev = m
        out[i] = m
    return np.asarray(out)


# ------------------------------------------------------------------ public API
def kick(freq: float = 50.0, tone: float = 0.35, decay: float = 0.45, accent: float = 0.8, fm_amount: float = 0.5,
         attack_fm: float = 0.5, self_fm: float = 0.3, sr: int = SR, seed: int = 0, model: str = "analog",
         drive: float = 0.0, dirtiness: float = 0.3, fm_decay: float = 0.3, normalize: bool = True,
         max_s: float = 2.5) -> np.ndarray:
    """Bass drum. Returns (2, n) at sr; the steady tail sits at `freq` Hz (tune it to the track's root).

    model="analog"   : resonator kicked by a pulse (808-ish). decay = ring length (0 = tight click-thump, 1 = long
                       boom); tone = brightness / click (low-pass + pulse leak); attack_fm = pitch blip of the first
                       6 ms; self_fm = pitch that rises with loudness (punch, "hardtekk" knock); drive = overdrive
                       (0 = the module's gentle default). fm_amount/dirtiness/fm_decay are ignored.
    model="synthetic": distorted-sine oscillator with FM pitch sweep, click and noise transient (909-ish).
                       fm_amount = depth of the pitch sweep, fm_decay = its length, dirtiness = phase-noise grit,
                       tone = transient level + brightness, decay = body length; drive > 0 adds the same
                       overdrive as the analog model (hard, distorted kicks). attack_fm/self_fm are ignored.
    accent 0..1 = hit strength (changes the timbre; level is normalised to -1 dBFS unless normalize=False).
    seed only matters for the synthetic model (noise); all knobs are 0..1.
    """
    a = (_knob(tone), _knob(decay), _knob(accent))
    if model == "analog":
        key = ("ak", float(freq), *a, _knob(attack_fm), _knob(self_fm), _knob(drive), float(max_s))
        mono = _cached(key, lambda: _analog_kick(float(freq), *a, _knob(attack_fm), _knob(self_fm), _knob(drive), max_s))
    elif model == "synthetic":
        key = ("sk", float(freq), *a, _knob(dirtiness), _knob(fm_amount), _knob(fm_decay), _knob(drive), int(seed),
               float(max_s))
        mono = _cached(key, lambda: _synthetic_kick(float(freq), *a, _knob(dirtiness), _knob(fm_amount), _knob(fm_decay),
                                                    _knob(drive), int(seed), max_s))
    else:
        raise ValueError("kick model must be 'analog' or 'synthetic'")
    return _finish(mono, sr, normalize, 1.0)


def snare(freq: float = 200.0, tone: float = 0.5, decay: float = 0.4, snappy: float = 0.6, accent: float = 0.8,
          fm_amount: float = 0.2, sr: int = SR, seed: int = 0, model: str = "analog", normalize: bool = True,
          max_s: float = 1.5) -> np.ndarray:
    """Snare drum. Returns (2, n) at sr.

    model="analog"   : five shell resonators (modes 1, 2, 3.18, 4.16, 5.62 x freq) + band-passed noise (808/909-ish).
                       tone = which shell modes sound (low = round body, high = ringing metal); decay = shell and noise
                       length; snappy = noise (wires) vs shell balance.
    model="synthetic": two distorted-sine oscillators (ratio 1.47) with FM + filtered noise held 40-70 ms.
                       fm_amount = pitch sweep and grit (low freq + high fm gives a noisy, broken tone), decay, snappy.
                       tone is ignored.
    freq = shell fundamental in Hz (150-260 typical). seed picks the noise; knobs are 0..1.
    """
    if model == "analog":
        key = ("as", float(freq), _knob(tone), _knob(decay), _knob(snappy), _knob(accent), int(seed), float(max_s))
        mono = _cached(key, lambda: _analog_snare(float(freq), _knob(tone), _knob(decay), _knob(snappy), _knob(accent),
                                                  int(seed), max_s))
    elif model == "synthetic":
        key = ("ss", float(freq), _knob(fm_amount), _knob(decay), _knob(snappy), _knob(accent), int(seed), float(max_s))
        mono = _cached(key, lambda: _synthetic_snare(float(freq), _knob(fm_amount), _knob(decay), _knob(snappy),
                                                     _knob(accent), int(seed), max_s))
    else:
        raise ValueError("snare model must be 'analog' or 'synthetic'")
    return _finish(mono, sr, normalize, 1.0, dc_hz=20.0)


def hat(freq: float = 3000.0, tone: float = 0.5, decay: float = 0.2, noisiness: float = 0.3, accent: float = 0.8,
        sr: int = SR, seed: int = 0, model: str = "square", normalize: bool = True, max_s: float = 2.0) -> np.ndarray:
    """Hi-hat / cymbal. Returns (2, n) at sr.

    model="square": six detuned square waves (the 808 recipe) through a resonant band-pass, "swing" VCA.
    model="ring"  : three ring-modulated square x saw pairs, plain VCA, two-stage envelope (decays, then a fast choke
                    below half level) - more like a 909/sampled cymbal.
    freq = metallic base frequency (2-6 kHz); tone = band-pass / high-pass cutoff (150 Hz .. 16 kHz); decay: about
    0.1-0.25 closed, 0.5-0.7 open, 0.8+ ride/crash wash; noisiness blends sample-and-hold noise into the metal.
    """
    if model not in ("square", "ring"):
        raise ValueError("hat model must be 'square' or 'ring'")
    a = (float(freq), _knob(tone), _knob(decay), _knob(noisiness), _knob(accent))
    mono = _cached(("hh", *a, model, int(seed), float(max_s)), lambda: _hat(*a, model, int(seed), max_s))
    return _finish(mono, sr, normalize, 1.0, dc_hz=0.0)


def fm_drum(freq: float = 120.0, fm_amount: float = 0.4, decay: float = 0.4, noise: float = 0.5, sr: int = SR,
            seed: int = 0, normalize: bool = True, max_s: float = 3.0) -> np.ndarray:
    """Sine FM drum (Peaks): a sine whose pitch falls from freq + up to 96 semitones (fm_amount) back to freq, with an
    exponential amplitude envelope (decay 0 = ~20 ms blip, 1 = ~8 s) and a little self-feedback.
    noise: 0.5 = clean; below 0.5 adds tanh overdrive (0 = fully driven); above 0.5 blends white noise (1 = 62 %).
    Low freq + small fm = toms / 808 sub; high fm_amount + short decay = zaps and lasers; freq is in Hz (33-4200)."""
    a = (float(freq), _knob(fm_amount), _knob(decay), _knob(noise))
    mono = _cached(("fm", *a, int(seed), float(max_s)), lambda: _fm_drum(*a, int(seed), max_s))
    return _finish(mono, sr, normalize, 1.0)


PRESETS: dict[str, tuple[str, dict]] = {
    "808_boom": ("kick", dict(freq=45.0, model="analog", tone=0.25, decay=0.75, attack_fm=0.3, self_fm=0.15)),
    "hardtekk_kick": ("kick", dict(freq=52.0, model="synthetic", tone=0.75, decay=0.5, fm_amount=1.0, fm_decay=0.55,
                                   dirtiness=0.5, drive=1.0, accent=1.0)),
    "909_kick": ("kick", dict(freq=55.0, model="synthetic", tone=0.45, decay=0.45, fm_amount=0.7, fm_decay=0.3,
                              dirtiness=0.25)),
    "snare_analog": ("snare", dict(freq=190.0, model="analog", tone=0.55, decay=0.45, snappy=0.65)),
    "snare_synth_crack": ("snare", dict(freq=210.0, model="synthetic", fm_amount=0.35, decay=0.35, snappy=0.75)),
    "hat_closed": ("hat", dict(freq=3200.0, model="square", tone=0.6, decay=0.12, noisiness=0.25)),
    "hat_open": ("hat", dict(freq=3000.0, model="ring", tone=0.55, decay=0.62, noisiness=0.2)),
    "tom_low": ("fm_drum", dict(freq=95.0, fm_amount=0.18, decay=0.45, noise=0.45)),
    "zap": ("fm_drum", dict(freq=320.0, fm_amount=0.85, decay=0.18, noise=0.5)),
}


def preset(name: str, freq: float | None = None, sr: int = SR, seed: int = 0, **overrides) -> np.ndarray:
    """Render a named preset (see PRESETS; freq and any knob can be overridden). Returns (2, n) at sr."""
    if name not in PRESETS:
        raise ValueError(f"unknown preset {name!r}; choose one of {sorted(PRESETS)}")
    fn, kw = PRESETS[name]
    kw = {**kw, **overrides, "sr": sr, "seed": seed}
    if freq is not None:
        kw["freq"] = float(freq)
    return {"kick": kick, "snare": snare, "hat": hat, "fm_drum": fm_drum}[fn](**kw)
