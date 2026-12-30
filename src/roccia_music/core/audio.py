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

from .errors import NotInstalled, RocciaError
from .paths import configured_program

SR = 48000
CACHE_BYTES = 256 * 1024 * 1024          # decoded audio kept between calls: the server stays open for days on 8 GB
_cache: OrderedDict[tuple, np.ndarray] = OrderedDict()
_cache_lock = threading.Lock()


def _file_stamp(path: str) -> tuple:
    """Distinguish atomic replacements even when the editor preserves size and mtime."""
    st = os.stat(path)
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def _readonly(x: np.ndarray) -> np.ndarray:
    """Share the same PCM allocation without exposing a writable array to a processor."""
    return np.asarray(memoryview(x).toreadonly()) if x.flags.writeable else x


def _remember(key: tuple, x: np.ndarray) -> np.ndarray:
    """Keep immutable PCM in LRU order. Discard all stale rates, even after a huge replacement."""
    with _cache_lock:
        if key in _cache:  # concurrent decode of the same version
            _cache.move_to_end(key)
            return _cache[key]
        for old in [k for k in _cache if k[0] == key[0] and k[1] != key[1]]:
            del _cache[old]
        if 0 < x.nbytes <= CACHE_BYTES:
            _cache[key] = x
            used = sum(a.nbytes for a in _cache.values())
            while used > CACHE_BYTES or len(_cache) > 4096:
                used -= _cache.popitem(last=False)[1].nbytes
    return x


def ffmpeg_info() -> dict:
    """Use an explicit override first, then the system and finally the bundled copy."""
    if override := configured_program("ROCCIA_FFMPEG"):
        return {"path": override[0], "source": "environment"}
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
    y = soxr.resample(np.ascontiguousarray(x.T), sr_in, sr_out, quality="VHQ")
    return y.T.astype(np.float64, copy=False)


def _checked_decode(x: np.ndarray) -> np.ndarray:
    """Never allow a damaged PCM block to poison a shared sample or a subsequent mix."""
    for start in range(0, x.shape[1], 1 << 16):
        if not np.isfinite(x[:, start:start + (1 << 16)]).all():
            raise RocciaError("Decoded audio contains non-finite samples", hint="use a clean recording or export again")
    return x


def _decode(path: str, sr: int, *, prefix: int | None = None) -> np.ndarray:
    """Keep the decoder's stereo allocation. Discard extra channels before resampling."""
    import soundfile as sf
    try:
        if prefix is None:
            data, sr_in = sf.read(path, dtype="float64", always_2d=True)
        else:
            with sf.SoundFile(path) as source:
                sr_in = source.samplerate
                # Extra context for the VHQ filter. Discard it after conversion.
                length = prefix if sr_in == sr else (prefix * sr_in + sr - 1) // sr + sr_in // 4
                data = source.read(min(source.frames, length), dtype="float64", always_2d=True)
    except sf.LibsndfileError:
        # Keep ffmpeg's original stream selection and request the target rate directly.
        limit = [] if prefix is None else ["-t", str((prefix + 1) / sr)]
        result = subprocess.run([ffmpeg(), "-nostdin", "-v", "error", "-i", path, *limit, "-f", "f32le",
                                 "-ac", "2", "-ar", str(sr), "-"], capture_output=True, check=True)
        if len(result.stdout) % 8:
            raise OSError("incomplete stereo frame from ffmpeg") from None
        decoded = np.frombuffer(result.stdout, dtype="<f4").reshape(-1, 2)
        return _checked_decode(decoded[:prefix].T.astype(np.float64, order="C"))

    # Unlike arbitrary arrays, SoundFile data is unambiguously frames × channels,
    # including one-frame multichannel clips. Preserve the first two channels.
    if data.shape[1] > 2:
        data = data[:, :2].copy()
    x = _checked_decode(data.T)
    del data
    if sr_in != sr:
        x = _checked_decode(resample(x, sr_in, sr))
    if prefix is not None:
        x = x[:, :prefix]
    # Duplicate only the final mono data. Both channels must be independently editable.
    return np.repeat(x, 2, axis=0) if x.shape[0] == 1 else x


def load_prefix(path: str, frames: int, sr: int = SR) -> np.ndarray:
    """Uncached, stereo analysis excerpt. Never put a short read in the playback cache."""
    if type(frames) is not int or frames < 1:
        raise RocciaError("Specify a positive analysis window")
    stamp = _file_stamp(path)
    x = _decode(path, sr, prefix=frames)
    if stamp != _file_stamp(path):
        raise OSError("Audio changed during decoding. Retry after the write finishes.")
    return x


def load(path: str, sr: int = SR, cache: bool = True) -> np.ndarray:
    """File -> float64 (2, n) at `sr`. Cached reads share read-only PCM by file version and rate.
    Use cache=False for a private writable buffer, or .copy() to edit an already decoded sound.
    """
    path = os.path.abspath(os.path.expanduser(path))
    key = (path, _file_stamp(path), sr)
    if cache:
        with _cache_lock:
            if key in _cache:
                _cache.move_to_end(key)
                return _cache[key]
    x = _decode(path, sr)
    if _file_stamp(path) != key[1]:
        raise OSError("audio file changed during decoding, retry after the write finishes")
    return _remember(key, _readonly(x)) if cache else x


