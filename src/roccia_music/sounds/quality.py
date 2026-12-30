"""Bounded dry-source inspection. Flags suggest specific audition checks, never a quality score."""
from __future__ import annotations

import math
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core.audio import _file_stamp, ffmpeg
from ..core.errors import MissingSound, RocciaError
from ._measure import db

_BLOCK = 65536
_ACTIONS = {
    "empty": "Check the source file or export it again.",
    "nonfinite": "Replace the invalid audio before processing.",
    "silent": "Check the export and routing before raising gain.",
    "silent_windows": "Check another passage. Audio may exist between the sampled windows.",
    "check_mono": "Audition summed mono. Compare one channel centred at matched level if the part disappears.",
    "check_dc": "Check persistent offset before saturation. Compare a DC-filtered copy and listen for lost bass.",
    "check_full_scale_run": "Check for flat peaks by ear. Compare a cleaner take if distortion is unwanted.",
    "over_full_scale": "Lower the input trim before fixed-point conversion or nonlinear effects.",
    "check_level": "Check signal and noise together at matched playback level before boosting.",
    "check_start": "Check for a click from silence. Try a short fade-in only if it preserves the attack.",
    "check_end": "Check the cut against silence. Try a short release if needed. Preserve seamless loops.",
}


def _result(row, *flags):
    return {**row, "flags": list(flags), "actions": [_ACTIONS[k] for k in flags]}


def _plateau(x, previous):
    """Three consecutive samples on one rail of one channel, including across chunk boundaries."""
    data = np.concatenate((previous, x[:2])) if len(previous) else ()
    for part in (x, data):
        if len(part) >= 3:
            rail = (part >= .99996) & (part <= 1.)
            if np.any(rail[:-2] & rail[1:-1] & rail[2:]):
                return True
            rail = (part <= -.99996) & (part >= -1.)
            if np.any(rail[:-2] & rail[1:-1] & rail[2:]):
                return True
    return False


def _edges(envelope, hop, sr, frames):
    """Peak envelope in ~1 ms bins. Avoid interpreting gaps between events as attack or release."""
    peak = envelope.max()
    active = np.flatnonzero(envelope >= peak * .01)
    strong = np.flatnonzero(envelope >= peak * 10**(-6/20))
    first, last = active[0], active[-1]
    ms = 1000 * hop / sr
    row = dict(onset_ms=round(float(first * ms), 1),
               trailing_ms=round(max(0., float(frames * 1000 / sr - (last + 1) * ms)), 1))
    gaps = np.flatnonzero(np.diff(active) * ms > 10)
    if not len(gaps) or strong[0] <= active[gaps[0]]:
        row["attack_ms"] = round(float((strong[0] - first) * ms), 1)
    if not len(gaps) or strong[-1] >= active[gaps[-1] + 1]:
        row["tail_ms"] = round(float((last - strong[-1]) * ms), 1)
    return row


