"""Pitched samples: measure f0 of a one-shot, retune it to a note, or build a playable multisample from one sample."""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.dsp import pitch_resample
from ..core.errors import RocciaError
from ..core.notes import hz_to_midi
from . import _dsp


def _yin_frames(m: np.ndarray, fmin: float, fmax: float, threshold: float = 0.15):
    """YIN (de Cheveigne & Kawahara) on frames of a mono signal. -> (f0 Hz or nan per frame, frame rms)."""
    tmin = max(2, int(SR / fmax))
    tmax = int(SR / fmin) + 2
    W = max(1024, 1 << int(np.ceil(np.log2(2 * tmax))))
    W = min(W, 8192)
    L = W + tmax
    hop = W // 2
    out, rms = [], []
    if len(m) < L:
        m = np.concatenate([m, np.zeros(L - len(m))])
    N = 1 << (L + W).bit_length()
    for i in range(0, len(m) - L + 1, hop):
        s = m[i:i + L]
        a = s[:W]
        R = np.fft.irfft(np.conj(np.fft.rfft(a, N)) * np.fft.rfft(s, N), N)[:tmax + 1]
        c = np.concatenate([[0.0], np.cumsum(s * s)])
        E1 = c[W]
        taus = np.arange(tmax + 1)
        E2 = c[taus + W] - c[taus]
        d = np.maximum(E1 + E2 - 2 * R, 0)
        d[0] = 0
        cm = np.ones_like(d)
        cs = np.cumsum(d[1:])
        cm[1:] = d[1:] * np.arange(1, tmax + 1) / np.maximum(cs, 1e-20)
        rms.append(np.sqrt(E1 / W))
        cand = np.where(cm[tmin:tmax] < threshold)[0]
        if not len(cand):
            out.append(np.nan)
            continue
        k = tmin + int(cand[0])
        while k + 1 < tmax and cm[k + 1] < cm[k]:
            k += 1
        if 1 <= k < tmax:
            y0, y1, y2 = cm[k - 1], cm[k], cm[k + 1]
            den = y0 - 2 * y1 + y2
            kk = k + (0.5 * (y0 - y2) / den if abs(den) > 1e-12 else 0.0)
        else:
            kk = float(k)
        out.append(SR / kk)
    return np.array(out), np.array(rms)


def detect_pitch(x: np.ndarray, fmin: float = 30, fmax: float = 2000, from_s: float = 0.0, to_s: float | None = None) -> float | None:
    """Median f0 (MIDI float) of the steady part, None if unpitched. (Shared contract: sounds.analyze uses it too.)
    Frames quieter than 30 dB below the loudest frame are ignored; at least 30 % of the rest must be voiced."""
    x = _dsp.st2(x)
    m = x.mean(0)[int(from_s * SR): (int(to_s * SR) if to_s else None)]
    if len(m) < int(SR / fmin) * 2:
        return None
    f0, rms = _yin_frames(m, fmin, fmax)
    if not len(rms) or rms.max() <= 0:
        return None
    loud = rms > rms.max() * 10 ** (-30 / 20)
    voiced = loud & np.isfinite(f0)
    if voiced.sum() < max(1, 0.3 * loud.sum()):
        return None
    return float(np.median([hz_to_midi(f) for f in f0[voiced]]))


def tune_to(x: np.ndarray, target_midi: float, root_midi: float | None = None, keep_length: bool = False) -> np.ndarray:
    """Retune by resampling (keep_length=False) or by pitch shift (keep_length=True, pedalboard PitchShift)."""
    x = _dsp.st2(x)
    if root_midi is None:
        root_midi = detect_pitch(x)
        if root_midi is None:
            raise RocciaError("cannot retune: no stable pitch found in this sound",
                              hint="pass root_midi (the note it plays) or pick a pitched sound")
    st = float(target_midi) - float(root_midi)
    if abs(st) < 1e-4:
        return x
    if keep_length:
        from pedalboard import PitchShift
        return _dsp.pb(x, PitchShift(semitones=float(np.clip(st, -72, 72))))
    return pitch_resample(x, st)


def multisample(x: np.ndarray, root_midi: float | None = None, notes: list[float] | None = None) -> dict[float, np.ndarray]:
    """One sample -> {midi: retuned copy} every 3 semitones over +-1 octave (or the given notes), for a quick
    playable instrument from a single pitched one-shot."""
    x = _dsp.st2(x)
    if root_midi is None:
        root_midi = detect_pitch(x)
        if root_midi is None:
            raise RocciaError("no stable pitch in this sound", hint="pass root_midi")
    notes = notes or [round(root_midi) + k for k in range(-12, 13, 3)]
    return {float(n): tune_to(x, n, root_midi) for n in notes}