def save(x: np.ndarray, path: str, sr: int = SR, bits: int = 24, bitrate: str = "320k") -> str:
    """Write (2, n) audio. Format from extension: .wav/.flac (soundfile), .mp3/.m4a (ffmpeg). Clips to [-1, 1].
    Returns the absolute path."""
    return save_with_stats(x, path, sr, bits, bitrate)[0]


def save_with_stats(x: np.ndarray, path: str, sr: int = SR, bits: int = 24, bitrate: str = "320k"):
    """Return absolute path, clipped channel sample count and linear input peak. Do not edit x."""
    x = np.asarray(x)
    if x.ndim != 2 or x.shape[0] != 2 or x.dtype != np.float64:
        x = to_stereo(x)
    step = 1 << 16
    clipped, peak = 0, 0.
    # Check every block before opening a destination, including the final partial frame.
    for i in range(0, x.shape[1], step):
        samples = np.abs(x[:, i:i+step])
        if not np.isfinite(samples).all():
            raise RocciaError("Cannot save non-finite audio", hint="check gain and effect parameters")
        clipped += int(np.count_nonzero(samples > 1.))
        peak = max(peak, float(samples.max()))

    def pcm(dtype):
        # The encoder consumes each buffer synchronously before we reuse it.
        buf = np.empty((min(step, x.shape[1]), 2), dtype=dtype)
        for i in range(0, x.shape[1], step):
            part = x[:, i:i+step].T
            yield np.clip(part, -1., 1., out=buf[:len(part)])

    path = os.path.abspath(os.path.expanduser(path))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".wav", ".flac", ".aif", ".aiff", ".ogg"):
        import soundfile as sf
        sub = {16: "PCM_16", 24: "PCM_24", 32: "FLOAT"}[bits] if ext != ".ogg" else None
        with sf.SoundFile(path, "w", samplerate=sr, channels=2, subtype=sub) as out:
            for part in pcm(np.float64):
                out.write(part)
    elif ext in (".mp3", ".m4a", ".aac"):
        codec = ["-c:a", "libmp3lame"] if ext == ".mp3" else ["-c:a", "aac"]
        cmd = [ffmpeg(), "-nostdin", "-y", "-v", "error", "-f", "f32le", "-ar", str(sr),
               "-ac", "2", "-i", "-", *codec, "-b:a", bitrate, path]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
            for part in pcm("<f4"):
                proc.stdin.write(memoryview(part).cast("B"))
        if proc.returncode:
            raise subprocess.CalledProcessError(proc.returncode, cmd)
    else:
        raise ValueError(f"unsupported extension {ext}")
    return path, clipped, peak


def saved_blocks(path: str, blocksize: int):
    """Read back save() output at SR, matching load() decoder preference without caching."""
    import soundfile as sf
    try:
        audio = sf.SoundFile(path)
    except sf.LibsndfileError:
        for part in _ffmpeg_blocks(path, blocksize):
            yield part.T
        return
    with audio:
        if audio.samplerate != SR or audio.channels != 2:
            raise OSError("unexpected saved audio format")
        for part in audio.blocks(blocksize=blocksize, dtype="float64", always_2d=True):
            yield part.T


def _ffmpeg_blocks(path: str, blocksize: int):
    # Decode to floats: integer decoding would hide overshoots above 0 dBFS.
    cmd = [ffmpeg(), "-nostdin", "-v", "error", "-xerror", "-i", path, "-map", "0:a:0",
           "-f", "f32le", "-ac", "2", "-ar", str(SR), "pipe:1"]
    frames = 0
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        while True:
            raw = proc.stdout.read(blocksize * 8)
            if not raw:
                break
            if len(raw) % 8:
                raise OSError("incomplete stereo frame from ffmpeg")
            block = np.frombuffer(raw, dtype="<f4").reshape(-1, 2).astype(np.float64)
            if not np.isfinite(block).all():
                raise OSError("non-finite audio after ffmpeg decoding")
            frames += len(block)
            yield block
    if proc.returncode or not frames:
        raise OSError(f"ffmpeg could not verify the delivery (exit {proc.returncode})")


def _decoded_peak(path: str) -> tuple[float, int]:
    """Meter the actual lossy delivery, with the master's 4x soxr filter and bounded memory."""
    import soxr

    stream = soxr.ResampleStream(SR, SR * 4, 2, dtype="float64", quality="HQ")
    peak, frames = 0.0, 0
    for block in _ffmpeg_blocks(path, 1 << 16):
        frames += len(block)
        up = stream.resample_chunk(block)
        peak = max(peak, np.abs(block).max(initial=0), np.abs(up).max(initial=0))
    tail = stream.resample_chunk(np.empty((0, 2)), last=True)
    peak = max(peak, np.abs(tail).max(initial=0))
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
