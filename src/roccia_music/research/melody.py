"""One unaccompanied vocal or instrument to notes. The time origin is the start of the take,
including silence. No network, model download or stem separation is involved.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

from ..core.audio import load
from ..core.errors import RocciaError
from ..core.notes import parse_key
from ..sounds import _measure
from .analyze import FPS_SR, HOP, _mono16, tempo_array

_STEP = HOP / FPS_SR
_MIN_NOTE = 7  # frames of stable pitch, 70 ms
_MIN_HZ, _MAX_HZ = 65, 1100


def _track(y: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """YIN in centred frames, with a shorter energy gate to locate the rests."""
    n = (len(y) + HOP - 1) // HOP
    hz = np.zeros(n)
    confidence = np.zeros(n)
    if not n:
        return hz, confidence, np.zeros(0)
    # Centre the existing estimator's analysis window on each hop.
    half = int(FPS_SR / _MIN_HZ) + 2 + 32
    padded = np.pad(y, (half, half))
    level = np.std(np.pad(y, (0, n * HOP - len(y))).reshape(n, HOP), axis=1)
    floor = max(1e-5, float(np.percentile(level, 95)) * .008)
    for i, (_, f, ap) in enumerate(_measure.pitch_track(padded, FPS_SR, _MIN_HZ, _MAX_HZ, hop_s=_STEP)):
        if f and _MIN_HZ <= f <= _MAX_HZ and level[i] >= floor:
            hz[i], confidence[i] = f, min(1., 1 - ap)
    return hz, confidence, level


def pitch_curve(mono: np.ndarray, sr: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return aligned arrays (seconds, Hz, confidence 0..1) sampled every 10 ms. Zero Hz marks unvoiced audio."""
    mono = np.asarray(mono, dtype=np.float64)
    if mono.ndim != 1 or sr <= 0 or not np.isfinite(mono).all():
        raise ValueError("expected finite mono samples and a positive sample rate")
    hz, confidence, _ = _track(_mono16(mono, sr) if len(mono) else mono)
    return np.arange(len(hz)) * _STEP, hz, confidence


