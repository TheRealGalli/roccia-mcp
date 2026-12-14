"""Master: hp 25 Hz -> optional glue compressor -> optional console (Airwindows Console7Buss) -> loudness push with
soft clip + true-peak brickwall limiter at 4x oversampling, iterated until within 0.3 LU of the target
(the original did this with ffmpeg asoftclip/alimiter at 192 kHz; a pure pedalboard/numpy version is fine if it
meets the same acceptance numbers). Ceiling is TRUE peak (dBTP).

This implementation (numpy + soxr, no ffmpeg): gain -> tanh soft clip at 4x -> look-ahead limiter whose gain is
computed on 0.25 ms frames of the 4x-oversampled peaks (instant attack with a ~0.5 ms look-ahead ramp, 40 ms
release), aimed 0.3 dB under the ceiling; the loop stops within 0.1 LU of the target.
"""
from __future__ import annotations

import math

import numpy as np

from ..core.audio import SR
from ..measure.loudness import SILENCE, integrated_lufs, true_peak_db

OS = 4                 # oversampling factor
FRAME = 12             # limiter frame at 48 kHz (0.25 ms)
CHUNK = 1 << 16
RELEASE_S = 0.040
ATTACK_S = 0.0005
TOL_LU = 0.1


def _stream(sr_in: int, sr_out: int):
    import soxr
    return soxr.ResampleStream(sr_in, sr_out, 2, dtype="float32", quality="HQ")


def soft_clip_os(x: np.ndarray) -> np.ndarray:
    """tanh soft clip at 4x oversampling (like ffmpeg asoftclip=type=tanh at 192 kHz), streamed in chunks."""
    up, down = _stream(SR, OS * SR), _stream(OS * SR, SR)
    out = []
    n = x.shape[1]
    for i in range(0, n, CHUNK):
        last = i + CHUNK >= n
        y = up.resample_chunk(np.ascontiguousarray(x[:, i:i + CHUNK].T, dtype=np.float32), last=last)
        out.append(down.resample_chunk(np.tanh(y), last=last))
    y = np.concatenate(out, 0).T.astype(np.float64)
    if y.shape[1] < n:
        y = np.pad(y, ((0, 0), (0, n - y.shape[1])))
    return y[:, :n]


