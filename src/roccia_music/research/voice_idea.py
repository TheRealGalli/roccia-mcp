"""One microphone recording in which a person explains a beat: talk, sung or hummed lines, drums made with the mouth.
`listen` separates the three, writes down the words, the notes and the hits, and says what it is not sure about.
numpy on this computer. Whisper reads only the spoken parts and only when its model is already here.
"""
from __future__ import annotations

import math
import os
import re
import subprocess
from functools import cached_property

import numpy as np

from ..core.errors import NotInstalled, RocciaError
from ..core.notes import parse_key
from ..sounds._measure import KEY_NAMES, stft_mag
from . import melody as V
from . import speech
from .analyze import FPS_SR, MAJOR, MINOR

SCHEMA = "roccia.voice-idea/1"
MAX_SECONDS = 300
KINDS = ("speech", "melody", "beatbox")
DRUMS = ("kick", "snare", "hat", "open_hat")
_FPS = 100                      # frames per second of everything but the onsets
_BANDS = np.array([60, 120, 180, 250, 330, 420, 530, 650, 800, 980, 1200, 1450, 1750, 2100, 2500, 3000, 3600, 4300, 5100,
                   6100, 7200, 8001.])
_CENTRES = np.log2(np.sqrt(_BANDS[:-1] * _BANDS[1:]))


# ---------------------------------------------------------------- reading