def _runs(hz: np.ndarray):
    """Emit (first frame, exclusive end, pitch in semitones). Bridge brief pitch dropouts,
    keep actual rests and require sustained movement before splitting a legato phrase.
    """
    voiced = np.flatnonzero(hz)
    for group in np.split(voiced, np.flatnonzero(np.diff(voiced) > 4) + 1):
        if len(group) < _MIN_NOTE:
            continue
        origin = int(group[0])
        pitch = 69 + 12 * np.log2(hz[group] / 440.)
        x = np.interp(np.arange(origin, group[-1] + 1), group, pitch)
        # Compare adjacent plateaus, avoiding a split at every crossing of a semitone boundary.
        windows = np.lib.stride_tricks.sliding_window_view(x, _MIN_NOTE)
        med = np.median(windows, axis=1)
        jumps = np.abs(med[_MIN_NOTE:] - med[:-_MIN_NOTE])
        start = 0
        for split in np.flatnonzero(jumps >= .75) + _MIN_NOTE:
            i = int(split)
            if i - start < _MIN_NOTE:
                continue
            # Vibrato can swing a semitone in 70 ms. Check that the shift persists
            # over a longer window, while allowing single short notes in a quick run.
            before = x[max(start, i - 14):i]
            after = x[i:i + 14]
            if abs(before.mean() - after.mean()) < .68 and jumps[i - _MIN_NOTE] < 1.6:
                continue
            # A median starts to change up to three frames before the actual boundary.
            a, b = med[i - _MIN_NOTE], med[i]
            last = min(len(x) - _MIN_NOTE, i + _MIN_NOTE // 2)
            while i < last and abs(x[i] - a) < abs(x[i] - b):
                i += 1
            yield origin + start, origin + i, float(np.median(x[start:i]))
            start = i
        yield origin + start, origin + len(x), float(np.median(x[start:]))


def _notes(hz: np.ndarray, level: np.ndarray, bpm: float, grid: int, scale: list[int]) -> list[list]:
    """Quantise absolute boundaries so a rest never shifts subsequent notes."""
    step = 4 / grid if grid else 1 / 480
    ticks_per_frame = _STEP * bpm / (60 * step)
    ref = max(float(level.max(initial=0)), 1e-6)
    allowed = [m for m in range(128) if m % 12 in scale]
    # At coarse grids, retain the most sustained note per cell. Never push the next note out of time.
    cells = {}
    for a, b, midi in _runs(hz):
        start = round(a * ticks_per_frame)
        end = max(start + 1, round(b * ticks_per_frame))
        note = min(allowed, key=lambda m: abs(m - midi))
        intensity = min(1., float(np.median(level[a:b])) / ref)
        velocity = round(.25 + .7 * intensity ** .5, 4)
        if start not in cells or cells[start][0] < b - a:
            cells[start] = b - a, note, end, velocity
    notes = []
    starts = list(cells)
    for i, start in enumerate(starts):
        _, note, end, velocity = cells[start]
        if i + 1 < len(starts):
            end = min(end, starts[i + 1])
        notes.append([round(start * step, 6), note, round((end - start) * step, 6), velocity])
    return notes


def _save_midi(notes: list[list], bpm: float, out_dir: str) -> str:
    import mido

    path = Path(out_dir).expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    mid = mido.MidiFile(type=0, ticks_per_beat=480)
    track = mid.add_track("Melody")
    track.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm)))
    cursor = 0
    for start, note, length, velocity in notes:
        tick = round(start * mid.ticks_per_beat)
        duration = round(length * mid.ticks_per_beat)
        track.append(mido.Message("note_on", time=tick - cursor, note=note, velocity=round(velocity * 127)))
        track.append(mido.Message("note_off", time=duration, note=note, velocity=0))
        cursor = tick + duration
    # Keep every extraction even when another caller is writing to this directory.
    i = 1
    while True:
        target = path / ("melody.mid" if i == 1 else f"melody-{i}.mid")
        try:
            with target.open("xb") as f:
                mid.save(file=f)
            return str(target)
        except FileExistsError:
            i += 1


def transcribe(path: str, *, bpm: float | None = None, key: str | None = None, grid: int = 16,
               out_dir: str | None = None) -> dict:
    """Transcribe a local take into [start beat, MIDI note, length in beats, velocity] rows.
    Without a requested key, keep chromatic notes. grid=0 preserves timing to the MIDI tick.
    """
    if grid not in (0, 4, 8, 16, 32, 64):
        raise RocciaError("grid must be 0 (free), 4, 8, 16, 32 or 64")
    if bpm is not None and not 20 <= bpm <= 400:
        raise RocciaError("bpm must be between 20 and 400")
    try:
        scale = parse_key(key)[2] if key else list(range(12))
    except ValueError as e:
        raise RocciaError(str(e), hint="Try A minor, G major or omit key for a chromatic melody.") from e
    y = load(path, sr=FPS_SR, cache=False).mean(axis=0)
    if not np.isfinite(y).all():
        raise RocciaError("non-finite sample values in the source audio")
    hz, _, level = _track(y)
    source = "provided"
    if bpm is None:
        # A sustained note has no tempo. Don't report a weak autocorrelation as a beat.
        estimate = tempo_array(y[:FPS_SR * 30], FPS_SR) if np.any(hz) else {}
        bpm = estimate["bpm"] if estimate.get("confidence", 0) >= .15 else None
        source = "estimated" if bpm else "fallback"
        bpm = bpm or 120.
    notes = _notes(hz, level, bpm, grid, scale)
    midi = _save_midi(notes, bpm, out_dir) if notes and out_dir else None
    result = {"notes": notes, "bpm": bpm, "tempo_source": source, "key": key, "grid": grid, "midi_path": midi,
              "duration_s": round(len(y) / FPS_SR, 4)}
    if not notes:
        result["hint"] = "No sustained melody detected. Try a single clear voice without accompaniment."
    return result
