"""One unaccompanied vocal or instrument to notes. The time origin is the start of the take,
including silence. No network, model download or stem separation is involved.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

from ..core.audio import load
from ..core.errors import RocciaError
from ..core.notes import parse_key
from .analyze import FPS_SR, HOP, _mono16, tempo_array

_STEP = HOP / FPS_SR
_MIN_NOTE = 7  # frames of stable pitch, 70 ms
_MIN_HZ, _MAX_HZ = 65, 2200  # low male hum up to whistling
_GAP = 4       # unvoiced frames inside one sung note
# (lowest Hz, highest Hz, samples compared, candidates kept). High notes move too fast for the long window.
_RANGES = ((_MIN_HZ, 330, 400, 4), (300, _MAX_HZ, 176, 3))


def _periods(y: np.ndarray, n: int, lo_hz: float, hi_hz: float, window: int, keep: int) -> tuple[np.ndarray, np.ndarray]:
    """Best periods of every centred frame: (pitch in semitones, aperiodicity), both (n, keep), infinite cost when absent.
    YIN's normalised difference, for all the frames of a block at once."""
    lags = int(FPS_SR / lo_hz) + 2
    size = window + lags
    padded = np.concatenate([np.zeros(size // 2), y, np.zeros(size + HOP)])
    pitch = np.zeros((n, keep))
    cost = np.full((n, keep), np.inf)
    first = max(2, int(FPS_SR / hi_hz))
    n_fft = 1 << int(np.ceil(np.log2(size + window)))
    for a in range(0, n, 1024):
        at = np.arange(a, min(n, a + 1024))
        x = padded[at[:, None] * HOP + np.arange(size)]
        x = x - x.mean(axis=1, keepdims=True)
        cross = np.fft.irfft(np.fft.rfft(x, n_fft) * np.conj(np.fft.rfft(x[:, :window], n_fft)), n_fft)[:, :lags + 1]
        power = np.cumsum(np.pad(x * x, ((0, 0), (1, 0))), axis=1)
        energy = power[:, window:window + lags + 1] - power[:, :lags + 1]
        diff = np.maximum(energy[:, :1] + energy - 2 * cross, 0)
        diff[:, 0] = 0
        d = diff * np.arange(lags + 1) / np.maximum(np.cumsum(diff, axis=1), 1e-20)
        d[energy[:, 0] < 1e-10] = 1
        mid = d[:, first:-1]
        valley = (mid <= d[:, first - 1:-2]) & (mid < d[:, first + 1:]) & (mid < .5)
        masked = np.where(valley, mid, np.inf)
        pick = np.argpartition(masked, keep, axis=1)[:, :keep]
        rows = np.arange(len(at))[:, None]
        lag = pick + first
        # Interpolate the plain difference: the normalised one leans towards short periods.
        left, here, right = (diff[rows, lag + k] for k in (-1, 0, 1))
        bend = np.maximum(left - 2 * here + right, 1e-12)
        lag = lag + np.clip(.5 * (left - right) / bend, -.5, .5)
        pitch[at] = 69 + 12 * np.log2(FPS_SR / lag / 440)
        cost[at] = masked[rows, pick]
    return pitch, cost


def _path(pitch: np.ndarray, cost: np.ndarray, quiet: np.ndarray) -> np.ndarray:
    """Candidate per frame (-1 = unvoiced) that is periodic and also moves like a voice. A lone frame an octave away
    is more expensive than a slightly worse period next to its neighbours."""
    n, k = pitch.shape
    # A subharmonic fits almost as well as the period itself. Charge the longer one.
    local = np.where(np.isfinite(cost), cost + .035 * (76 - pitch) / 12, 9.)
    local[quiet] = 9.
    local = np.column_stack([local, np.full(n, .32)])
    total = local[0].copy()
    back = np.zeros((n, k + 1), dtype=np.int8)
    move = np.full((k + 1, k + 1), .12)
    move[k, k] = 0
    columns = np.arange(k + 1)
    for i in range(1, n):
        move[:k, :k] = np.minimum(.03 * np.abs(pitch[i - 1][:, None] - pitch[i]), .5)
        step = total[:, None] + move
        best = step.argmin(axis=0)
        back[i] = best
        total = step[best, columns] + local[i]
    out = np.zeros(n, dtype=int)
    state = int(total.argmin())
    for i in range(n - 1, -1, -1):
        out[i] = state
        state = back[i, state]
    return np.where(out == k, -1, out)


def _track(y: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Pitch in centred frames, with a shorter energy gate to locate the rests."""
    n = (len(y) + HOP - 1) // HOP
    hz = np.zeros(n)
    confidence = np.zeros(n)
    if not n:
        return hz, confidence, np.zeros(0)
    level = np.std(np.pad(y, (0, n * HOP - len(y))).reshape(n, HOP), axis=1)
    floor = max(1e-5, float(np.percentile(level, 95)) * .008)
    pitch, cost = (np.hstack(part) for part in zip(*(_periods(y, n, *r) for r in _RANGES), strict=True))
    best = _path(pitch, cost, level < floor)
    on = np.flatnonzero(best >= 0)
    hz[on] = 440 * 2 ** ((pitch[on, best[on]] - 69) / 12)
    confidence[on] = np.clip(1 - cost[on, best[on]], 0, 1)
    return hz, confidence, level


def pitch_curve(mono: np.ndarray, sr: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return aligned arrays (seconds, Hz, confidence 0..1) sampled every 10 ms. Zero Hz marks unvoiced audio."""
    mono = np.asarray(mono, dtype=np.float64)
    if mono.ndim != 1 or sr <= 0 or not np.isfinite(mono).all():
        raise ValueError("expected finite mono samples and a positive sample rate")
    hz, confidence, _ = _track(_mono16(mono, sr) if len(mono) else mono)
    return np.arange(len(hz)) * _STEP, hz, confidence


def _tuning(pitch: np.ndarray, weight: np.ndarray) -> tuple[float, float]:
    """How far the singer sits from A = 440, in semitones, and how much the notes agree on it (0..1)."""
    if not len(pitch) or weight.sum() <= 0:
        return 0., 0.
    mean = np.sum(weight * np.exp(2j * np.pi * pitch)) / weight.sum()
    return float(np.angle(mean) / (2 * np.pi)), float(abs(mean))


def _steps(x: np.ndarray, offset: float) -> np.ndarray:
    """Semitone held in every frame. Changing note costs more than a vibrato or a slide can ever save."""
    grid = np.arange(np.floor(x.min()) - 1, np.ceil(x.max()) + 2) + offset
    local = np.minimum(np.abs(x[:, None] - grid), 1.6)
    total = local[0].copy()
    back = np.zeros((len(x), len(grid)), dtype=np.int16)
    stay = np.arange(len(grid))
    for i in range(1, len(x)):
        source = int(total.argmin())
        jump = total[source] + 6.
        moved = total > jump
        back[i] = np.where(moved, source, stay)
        total = np.where(moved, jump, total) + local[i]
    out = np.empty(len(x), dtype=int)
    state = int(total.argmin())
    for i in range(len(x) - 1, -1, -1):
        out[i] = state
        state = back[i, state]
    return out


def _attacks(level: np.ndarray, a: int, b: int) -> list[int]:
    """Frames where the same pitch is sung again: a dip in loudness with a full note on both sides."""
    db = 20 * np.log10(np.maximum(np.convolve(level, np.ones(3) / 3, mode="same")[a:b], 1e-7))
    cuts, start = [], 0
    for i in range(_MIN_NOTE - 2, len(db) - _MIN_NOTE + 2):
        if i - start < _MIN_NOTE - 2 or db[i] > db[max(0, i - 4):i + 5].min():
            continue
        before, after = db[start:i].max(), db[i:i + 15].max()
        if min(before, after) - db[i] >= 5.5 and after > db.max() - 15:
            cuts.append(a + i)
            start = i
    return cuts


def _settled(x: np.ndarray) -> float:
    """The pitch the note aims at, without the slide into it and the fall at the end."""
    body = x[min(len(x) // 4, 8):len(x) - min(len(x) // 6, 5)]
    return float(np.median(body if len(body) else x))


def _runs(hz: np.ndarray, level: np.ndarray | None = None):
    """Emit (first frame, exclusive end, pitch in semitones). Bridge brief pitch dropouts, keep actual rests, split a
    legato phrase where the pitch settles on another note and a repeated note where the voice attacks again.
    """
    voiced = np.flatnonzero(hz)
    groups = [g for g in np.split(voiced, np.flatnonzero(np.diff(voiced) > _GAP) + 1) if len(g) >= _MIN_NOTE]
    curves = []
    for group in groups:
        pitch = 69 + 12 * np.log2(hz[group] / 440.)
        curves.append((int(group[0]), np.interp(np.arange(group[0], group[-1] + 1), group, pitch)))
    if not curves:
        return
    # Averaged over a vibrato cycle, a held note stands still at the pitch the singer means.
    calm = [np.convolve(x, np.ones(19) / 19, mode="valid") for _, x in curves if len(x) > 20]
    still = np.concatenate([x[1:][np.abs(np.diff(x)) < .04] for x in calm]) if calm else np.zeros(0)
    offset, agree = _tuning(still, np.ones(len(still)))
    for origin, x in curves:
        held = _steps(x, offset if agree > .25 else 0.)
        edges = [0, *(np.flatnonzero(np.diff(held)) + 1).tolist(), len(x)]
        if level is not None:
            for a, b in list(zip(edges[:-1], edges[1:], strict=True)):
                edges += [i - origin for i in _attacks(level, origin + a, origin + b)]
            edges = sorted(set(edges))
        # A passing step too short to be a note belongs to the slide into the next one.
        kept = [0]
        for i in edges[1:-1]:
            if i - kept[-1] >= _MIN_NOTE - 1:
                kept.append(i)
        if len(kept) > 1 and len(x) - kept[-1] < _MIN_NOTE - 1:
            kept.pop()
        for a, b in zip(kept, [*kept[1:], len(x)], strict=True):
            yield origin + a, origin + b, _settled(x[a:b])


def _notes(hz: np.ndarray, level: np.ndarray, bpm: float, grid: int, scale: list[int]) -> list[list]:
    """Quantise absolute boundaries so a rest never shifts subsequent notes."""
    step = 4 / grid if grid else 1 / 480
    ticks_per_frame = _STEP * bpm / (60 * step)
    ref = max(float(level.max(initial=0)), 1e-6)
    allowed = [m for m in range(128) if m % 12 in scale]
    # At coarse grids, retain the most sustained note per cell. Never push the next note out of time.
    cells = {}
    for a, b, midi in _runs(hz, level):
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
