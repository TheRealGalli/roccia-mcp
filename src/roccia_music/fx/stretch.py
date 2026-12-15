"""Time-stretch and pitch-shift with length and pitch independent, plus Paulstretch for extreme ambient stretches.

Engines (quality="auto" picks the first available):
  * "signalsmith": Signalsmith Stretch through the `python-stretch` package (MIT; installed with the package);
  * "pedalboard": pedalboard.time_stretch (already a dependency);
  * "numpy": our own code, no optional package: WSOLA (waveform-similarity overlap-add, after Verhelst & Roelands
    1993, structured like the MIT-licensed audiotsm) for percussive material, a phase vocoder with identity phase
    locking (Laroche & Dolson 1999) for tonal material. "wsola" and "pv" force one of the two.
Paulstretch: our own numpy implementation of Paul Nasca's public-domain algorithm (windowed FFT frames, magnitudes
kept, phases randomised, overlap-added at a larger hop).

All functions take and return float (2, n) arrays (mono 1-D input is accepted and made stereo). Optional packages are
imported lazily, inside the functions.
"""
from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from . import _dsp

QUALITIES = ("auto", "signalsmith", "pedalboard", "numpy", "wsola", "pv")


# ------------------------------------------------------------------ backends

def _has_signalsmith() -> bool:
    try:
        import python_stretch.Signalsmith  # noqa: F401
        return True
    except Exception:
        return False


def _has_pedalboard() -> bool:
    try:
        from pedalboard import time_stretch  # noqa: F401
        return True
    except Exception:
        return False


def backends() -> dict:
    """Which engines are available here, and which one quality="auto" uses."""
    ss, pb = _has_signalsmith(), _has_pedalboard()
    ver = None
    if ss:
        try:
            import python_stretch
            ver = getattr(python_stretch, "__version__", None)
        except Exception:
            ver = None
    return {"signalsmith": ss, "signalsmith_version": ver, "pedalboard": pb, "numpy": True,
            "auto": "signalsmith" if ss else ("pedalboard" if pb else "numpy"),
            "qualities": list(QUALITIES)}


def _engine(quality: str) -> str:
    if quality not in QUALITIES:
        raise RocciaError(f"unknown quality {quality!r}", hint=f"use one of {list(QUALITIES)}")
    if quality == "auto":
        return backends()["auto"]
    if quality == "signalsmith" and not _has_signalsmith():
        raise RocciaError("python-stretch (Signalsmith Stretch) is not installed",
                          hint='reinstall the package (pip install -e .) or use quality="auto"')
    if quality == "pedalboard" and not _has_pedalboard():
        raise RocciaError("pedalboard is not installed", hint='use quality="numpy"')
    return quality