def _decode(path: str) -> tuple[np.ndarray, int]:
    """(samples, channels) and rate. Never more than the limit in memory, whatever the file claims."""
    import soundfile as sf
    try:
        with sf.SoundFile(path) as f:
            if f.frames > (MAX_SECONDS + 1) * f.samplerate:
                raise _too_long(f.frames / f.samplerate)
            # A compressed multichannel source can expand to gigabytes. ffmpeg below
            # downsamples those files as it reads them, before returning stereo frames.
            if f.frames * f.channels <= (MAX_SECONDS + 1) * 2 * 48000:
                return f.read(dtype="float32", always_2d=True), f.samplerate
    except sf.LibsndfileError:
        pass
    from ..core.audio import ffmpeg
    run = subprocess.run([ffmpeg(), "-nostdin", "-v", "error", "-i", path, "-t", str(MAX_SECONDS + 2), "-f", "f32le", "-ac", "2",
                          "-ar", "48000", "-"], capture_output=True)
    x = np.frombuffer(run.stdout[:len(run.stdout) // 8 * 8], np.float32).reshape(-1, 2)
    if not len(x):
        raise RocciaError("this file has no readable audio", hint="Use WAV, M4A, MP3, FLAC, OGG or AIFF")
    if len(x) > (MAX_SECONDS + 1) * 48000:
        raise _too_long(None)
    return x, 48000


def _too_long(seconds: float | None) -> RocciaError:
    long = f" (this one is {seconds / 60:.1f})" if seconds else ""
    return RocciaError(f"a voice idea can last up to {MAX_SECONDS // 60} minutes{long}",
                       hint="Record the idea in shorter takes, one per part of the song")


def _read(path: str, *, rate: int = FPS_SR) -> tuple[np.ndarray, dict]:
    """Mono at the requested rate, and what the file itself is: rate, length, peak, clipping."""
    path = os.path.abspath(os.path.expanduser(path))
    if not os.path.isfile(path):
        raise RocciaError(f"recording not found: {os.path.basename(path)}")
    x, sr = _decode(path)
    if not len(x):
        raise RocciaError("the recording is empty")
    if not np.isfinite(x).all():
        raise RocciaError("non-finite sample values in the recording")
    mono = x.mean(axis=1)
    # Some interfaces deliver the second channel inverted: the sum would cancel the voice.
    if x.shape[1] > 1 and np.linalg.norm(mono) < .1 * np.linalg.norm(x[:, 0]):
        mono = x[:, 0]
    peak, clipped = _overloaded(mono)
    about = {"sample_rate": int(sr), "seconds": len(x) / sr, "peak": peak, "clipped": clipped}
    if sr != rate:
        import soxr
        mono = soxr.resample(mono, sr, rate)
    if len(mono) < rate // 20:
        raise RocciaError("the recording is empty")
    return np.asarray(mono, dtype=np.float64), about


# ---------------------------------------------------------------- frames

class _Take:
    """The measurements shared by every step, one row every 10 ms."""

    def __init__(self, y: np.ndarray):
        self.y = y
        self.n = n = (len(y) + V.HOP - 1) // V.HOP
        self.hz, self.sure, self.level = V._track(y)
        power = stft_mag(np.pad(y, (176, 512)), 512, V.HOP)[:n].astype(np.float64) ** 2
        f = np.fft.rfftfreq(512, 1 / FPS_SR)
        self.bands = np.stack([power[:, (f >= a) & (f < b)].sum(axis=1) for a, b in zip(_BANDS[:-1], _BANDS[1:], strict=True)], axis=1)
        self.bands += 1e-12
        self.db = 10 * np.log10(self.bands.sum(axis=1))
        smooth = np.convolve(np.pad(self.db, 2, mode="edge"), np.ones(5) / 5, mode="valid")
        self.loud = float(np.percentile(smooth, 97))
        self.floor = max(float(np.percentile(smooth, 8)), self.loud - 55)
        gate = max(self.floor + max(6, .3 * (self.loud - self.floor)), self.loud - 38)
        self.active = smooth > gate
        # One long note without a pause has no silence to compare with.
        self.active |= (self.hz > 0) & (self.sure > .8) & (smooth > self.loud - 22)
        self.pitch = np.where(self.hz > 0, 69 + 12 * np.log2(np.maximum(self.hz, 1) / 440), np.nan)
        self.runs = list(V._runs(self.hz, self.level))
        self.hits = _onsets(y)

    @cached_property
    def evidence(self) -> tuple[np.ndarray, np.ndarray]:
        return _evidence(self)


# ---------------------------------------------------------------- attacks

_ONSET_HOP = 80                 # 5 ms


def _onsets(y: np.ndarray) -> list[dict]:
    """Every attack with the sound that follows it. A noisy consonant and its vowel ("cha") are one hit; two sounds
    with a closure between them are two."""
    power = stft_mag(np.pad(y, (128, 256)), 256, _ONSET_HOP).astype(np.float64) ** 2
    f = np.fft.rfftfreq(256, 1 / FPS_SR)
    edges = [40, 200, 400, 800, 1500, 2500, 4000, 6000, 8001]
    b = np.stack([power[:, (f >= lo) & (f < hi)].sum(axis=1) for lo, hi in zip(edges[:-1], edges[1:], strict=True)], axis=1) + 1e-12
    total = 10 * np.log10(b.sum(axis=1))
    top = float(np.percentile(total, 98))
    quiet = np.percentile(b, 10, axis=0)
    logs = 10 * np.log10(np.maximum(b, np.maximum(quiet * 4, 10 ** ((top - 45) / 10))))
    flux = np.zeros(len(b))
    flux[2:] = np.maximum(0, logs[2:] - logs[:-2]).mean(axis=1)
    flux = np.convolve(flux, [.25, .5, .25], mode="same")
    peaks = [i for i in range(2, len(flux) - 2) if flux[i] > 1.2 and flux[i] == flux[max(0, i - 5):i + 6].max()]
    if not peaks:
        return []
    bar = max(1.2, .12 * float(np.percentile(flux[peaks], 90)))
    # Loudness over 25 ms: in a creaky low voice every single pulse would look like a new sound.
    even = 10 * np.log10(np.convolve(b.sum(axis=1), np.ones(5) / 5, mode="same"))
    kept: list[list[float]] = []    # [first frame, frame of the sound, frame of the beat]
    for i in peaks:
        if flux[i] < bar or total[i:i + 24].max() < top - 32:
            continue
        if kept:
            j = int(kept[-1][1])
            gap, here, before = i - j, even[i:i + 14].max(), even[j:max(j + 1, i - 4)].max()
            dip = min(here, before) - even[j + gap // 3:i + 1].min()
            now, was = _brightness(b, quiet, i), _brightness(b, quiet, j)
            if gap < 36 and here > before + 6 and dip < 10 and now < 9.3 and was < 9.3:
                kept[-1][1:] = i, i          # the murmur before the lips open in "bum": the hit is the opening
                continue
            if gap < 22 and was > 9.8 and now > 8.45 and dip < 14:
                kept[-1][2] = j + .4 * gap   # "cha": the beat falls between the consonant and the vowel
                continue
            if gap < 9 or dip < (8 if gap < 40 else 5):
                continue
        kept.append([i, i, i])
    # The flux peaks while the sound rises. The beat is where it starts.
    for hit in kept:
        i = int(hit[1])
        start = i
        while start > max(0, i - 4) and flux[start - 1] > .35 * flux[i]:
            start -= 1
        hit[0], hit[1], hit[2] = min(hit[0], start), start, hit[2] - (i - start)
    ends = [int(hit[0]) for hit in kept[1:]] + [len(total)]
    return [_sound(b, total, quiet, int(at), max(int(at) + 2, min(end, int(at) + 60))) | {"t": max(0., beat) * _ONSET_HOP / FPS_SR}
            for (_, at, beat), end in zip(kept, ends, strict=True)]


_OCTAVES = np.log2([90, 280, 565, 1100, 1940, 3160, 4900, 6900])


def _brightness(b: np.ndarray, quiet: np.ndarray, i: int) -> float:
    clean = np.maximum(b[i:i + 9].sum(axis=0) - quiet * 13, 1e-12)
    return float(clean @ _OCTAVES / clean.sum())


def _sound(b: np.ndarray, total: np.ndarray, quiet: np.ndarray, a: int, z: int) -> dict:
    """What one hit sounds like: brightness of its attack and body, share of lows and highs, length, loudness."""
    clean = np.maximum(b[a:z] - quiet * 1.5, 1e-12)
    level = total[a:z]
    peak = int(level[:16].argmax())
    # In a noisy room a short sound never falls far: measure half of the way down to the noise.
    fall = min(14, .6 * max(5, level[peak] - 10 * np.log10(quiet.sum())))
    after = np.flatnonzero(level[peak:] < level[peak] - fall)
    length = (peak + int(after[0]) if len(after) else z - a) * _ONSET_HOP / FPS_SR
    head, body = clean[:8].sum(axis=0), clean[:max(8, min(len(clean), 26))].sum(axis=0)
    share = body / body.sum()
    return {"bright": float(share @ _OCTAVES), "attack": float(head / head.sum() @ _OCTAVES), "low": float(share[:2].sum()),
            "high": float(share[5:].sum()), "length": round(length, 3), "db": float(level[:16].max()), "shape": 10 * np.log10(share + 1e-3)}


# ---------------------------------------------------------------- tempo and grid

_BPM = 60 * 2 ** np.arange(0, math.log2(200 / 60), .0043)
# Where in a beat people place a sound, and how often.
_PLACES = ((0., .42), (.5, .28), (.25, .15), (.75, .15))


def _fit(times: np.ndarray, weight: np.ndarray, bpm: np.ndarray, spread: float) -> tuple[np.ndarray, np.ndarray]:
    """How much better than chance each tempo explains these attacks, and the time of a beat for each of them.
    The density is per second, so a faster grid does not win just because it has more lines."""
    beat = 60 / bpm[:, None, None]
    phase = np.arange(48) / 48
    turn = ((times - times[0]) / beat - phase[:, None]) % 1           # tempo, phase, attack
    density = np.zeros_like(turn)
    for place, share in _PLACES:
        away = (turn - place + .5) % 1 - .5
        density += share * np.exp(-.5 * (away * beat / spread) ** 2)
    density *= beat / (spread * math.sqrt(2 * math.pi))
    gain = (np.log(.12 + .88 * density) * weight).sum(axis=2)
    best = gain.argmax(axis=1)
    return gain[np.arange(len(bpm)), best], times[0] + phase[best] * beat[:, 0, 0]


def _tempo_curve(times: np.ndarray, weight: np.ndarray, spread: float) -> np.ndarray:
    """Evidence for every tempo. Short windows, because nobody holds a tempo without a click."""
    curve = np.zeros(len(_BPM))
    a = 0
    while a < len(times):
        z = a + 1
        while z < len(times) and z - a < 26 and times[z] - times[a] < 9:
            z += 1
        if z - a >= 3:
            curve += _fit(times[a:z], weight[a:z], _BPM, spread)[0]
        a = z
    return curve


def _tempo_prior(bpm: np.ndarray) -> np.ndarray:
    return -.5 * (np.log2(bpm / 105) / .42) ** 2


def _follow(times: np.ndarray, weight: np.ndarray, bpm: float, spread: float, free: float = .045) -> tuple[np.ndarray, np.ndarray, float]:
    """16th-note index of every attack, its distance from the grid in seconds and the tempo really held.
    The grid follows the person: it leans on each attack and re-reads the next one from there."""
    near = bpm * np.linspace(1 - free, 1 + free, 31 if free else 1)
    first = [i for i in range(len(times)) if times[i] - times[0] < 6.5][:18]
    gain, start = _fit(times[first], weight[first], near, spread)
    pick = int((gain - .5 * ((near / bpm - 1) / .025) ** 2).argmax())
    step, line = 15 / near[pick], float(start[pick])
    index = np.zeros(len(times), dtype=int)
    off = np.zeros(len(times))
    count = 0
    for i, t in enumerate(times):
        move = round((t - line) / step)
        count += move
        line += move * step
        index[i], off[i] = count, t - line
        if free:
            trust = .3 if count % 2 == 0 else .12
            step += .06 * trust * off[i] / max(1, min(move, 8))
            line += trust * off[i]
    if free and index[-1] - index[0] >= 8:
        slope = np.polyfit(index, times, 1, w=np.sqrt(weight))[0]
        if abs(slope / step - 1) < .08:
            step = float(slope)
    return index, off, 15 / step


# ---------------------------------------------------------------- mouth drums

# (kick steps, snare steps, slowest, fastest). Only to choose between a tempo and its double and to find beat 1.
_GROOVES = (((0, 7, 10), (4, 12), 68, 118), ((0, 2, 8, 10), (4, 12), 68, 125), ((0, 8), (4, 12), 75, 135), ((0, 10), (4, 12), 118, 182),
            ((0, 7, 10), (8,), 124, 168), ((0, 6, 10), (8,), 124, 168), ((0, 4, 8, 12), (3, 6, 11, 14), 84, 114),
            ((0, 4, 8, 12), (), 108, 162), ((0, 4, 8, 12), (4, 12), 108, 162), ((0, 6, 8), (4, 12), 92, 135))


def _groove_table() -> np.ndarray:
    table = np.zeros((len(_GROOVES), 32))
    for row, (kick, snare, *_) in zip(table, _GROOVES, strict=True):
        row[list(kick)] = 1.
        row[0] = 1.3
        row[[16 + s for s in snare]] = 1.2
        row /= np.linalg.norm(row)
    return table


_TABLE = _groove_table()


def _families(sounds: list[dict]) -> np.ndarray:
    """Group the hits of this person by how they sound. How many groups there are comes from the recording."""
    x = np.array([[s["bright"] / .75, s["attack"] / 2.2, math.log2(max(s["length"], .03) / .1) * .55, s["db"] / 11] for s in sounds])
    order = np.argsort(x[:, 0])
    k = min(6, len(x))
    centre = x[order[np.linspace(0, len(x) - 1, k).round().astype(int)]].copy()
    label = np.zeros(len(x), dtype=int)
    for _ in range(25):
        label = ((x[:, None] - centre) ** 2).sum(axis=2).argmin(axis=1)
        for j in range(k):
            if np.any(label == j):
                centre[j] = np.median(x[label == j], axis=0)
    groups = [list(np.flatnonzero(label == j)) for j in range(k) if np.any(label == j)]
    while len(groups) > 1:
        middle = np.array([np.median(x[g], axis=0) for g in groups])
        far = np.sqrt(((middle[:, None] - middle) ** 2).sum(axis=2)) + 99 * np.eye(len(groups))
        a, b = sorted(np.unravel_index(int(far.argmin()), far.shape))
        if far[a, b] > 1.15 and len(groups) <= 4:
            break
        groups[a] += groups.pop(b)
    out = np.zeros(len(x), dtype=int)
    for j, g in enumerate(groups):
        out[g] = j
    return out


def _likeness(sounds: list[dict], family: np.ndarray) -> np.ndarray:
    """Log-score of every family as each drum, judged against the other sounds of the same mouth."""
    mid = np.array([[np.median([s[k] for s, f in zip(sounds, family, strict=True) if f == j]) for k in ("bright", "db", "length")]
                    for j in range(family.max() + 1)])
    low, high = min(mid[:, 0].min(), 8.8), max(mid[:, 0].max(), 11.8)
    z, level, length = (mid[:, 0] - low) / (high - low), mid[:, 1] - mid[:, 1].max(), mid[:, 2]
    sharp = -.5 * ((z - 1) / .2) ** 2 - .5 * (np.maximum(0, level + 11) / 4) ** 2
    return np.stack([-.5 * (z / .2) ** 2,
                     -.5 * ((z - .58) / .24) ** 2 - .5 * (np.maximum(0, -level - 12) / 6) ** 2,
                     sharp - .5 * (np.maximum(0, length - .1) / .05) ** 2,
                     sharp - .5 * (np.maximum(0, .15 - length) / .03) ** 2], axis=1)


def _groove(steps: np.ndarray, kick: np.ndarray, snare: np.ndarray, bpm: float) -> tuple[float, int]:
    """Best agreement with a common groove at this tempo, and the step of the recording that is beat 1."""
    fold = np.zeros((16, 32))
    for s, k, w in zip(steps % 16, kick, snare, strict=True):
        at = (s - np.arange(16)) % 16
        fold[np.arange(16), at] += k
        fold[np.arange(16), 16 + at] += w
    size = np.linalg.norm(fold, axis=1, keepdims=True)
    like = fold / np.maximum(size, 1e-9) @ _TABLE.T
    for j, (*_, slow, fast) in enumerate(_GROOVES):
        like[:, j] -= .9 * max(0, math.log2(slow / bpm), math.log2(bpm / fast))
    # A slow tempo full of sounds between the 8ths is written, and felt, at the double: 140 and not 70.
    if bpm < 84:
        like -= .9 * max(0., float(np.mean((steps - steps[0]) % 2)) - .2)
    # Whoever shows a groove starts from the one, most of the times with a kick.
    like[steps[0] % 16] += .16 + .08 * float(kick[0] > 0)
    shift, _ = np.unravel_index(int(like.argmax()), like.shape)
    return float(like.max()), int(shift)


def _name_drums(sounds: list[dict], family: np.ndarray, grids: list[tuple[float, np.ndarray, float]], only: str | None) -> dict:
    """Which drum each family is, which reading of the tempo fits and where beat 1 falls, decided together: a bright
    sound on two and four is a snare, the same sound between the beats is a hat."""
    from itertools import product
    likeness = _likeness(sounds, family)
    count = np.bincount(family)
    share = np.sqrt(count) / np.sqrt(count).sum()
    loud = np.clip(1 + (np.array([s["db"] for s in sounds]) - max(s["db"] for s in sounds)) / 30, .3, 1)
    best = None
    choices = [(DRUMS.index(only),) * len(count)] if only else product(range(4), repeat=len(count))
    found = []
    for names in choices:
        sound = float(sum(share[j] * likeness[j, n] for j, n in enumerate(names)))
        if sound < -4 and not only:
            continue
        same = .25 * (len(names) - len(set(names)))
        drum = np.array(names)[family]
        for bpm, steps, fit in grids:
            groove, shift = _groove(steps, loud * (drum == 0), loud * (drum == 1), bpm)
            found.append((sound + 1.6 * groove - same + fit, names, bpm, shift))
    best = max(found)
    # How sure is each name: the best total with that family called something else.
    sure = []
    for j in range(len(count)):
        other = max((f[0] for f in found if f[1][j] != best[1][j]), default=best[0] - 3)
        sure.append(float(np.clip(.5 + .45 * (best[0] - other), .3, .97)))
    return {"names": [DRUMS[n] for n in best[1]], "sure": sure, "bpm": best[2], "shift": best[3], "score": best[0]}


# ---------------------------------------------------------------- talk, melody or mouth drums

_HOP = 10                       # one decision every 100 ms
_EVIDENCE = ("voiced", "held", "slope", "full", "noise", "repeats")


def _evidence(take: _Take) -> tuple[np.ndarray, np.ndarray]:
    """What the 1.2 s around each decision look like, one column per name in _EVIDENCE, and where there is sound."""
    n, on, db = take.n, take.active, take.db
    voiced = np.isfinite(take.pitch)
    held = np.zeros(n)
    for a, b, midi in take.runs:
        if b - a >= 14 and np.nanmean(np.abs(take.pitch[a:b] - midi)) < .4:
            held[a:b] = 1
    slope = np.full(n, np.nan)
    if n > 6:
        slope[3:-3] = np.abs(take.pitch[6:] - take.pitch[:-6]) / .06
    when = np.array([h["t"] * _FPS for h in take.hits])
    looks = np.array([h["shape"] for h in take.hits]).reshape(-1, len(_OCTAVES))
    rows = np.zeros((len(range(0, n, _HOP)), len(_EVIDENCE)))
    sound = np.zeros(len(rows), dtype=bool)
    for i, centre in enumerate(range(0, n, _HOP)):
        a, b = max(0, centre - 60), min(n, centre + 60)
        m = on[a:b]
        if m.sum() < 12:
            continue
        sound[i] = True
        v = voiced[a:b] & m
        power = 10 ** (db[a:b] / 10)
        power = np.minimum(power, np.percentile(power[m], 90))
        moves = slope[a:b][m]
        moves = moves[np.isfinite(moves)]
        near = np.abs(when - centre) < 160
        alike = 9.
        if near.sum() >= 3:
            x = looks[near]
            far = np.sqrt(((x[:, None] - x) ** 2).mean(axis=2)) + 99 * np.eye(len(x))
            alike = min(9., float(np.median(far.min(axis=1))))
        rows[i] = (v.sum() / m.sum(), held[a:b][m].mean(), math.log1p(np.median(moves)) if len(moves) > 5 else math.log1p(40),
                   (db[a:b] > np.percentile(db[a:b][m], 95) - 15).mean(), power[m & ~v].sum() / power[m].sum(), alike)
    return rows, sound


# Logistic weights (speech, melody, beatbox) fitted on 18 synthetic voices, sampled choirs, sung lines, real and
# spoken mouth drums, all through noise, rooms and telephone bandwidth. Six measures generalised better than fourteen.
_WEIGHTS = np.array([[-.564, 1.975, -1.412], [-1.525, 2.796, -1.271], [.271, -.975, .704], [2.031, 2.096, -4.127],
                     [-.49, -.981, 1.471], [.176, .066, -.242]])
_BIAS = np.array([-.113, -2.007, 2.12])


def _states(score: np.ndarray, sound: np.ndarray) -> np.ndarray:
    """Kind of every decision. Changing is cheap in a pause and expensive in the middle of a sound."""
    n = len(score)
    log = score - np.logaddexp.reduce(score, axis=1, keepdims=True)
    log = np.maximum(log, -4) * .5
    log[~sound] = 0
    total = log[0].copy()
    back = np.zeros((n, 3), dtype=int)
    for i in range(1, n):
        quiet = not sound[i] or not sound[i - 1]
        jump = total.max() - (.9 if quiet else 2.6)
        moved = jump > total
        back[i] = np.where(moved, int(total.argmax()), np.arange(3))
        total = np.where(moved, jump, total) + log[i]
    out = np.zeros(n, dtype=int)
    state = int(total.argmax())
    for i in range(n - 1, -1, -1):
        out[i] = state
        state = back[i, state]
    return out


def _segments(take: _Take) -> list[dict]:
    """[{kind, start_s, end_s, confidence, second}] in order, silences left out."""
    if not take.active.any():
        return []
    rows, sound = take.evidence
    score = rows @ _WEIGHTS + _BIAS
    # A window sees 1.2 s: near a pause it still describes the sound, so weigh the frame's own silence too.
    here = np.array([take.active[max(0, c - 12):c + 13].any() for c in range(0, take.n, _HOP)])
    state = np.repeat(_states(score, sound & here), _HOP)[:take.n]
    state = np.where(take.active, state, -1)
    spans: list[list[int]] = []
    for i in np.flatnonzero(take.active):
        # Mouth drums breathe between hits, a sentence between words. Longer than that is another idea.
        if spans and spans[-1][2] == state[i] and i - spans[-1][1] < (160 if state[i] == 2 else 110):
            spans[-1][1] = int(i) + 1
        else:
            spans.append([int(i), int(i) + 1, int(state[i])])
    out = []
    for a, b, kind in spans:
        if b - a < 8:
            continue
        inside = np.arange(a // _HOP, min(len(rows), (b - 1) // _HOP + 1))
        inside = inside[sound[inside]] if len(inside) else inside
        mean = score[inside].mean(axis=0) if len(inside) else np.array([0., 0., 0.])
        out.append({"kind": KINDS[kind], "start_s": a / _FPS, "end_s": b / _FPS, "score": mean})
    return out


def _regularity(hits: list[dict]) -> tuple[float, int]:
    """How well the attacks fit any steady grid, per attack, above what so few of them would fit by luck."""
    n = len(hits)
    if n < 6:
        return 0., n
    times = np.array([h["t"] for h in hits])
    return float(_tempo_curve(times, np.ones(n), .02).max() / n - .3 - 3.5 / n), n


def _join_scraps(segments: list[dict]) -> list[dict]:
    """The last syllable of a sentence, alone in its window, looks like a hit or a note. It belongs to the sentence."""
    out: list[dict] = []
    for i, s in enumerate(segments):
        before = out[-1] if out else None
        after = segments[i + 1] if i + 1 < len(segments) else None
        small = s["kind"] != "speech" and s["end_s"] - s["start_s"] < .8
        if small and before and before["kind"] == "speech" and s["start_s"] - before["end_s"] < .5:
            before["end_s"] = s["end_s"]
        elif small and after and after["kind"] == "speech" and after["start_s"] - s["end_s"] < .5:
            after["start_s"] = s["start_s"]
        elif before and s["kind"] == before["kind"] == "speech" and s["start_s"] - before["end_s"] < .5:
            before["end_s"] = s["end_s"]
        else:
            out.append(s)
    return out


def _judge(take: _Take) -> list[dict]:
    """Segments with a probability for each kind. Only drums keep a grid: that settles talk against "bum cha"."""
    out = _join_scraps(_segments(take))
    for s in out:
        score = s.pop("score").copy()
        hits = [h for h in take.hits if s["start_s"] - .06 <= h["t"] <= s["end_s"]]
        extra, n = _regularity(hits)
        if s["kind"] != "melody" and n >= 8:
            score[2] += float(np.clip(4 * extra, -1.5, 3))
            s["kind"] = KINDS[0] if score[0] > score[2] else KINDS[2]
        p = np.exp(score - np.logaddexp.reduce(score))
        s["odds"] = dict(zip(KINDS, p.tolist(), strict=True))
    return out


# ---------------------------------------------------------------- words

_GAP_S = .7                     # silence between two spoken parts sent together
# What whisper writes for near silence, learned from subtitles.
_GHOSTS = re.compile(r"sottotitol|amara\.org|qtss|thanks? (you )?for watching|grazie (a tutti )?per (aver|la visione|l'attenzione)|"
                     r"subscribe|iscriviti|subtitles? by|www\.|♪", re.I)
# Drums and tunes spelled out. "la" and "ta" only count when they pile up.
_NOISES = re.compile(r"(b+[uo]+m+|p[uo]+m+|t[uo]+m+|d[uo]+m+|bam|pam|tac|tic|toc|tak|tik|tok|tan|tun|t?c+h?i?[aàá]+h?|t?ch+[aeiou]*h?|"
                     r"b[uo]+p?|h[uma]+m+|[pk][aàá]h?|t+s+[aeiu]*h*|t+z+|tss+|s+h+|psh+|pf+|bz+|t+|k+|unz|unc|ununz|ntz|n?ts|oonts|untz|"
                     r"m+h*|h+m+|n+[aà]+h?|l+[aàu]+h?|d+[aàu]+h?|t+[aàu]+h?|doo+|too+|r+a+|p+a+|u+h*|o+h*|a+h*|eh+|yeah|bum+)")


# Words of the trade that a general model mishears ("casa" for "cassa", "in una minore" for "in la minore"). A sentence in
# both languages works better than a list: the list bent English towards Italian.
_HINTS = ("Una base trap, drill o reggaeton in la minore: cassa, rullante, charleston, hi-hat, 808, basso, bpm. "
          "A beat in D minor with kick, snare, hi-hats, a sad piano and bass.")


def _model_path(name: str) -> str:
    """Folder of the local whisper model. Never a download: speech.model_path checks every file first."""
    path = speech.model_path(name)
    if path is None:
        raise NotInstalled(f"speech model '{name}' is not on this computer", hint="sounds_install() downloads it (about 0.5 GB)")
    return path


def _model(name: str):
    from faster_whisper import WhisperModel
    return WhisperModel(_model_path(name), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)


def _echo(text: str) -> bool:
    """With nothing to hear, whisper may read the hint aloud. It would look like a key and a genre."""
    words = re.findall(r"\w+", text.lower())
    return len(words) >= 5 and " ".join(words) in " ".join(re.findall(r"\w+", _HINTS.lower()))


def _is_noise(words: list[str]) -> bool:
    plain = [re.sub(r"[^a-zà-ú]", "", w.lower()) for w in words]
    plain = [w for w in plain if w]
    made = sum(bool(_NOISES.fullmatch(w)) for w in plain)
    return len(plain) >= 2 and (made >= .6 * len(plain) or len(plain) >= 5 and len(set(plain)) <= .34 * len(plain))


def _transcribe(y: np.ndarray, spans: list[tuple[float, float]], language: str, model: str) -> tuple[list[list[dict]], str | None]:
    """Words of every span, timed on the recording. One call for all of them: each call costs a whole 30 s window."""
    from ..lock import heavy_job
    pieces, starts, at = [], [], 0
    for a, b in spans:
        i, j = max(0, round((a - .12) * FPS_SR)), min(len(y), round((b + .2) * FPS_SR))
        starts.append((at, i, j - i))
        pieces += [y[i:j], np.zeros(round(_GAP_S * FPS_SR))]
        at += j - i + len(pieces[-1])
    audio = np.concatenate(pieces).astype(np.float32)
    audio *= .5 / max(float(np.abs(audio).max()), 1e-6)
    found: list[list[dict]] = [[] for _ in spans]
    _model_path(model)                # say it is missing before waiting for a render to finish
    with heavy_job("voice_idea"):
        heard, info = _model(model).transcribe(
            audio, language=None if language == "auto" else language, word_timestamps=True, beam_size=4,
            condition_on_previous_text=False, temperature=0., initial_prompt=_HINTS, max_new_tokens=260)
        for part in heard:
            if (_GHOSTS.search(part.text) or _echo(part.text) or part.compression_ratio > 2.4
                    or part.no_speech_prob > .6 and part.avg_logprob < -.7):
                continue
            for w in part.words or []:
                # Whisper dates the first word of a sentence too early, inside the silence before it.
                middle = (w.start + w.end) / 2 * FPS_SR
                k = next((k for k, (begin, _, size) in enumerate(starts) if middle < begin + size), len(starts) - 1)
                begin, i, size = starts[k]
                a, b = (i + min(max(t * FPS_SR - begin, 0), size) for t in (w.start, w.end))
                found[k].append({"start_s": round(a / FPS_SR, 3), "end_s": round(max(b, a + 160) / FPS_SR, 3), "text": w.word,
                                 "probability": round(float(w.probability), 3), "part": id(part)})
    return found, info.language


# ---------------------------------------------------------------- what the words say

_UNITS_IT = {"zero": 0, "uno": 1, "un": 1, "due": 2, "tre": 3, "tré": 3, "quattro": 4, "cinque": 5, "sei": 6, "sette": 7, "otto": 8,
             "nove": 9, "dieci": 10, "undici": 11, "dodici": 12, "tredici": 13, "quattordici": 14, "quindici": 15, "sedici": 16,
             "diciassette": 17, "diciotto": 18, "diciannove": 19}
_TENS_IT = {"vent": 20, "trent": 30, "quarant": 40, "cinquant": 50, "sessant": 60, "settant": 70, "ottant": 80, "novant": 90}
_UNITS_EN = {"zero": 0, "oh": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
             "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
             "eighteen": 18, "nineteen": 19}
_TENS_EN = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}


def _italian(word: str) -> int | None:
    """'novantacinque' -> 95, 'centoventotto' -> 128. Italian writes a number as one word."""
    for head, value in (("duecento", 200), ("cento", 100)):
        if word.startswith(head):
            rest = _italian(word[len(head):]) if word != head else 0
            return None if rest is None or rest > 99 else value + rest
    if word in _UNITS_IT:
        return _UNITS_IT[word]
    for stem, value in _TENS_IT.items():
        if word.startswith(stem):
            rest = word[len(stem):].lstrip("ai") if word[len(stem):] not in ("uno", "otto") else word[len(stem):]
            if word in (stem + "a", stem + "i"):
                return value
            unit = _UNITS_IT.get(rest)
            return value + unit if unit and unit < 10 else None
    return None


def _tokens(text: str) -> list[str]:
    text = text.lower().replace("’", "'").replace("♯", "#").replace("♭", "b")
    text = re.sub(r"\bb\.?\s?p\.?\s?m\b\.?", " bpm ", text)
    text = re.sub(r"(\d)(bpm|k\b)", r"\1 \2", text)
    return re.findall(r"\d+(?:[.,]\d+)?|[a-g]#m\b|[a-zà-ú]+#?|#|[.,;:!?]", text)


def _number_at(words: list[str], i: int) -> tuple[float | None, int]:
    """(value, how many words it takes) of a number that starts here, in digits, Italian or English."""
    w = words[i]
    if w[0].isdigit():
        value = float(w.replace(",", "."))
        # "one forty" often comes back as "1 40".
        if value in (1, 2) and i + 1 < len(words) and re.fullmatch(r"\d\d", words[i + 1]):
            return value * 100 + int(words[i + 1]), 2
        return value, 1
    value = _italian(w)
    if value is not None:
        if value in (100, 200):
            j = i + 1 + (words[i + 1:i + 2] == ["e"])
            rest = _italian(words[j]) if j < len(words) else None
            if rest and rest < 100:
                return value + rest, j + 1 - i
        return value, 1
    j, value = i, None
    if w in ("a", "one", "two") and words[i + 1:i + 2] == ["hundred"]:
        value, j = (200 if w == "two" else 100), i + 2
        if words[j:j + 1] == ["and"]:
            j += 1
    elif w in ("one", "two") and i + 1 < len(words) and (words[i + 1] in _TENS_EN or words[i + 1] == "oh"
                                                        or 10 <= _UNITS_EN.get(words[i + 1], 0)):
        value, j = 100 * _UNITS_EN[w], i + 1      # "one forty", "one oh five", "one ten"
    if j < len(words) and words[j] in _TENS_EN:
        value, j = (value or 0) + _TENS_EN[words[j]], j + 1
        if j < len(words) and 0 < _UNITS_EN.get(words[j], 0) < 10:
            value, j = value + _UNITS_EN[words[j]], j + 1
    elif j < len(words) and words[j] in _UNITS_EN:
        if words[j] == "oh":
            j += 1
        value, j = (value or 0) + _UNITS_EN.get(words[j] if j < len(words) else "", 0), j + 1
    return (float(value), j - i) if value is not None else (None, 1)


_BEATS = {"bpm", "battiti", "beats"}
_ASIDE = {"a", "at", "di", "of", "the", "circa", "about", "around", "sui", "sugli", "su", "è", "is", "sia", "tipo", "like", "intorno",
          "ai", "agli", "al", "il", "tempo", "in", "to", "per", "minuto"}
# After "a 90" these say that it is not a tempo.
_NOT_TEMPO = {"ora", "all", "km", "chilometri", "kmh", "mph", "anni", "years", "year", "gradi", "degrees", "euro", "dollars", "percento",
              "per", "percent", "cento", "volte", "times", "secondi", "seconds", "minuti", "minutes", "ore", "hours", "hz", "hertz", "db",
              "decibel", "metri", "meters", "misure", "battute", "bars", "note", "notes", "tracce", "tracks", "persone", "people", "s"}


def _spoken_tempo(text: str) -> tuple[float, float] | None:
    """(bpm, confidence) said in the text. The last clear mention wins: people correct themselves."""
    words = _tokens(text)
    found: list[tuple[float, float]] = []
    i = 0
    while i < len(words):
        value, size = _number_at(words, i)
        if value is None:
            i += 1
            continue
        after = words[i + size:i + size + 2]
        before = [w for w in words[max(0, i - 4):i] if w not in _ASIDE]
        lead = words[i - 1] if i else ""
        named = bool(after and after[0] in _BEATS and value >= 40)
        named |= bool(set(words[max(0, i - 4):i]) & {"bpm", "tempo", "velocità", "speed"} and not set(after[:1]) & _NOT_TEMPO)
        if named and 40 <= value <= 220:
            found.append((value, .93))
        elif (60 <= value <= 200 and lead in ("a", "at", "su", "sui", "sugli", "around", "about", "circa", "intorno", "ai", "da")
              and not set(after[:1]) & _NOT_TEMPO and not set(before[-1:]) & {"anni", "years", "from", "the"}):
            found.append((value, .65))
        i += size
    sure = [f for f in found if f[1] > .9]
    return (sure or found or [None])[-1]


_NOTES_IT = {"do": "C", "re": "D", "mi": "E", "fa": "F", "sol": "G", "la": "A", "si": "B"}
_SHARP = {"diesis": "#", "#": "#", "sharp": "#", "bemolle": "b", "bemol": "b", "flat": "b", "b": "b"}
_MODE = {"minore": "minor", "minor": "minor", "min": "minor", "maggiore": "major", "major": "major", "maj": "major", "magg": "major"}
_KEY_CUE = {"in", "tonalità", "chiave", "key", "accordo", "scala", "scale"}


_NOT_KEY = {"key", "way", "thing", "scale", "mode", "chord", "chords", "feel", "possibile", "quantità", "parte", "età", "di"}


def _spoken_key(text: str) -> tuple[str, str | None, float] | None:
    """(tonic, mode or None, confidence). Do, re, mi, la and si are everyday Italian words, A is an English article:
    a bare name is a key only next to its mode or to a sharp after 'in' or 'tonalità'."""
    words = _tokens(text)
    found = None
    for i, w in enumerate(words):
        cued = bool(set(words[max(0, i - 3):i]) & _KEY_CUE)
        if re.fullmatch(r"[a-g]#?m", w) and (cued or w in ("dm", "em", "gm", "bm") or "#" in w):
            found = w[:-1].upper(), "minor", .75
            continue
        base = w.rstrip("#")
        italian = base in _NOTES_IT
        if not italian and base not in "abcdefg":
            continue
        note = _NOTES_IT.get(base, base.upper())
        accidental, j = ("#" if w.endswith("#") else ""), i + 1
        if not accidental and j < len(words) and words[j] in _SHARP:
            accidental, j = _SHARP[words[j]], j + 1
        mode = _MODE.get(words[j]) if j < len(words) else None
        after = words[j + 1] if j + 1 < len(words) else ""
        if mode:
            minor_thing = after in _NOT_KEY
            # "e minore" is "and minor"; "in a minor key" and "la minore possibile" name no note.
            if not accidental and (base == "e" and words[j] in ("minore", "maggiore") or minor_thing and base in ("a", "la")):
                continue
            alone = after in ("", ".", ",", "e", "and", "con", "with", "a", "at")
            if not accidental and base in ("a", "la") and not cued and i and not alone:
                continue
            found = note + accidental, mode, .9 if cued or accidental or base not in ("a", "la") else .75
        elif accidental and cued:
            found = found or (note + accidental, None, .7)
    return found


# Word that names the instrument -> role in the report. Longer names first: "bass drum" is not a bass.
_ROLES = tuple((re.compile(rf"\b(?:{words})\b"), role) for words, role in (
    (r"gran ?cassa|bass drum|kick(?: drum)?s?|cass[ae]|casa", "kick"),
    (r"rullant[ei]|snares?|claps?|battimani|schiocc\w+", "snare"),
    (r"ch?i?arl\w*st\w*|charlie|hi[ -]?hats?|high[ -]?hats?|hats?|piatt[io]|piattin[io]|cymbals?", "hat"),
    (r"batteri[ae]|drums?|drum ?beat|percussion[ei]?|beat ?box|ritmo|ritmica|rhythm|groove|tambur[io]", "drums"),
    (r"bass[oi]|sub ?bass|bass(?:line| line)?|808|ottocento ?otto|eight oh eight|eight o eight|sub", "bass"),
    (r"accord[io]|chords?|pads?|tappet[io]|armonia|harmony", "chords"),
    (r"voc[ei]|vocals?|voice|cantat[oa]|canto|coro|cori|choir", "vocal"),
    (r"melodi[ae]|melod(?:y|ies)|lead|pian(?:o|oforte)|violin[io]?s?|archi|strings|synth?s?|sintetizzator[ei]|chitarr[ae]|guitars?|"
     r"flaut[oi]|flutes?|trombe?|trumpets?|sax|campan[ae]|bells?|organo|organ|tastier[ae]|keys|arp[ae]|ritornell[oi]|hook|chorus|riff|"
     r"linea|tune|line|motivo|marimba|kalimba|sirena|fischio|whistle", "lead")))


def _role_said(cue: str | None) -> str | None:
    """The instrument named last before the sound: "a sad piano, and the bass goes like" is about the bass."""
    text = (cue or "").lower().replace("’", "'")
    text = re.sub(r"\b(?:senza|without|no|niente)\s+(?:il |lo |la |le |i |gli |the |any |l')?\w+", " ", text)
    best: tuple[int, int, str] | None = None
    for order, (words, role) in enumerate(_ROLES):
        for m in words.finditer(text):
            if best is None or (m.end(), -order) > best[:2]:
                best = m.end(), -order, role
    return best[2] if best else None


# ---------------------------------------------------------------- notes

_STRONG = np.array([1, 0, .2, 0, .5, 0, .2, 0, .75, 0, .2, 0, .5, 0, .2, 0])


def _tune(rows: list[dict]) -> np.ndarray:
    """Pitches with the singer's own tuning taken out, including a slow drift. Seven notes of a scale tell where the
    singer's A is much better than twelve semitones do, so tuning and scale are searched together."""
    pitch = np.array([r["pitch"] for r in rows])
    if len(rows) < 4:
        return pitch
    when = np.array([r["end"] + r["start"] for r in rows]) / 2
    weight = np.sqrt([min(1., r["end"] - r["start"]) for r in rows])
    turn = (when - when[0]) / max(when[-1] - when[0], 1e-6) - .5
    some = np.unique(np.linspace(0, len(rows) - 1, min(len(rows), 200)).round().astype(int))
    offsets, slopes = np.arange(-.5, .5, .05), np.linspace(-.8, .8, 17)
    x = pitch[some] - offsets[:, None, None] - slopes[:, None] * turn[some]
    near = np.floor(x)[..., None] + np.arange(-1, 3)
    away = np.abs(x[..., None] - near)
    share = weight[some] / weight[some].mean()
    cost = np.full(x.shape[:2], np.inf)
    for tonic in range(12):
        inside = np.isin((near - tonic) % 12, (0, 2, 4, 5, 7, 9, 11))
        miss = np.where(inside, away, 9).min(axis=-1)
        cost = np.minimum(cost, (np.minimum(miss ** 2 / .157, 4) * share).sum(axis=-1))
    cost += np.abs(offsets)[:, None] + 1.4 * np.abs(slopes)
    i, j = np.unravel_index(int(cost.argmin()), cost.shape)
    return pitch - offsets[i] - slopes[j] * turn


def _key_of(parts: list[tuple[np.ndarray, np.ndarray]], mode: str | None = None) -> dict:
    """Key of the sung notes: (pitches, lengths in seconds) per line. Long, first and last notes say more than passing ones."""
    weight = np.zeros(12)
    for pitch, length in parts:
        w = np.minimum(length, 1.2) ** .8
        w[-1] *= 1.7
        w[0] *= 1.4
        w[int(pitch.argmin())] *= 1.15
        np.add.at(weight, np.round(pitch).astype(int) % 12, w)
    used = int((weight > .04 * weight.sum()).sum())
    if used < 3:
        return {"key": None, "confidence": 0., "alternatives": []}
    ranked = []
    for name, profile, steps in (("major", MAJOR, (0, 2, 4, 5, 7, 9, 11)), ("minor", MINOR, (0, 2, 3, 5, 7, 8, 10, 11))):
        for tonic in range(12):
            like = float(np.corrcoef(weight, np.roll(profile, tonic))[0, 1])
            outside = 1 - weight[[(tonic + k) % 12 for k in steps]].sum() / weight.sum()
            ranked.append((like - .8 * outside - (.08 if mode and mode != name else 0), tonic, name))
    ranked.sort(reverse=True)
    best = ranked[0]
    names = [f"{KEY_NAMES[t]} {m}" for _, t, m in ranked[:4]]
    margin = best[0] - ranked[1][0]
    confidence = np.clip((best[0] - .3) * 1.6, 0, 1) * min(1., (used + 1) / 6) * (.65 + min(.35, 4 * margin))
    return {"key": names[0], "confidence": round(float(min(confidence, .9)), 2), "alternatives": names[1:3]}


def _spell(pitch: np.ndarray, scale: list[int] | None, trust: float) -> np.ndarray:
    """Whole notes. A pitch between two notes takes the one in the key, and the more the key is certain the wider "between"."""
    whole = np.round(pitch).astype(int)
    if not scale:
        return whole
    reach = .5 + .32 * trust
    for i, p in enumerate(pitch):
        if whole[i] % 12 not in scale:
            near = min((m for m in range(whole[i] - 2, whole[i] + 3) if m % 12 in scale), key=lambda m: abs(m - p))
            if abs(near - p) <= reach:
                whole[i] = near
    return whole


def _transposition(pitch: np.ndarray, length: np.ndarray, scale: list[int]) -> int | None:
    """Semitones that would bring the line into the key, when it clearly sits in another one."""
    inside = [float(length[np.isin((np.round(pitch).astype(int) + t) % 12, scale)].sum() / length.sum()) for t in range(-5, 7)]
    best = max(range(-5, 7), key=lambda t: (inside[t + 5], -abs(t)))
    return best if inside[5] < .75 and inside[best + 5] > .93 else None


def _place_line(steps: np.ndarray, length: np.ndarray) -> int:
    """Step that is beat 1: long notes on strong beats, and people start a tune on the one."""
    weight = np.minimum(length, 8) ** .7
    weight = weight / weight.sum()
    score = [float(weight @ _STRONG[(steps - s) % 16]) + (.3 if (steps[0] - s) % 16 == 0 else 0) for s in range(16)]
    return int(np.argmax(score))


def _bar_line(first: int, shift: int) -> int:
    """The beat 1 the segment counts from. Up to four 16ths before it are a pickup, with negative beats."""
    into = (first - shift) % 16
    return first + 16 - into if into >= 12 else first - into


def _write_notes(rows: list[dict], steps: np.ndarray, line: int, step_s: float, midi: np.ndarray, top: float) -> list[list]:
    out: dict[int, list] = {}
    for i, (r, k) in enumerate(zip(rows, steps, strict=True)):
        length = max(1, round((r["end"] - r["start"]) / step_s))
        k = int(k) - line
        if k in out:
            # Two sung notes in one 16th: keep both if there is room, otherwise the longer one.
            following = int(steps[i + 1]) - line if i + 1 < len(steps) else k + 9
            if k + 1 < following and length >= 1 and out[k][1] != int(midi[i]):
                k += 1
            elif out[k][2] * 4 >= length:
                continue
        velocity = float(np.clip(1 + (r["db"] - top) / 26, .25, 1))
        out[k] = [k / 4, int(midi[i]), length / 4, round(velocity, 2)]
    keys = sorted(out)
    for k, later in zip(keys, [*keys[1:], None], strict=True):
        if later is not None:
            room = (later - k) / 4
            row = out[k]
            # Legato: a gap shorter than a breath is not a rest.
            row[2] = room if row[2] >= room - .25 and row[2] > .5 * room else min(row[2], room)
    return [out[k] for k in keys]


def _octaves(notes: list[list], role: str) -> int:
    """Octaves to move the line so that it sits where that instrument plays (a bass is hummed one or two too high)."""
    low, high = {"bass": (28, 45), "lead": (57, 82), "chords": (50, 74)}.get(role, (0, 127))
    middle = float(np.median([n[1] for n in notes]))
    moves = [o for o in range(-4, 4) if low <= middle + 12 * o <= high]
    return min(moves, key=abs) if moves else 0


# ---------------------------------------------------------------- listening

def _quality(raw_peak: float, clipped: bool, take: _Take, seconds: float, wide: float, drums: bool) -> dict:
    peak = round(20 * math.log10(max(raw_peak, 1e-6)), 1)
    snr = round(take.loud - take.floor, 1) if raw_peak > 1e-5 else 0.
    warnings = []
    if peak < -80:
        warnings.append("The recording is silent: check the microphone and its permission.")
    elif peak < -38:
        warnings.append("Very quiet recording: get closer to the microphone or raise its level.")
    if clipped:
        warnings.append("The microphone is overloaded: record a little further away or lower its level.")
    if peak >= -80 and snr < 14 and np.mean(take.hz > 0) < .7:      # one held note has no pause to compare with
        warnings.append("Loud background noise: soft sounds may be missing.")
    if seconds < 1:
        warnings.append("Very short recording.")
    if drums and wide < 3600:
        warnings.append("Narrow bandwidth (telephone quality): snare and hat are harder to tell apart.")
    return {"peak_db": peak, "snr_db": snr, "clipped": clipped, "warnings": warnings}


def _overloaded(x: np.ndarray) -> tuple[float, bool]:
    """Peak, and whether the wave is cut flat: at least three groups of samples stuck at the top."""
    size = np.abs(x)
    peak = float(size.max(initial=0))
    if peak < .3:
        return peak, False
    flat = size >= .998 * peak
    runs = flat[:-3] & flat[1:-2] & flat[2:-1] & flat[3:] if len(flat) > 3 else np.zeros(0, bool)
    return peak, int(np.count_nonzero(np.diff(runs.astype(np.int8)) == 1)) >= 3


def _odds(take: _Take, a: float, b: float) -> dict[str, float]:
    rows, sound = take.evidence
    inside = np.arange(int(a * _FPS) // _HOP, min(len(rows), int(b * _FPS) // _HOP + 1))
    inside = inside[sound[inside]]
    score = (rows[inside] @ _WEIGHTS + _BIAS).mean(axis=0) if len(inside) else np.zeros(3)
    p = np.exp(score - np.logaddexp.reduce(score))
    return dict(zip(KINDS, p.tolist(), strict=True))


def _plain(words: list[dict]) -> str:
    return re.sub(r"\s+", " ", "".join(w["text"] for w in words)).strip()


def _hear_words(take: _Take, segments: list[dict], language: str, model: str) -> tuple[list[dict], dict]:
    """Transcribe what may be talk and let the words correct the first guess: whisper hears "boom cha" where there are
    drums and nothing in a hummed line. Returns the corrected segments and the report's `words`."""
    out = {"available": True, "language": None, "text": "", "phrases": [], "warning": None}
    asked = [s for s in segments if s["kind"] == "speech" and s["end_s"] - s["start_s"] >= .25
             or s["kind"] != "speech" and s["odds"]["speech"] > .22]
    if not asked:
        return segments, out
    try:
        found, out["language"] = _transcribe(take.y, [(s["start_s"], s["end_s"]) for s in asked], language, model)
    except Exception as e:      # the notes and the drums are worth reporting even without the words
        hint = getattr(e, "hint", "")
        out.update(available=False, warning=f"Words not transcribed: {e}" + (f". {hint}" if hint else ""))
        return segments, out
    result, unsure = [], []
    for s in segments:
        if not any(s is a for a in asked):
            result.append(s)
            continue
        result += _believe(take, s, found[next(i for i, a in enumerate(asked) if a is s)])
    for s in result:
        spoken = s.pop("words", None) or []
        parts = list(dict.fromkeys(w["part"] for w in spoken))
        for part in parts:
            group = [w for w in spoken if w["part"] == part]
            unsure += [w["text"].strip(" .,;:!?") for w in group if w["probability"] < .3]
            out["phrases"].append({"start_s": group[0]["start_s"], "end_s": group[-1]["end_s"], "text": _plain(group),
                                   "min_probability": min(w["probability"] for w in group)})
    out["text"] = " ".join(p["text"] for p in out["phrases"])
    out["unsure"] = [w for w in dict.fromkeys(unsure) if w][:8]
    return result, out


def _believe(take: _Take, s: dict, words: list[dict]) -> list[dict]:
    """One segment after hearing its words: talk, not talk, or talk that ends in a sound ("it goes boom boom cha")."""
    sounds = {k: s["odds"][k] for k in KINDS[1:]}
    other = max(sounds, key=sounds.get)
    letters = [w["text"] for w in words if re.search(r"\w", w["text"])]
    trust = float(np.mean([w["probability"] for w in words])) if words else 0.
    if s["kind"] != "speech":
        if len(letters) >= 4 and trust >= .62 and not _is_noise(letters):
            if s["kind"] == "beatbox":
                return [s | {"kind": "speech", "words": words, "text": _plain(words)}]
            return [s | {"sung": True}]
        return [s]
    if len(letters) >= 2 and _is_noise(letters):
        return [s | {"kind": other, "heard": "noise"}]
    if not letters or trust < .3:
        if s["odds"]["speech"] < .8 and sounds[other] > .15:
            return [s | {"kind": other}]
        return [s | {"kind": "unclear"}]
    cut = len(words)
    while cut and _NOISES.fullmatch(re.sub(r"[^a-zà-ú]", "", words[cut - 1]["text"].lower()) or "?"):
        cut -= 1
    if len(words) - cut >= 3 and cut:
        at = words[cut]["start_s"]
        odds = _odds(take, at, s["end_s"])
        kind = "melody" if odds["melody"] > odds["beatbox"] else "beatbox"
        return [s | {"end_s": at, "words": words[:cut], "text": _plain(words[:cut])},
                s | {"start_s": at, "kind": kind, "odds": odds, "text": None}]
    return [s | {"words": words, "text": _plain(words)}]


_THIS = re.compile(r"^\W*(?:e |ed |and )?(quest[oaie]|quell[oaie]|era |erano |this|that|these|those)\b", re.I)
_DRUM_ROLES = ("drums", "kick", "snare", "hat")


def _assign(take: _Take, segments: list[dict]) -> None:
    """What each sound stands for: the words around it first, then its register or its sound."""
    for i, s in enumerate(segments):
        s.setdefault("text", None)
        s["cue"], s["role"], s["role_from"] = None, None, None
        if s["kind"] not in ("melody", "beatbox"):
            continue
        said = next((t for t in reversed(segments[:i]) if t["kind"] != "unclear"), None)
        after = segments[i + 1] if i + 1 < len(segments) else None
        role = None
        if said and said["kind"] == "speech" and said.get("text") and s["start_s"] - said["end_s"] < 8:
            s["cue"] = " ".join(said["text"].split()[-14:])
            role = _role_said(s["cue"])
        if not role and after and after["kind"] == "speech" and after["start_s"] - s["end_s"] < 3 and _THIS.match(after.get("text") or ""):
            role = _role_said(after["text"])
            s["cue"] = s["cue"] or (after["text"] if role else None)
        if role:
            _agree(take, s, role)


def _agree(take: _Take, s: dict, role: str) -> None:
    """Keep the role only if the sound can play it. An uncertain sound follows the word: "the bass goes dum dum"."""
    drums = role in _DRUM_ROLES
    if drums != (s["kind"] == "beatbox"):
        a, b = round(s["start_s"] * _FPS), round(s["end_s"] * _FPS)
        sung = [r for r in take.runs if r[0] >= a - 5 and r[1] <= b + 5 and r[1] - r[0] >= 9]
        voiced = sum(r[1] - r[0] for r in sung) / max(1, take.active[a:b].sum())
        if not drums and voiced > .5 and len(sung) >= 2:
            s["kind"] = "melody"
        elif drums and s["odds"]["beatbox"] > .12:
            s["kind"] = "beatbox"
        else:
            s["odd_role"] = role
            return
    s["role"], s["role_from"] = role, "words"


# ---------------------------------------------------------------- one tempo, one grid

def _attack_list(take: _Take, s: dict) -> dict:
    """Times and weights that carry the rhythm of a segment: hits for drums, note starts for a line."""
    if s["kind"] == "beatbox":
        hits = [h for h in take.hits if s["start_s"] - .06 <= h["t"] <= s["end_s"]]
        if not hits:
            return {}
        top = max(h["db"] for h in hits)
        hits = [h for h in hits if h["db"] > top - 26]
        weight = np.clip([1 + (h["db"] - top) / 30 for h in hits], .3, 1)
        return {"rows": hits, "times": np.array([h["t"] for h in hits]), "weight": weight, "spread": .02}
    a, b = round(s["start_s"] * _FPS), round(s["end_s"] * _FPS)
    rows = []
    for x, z, midi in take.runs:
        if x < a - 6 or x >= b:
            continue
        # An isolated grunt between two notes is not a note.
        sure = float(np.median(take.sure[x:z]))
        db = float(np.percentile(take.db[x:z], 75))
        rows.append({"start": x / _FPS, "end": min(z, b + 8) / _FPS, "pitch": midi, "sure": sure, "db": db})
    if not rows:
        return {}
    top = max(r["db"] for r in rows)
    rows = [r for r in rows if r["db"] > top - 24 and r["sure"] > .55]
    return {"rows": rows, "times": np.array([r["start"] for r in rows]), "weight": np.full(len(rows), .7), "spread": .032} if rows else {}


def _peaks(curve: np.ndarray, how_many: int = 5) -> list[int]:
    top = [i for i in range(len(curve)) if curve[i] == curve[max(0, i - 8):i + 9].max()]
    return sorted(top, key=lambda i: -curve[i])[:how_many]


def _near(curve: np.ndarray, bpm: float, width: float = .06) -> tuple[float, float]:
    """Best evidence within `width` of a tempo, and where."""
    inside = np.abs(np.log2(_BPM / bpm)) <= math.log2(1 + width)
    if not inside.any():
        return -np.inf, bpm
    i = int(np.flatnonzero(inside)[curve[inside].argmax()])
    return float(curve[i]), float(_BPM[i])


def _played(parts: list[tuple[dict, dict]], fixed: float | None) -> dict:
    """Tempo of the performance from every segment together, with the drums deciding between a tempo and its double."""
    curve = np.zeros(len(_BPM))
    count = 0.
    for _, a in parts:
        own = _tempo_curve(a["times"], a["weight"], a["spread"])
        # Between one take and the next people drift by a couple of percent.
        curve += np.max([np.roll(own, k) for k in range(-3, 4)], axis=0)
        count += a["weight"].sum()
    if count < 2 or not curve.any():
        return {"bpm": None, "curve": curve, "count": count}
    wish = curve + _tempo_prior(_BPM)
    drums = max((p for p in parts if p[0]["kind"] == "beatbox"), key=lambda p: len(p[1]["rows"]), default=None)
    best = float(_BPM[int(wish.argmax())])
    if drums and len(drums[1]["rows"]) >= 4:
        s, a = drums
        choices: list[float] = []
        for q in ([fixed] if fixed else [float(_BPM[i]) * f for i in _peaks(wish) for f in (1, .5, 2)]):
            if 58 <= q <= 205 and all(abs(q / c - 1) > .03 for c in choices):
                choices.append(q)
        choices = choices or [fixed or best]
        family = _families(a["rows"])
        grids = []
        for q in choices:
            value, at = _near(curve, q, .03)
            steps, _, held = _follow(a["times"], a["weight"], at if not fixed else q, a["spread"])
            doubt = 0. if fixed else 1.2 * (curve.max() - value) / max(4, count) - .2 * float(_tempo_prior(np.array([held]))[0])
            grids.append((held, steps, -doubt))
        best = _name_drums(a["rows"], family, grids, _single(s, family, a["rows"]))["bpm"]
    longest = drums[1] if drums else max((a for _, a in parts), key=lambda a: len(a["rows"]))
    if not fixed and best >= 87 and _shuffled(_follow(longest["times"], longest["weight"], best, longest["spread"])[0]):
        best *= 2 / 3
    return {"bpm": best, "curve": curve, "count": count}


def _shuffled(steps: np.ndarray) -> bool:
    """True for a swung groove read at 3/2 of its tempo: long, short, long, short. A real bar of 16 does not go by threes,
    so over more than a bar the hits would sooner or later touch all three places."""
    place = np.sort(np.bincount((steps - steps[0]) % 3, minlength=3) / len(steps))
    return len(steps) >= 8 and steps[-1] - steps[0] >= 24 and place[0] <= .04 and place[1] >= .15


def _single(s: dict, family: np.ndarray, rows: list[dict]) -> str | None:
    """The one drum of "the kick goes like this", when the mouth really makes a single kind of sound."""
    if s.get("role") not in ("kick", "snare", "hat"):
        return None
    bright = [float(np.median([r["bright"] for r, f in zip(rows, family, strict=True) if f == j])) for j in range(family.max() + 1)]
    return s["role"] if max(bright) - min(bright) < 1.6 else None


def _settle_tempo(played: dict, fixed: tuple[float, str] | None, said: tuple[float, float] | None, by: str, notes: list[str]) -> dict:
    """bpm, confidence, source and alternatives. Order: what was asked, the click, the words, the drums, the line."""
    bpm, curve, count = played["bpm"], played["curve"], max(1., played["count"])
    extra = (_near(curve, bpm, .02)[0] / count - .3 - 3.5 / max(count, 4)) if bpm else -1.
    heard = float(np.clip(.52 + .5 * extra, .12, .92)) if bpm else 0.
    if by == "melody":
        heard = min(heard, .6)
    if fixed:
        value, source, trust = fixed[0], fixed[1], 1.
        if fixed[1] == "provided" and bpm and heard > .55 and _apart(value, bpm) > .07:
            notes.append(f"The performance sounds like {bpm:.0f} bpm, not {value:g}: the pattern was re-timed to {value:g}.")
    elif said:
        value, source, trust = said[0], "spoken", said[1]
        if bpm and heard > .4 and _apart(value, bpm) > .07:
            trust = .55
            notes.append(f"The words say {value:g} bpm but the performance sounds like {bpm:.0f}: ask which one is right.")
    elif bpm:
        value, source, trust = bpm, by, heard
    else:
        return {"bpm": None, "confidence": 0., "source": "none", "alternatives": []}
    others = [value * 2, value / 2]
    if bpm and _apart(value, bpm) > .07:
        others.insert(0, bpm)
    if source in ("beatbox", "melody"):
        wish = curve + _tempo_prior(_BPM)
        top = wish.max()
        others += [float(_BPM[i]) for i in _peaks(wish)[:4] if wish[i] > top - .12 * count and _apart(value, float(_BPM[i])) > .07]
    kept: list[float] = []
    for q in others:
        if 50 <= q <= 210 and all(abs(q / k - 1) > .04 for k in [value, *kept]):
            kept.append(round(q, 1))
    return {"bpm": round(value, 1), "confidence": round(trust, 2), "source": source, "alternatives": kept[:3]}


def _apart(a: float, b: float) -> float:
    """Distance between two tempos when a tempo and its double count as the same."""
    turn = abs(math.log2(a / b))
    return 2 ** abs(turn - round(turn)) - 1


def _own_tempo(a: dict, bpm: float, heard: bool) -> float:
    """Tempo to read a segment with. Someone who says 140 and performs at 125 means the same pattern, faster. A tempo `heard`
    in the performance is already the right one: another reading would not match the bpm in the report."""
    own = _tempo_curve(a["times"], a["weight"], a["spread"]) + .5 * _tempo_prior(_BPM)
    value, at = _near(own, bpm)
    limit = own.max() - 1.2 - .16 * a["weight"].sum()
    if heard or value >= limit:
        return at
    close = [i for i in _peaks(own, 8) if own[i] >= limit and .7 <= _BPM[i] / bpm <= 1.42]
    return float(_BPM[min(close, key=lambda i: abs(math.log2(_BPM[i] / bpm)))]) if close else at


def _grid(a: dict, bpm: float, heard: bool, click: dict | None) -> tuple[np.ndarray, np.ndarray, float]:
    """16th index and offset (in 16ths) of every attack, seconds per 16th."""
    if not click:
        steps, off, held = _follow(a["times"], a["weight"], _own_tempo(a, bpm, heard), a["spread"])
        return steps, off / (15 / held), 15 / held
    step = 15 / click["bpm"]
    place = (a["times"] - click["first"]) / step
    # Headphones and drivers add the same small delay to every hit. Remove it, up to half of a 16th.
    late = float(np.angle(np.sum(a["weight"] * np.exp(2j * np.pi * place))) / (2 * np.pi))
    steps = np.round(place - late).astype(int)
    return steps, place - late - steps, step


# ---------------------------------------------------------------- results

def _drum_part(s: dict, a: dict, bpm: float, heard: bool, click: dict | None) -> tuple[dict, float]:
    """The contract's `drums` entry and the time of its beat 1."""
    rows, family = a["rows"], _families(a["rows"])
    steps, off, step_s = _grid(a, bpm, heard, click)
    named = _name_drums(rows, family, [(bpm, steps, 0.)], _single(s, family, rows))
    line = _bar_line(int(steps[0]), 0 if click else named["shift"])
    names = [named["names"][f] for f in family]
    odd = steps % 2 != line % 2
    swing = 0.
    if odd.sum() >= 3 and (~odd).sum() >= 3:
        swing = float(np.median(off[odd]) - np.median(off[~odd]))
        swing = round(swing, 2) if .1 <= swing <= .5 else 0.
    top = {n: np.percentile([r["db"] for r, m in zip(rows, names, strict=True) if m == n], 80) for n in set(names)}
    hits: dict[tuple[int, str], list] = {}
    for r, f, n, k, o in zip(rows, family, names, steps, odd, strict=True):
        k = int(k) - line
        velocity = round(float(np.clip(1 + (r["db"] - top[n]) / 24, .3, 1)), 2)
        middle = np.median([q["bright"] for q, g in zip(rows, family, strict=True) if g == f])
        sure = round(float(named["sure"][f] * np.exp(-.5 * (max(0, abs(r["bright"] - middle) - .4) / .9) ** 2)), 2)
        row = [round((k + (swing if o else 0)) / 4, 3), n, velocity, max(.1, sure)]
        if (k, n) not in hits or hits[k, n][2] < velocity:
            hits[k, n] = row
    last = max(k for k, _ in hits)
    bars = max(1, last // 16 + 1)
    # A closing hit on the next one is the end of the loop, not another bar.
    if bars > 1 and last % 16 == 0:
        bars -= 1
    pattern = {"kick": [], "snare": [], "hat": []} | ({"open_hat": []} if "open_hat" in names else {})
    for n, out in pattern.items():
        grid = ["."] * (16 * bars)
        for (k, name), row in hits.items():
            if name == n and 0 <= k < 16 * bars:
                grid[k] = "x" if row[2] >= .8 else "o" if row[2] >= .55 else "g"
        out += ["".join(grid[b * 16:(b + 1) * 16]) for b in range(bars)]
    tight = float(np.exp(-.5 * (np.std(off - np.where(odd, swing, 0)) / .22) ** 2))
    confidence = float(np.mean([r[3] for r in hits.values()])) * (.55 + .45 * tight) * min(1, .5 + len(hits) / 12)
    if not s["role"]:
        s["role"], s["role_from"] = "drums", "sound"
    part = {"segment": s["id"], "start_beat": (line // 4 if click else 0), "bars": bars, "hits": [hits[k] for k in sorted(hits)],
            "pattern16": pattern, "swing": swing, "confidence": round(confidence, 2)}
    return part, _time_of(a, steps, step_s, line)


def _time_of(a: dict, steps: np.ndarray, step_s: float, line: int) -> float:
    return float(a["times"][0] + (line - steps[0]) * step_s)


def _line_part(s: dict, a: dict, midi: np.ndarray, bpm: float, heard: bool, click: dict | None) -> tuple[dict, float]:
    """The contract's `melodies` entry and the time of its beat 1."""
    rows = a["rows"]
    steps, off, step_s = _grid(a, bpm, heard, click)
    length = np.array([(r["end"] - r["start"]) / step_s for r in rows])
    line = _bar_line(int(steps[0]), 0 if click else _place_line(steps, length))
    top = max(r["db"] for r in rows)
    notes = _write_notes(rows, steps, line, step_s, midi, top)
    pitches = [n[1] for n in notes]
    role = s["role"] or ("bass" if np.median(pitches) < 46 else "lead")
    if not s["role"]:
        s["role"], s["role_from"] = role, "register"
    sure = float(np.mean([r["sure"] for r in rows]))
    settled = float(np.mean(np.abs(np.array([r["raw"] for r in rows]) - midi) < .4))
    tight = float(np.exp(-.5 * (np.std(off) / .3) ** 2))
    confidence = np.clip((sure - .5) * 2, 0, 1) * (.35 + .4 * settled + .25 * tight) * min(1, .55 + len(rows) / 9)
    part = {"segment": s["id"], "role": role, "start_beat": (line // 4 if click else 0), "notes": notes, "low": min(pitches),
            "high": max(pitches), "transposed_octaves": _octaves(notes, role), "confidence": round(float(confidence), 2)}
    return part, _time_of(a, steps, step_s, line)


def _feel(take: _Take, segments: list[dict], melodies: list[dict], drums: list[dict]) -> dict:
    events = beats = 0.
    for part in melodies:
        events += len(part["notes"])
        beats += part["notes"][-1][0] + part["notes"][-1][2] - part["notes"][0][0]
    for part in drums:
        events += len(part["hits"])
        beats += max(1., 4. * part["bars"])
    density = events / beats if beats else 0.
    full = [n[2] / max(.25, later[0] - n[0]) for p in melodies for n, later in zip(p["notes"][:-1], p["notes"][1:], strict=True)
            if later[0] - n[0] <= 2]
    held = float(np.median(full)) if full else 0.
    articulation = "legato" if held > .85 else "staccato" if full and held < .6 or not full and drums else "mixed"
    contour = "flat"
    if melodies:
        tune = max(melodies, key=lambda p: len(p["notes"]))["notes"]
        third = max(1, len(tune) // 3)
        first, middle, last = (float(np.mean([n[1] for n in part])) for part in (tune[:third], tune[third:-third] or tune, tune[-third:]))
        contour = ("arch" if middle > max(first, last) + 1.2 else "rising" if last > first + 1.5
                   else "falling" if last < first - 1.5 else "flat")
    # Loud against the room, many sounds, hard attacks: how much force the person puts into it.
    music = [h for h in take.hits if any(s["kind"] in KINDS[1:] and s["start_s"] <= h["t"] <= s["end_s"] for s in segments)]
    noise = float(np.mean([h["high"] for h in music])) if music else 0.
    swell = float(np.std([n[3] for p in melodies for n in p["notes"]] or [0]))
    energy = .18 + .16 * min(density, 3.2) + .3 * noise + .5 * swell + (.12 if drums else 0)
    return {"energy": round(float(np.clip(energy, 0, 1)), 2), "density": round(density, 2), "articulation": articulation,
            "contour": contour}


def _checked_click(click: dict | None) -> dict | None:
    if not click or not click.get("click_bpm"):
        return None
    try:
        bpm, first = float(click["click_bpm"]), float(click.get("first_beat_s") or 0)
    except (TypeError, ValueError):
        raise RocciaError("invalid click metadata") from None
    if not (20 <= bpm <= 400 and math.isfinite(first)):
        raise RocciaError("invalid click metadata")
    return {"bpm": bpm, "first": first}


def _again(reuse: dict | None, seconds: float) -> dict | None:
    """An earlier report of this same recording whose words can be kept."""
    try:
        same = (reuse["schema"] == SCHEMA and reuse["words"]["available"] is True
                and abs(float(reuse["source"]["duration_s"]) - seconds) < .05)
        spans = [{**s, "start_s": float(s["start_s"]), "end_s": float(s["end_s"])} for s in reuse["segments"]]
        known = all(s["kind"] in (*KINDS, "unclear") and 0 <= s["start_s"] < s["end_s"] <= seconds + .1 for s in spans)
    except (KeyError, TypeError, ValueError):
        return None
    return {"segments": spans, "words": reuse["words"]} if same and known else None


def listen(path: str, *, bpm: float | None = None, key: str | None = None, language: str = "auto", words: bool = True,
           click: dict | None = None, model: str = speech.MODEL, reuse: dict | None = None) -> dict:
    """The `roccia.voice-idea/1` report of one recording: words, sung notes, mouth drums, tempo, key, doubts.

    bpm and key given by the user win over everything heard. click = {"click_bpm", "count_in_beats", "first_beat_s"} when it
    was recorded over the metronome. reuse = an earlier report of the same recording: its words, segments and roles are kept
    and whisper is skipped, so correcting tempo or key is quick. Notes and hits are [beat, ...] from the segment's own beat 1,
    on the 16th grid plus `swing`; a pickup has negative beats. transposed_octaves is a suggestion, the notes stay as sung."""
    if bpm is not None and not 20 <= bpm <= 400:
        raise RocciaError("bpm must be between 20 and 400")
    try:
        parse_key(key or "C major")
    except ValueError as e:
        raise RocciaError(str(e), hint="Try A minor or G major") from e
    metronome = _checked_click(click)
    y, about = _read(path)
    take = _Take(y)
    kept = _again(reuse, about["seconds"])
    if kept:
        segments, said = kept["segments"], kept["words"]
        for s in segments:
            s["odds"] = _odds(take, s["start_s"], s["end_s"])
    else:
        segments = _judge(take)
        said = {"available": False, "language": None, "text": "", "phrases": [], "warning": "Words were not requested."}
        if words:
            segments, said = _hear_words(take, segments, language, model)
        _assign(take, segments)
    for n, s in enumerate(segments, 1):
        s["id"] = s.get("id", n) if kept else n
    return _report(take, about, segments, said, bpm, key, metronome)


def _find_key(lines: list[tuple[dict, dict]], key: str | None, text: str, doubts: list[str]) -> tuple[dict, list[int] | None, float]:
    """The report's `key`, its notes and how far to trust them when spelling the sung pitches."""
    parts = [(np.array([r["raw"] for r in a["rows"]]), np.array([r["end"] - r["start"] for r in a["rows"]])) for _, a in lines]
    mode = "minor" if re.search(r"\bminore?\b", text, re.I) else "major" if re.search(r"\b(maggiore|major)\b", text, re.I) else None
    heard = _key_of(parts, mode) if parts else {"key": None, "confidence": 0., "alternatives": []}
    said = _spoken_key(text)
    if key:
        return {"key": key, "confidence": 1., "source": "provided", "alternatives": []}, parse_key(key)[2], 1.
    if said:
        tonic, spoken_mode, trust = said
        if not spoken_mode:
            spoken_mode = _key_mode(parts, parse_key(tonic)[0]) if parts else mode or "minor"
            doubts.append(f"The words name {tonic} without saying major or minor: {spoken_mode} is a guess.")
            trust = .6
        name = f"{tonic} {spoken_mode}"
        other = heard["key"] if heard["confidence"] > .5 and parse_key(heard["key"])[2] != parse_key(name)[2] else None
        return ({"key": name, "confidence": trust, "source": "spoken", "alternatives": [other] if other else []},
                parse_key(name)[2], trust)
    if heard["key"]:
        if heard["confidence"] < .5:
            doubts.append(f"The key is a guess from few notes: {heard['key']}, maybe {' or '.join(heard['alternatives'])}.")
        scale = parse_key(heard["key"])[2] if heard["confidence"] >= .45 else None
        return {**heard, "source": "melody"}, scale, heard["confidence"]
    return {**heard, "source": "none"}, None, 0.


def _key_mode(parts: list[tuple[np.ndarray, np.ndarray]], tonic: int) -> str:
    minor = major = 0.
    for pitch, length in parts:
        away = (np.round(pitch).astype(int) - tonic) % 12
        minor += length[np.isin(away, (3, 8, 10))].sum()
        major += length[np.isin(away, (4, 9, 11))].sum()
    return "major" if major > minor else "minor"


def _one_line(s: dict, a: dict, scale: list[int] | None, trust: float, name: str | None, bpm: float, heard: bool,
              click: dict | None, doubts: list[str]) -> tuple[dict, float]:
    raw = np.array([r["raw"] for r in a["rows"]])
    length = np.array([r["end"] - r["start"] for r in a["rows"]])
    if scale and len(raw) >= 4 and (move := _transposition(raw, length, scale)):
        # Nobody hums in the right key without hearing a note first. Moving is a choice for the user, not a correction.
        doubts.append(f"Segment {s['id']} was sung outside {name}: transposing it by {move:+d} semitones fits.")
        scale = None
    return _line_part(s, a, _spell(raw, scale, trust), bpm, heard, click)


def _report(take: _Take, about: dict, segments: list[dict], said: dict, bpm: float | None, key: str | None,
            metronome: dict | None) -> dict:
    doubts: list[str] = []
    parts = [(s, a) for s in segments if s["kind"] in ("melody", "beatbox") and (a := _attack_list(take, s))]
    text = " . ".join(s.get("text") or "" for s in segments if s["kind"] == "speech")
    lines = [(s, a) for s, a in parts if s["kind"] == "melody"]
    for _, a in lines:
        for r, raw in zip(a["rows"], _tune(a["rows"]), strict=True):
            r["raw"] = float(raw)
    fixed = (float(bpm), "provided") if bpm else (metronome["bpm"], "click") if metronome else None
    played = _played(parts, metronome["bpm"] if metronome else None)
    tempo = _settle_tempo(played, fixed, _spoken_tempo(text), "melody" if len(lines) == len(parts) else "beatbox", doubts)
    about_key, scale, trust = _find_key(lines, key, text, doubts)
    # An explicit correction re-times the pattern. The click still says where the beats of the performance were.
    grid_bpm = metronome["bpm"] if metronome else tempo["bpm"] or 100.
    heard = tempo["source"] in ("beatbox", "melody")
    melodies, drums, ones = [], [], []
    for s, a in parts:
        if s["kind"] == "beatbox":
            part, one = _drum_part(s, a, grid_bpm, heard, metronome)
            drums.append(part)
        else:
            part, one = _one_line(s, a, scale, trust, about_key["key"], grid_bpm, heard, metronome, doubts)
            melodies.append(part)
        ones.append((s["kind"] != "beatbox", one))
    tempo["beat1_s"] = round(metronome["first"] if metronome else max(0., min(ones)[1]), 3) if ones else None
    _explain(doubts, take, segments, said, tempo, melodies, drums)
    public = [{"id": s["id"], "kind": s["kind"], "start_s": round(s["start_s"], 2), "end_s": round(s["end_s"], 2),
               "confidence": round(float(_segment_trust(s, melodies + drums)), 2), "text": s.get("text") or None, "cue": s.get("cue"),
               "role": s.get("role"), "role_from": s.get("role_from")} for s in segments]
    return {"schema": SCHEMA, "source": {"duration_s": round(about["seconds"], 3), "sample_rate": about["sample_rate"]},
            "quality": _quality(about["peak"], about["clipped"], take, about["seconds"], _bandwidth(take), bool(drums)), "segments": public,
            "words": said, "tempo": tempo, "key": about_key, "melodies": melodies, "drums": drums,
            "feel": _feel(take, segments, melodies, drums), "uncertain": doubts}


def _segment_trust(s: dict, parts: list[dict]) -> float:
    if s["kind"] == "unclear":
        return .3
    odds = s["odds"][s["kind"]]
    if s["kind"] == "speech":
        return max(odds, .85) if s.get("text") else min(odds, .75)
    own = next((p["confidence"] for p in parts if p["segment"] == s["id"]), 0.)
    return .5 * max(odds, .5 if s.get("role_from") == "words" else 0) + .5 * own


def _bandwidth(take: _Take) -> float:
    """Highest frequency with real energy in the loud frames, Hz."""
    if not take.active.any():
        return 8000.
    top = 10 * np.log10(np.percentile(take.bands[take.active], 97, axis=0))
    floor = 10 * np.log10(np.percentile(take.bands, 8, axis=0))
    live = np.flatnonzero((top > top.max() - 55) & (top > floor + 6))
    return float(_BANDS[live[-1] + 1]) if len(live) else 0.


def _keeps_beat(take: _Take, s: dict) -> bool:
    extra, n = _regularity([h for h in take.hits if s["start_s"] <= h["t"] <= s["end_s"]])
    return n >= 14 and extra > .22


def _explain(doubts: list[str], take: _Take, segments: list[dict], said: dict, tempo: dict, melodies: list[dict],
             drums: list[dict]) -> None:
    """Plain notes on what to check with the user."""
    if not segments:
        doubts.append("Nothing but silence or background noise was found: ask for a new recording.")
        return
    if tempo["source"] in ("beatbox", "melody") and tempo["confidence"] < .55:
        other = f", maybe {tempo['alternatives'][0]:g}" if tempo["alternatives"] else ""
        doubts.append(f"The tempo is a guess: about {tempo['bpm']:g} bpm{other}.")
    elif melodies + drums and tempo["bpm"] is None:
        doubts.append("No tempo could be found: ask for a bpm. Beats are written as if it were 100.")
    for s in segments:
        at = f"segment {s['id']} ({s['start_s']:.1f} to {s['end_s']:.1f} s)"
        if s["kind"] == "unclear":
            doubts.append(f"It is not clear what {at} is.")
        elif s.get("sung"):
            doubts.append(f"The line in {at} seems to have sung words: it may be a vocal idea, not an instrument.")
        elif s.get("odd_role"):
            doubts.append(f"The words announce the {s['odd_role']} but {at} sounds like {'drums' if s['kind'] == 'beatbox' else 'a tune'}.")
        elif s["kind"] == "speech" and _keeps_beat(take, s):
            doubts.append(f"The words in {at} keep a beat: they may be rapped lyrics, not a description.")
    guessed = [str(s["id"]) for s in segments if s.get("role_from") == "register"]
    if guessed:
        doubts.append(f"Nobody said which instrument segment {', '.join(guessed)} is: the role comes from how low it was sung.")
    for part in drums:
        weak = sorted({h[1].replace("_", " ") for h in part["hits"] if h[3] < .55})
        if weak:
            doubts.append(f"In segment {part['segment']} the {' and '.join(weak)} hits are hard to tell apart.")
    if said.get("unsure"):
        doubts.append(f"These words were hard to hear and may be wrong: {', '.join(said['unsure'])}.")
