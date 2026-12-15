"""Audio I/O and tiny helpers. All audio is float64 (2, n) at SR.

Reading: WAV/FLAC/OGG/AIFF (and MP3 with recent libsndfile) through soundfile; anything else (M4A/AAC, video)
through ffmpeg. Writing: WAV (24-bit default) / FLAC through soundfile; MP3 / M4A through ffmpeg.
ffmpeg is part of the package (the `imageio-ffmpeg` dependency ships the program for every OS); a system ffmpeg on
PATH is preferred when there is one.
"""
from __future__ import annotations

import os
import shutil
import subprocess

import numpy as np

from .errors import NotInstalled

SR = 48000
_cache: dict[tuple, np.ndarray] = {}


def ffmpeg_info() -> dict:
    """{"path": str | None, "source": "system" | "bundled" | None}. System first (PATH and the usual folders), then
    the program that comes with the package."""
    p = shutil.which("ffmpeg")
    if not p:
        p = next((c for c in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg") if os.path.exists(c)), None)
    if p:
        return {"path": p, "source": "system"}
    try:
        import imageio_ffmpeg
        b = imageio_ffmpeg.get_ffmpeg_exe()
        if b and os.path.exists(b):
            return {"path": b, "source": "bundled"}
    except Exception:
        pass
    return {"path": None, "source": None}


def ffmpeg() -> str:
    """Path of the ffmpeg program (system or the one bundled with the package) or raise NotInstalled."""
    p = ffmpeg_info()["path"]
    if not p:
        raise NotInstalled("ffmpeg not found", hint="it is part of the package: reinstall it in the server's environment "
                                                  "(pip install -e .), then run the `doctor` tool")
    return p


def to_stereo(x: np.ndarray) -> np.ndarray:
    """(n,) | (1, n) | (n, 2) | (2, n) -> float64 (2, n)."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        return np.stack([x, x])
    if x.shape[0] not in (1, 2) and x.shape[1] in (1, 2):
        x = x.T
    if x.shape[0] == 1:
        return np.vstack([x, x])
    return x[:2].copy()


def resample(x: np.ndarray, sr_in: int, sr_out: int = SR) -> np.ndarray:
    """High-quality resampling (soxr VHQ). x: (2, n)."""
    if sr_in == sr_out:
        return x
    import soxr
    return soxr.resample(np.ascontiguousarray(x.T), sr_in, sr_out, quality="VHQ").T.astype(np.float64)


def load(path: str, sr: int = SR, cache: bool = True) -> np.ndarray:
    """File -> float64 (2, n) at `sr`. Cached by (path, mtime, sr)."""
    path = os.path.abspath(os.path.expanduser(path))
    key = (path, os.path.getmtime(path), sr)
    if cache and key in _cache:
        return _cache[key]
    try:
        import soundfile as sf
        data, sr_in = sf.read(path, dtype="float64", always_2d=True)
        x = resample(to_stereo(data.T), sr_in, sr)
    except Exception:
        r = subprocess.run([ffmpeg(), "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(sr), "-"],
                           capture_output=True, check=True)
        x = np.frombuffer(r.stdout, np.float32).reshape(-1, 2).T.astype(np.float64).copy()
    if cache:
        _cache[key] = x
    return x


def save(x: np.ndarray, path: str, sr: int = SR, bits: int = 24, bitrate: str = "320k") -> str:
    """Write (2, n) audio. Format from extension: .wav/.flac (soundfile), .mp3/.m4a (ffmpeg). Clips to [-1, 1].
    Returns the absolute path."""
    path = os.path.abspath(os.path.expanduser(path))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    x = np.clip(to_stereo(x), -1.0, 1.0)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".wav", ".flac", ".aif", ".aiff", ".ogg"):
        import soundfile as sf
        sub = {16: "PCM_16", 24: "PCM_24", 32: "FLOAT"}[bits] if ext != ".ogg" else None
        sf.write(path, x.T, sr, subtype=sub)
    elif ext in (".mp3", ".m4a", ".aac"):
        codec = ["-c:a", "libmp3lame"] if ext == ".mp3" else ["-c:a", "aac"]
        subprocess.run([ffmpeg(), "-y", "-v", "error", "-f", "f32le", "-ar", str(sr), "-ac", "2", "-i", "-",
                        *codec, "-b:a", bitrate, path],
                       input=np.ascontiguousarray(x.T, dtype=np.float32).tobytes(), check=True)
    else:
        raise ValueError(f"unsupported extension {ext}")
    return path


def silence(seconds: float, sr: int = SR) -> np.ndarray:
    return np.zeros((2, int(round(seconds * sr))))


def db(x: float) -> float:
    return 20 * np.log10(max(abs(x), 1e-12))


def undb(d: float) -> float:
    return 10 ** (d / 20)


def rms_db(x: np.ndarray) -> float:
    return 10 * np.log10(float(np.mean(np.asarray(x) ** 2)) + 1e-12)


def peak_db(x: np.ndarray) -> float:
    return db(float(np.max(np.abs(x))) if np.size(x) else 0.0)
