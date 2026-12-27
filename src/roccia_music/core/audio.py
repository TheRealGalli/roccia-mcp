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
import tempfile
import threading
from collections import OrderedDict

import numpy as np

from .errors import NotInstalled

SR = 48000
CACHE_BYTES = 256 * 1024 * 1024          # decoded audio kept between calls: the server stays open for days on 8 GB
_cache: OrderedDict[tuple, np.ndarray] = OrderedDict()
_cache_lock = threading.Lock()


def _remember(key: tuple, x: np.ndarray) -> None:
    """Keep the most recently used files up to CACHE_BYTES. An older copy of the same file goes at once."""
    if x.nbytes > CACHE_BYTES:
        return
    with _cache_lock:
        for old in [k for k in _cache if k[0] == key[0] and k[2] == key[2]]:
            del _cache[old]
        _cache[key] = x
        used = sum(a.nbytes for a in _cache.values())
        while used > CACHE_BYTES:
            used -= _cache.popitem(last=False)[1].nbytes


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
    """File -> float64 (2, n) at `sr`. Cached by (path, mtime, sr), up to CACHE_BYTES in all."""
    path = os.path.abspath(os.path.expanduser(path))
    key = (path, os.path.getmtime(path), sr)
    if cache:
        with _cache_lock:
            if key in _cache:
                _cache.move_to_end(key)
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
        _remember(key, x)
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


def _decoded_peak(path: str) -> tuple[float, int]:
    """Meter the actual lossy delivery, with the master's 4x soxr filter and bounded memory."""
    import soxr

    # Decode to floats: integer decoding would hide overshoots above 0 dBFS.
    cmd = [ffmpeg(), "-nostdin", "-v", "error", "-xerror", "-i", path, "-map", "0:a:0",
           "-f", "f32le", "-ac", "2", "-ar", str(SR), "pipe:1"]
    stream = soxr.ResampleStream(SR, SR * 4, 2, dtype="float64", quality="HQ")
    peak, frames = 0.0, 0
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        while True:
            raw = proc.stdout.read((1 << 16) * 8)
            if len(raw) % 8:
                raise OSError("incomplete stereo frame from ffmpeg")
            block = np.frombuffer(raw, dtype="<f4").reshape(-1, 2).astype(np.float64)
            if not np.isfinite(block).all():
                raise OSError("non-finite audio after ffmpeg decoding")
            frames += len(block)
            up = stream.resample_chunk(block, last=not raw)
            peak = max(peak, np.abs(block).max(initial=0), np.abs(up).max(initial=0))
            if not raw:
                break
    if proc.returncode or not frames:
        raise OSError(f"ffmpeg could not verify the delivery (exit {proc.returncode})")
    return float(db(peak)) if peak else -99.0, frames


def encode_delivery(src_wav: str, dst: str, ceiling_db: float) -> dict:
    """Encode the lossless master directly. Publish only a complete, peak-checked MP3/M4A."""
    import soundfile as sf

    ext = os.path.splitext(dst)[1].lower()
    codec = {".mp3": "libmp3lame", ".m4a": "aac"}[ext]
    info = sf.info(src_wav)
    expected = round(info.frames * SR / info.samplerate)
    # A seekable output lets FFmpeg write the gapless encoder delay and padding.
    # Retry from the WAV, never by transcoding an already compressed file.
    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(dst)), prefix=".encode-") as work:
        candidate = os.path.join(work, "mix" + ext)
        gain = 0.0
        for attempt in range(1, 5):
            cmd = [ffmpeg(), "-nostdin", "-v", "error", "-xerror", "-y", "-i", src_wav, "-map", "0:a:0"]
            if gain:
                cmd += ["-af", f"volume={gain:.8f}dB"]
            result = subprocess.run([*cmd, "-ar", str(SR), "-ac", "2", "-c:a", codec, "-b:a", "320k", candidate],
                                    stderr=subprocess.PIPE)
            if result.returncode:
                raise OSError(f"ffmpeg {codec}: {result.stderr.decode(errors='replace')[-350:].strip()}")
            peak, frames = _decoded_peak(candidate)
            # AAC may retain a partial final packet. LAME writes exact sample counts.
            if abs(frames - expected) > (1024 if ext == ".m4a" else 1):
                raise OSError(f"{codec} duration mismatch ({frames} decoded frames, expected {expected})")
            if peak <= ceiling_db:
                os.replace(candidate, dst)
                return {"encoder": codec, "bitrate": "320k", "true_peak_db": round(peak, 3),
                        "gain_db": round(gain, 3), "attempts": attempt, "frames": frames}
            gain -= peak - ceiling_db + .1 * attempt
        raise OSError(f"{codec} still exceeds {ceiling_db:g} dBTP after four passes")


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
