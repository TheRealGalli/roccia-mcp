"""Small, time-anchored animation controls from a local mix, without loading the mix into RAM."""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core.control_clock import FPS, frame_count, pack_curve, select_signals
from ..core.errors import RocciaError

MIX_SIGNALS = ("energy", "lowEnergy", "midEnergy", "highEnergy", "attackFlux", "stereoWidth")
_BLOCK = 65_536
_FLOOR = 1e-6  # -120 dBFS. Never promote numerical noise to full animation.
_CUTS = (200, 2000)


def _windows(stream, samples, hops, hz, size):
    """Yield centred, overlapping spectral windows and the disjoint hops they describe.

    Keep the last real window at the end instead of FFT-ing a short, zero-padded
    fragment. This avoids an artificial onset at the end of a steady sound.
    """
    sr = stream.samplerate
    count = max(1, (_BLOCK - size) * hz // sr)
    block = np.empty((0, stream.channels))
    origin = 0
    for first in range(0, hops, count):
        last = min(first + count, hops)
        edges = (np.arange(first, last + 1, dtype=np.int64) * sr + hz - 1) // hz
        edges = np.minimum(samples, edges)
        starts = np.clip((edges[:-1] + edges[1:] - size) // 2, 0, samples - size)
        left = min(edges[0], starts[0])
        right = max(edges[-1], starts[-1] + size)
        need = int(right - origin - len(block))
        block = block[left - origin:]
        origin = left
        if need > 0:
            more = stream.read(need, dtype="float64", always_2d=True)
            if len(more) != need or not np.isfinite(more).all() or np.max(np.abs(more)) > 1e12:
                raise RocciaError("Truncated or invalid audio samples")
            block = np.concatenate((block, more))
        windows = np.lib.stride_tricks.sliding_window_view(block, size, axis=0)
        yield first, windows[starts - left], starts, block[edges[0] - left:edges[-1] - left], edges - edges[0]


def _flux(p, previous, energy, raw, edges, windows, starts, index, fps, sr, dest, window, samples):
    """Accumulate the strongest positive spectral change on its absolute frame."""
    # Pool the first two bins for the change detector only. At low frequencies,
    # phase can trade power between DC and the first bin without a new attack.
    if p.shape[1] > 1:
        p[:, 0] += p[:, 1]
        p[:, 1] = 0.
    mag = np.sqrt(p, out=p)  # Band sums are complete. Reuse this block.
    mag[energy < _FLOOR] = 0
    change = np.diff(mag, axis=0, prepend=previous[None])
    np.maximum(0., change, out=change)
    # A centred FFT can see a strong hit before its hop when a quiet bed
    # keeps the gate open. Assign that change to the actual transient if
    # the peak in the FFT window exceeds the local peak by more than 6 dB.
    hop_peak = np.maximum.reduceat(np.max(np.abs(raw), axis=1), edges[:-1])
    peaks = np.max(np.abs(windows), axis=1)
    pos = np.argmax(peaks, axis=1)
    peak_frame = (starts + pos) * fps // sr
    dominant = peaks[np.arange(len(pos)), pos] > 2 * hop_peak
    # A louder neighbour can also mask a real local click. For impulsive hops
    # (crest > 6x RMS), keep the measured flux here if this tick contains the
    # strongest peak after the FFT taper. Anchored end windows may be shared
    # by several hops, so their taper cannot disambiguate consecutive hits.
    candidates = np.flatnonzero(dominant & (hop_peak > 6 * energy) &
                                (starts > 0) & (starts + len(window) < samples))
    if candidates.size:
        weighted = np.argmax(peaks[candidates] * window, axis=1)
        local_frame = (starts[candidates] + weighted) * fps // sr
        dominant[candidates] = local_frame != index[candidates]
    target = np.where(dominant, np.minimum(peak_frame, len(dest) - 1), index)
    np.maximum.at(dest, target, np.linalg.norm(change, axis=1))
    return mag[-1].copy()


def _analyse(stream, samples, fps, frames, names, summary_only):
    # At slow video rates measure short attacks before reducing to the requested rate.
    per_frame = math.ceil(60 / fps)
    hz = fps * per_frame
    sr = stream.samplerate
    # A rounded WAV tail may leave the final written frame empty.
    hops = min(frames * per_frame, (samples - 1) * hz // sr + 1)
    size = min(samples, round(.05 * sr))
    window = np.hamming(size)
    window /= np.linalg.norm(window) * math.sqrt(size * stream.channels)
    bins = np.searchsorted(np.fft.rfftfreq(size, 1 / sr), _CUTS)

    # Keep total energy in each block for the common reference and gate, even
    # when only a band, width or flux was requested. A preview needs only maxima
    # except for flux, which may be reassigned across either side of a block.
    curves = {name: np.zeros(1 if summary_only and name != "attackFlux" else frames) for name in names}
    flux = curves.get("attackFlux")
    if flux is not None:
        previous = np.zeros(size // 2 + 1)
        muted = np.ones(frames, dtype=bool)
    width = "stereoWidth" in curves and stream.channels == 2
    levels = ("energy",) + tuple(name for name in MIX_SIGNALS[1:4] if name in curves)
    rows = len(levels) + (2 if width else 0)
    carry = np.zeros(rows)
    peak = sum_power = ref = 0.

    def collect(name, values, start, stop):
        if summary_only:
            curves[name][0] = max(curves[name][0], values.max())
        else:
            curves[name][start:stop] = values

    for first, windows, starts, raw, edges in _windows(stream, samples, hops, hz, size):
        index = (first + np.arange(len(windows))) // per_frame
        start = first // per_frame
        local = index - start
        sums = np.zeros((rows, local[-1] + 1))
        sums[:, 0] = carry
        power = np.add.reduceat(np.mean(raw * raw, axis=1), edges[:-1])
        energy = np.sqrt(power / np.diff(edges))
        peak = max(peak, float(np.max(np.abs(raw))))
        sum_power += float(power.sum())
        if width:
            side = (raw[:, 0] - raw[:, 1]) * .5
            np.add.at(sums[-2], local, np.add.reduceat(side * side, edges[:-1]))
            np.add.at(sums[-1], local, power)

        # Preserve the full mix's channel powers and band summation order. A
        # reversed channel must not erase a hit or change its brightness.
        p = np.square(np.abs(np.fft.rfft(windows * window, axis=2))).sum(axis=1)
        p[:, 1:(None if size % 2 else -1)] *= 2.
        bands = np.stack([part.sum(axis=1) for part in np.split(p, bins, axis=1)])
        weights = np.where(energy >= _FLOOR, np.diff(edges), 0)
        np.add.at(sums[0], local, weights * bands.sum(axis=0))
        for row, name in enumerate(levels[1:], 1):
            np.add.at(sums[row], local, weights * bands[MIX_SIGNALS.index(name) - 1])
        if flux is not None:
            previous = _flux(p, previous, energy, raw, edges, windows, starts, index, fps, sr, flux,
                             window, samples)
        del p

        # A read may split a frame at any hop. Keep the unrounded partial
        # sums, in the same order as np.add.at on the complete timeline.
        last = first + len(windows)
        if last < hops and last % per_frame:
            carry[:] = sums[:, -1]
            sums = sums[:, :-1]
        else:
            carry.fill(0)
        stop = start + sums.shape[1]
        if stop == start:
            continue
        limits = (np.arange(start, stop + 1, dtype=np.int64) * sr + fps - 1) // fps
        lengths = np.diff(np.minimum(samples, limits))
        amplitudes = sums[:len(levels)]
        amplitudes /= np.maximum(1, lengths)
        np.sqrt(amplitudes, out=amplitudes)
        silent = amplitudes[0] < _FLOOR
        sums[:, silent] = 0.
        ref = max(ref, float(amplitudes[0].max()))
        for name, values in zip(levels, amplitudes, strict=True):
            if name in curves:
                collect(name, values, start, stop)
        if width:
            np.divide(sums[-2], sums[-1], out=sums[-2], where=sums[-1] > 0)
            collect("stereoWidth", sums[-2], start, stop)
        if flux is not None:
            muted[start:stop] = silent

    if flux is not None:
        flux[muted] = 0.
    return curves, peak, math.sqrt(sum_power / samples), ref


def audio_controls(path: Path, *, seconds: float, fps: int = FPS, summary_only: bool = False,
                   signals=None, compact=False) -> dict:
    """Analyse [0, seconds) of a local mono/stereo WAV or FLAC.

    Each entry represents one left-closed video frame, with a final zero guard.
    Energy and the three bands are RMS amplitudes relative to the same peak
    frame. Width is side power / stereo power (mono 0, one side .5, inverted 1).
    Flux measures positive spectrum changes, not note identity or beat position.
    A selected subset keeps the same reference levels, timing and statistics.
    """
    if type(fps) is not int or not 1 <= fps <= 240:
        raise RocciaError("Audio controls require an integer frame rate from 1 to 240")
    if type(seconds) not in (float, int) or not 0 < seconds <= 36000:
        raise RocciaError("Audio controls require a finite positive duration up to 36000 seconds")
    names = select_signals(signals, MIX_SIGNALS)
    frames = frame_count(seconds, fps, len(names))
    if not isinstance(path, Path):
        raise RocciaError("Expected a local audio file")
    warnings = []
    try:
        if path.is_symlink() or not path.is_file():
            raise RocciaError("Expected a regular local audio file")
        with sf.SoundFile(path, mode="r") as stream:
            sr, channels = stream.samplerate, stream.channels
            if stream.format not in {"WAV", "WAVEX", "RF64", "FLAC"} or channels not in (1, 2):
                raise RocciaError("Use a mono or stereo WAV or FLAC")
            if not 8000 <= sr <= 384000:
                raise RocciaError("Unsupported sample rate for audio controls")
            target = round(seconds * sr)
            if target < 1 or stream.frames < 1 or target > stream.frames + 1:
                raise RocciaError("Audio does not cover the requested duration")
            samples = min(target, stream.frames)
            if stream.frames < target:
                warnings.append("One-sample rounding difference at the end of the mix.")
            curves, peak, rms, ref = _analyse(stream, samples, fps, frames, names, summary_only)
    except (OSError, ValueError, sf.SoundFileError):
        raise RocciaError("Could not read the local WAV or FLAC") from None
    if not ref:
        warnings.append("Silent or below the audio control floor. All controls are zero.")
    packed = {}
    for name in names:
        series = curves.pop(name)
        if ref and name in MIX_SIGNALS[:4]:
            series /= ref
        elif ref and name == "attackFlux":
            # Never promote a tiny change on a steady sound to a full-scale hit.
            series /= max(float(series.max()), .1 * ref)
        np.clip(series, 0., 1., out=series)
        packed[name] = pack_curve(series, fps, 6, summary_only=summary_only, compact=compact)
        if summary_only:
            packed[name]["count"] = frames + 1
    stats = {"sample_rate": sr, "channels": channels, "samples": samples,
             "seconds": seconds, "fps": fps, "frames": frames, "guard": 1,
             "peak": round(peak, 9), "rms": round(rms, 9), "peak_frame_rms": round(ref, 9),
             "band_edges_hz": list(_CUTS)}
    return {"signals": packed, "stats": stats, "warnings": warnings}