def frame_peaks(x: np.ndarray, frame: int = FRAME) -> np.ndarray:
    """Max |sample| of the 4x-oversampled signal (both channels) per frame of `frame` samples at 48 kHz."""
    n = x.shape[1]
    nfr = -(-n // frame)
    peaks = np.zeros(nfr)
    up = _stream(SR, OS * SR)
    carry = np.zeros(0, dtype=np.float32)
    k = 0
    fos = frame * OS
    for i in range(0, n, CHUNK):
        y = up.resample_chunk(np.ascontiguousarray(x[:, i:i + CHUNK].T, dtype=np.float32), last=i + CHUNK >= n)
        a = np.concatenate([carry, np.abs(y).max(1)]) if y.size else carry
        m = len(a) // fos * fos
        fr = a[:m].reshape(-1, fos).max(1)[: nfr - k]
        peaks[k:k + len(fr)] = fr
        k += len(fr)
        carry = a[m:]
    if len(carry) and k < nfr:
        peaks[k] = carry.max()
    sp = np.pad(np.abs(x).max(0), (0, nfr * frame - n)).reshape(nfr, frame).max(1)
    return np.maximum(peaks, sp)


def _decaying_max(v: np.ndarray, a: float) -> np.ndarray:
    """u[k] = max(v[k], a * u[k-1]) vectorised (log domain + cumulative max)."""
    c = math.log(a)
    j = np.arange(len(v))
    lv = np.log(np.maximum(v, 1e-12))
    return np.exp(np.maximum.accumulate(lv - j * c) + j * c) * (v.max() > 1e-12)


def limiter_gain(peaks: np.ndarray, lim: float, n: int, frame: int = FRAME) -> np.ndarray:
    """Per-sample gain so that peaks * gain <= lim (look-ahead attack, exponential release)."""
    dt = frame / SR
    need = 1 - np.minimum(1.0, lim / np.maximum(peaks, 1e-12))       # gain reduction needed (0 = none)
    red = _decaying_max(need, math.exp(-dt / RELEASE_S))            # release
    red = _decaying_max(red[::-1], math.exp(-dt / ATTACK_S))[::-1]  # look-ahead attack ramp
    g = 1 - red
    g = np.minimum(np.minimum(g, np.roll(g, 1)), np.roll(g, -1))    # interpolation stays under every frame's need
    centers = (np.arange(len(g)) + 0.5) * frame
    return np.interp(np.arange(n), centers, g)


def push(x: np.ndarray, gain_db: float, lim: float) -> np.ndarray:
    s = soft_clip_os(x * 10 ** (gain_db / 20))
    return s * limiter_gain(frame_peaks(s), lim, s.shape[1])


def _glue(x: np.ndarray, c: dict) -> np.ndarray:
    from pedalboard import Compressor
    comp = Compressor(threshold_db=c.get("threshold_db", -12), ratio=c.get("ratio", 2), attack_ms=c.get("attack_ms", 30),
                      release_ms=c.get("release_ms", 120))
    return comp(np.ascontiguousarray(x, dtype=np.float32), SR).astype(np.float64)


def _console(x: np.ndarray) -> np.ndarray:
    from ..core import plugins
    from .juce_state import airwindows
    p = plugins.load("Airwindows Consolidated", "console7buss")
    airwindows(p, "Console7Buss")
    p.master = 0.9
    from ..core.stdio import quiet_stdout
    with quiet_stdout():   # plugin process: never on the MCP channel
        return p(np.ascontiguousarray(x, dtype=np.float32), SR).astype(np.float64)


def master(x: np.ndarray, cfg: dict) -> tuple[np.ndarray, dict]:
    """cfg: arrangement["master"]. Returns (audio, {"lufs", "true_peak_db", "push_db", "iterations", "warnings"})."""
    from pedalboard import HighpassFilter
    cfg = cfg or {}
    warns: list[str] = []
    x = HighpassFilter(25)(np.ascontiguousarray(x, dtype=np.float32), SR).astype(np.float64)
    if cfg.get("glue"):
        x = _glue(x, cfg["glue"])
    if cfg.get("console", True):
        try:
            x = _console(x)
        except Exception as e:  # not installed or state refused: the master works without it
            warns.append(f"console skipped ({e})")
    target, ceiling = float(cfg.get("lufs", -9.0)), float(cfg.get("ceiling_db", -1.0))
    L0 = integrated_lufs(x)
    if L0 <= SILENCE:
        warns.append("the mix is silent: nothing to master")
        return x, {"lufs": SILENCE, "true_peak_db": SILENCE, "push_db": 0.0, "iterations": 0, "warnings": warns,
                   "target_lufs": target, "ceiling_db": ceiling}
    g = target - L0
    lim = 10 ** ((ceiling - 0.3) / 20)
    it = 0
    y, L2 = x, L0
    for it in range(1, 9):  # noqa: B007 (`it` is reported after the loop)
        y = push(x, g, lim)
        L2 = integrated_lufs(y)
        if abs(L2 - target) < TOL_LU or g > 30:
            break
        g += (target - L2) * 1.1
    P2 = true_peak_db(y)
    if P2 > ceiling:
        y = y * 10 ** ((ceiling - P2) / 20)
        L2, P2 = integrated_lufs(y), true_peak_db(y)
    if abs(L2 - target) > 0.3:
        warns.append(f"master reached {L2:.1f} LUFS instead of {target:.1f} (push {g:+.1f} dB): the mix is too dynamic "
                     "or too bass-heavy for this target; compress buses or lower the target")
    return y, {"lufs": round(L2, 2), "true_peak_db": round(P2, 2), "push_db": round(g, 2), "iterations": it,
               "warnings": warns, "target_lufs": target, "ceiling_db": ceiling, "pre_lufs": round(L0, 2)}