def _prep(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    return _dsp.st2(x)


def _fit(y: np.ndarray, n: int) -> np.ndarray:
    y = np.asarray(y, dtype=np.float64)
    if y.shape[1] >= n:
        return y[:, :n]
    return np.pad(y, ((0, 0), (0, n - y.shape[1])))


def _signalsmith(x: np.ndarray, ratio: float, semitones: float, sr: int) -> np.ndarray:
    import python_stretch.Signalsmith as S
    s = S.Stretch(1)                       # fixed seed: deterministic output
    s.preset(x.shape[0], float(sr))
    s.setTimeFactor(1.0 / ratio)
    if semitones:
        s.setTransposeSemitones(float(semitones))
    return np.asarray(s.process(np.ascontiguousarray(x, dtype=np.float32)), dtype=np.float64)


def _pedalboard(x: np.ndarray, ratio: float, semitones: float, sr: int, formants: bool, transients: bool) -> np.ndarray:
    from pedalboard import time_stretch
    y = time_stretch(np.ascontiguousarray(x, dtype=np.float32), float(sr), stretch_factor=1.0 / ratio,
                     pitch_shift_in_semitones=float(semitones), high_quality=True,
                     transient_mode="crisp" if transients else "smooth", preserve_formants=bool(formants))
    return np.asarray(y, dtype=np.float64)


# ------------------------------------------------------------------ numpy engines

def _is_percussive(x: np.ndarray, sr: int) -> bool:
    """Crude: at least one jump of > 9 dB in 10 ms per two seconds -> drums/percussive material."""
    m = np.abs(x).mean(0)
    h = max(1, int(0.01 * sr))
    nb = len(m) // h
    if nb < 4:
        return False
    e = 20 * np.log10(np.sqrt((m[:nb * h].reshape(nb, h) ** 2).mean(1)) + 1e-6)
    jumps = int(np.sum((np.diff(e) > 9) & (e[1:] > e.max() - 40)))
    return jumps >= max(1, nb * h / sr / 2)


def wsola(x: np.ndarray, ratio: float, sr: int = SR, frame_s: float = 0.02) -> np.ndarray:
    """WSOLA time-stretch (length x ratio, pitch unchanged). Each output frame is taken from near its nominal input
    position, shifted by up to half a hop so that it continues the previous frame's waveform (max cross-correlation
    on the mono sum). Keeps attacks sharp, which is what drum loops need."""
    x = _prep(x)
    n = x.shape[1]
    N = max(64, int(frame_s * sr) // 2 * 2)
    Hs = N // 2
    Ha = Hs / ratio
    tol = Hs // 2
    win = np.hanning(N + 1)[:N]
    pad = N + tol
    xp = np.pad(x, ((0, 0), (pad, pad + N + int(Ha) + 2)))
    mono = xp.mean(0)
    n_out = int(round(n * ratio))
    frames = int(np.ceil((n_out + N) / Hs)) + 1
    y = np.zeros((2, frames * Hs + N))
    wsum = np.zeros(frames * Hs + N)
    prev = None
    for k in range(frames):
        nominal = int(round(k * Ha)) + pad - Hs
        if prev is None:
            pos = nominal
        else:
            tmpl = mono[prev + Hs: prev + Hs + N]
            lo = max(0, nominal - tol)
            seg = mono[lo: nominal + tol + N]
            if len(seg) < N or not np.any(tmpl):
                pos = nominal
            else:
                c = np.correlate(seg, tmpl, mode="valid")
                pos = lo + int(np.argmax(c))
        if pos + N > xp.shape[1]:
            break
        o = k * Hs
        y[:, o:o + N] += xp[:, pos:pos + N] * win
        wsum[o:o + N] += win
        prev = pos
    y = y / np.maximum(wsum, 1e-3)
    return _fit(y[:, Hs:], n_out)


def _stft(m: np.ndarray, N: int, H: int) -> np.ndarray:
    win = np.hanning(N + 1)[:N]
    nf = 1 + max(0, (len(m) - N)) // H
    idx = np.arange(N)[None, :] + H * np.arange(nf)[:, None]
    return np.fft.rfft(m[idx] * win, axis=1)


def phase_vocoder(x: np.ndarray, ratio: float, sr: int = SR, frame_s: float = 0.085) -> np.ndarray:
    """Phase-vocoder time-stretch with identity phase locking (bins follow the phase of their spectral peak): no
    "phasiness" on tones and chords. Smears sharp attacks a little; use wsola for drums."""
    x = _prep(x)
    n = x.shape[1]
    N = 1 << int(round(np.log2(max(256, frame_s * sr))))
    Hs = N // 4
    Ha = Hs / ratio
    n_out = int(round(n * ratio))
    win = np.hanning(N + 1)[:N]
    pad = N
    nb = N // 2 + 1
    omega = 2 * np.pi * np.arange(nb) / N              # expected phase advance per sample, per bin
    # analysis frames are taken at fractional positions k*Ha (two frames, Hs apart in the INPUT, for the frequency)
    off = int(round(N / 2 + ratio * N / 4))             # output delay of the first frame's centre
    frames = int(np.ceil((n_out + off + N) / Hs)) + 1
    xp = np.pad(x, ((0, 0), (pad, pad + N + int(frames * Ha) + Hs + 2)))
    y = np.zeros((2, frames * Hs + N))
    wsum = np.zeros(frames * Hs + N)
    idx = np.arange(N)
    out_phase = None
    for k in range(frames):
        p = int(round(k * Ha))
        a = xp[:, p + idx] * win
        b = xp[:, p + Hs + idx] * win
        A_ = np.fft.rfft(a, axis=1)
        B_ = np.fft.rfft(b, axis=1)
        mag = np.abs(B_)
        ph_b = np.angle(B_)
        dphi = ph_b - np.angle(A_) - omega * Hs
        dphi = dphi - 2 * np.pi * np.round(dphi / (2 * np.pi))
        inst = omega + dphi / Hs                         # true frequency (rad/sample) of each bin
        if out_phase is None:
            out_phase = ph_b.copy()
        else:
            # identity phase locking: advance the peaks, keep each bin's phase offset to its region's peak
            msum = mag.sum(0)
            peaks = np.where((msum[1:-1] > msum[:-2]) & (msum[1:-1] >= msum[2:]))[0] + 1
            if len(peaks) == 0:
                out_phase = out_phase + inst * Hs
            else:
                bounds = np.concatenate([[0], (peaks[:-1] + peaks[1:]) // 2 + 1, [nb]])
                owner = np.repeat(peaks, np.diff(bounds))
                adv = out_phase[:, peaks] + inst[:, peaks] * Hs
                full = np.empty_like(out_phase)
                full[:, :] = adv[:, np.searchsorted(peaks, owner)]
                out_phase = full + (ph_b - ph_b[:, owner])
        o = k * Hs
        y[:, o:o + N] += np.fft.irfft(mag * np.exp(1j * out_phase), N, axis=1) * win
        wsum[o:o + N] += win ** 2
    y = y / np.maximum(wsum, 1e-3)
    return _fit(y[:, off:], n_out)


def _numpy_stretch(x: np.ndarray, ratio: float, sr: int, method: str, transients: bool) -> np.ndarray:
    if method == "numpy":
        method = "wsola" if (transients and _is_percussive(x, sr)) else "pv"
    return wsola(x, ratio, sr) if method == "wsola" else phase_vocoder(x, ratio, sr)


# ------------------------------------------------------------------ public API

def stretch(x: np.ndarray, ratio: float, sr: int = SR, quality: str = "auto", transients: bool = True) -> np.ndarray:
    """Change the length by `ratio` (= new_length / old_length; 2.0 = twice as long, half speed) without changing
    the pitch. Output length is exactly round(n * ratio). transients=True keeps attacks crisp (drums)."""
    x = _prep(x)
    ratio = float(ratio)
    if not 0.01 <= ratio <= 100:
        raise RocciaError(f"stretch ratio {ratio} out of range", hint="use 0.01..100 (paulstretch for more)")
    n_out = int(round(x.shape[1] * ratio))
    if abs(ratio - 1) < 1e-9:
        return x.copy()
    eng = _engine(quality)
    if eng == "signalsmith":
        y = _signalsmith(x, ratio, 0.0, sr)
    elif eng == "pedalboard":
        y = _pedalboard(x, ratio, 0.0, sr, False, transients)
    else:
        y = _numpy_stretch(x, ratio, sr, eng, transients)
    return _fit(y, n_out)


def _envelope(X: np.ndarray, lifter: int) -> np.ndarray:
    """Cepstral spectral envelope (log magnitude, liftered) of STFT frames (frames, bins)."""
    L = np.log(np.abs(X) + 1e-9)
    c = np.fft.irfft(L, axis=-1)
    c[..., lifter:-lifter] = 0
    return np.fft.rfft(c, axis=-1).real


def _restore_formants(orig: np.ndarray, shifted: np.ndarray, sr: int) -> np.ndarray:
    """Give `shifted` the spectral envelope of `orig` (same length): cepstral envelopes, frame by frame."""
    N, H = 2048, 512
    lifter = max(8, int(sr / 1000 * 1.2) // 2)       # envelope detail ~ 1.2 ms quefrency
    win = np.hanning(N + 1)[:N]
    n = orig.shape[1]
    out = np.zeros_like(shifted)
    for c in range(2):
        a = np.pad(orig[c], (N, N + H))
        b = np.pad(shifted[c], (N, N + H))
        A_ = _stft(a, N, H)
        B_ = _stft(b, N, H)
        g = np.exp(np.clip(_envelope(A_, lifter) - _envelope(B_, lifter), -3, 3))
        Y = np.fft.irfft(B_ * g, N, axis=1) * win
        y = np.zeros(len(b) + N)
        w = np.zeros(len(b) + N)
        for k in range(Y.shape[0]):
            y[k * H:k * H + N] += Y[k]
            w[k * H:k * H + N] += win ** 2
        out[c] = (y / np.maximum(w, 1e-3))[N:N + n]
    return out


def pitch_shift(x: np.ndarray, semitones: float, sr: int = SR, keep_formants: bool = False,
                quality: str = "auto") -> np.ndarray:
    """Transpose by `semitones` keeping the length (output length == input length). keep_formants=True keeps the
    spectral envelope (voices do not turn into chipmunks); with quality="auto" that prefers pedalboard."""
    x = _prep(x)
    st = float(semitones)
    n = x.shape[1]
    if abs(st) < 1e-6:
        return x.copy()
    if abs(st) > 48:
        raise RocciaError(f"pitch shift of {st} semitones is too far", hint="use -48..48")
    eng = _engine(quality)
    if quality == "auto" and keep_formants and _has_pedalboard():
        eng = "pedalboard"
    if eng == "pedalboard":
        return _fit(_pedalboard(x, 1.0, st, sr, keep_formants, True), n)
    # Signalsmith and numpy: stretch by r, then resample (played r times faster). Measured on sines this is exact
    # to ~0.1 cent, while Signalsmith's own transpose drifts by up to ~10 cents.
    from ..core.dsp import pitch_resample
    r = 2 ** (st / 12)
    if eng == "signalsmith":
        y = _signalsmith(x, r, 0.0, sr)
    else:
        y = _numpy_stretch(x, r, sr, eng, True)
    y = _fit(pitch_resample(y, st) if sr == SR else _resample(y, r), n)
    return _restore_formants(x, y, sr) if keep_formants else y


def _resample(x: np.ndarray, r: float) -> np.ndarray:
    import soxr
    return soxr.resample(np.ascontiguousarray(x.T), 1.0 * r, 1.0, quality="VHQ").T.astype(np.float64)


def stretch_to_bpm(x: np.ndarray, from_bpm: float, to_bpm: float, sr: int = SR, quality: str = "auto",
                   transients: bool = True) -> np.ndarray:
    """Fit a loop played at from_bpm to to_bpm (length x from/to), pitch unchanged."""
    if from_bpm <= 0 or to_bpm <= 0:
        raise RocciaError("bpm must be positive")
    return stretch(x, float(from_bpm) / float(to_bpm), sr, quality, transients)


def paulstretch(x: np.ndarray, factor: float, window_s: float = 0.25, sr: int = SR, seed: int = 1) -> np.ndarray:
    """Extreme stretch for ambient textures (factor 2..1000): output length = round(n * factor) samples.
    Paul Nasca's algorithm (public domain): frames of window_s, magnitudes kept, phases randomised, overlap-add."""
    x = _prep(x)
    factor = float(factor)
    if factor < 1.0:
        raise RocciaError("paulstretch only makes sounds longer", hint="factor >= 1 (use stretch to shorten)")
    n = x.shape[1]
    n_out = int(round(n * factor))
    W = max(128, int(window_s * sr) // 2 * 2)
    half = W // 2
    t = np.linspace(-1, 1, W)
    win = np.clip(1 - t * t, 0, None) ** 1.25            # the window of the original algorithm
    rng = np.random.default_rng(seed)
    xp = np.pad(x, ((0, 0), (half, W + half)))
    step_in = half / factor
    frames = int(np.ceil(n_out / half)) + 2
    y = np.zeros((2, frames * half + W))
    pos = 0.0
    for k in range(frames):
        i = int(pos)
        seg = xp[:, i:i + W]
        if seg.shape[1] < W:
            seg = np.pad(seg, ((0, 0), (0, W - seg.shape[1])))
        mag = np.abs(np.fft.rfft(seg * win, axis=1))
        ph = rng.uniform(0, 2 * np.pi, mag.shape)
        y[:, k * half:k * half + W] += np.fft.irfft(mag * np.exp(1j * ph), W, axis=1) * win
        pos += step_in
    y = y[:, half:]
    y = _fit(y, n_out)
    pk_in = np.abs(x).max()
    pk = np.abs(y).max()
    if pk > 0 and pk_in > 0:
        y *= pk_in / pk
    return _dsp.fade(y, min(0.01, n_out / sr / 4), min(0.05, n_out / sr / 4))