def _inspect(source, *, prefix=False):
    frames, sr, channels = source.frames, source.samplerate, source.channels
    if channels not in (1, 2) or not 1 <= sr <= 384000:
        raise RocciaError("Inspect mono or stereo audio up to 384 kHz", hint="Export a stereo reference first")
    full = frames <= 12 * sr and not prefix
    row = dict(coverage="full" if full else "windows", duration_s=round(frames / sr, 4),
               analyzed_s=0., sample_rate=sr, channels=channels)
    if not frames:
        return _result(row, "empty")
    windows = [(0, frames)] if full or prefix else [(0, 4*sr), (frames//2 - 2*sr, 4*sr), (frames - 4*sr, 4*sr)]
    if prefix:
        row["coverage"] = "prefix"
        del row["duration_s"]
    if not full:
        row["windows_s"] = [[round(a / sr, 4), round((a + n) / sr, 4)] for a, n in windows]
    hop = max(1, round(sr / 1000))
    chunk = _BLOCK // hop * hop
    envelope = []
    # Require sustained bias across time. A single asymmetric transient can skew the file mean.
    segments = np.linspace(0, frames, 9, dtype=int) if full and frames >= max(8, .2 * sr) else None
    sums = np.zeros((8, channels))
    energy = mono_energy = peak = 0.
    plateau = False
    count = 0
    for start, length in windows:
        if start:
            source.seek(start)
        previous = ()
        for offset in range(0, length, chunk):
            size = min(chunk, length - offset)
            x = source.read(size, dtype="float64", always_2d=True)
            if len(x) != size:
                raise RocciaError("Incomplete audio read", hint="Check the source file and retry")
            amplitude = np.abs(x)
            block_peak = float(amplitude.max())
            if not math.isfinite(block_peak) or block_peak > 1e100:
                row.update(coverage="incomplete", analyzed_s=round(count / sr, 4))
                row.pop("windows_s", None)
                return _result(row, "nonfinite")
            if not start and not offset:
                first = float(amplitude[0].max())
            last = float(amplitude[-1].max())
            energy += float(np.sum(x*x))
            if channels == 2:
                mono_energy += float(np.sum(((x[:, 0] + x[:, 1]) * .5)**2))
            peak = max(peak, block_peak)
            if not plateau and block_peak >= .99996:
                plateau = _plateau(x, previous)
            previous = x[-2:].copy()
            count += size
            if full:
                if segments is not None:
                    for i, (a, b) in enumerate(zip(segments[:-1], segments[1:], strict=True)):
                        lo, hi = max(0, a - offset), min(size, b - offset)
                        if lo < hi:
                            sums[i] += x[lo:hi].sum(axis=0)
                n = size // hop * hop
                envelope.append(amplitude[:n].reshape(-1, hop * channels).max(axis=1))
                if size > n:
                    envelope.append(np.array([amplitude[n:].max()]))
    row["analyzed_s"] = round(count / sr, 4)
    if peak < 1e-9:
        return _result(row, "silent" if full else "silent_windows")

    flags = []
    rms = math.sqrt(energy / (count * channels))
    row.update(peak_dbfs=round(db(peak), 2), rms_dbfs=round(db(rms), 2), crest_db=round(db(peak / rms), 2))
    if channels == 2:
        loss = round(10 * math.log10(max(1e-12, 2 * mono_energy / energy)), 2)
        row["mono_vs_stereo_db"] = loss
        if loss < -4:
            flags.append("check_mono")
    if plateau:
        flags.append("check_full_scale_run")
    if segments is not None:
        mean = sums.sum(axis=0) / frames
        aligned = (sums * np.sign(mean)) >= .005 * np.diff(segments)[:, None]
        biased = (np.abs(mean) >= .01) & (aligned.sum(axis=0) >= 6)
        if biased.any():
            row["channel_mean"] = mean.round(5).tolist()
            flags.append("check_dc")
    if peak > 1:
        flags.append("over_full_scale")
    elif peak < .001:
        flags.append("check_level")
    # A boundary jump matters for a one-shot played against silence. Loops may wrap intentionally.
    threshold = max(.03, .10 * peak)
    if first >= threshold:
        flags.append("check_start")
    if not prefix and last >= threshold:
        flags.append("check_end")
    if full:
        row.update(_edges(np.concatenate(envelope), hop, sr, frames))
    return _result(row, *flags)


def _ffmpeg_inspect(path):
    """Some Ogg files contain a non-audio stream before Vorbis. Decode only the first audio stream."""
    # Keep rate, channel count and over-range float peaks. Bound the scratch file as well as decode time.
    cmd = [ffmpeg(), "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file",
           "-format_whitelist", "ogg,wav,flac,mp3,mov,aac,asf,aiff,matroska,webm", "-i", str(path.resolve()),
           "-map", "0:a:0", "-vn", "-af", "asetpts=N/SR/TB,atrim=duration=12", "-t", "12",
           "-c:a", "pcm_f32le", "-fs", "40000000", "-f", "wav", "pipe:1"]
    with tempfile.TemporaryFile() as output:
        try:
            subprocess.run(cmd, check=True, stdout=output, stderr=subprocess.DEVNULL, timeout=10)
        except (OSError, subprocess.SubprocessError) as exc:
            raise RocciaError("Cannot decode the audio with libsndfile or FFmpeg", hint="Try a local WAV or FLAC copy") from exc
        output.seek(0)
        with sf.SoundFile(output, "r") as source:
            limit = source.samplerate * 12
            if source.frames > limit:
                raise RocciaError("Unexpected FFmpeg decode length")
            return {"decoder": "ffmpeg", **_inspect(source, prefix=source.frames == limit)}


def inspect_file(path: str | os.PathLike) -> dict:
    """Inspect a resolved audio path at its native rate. Never decode into the playback cache.

    Peak is sample peak. RMS and mono power ratio cover the same observed frames, including silence.
    Files over 12 s use four seconds at the start, middle and end. If libsndfile cannot open the file,
    FFmpeg reads up to the first 12 s and reports prefix coverage at the cap. Only a full scan reports approximate
    onset/trailing silence at −40 dB relative to peak and attack/tail between −40 and −6 dB.
    """
    path = Path(path).expanduser()
    if not path.is_file() or path.suffix.casefold() == ".sfz":
        raise MissingSound("Expected one local audio file", hint="For an instrument, render the intended note first")
    try:
        stamp = _file_stamp(path)
        try:
            source = sf.SoundFile(path, "r")
        except sf.LibsndfileError:
            result = _ffmpeg_inspect(path)
        else:
            with source:
                result = _inspect(source)
        if stamp != _file_stamp(path):
            raise RocciaError("Audio changed during inspection", hint="Retry after the write finishes")
        return result
    except (OSError, ValueError, RuntimeError) as exc:
        raise RocciaError("Could not read the audio with libsndfile", hint="Use a local WAV or FLAC copy") from exc
