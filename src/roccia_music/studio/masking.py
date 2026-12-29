"""Small aligned dry windows, never a full render or an inference from track names alone."""
from __future__ import annotations

import math
import re
from itertools import product

import numpy as np
import soundfile as sf
import soxr

from ..core.audio import SR as MIX_SR
from ..core.audio import resample
from ..core.dsp import pan
from ..core.errors import RocciaError
from ..engine import arrangement as A
from ..engine.roles import written_role
from ..engine.vocal_finish import MUSIC
from ..engine.vocal_layers import vocal_role, vocal_stem

SR = 12000
FRAME = SR // 10
BANDS = {"kick_bass": [(35, 75), (75, 125), (125, 180)], "voice_backing": [(1000, 1500), (1500, 2200), (2200, 3000)]}
MAX_SECTIONS = 6
MAX_PAIRS = 4  # per family
MAX_EVENTS = 8192
MAX_READ = 8  # seconds of source material per two-second window, including overlapping clips


def _role(arr, t):
    if vocal_stem(t):
        return "voice" if vocal_role(t) == "lead" else "backing"
    sound = arr["sounds"].get(t.get("sound"), {})
    labels = [t.get(k) for k in ("role", "id", "sound", "bus")] + [sound.get("role")]
    words = set(re.findall("[a-z]+|[0-9]+", " ".join(str(s).lower() for s in labels)))
    role = written_role(t, sound)
    if role in {"kick", "bass"}:
        return role
    if role == "voice":
        return "backing" if "cori" in words else "voice"
    if role == "tonal" or (not role and words & (MUSIC | {"backing", "base", "instrumental", "piano", "beat", "cori"})):
        return "backing"


def _sections(arr):
    end = min(arr["bars"], arr["end"]["bar"])
    spans = []
    sections = arr.get("sections")
    for name, span in sections.items() if isinstance(sections, dict) else ():
        if isinstance(span, list) and len(span) == 2 and all(type(v) in (int, float) for v in span):
            a, b = max(0, span[0]), min(end, span[1])
            if b > a:
                spans.append((name, a, b))
    if not spans:
        n = min(3, max(1, math.ceil(end / 4)))
        spans = [(None, i * end / n, (i + 1) * end / n) for i in range(n)]
    spans.sort(key=lambda x: x[1])
    indices = np.linspace(0, len(spans) - 1, min(len(spans), MAX_SECTIONS)).round().astype(int)
    return [dict(name=spans[i][0], bars=list(spans[i][1:])) for i in indices], len(spans) > MAX_SECTIONS


def _native_frames(duration):
    # soxr rounds positive half frames up. Duration was divided by the file
    # rate before reaching us, so allow one floating point step at the tie.
    return math.floor(math.nextafter(duration * MIX_SR, math.inf) + .5)


def _clips(arr, t, duration, *, with_pitch=False):
    """Expand only bounded scores. Clip times, offsets, playback speeds and amplitudes follow Mixer._add."""
    bar = A.bars_to_seconds(arr, 1)
    native = _native_frames(duration)
    if "stem" in t:
        duration = native / MIX_SR
        default = max(1, round(duration / bar))
        count = 0
        for p in t["parts"]:
            length = p.get("length_bars") or default
            if not (0 <= p["from"] < p["to"] <= min(1e6, arr["bars"] + 2) and length >= 1e-8):
                raise ValueError("Invalid stem placement")
            count += math.ceil((p["to"] - p["from"]) / length)
        if count > MAX_EVENTS:
            raise ValueError("Too many loops")
        for clip in A.iter_stem_loops(arr, t, duration):
            start = round(clip["t"] * MIX_SR)
            skip = round(clip.get("offset_s", 0) * MIX_SR)
            stop = start + native - skip
            if clip["cut_at"] is not None:
                stop = min(stop, round(clip["cut_at"] * MIX_SR))
            if skip >= 0 and stop > start:
                row = (start/MIX_SR, stop/MIX_SR, skip/MIX_SR, 1., clip["gain"])
                yield (*row, None) if with_pitch else row
        return
    # Custom tunings may open external files. Leave those to the engine.
    if t.get("tuning", arr.get("tuning")) not in (None, "12-tet"):
        raise ValueError("Nonstandard tuning")
    count = sum(len(p["hits"]) if "hits" in p else 16 * max(0, int(p["to"]) - int(p["from"])) for p in t["parts"])
    if count > MAX_EVENTS:
        raise ValueError("Too many notes")
    sound = arr["sounds"][t["sound"]]
    root = sound.get("root_midi")
    events = A.track_events(arr, t)
    for i, event in enumerate(events):
        # Silent triggers can still choke a preceding hit. Never try to retune
        # them or a hit with an empty gate, even for the score-only inspection.
        if not math.isfinite(event["vel"]):
            raise ValueError("Invalid velocity")
        if not event["vel"] or (not event["align_end"] and A.written_gate(events, i, MIX_SR) == 0):
            continue
        st = event["note"] - root if root is not None and event["note"] is not None else 0.
        if not abs(st) <= (48 if with_pitch else 24):
            raise ValueError("Extreme transposition")
        speed = 2 ** (st / 12) if abs(st) >= .001 else 1.
        length = math.floor(native / speed + .5)
        t0 = event["t"] - (length / MIX_SR if event["align_end"] else 0)
        start = max(0, round(t0 * MIX_SR))
        stop = start + length
        if event["max_s"]:
            stop = min(stop, round((t0 + event["max_s"]) * MIX_SR))
        if event["choke"] and i + 1 < len(events):
            stop = min(stop, round(events[i + 1]["t"] * MIX_SR))
        if stop > start:
            gain = event["vel"] * 10 ** (sound.get("gain_db", 0) / 20)
            row = (start/MIX_SR, stop/MIX_SR, 0., speed, gain)
            yield (*row, event["note"] if root is not None else None) if with_pitch else row


def _windows(left, right, lo, hi):
    """Sample co-written material at both ends and, for longer sections, near the middle."""
    i = j = 0
    spans = []
    while i < len(left) and j < len(right):
        a, b = left[i][:2]
        c, d = right[j][:2]
        if max(lo, a, c) < min(hi, b, d):
            spans.append((max(lo, a, c), min(hi, b, d)))
        if b <= d:
            i += 1
        else:
            j += 1
    if spans:
        first, last = spans[0][0], max(end for _, end in spans)
        length = min(2., hi - lo)
        start = min(first, hi - length)
        yield start, length
        mid = (first + last) / 2
        nearest = min((max(a, min(mid, b)) for a, b in spans), key=lambda x: abs(x - mid))
        if start + length < nearest < last - length:
            yield nearest - length / 2, length
        if last > start + length + .01:
            yield last - length, length


def _fade_slice(x, offset, stride, length, attack, release):
    """Sample the original 48 kHz ramps, even when only part of a fade is in view."""
    if release:
        first = length - release
        i = max(0, (first - offset + stride - 1) // stride)
        if i < len(x):
            ramp = np.linspace(1., 0., release)
            x[i:] *= ramp[offset + i*stride - first::stride][:len(x)-i, None]
    if offset < attack:
        ramp = np.linspace(0., 1., attack)[offset::stride][:len(x)]
        x[:len(ramp)] *= ramp[:, None]


def _native_region(at, count, rate, speed):
    """Align the file, decoded and pitched clocks. Return file bounds and local trim."""
    if speed == 1 and rate == MIX_SR:
        return at, at+count, 0
    # Match the two VHQ conversions in the mixer. An irrational pitch ratio
    # needs the original onset. Never round a pitch-dependent seek to a new phase.
    numerator, denominator = speed.as_integer_ratio()
    unit = math.lcm(MIX_SR // math.gcd(rate, MIX_SR), numerator)
    pad = round(.05 * MIX_SR * max(1., speed))
    base = max(0, math.floor(at * speed) - pad) // unit * unit
    stop = math.ceil((at + count) * speed) + pad
    return base * rate // MIX_SR, math.ceil(stop * rate / MIX_SR), at - base * denominator // numerator


def _audio(path, track, clips, start, duration, sr=SR):
    # Diagnosis uses every fourth mixer frame, processor comparisons every frame.
    if sr not in (SR, MIX_SR):
        raise ValueError("Unsupported probe rate")
    stride = MIX_SR // sr
    first = round(start * MIX_SR)
    out = np.zeros((round(duration * sr), 2))
    release_ms = track.get("release_ms", 4) if "sound" in track else 4
    if not 0 <= release_ms <= 250:
        raise ValueError("Invalid sample release")
    max_release = round(release_ms * MIX_SR / 1000)
    with sf.SoundFile(path) as f:
        rate = f.samplerate
        if not (8000 <= rate <= 192000 and 1 <= f.channels <= 2):
            raise ValueError("Unsupported audio")
        native = _native_frames(f.frames / rate)
        budget, reads = MAX_READ * rate, 0
        for onset, end, skip, speed, gain in clips:
            a, b, trim = (round(t * MIX_SR) for t in (onset, end, skip))
            lo = max(0, (a - first + stride - 1) // stride)
            hi = min(len(out), (b - first + stride - 1) // stride)
            if hi <= lo:
                continue
            offset = first + lo*stride - a
            if sr == MIX_SR:
                at, stop, local = _native_region(trim+offset, hi-lo, rate, speed)
            else:
                at = round((trim + offset*speed) * rate / MIX_SR)
                stop = at + round((hi-lo) * speed * rate / sr)
            frames = min(f.frames, stop) - at
            if frames <= 0:
                if sr == MIX_SR:
                    raise ValueError("Incomplete audio probe")
                continue
            budget -= frames
            reads += 1
            if budget < 0 or reads > 48:
                raise ValueError("Dense polyphony")
            f.seek(at)
            x = f.read(frames, dtype="float64" if sr == MIX_SR else "float32", always_2d=True)
            if len(x) != frames:
                raise ValueError("Incomplete audio probe")
            if sr == MIX_SR:
                decoded = resample(x.T, rate)
                x = resample(decoded, MIX_SR * speed).T[local:local+hi-lo]
                if len(x) != hi-lo:
                    raise ValueError("Incomplete audio probe")
                del decoded
            elif rate * speed != sr:
                x = soxr.resample(x, rate * speed, sr)[:hi-lo]
            length = b - a
            release = min(max_release, length) if length < math.floor(native / speed + .5) - trim else 0
            attack = min(round(.005*MIX_SR), length) if trim else 0
            _fade_slice(x, offset, stride, length, attack, release)
            out[lo:lo+len(x)] += gain * x
    if not np.isfinite(out).all():
        raise ValueError("Bad audio")
    return pan(out.T, track.get("pan", 0)).T * 10 ** (track.get("gain_db", 0) / 20)


def _evidence(left, right, goal, start, bar):
    """Hann-windowed mean stereo band powers and channel-aware spectral intersection in 100 ms frames."""
    n = len(left) // FRAME
    if not n:
        return None
    data = np.stack([left, right])[:, :n * FRAME].reshape(2, n, FRAME, 2)
    power = (data ** 2).mean(axis=(2, 3))
    # Signals that alternate inside a frame do not count as simultaneous.
    sub = (data.reshape(2, n, 10, FRAME // 10, 2) ** 2).mean(axis=(3, 4))
    common = np.all(sub > np.maximum(1e-6, power[:, :, None] * .03), axis=0).sum(axis=1)
    window = np.hanning(FRAME)
    spec = np.abs(np.fft.rfft(data * window[None, None, :, None], axis=2)) ** 2 / (FRAME * (window ** 2).sum())
    freq = np.fft.rfftfreq(FRAME, 1 / SR)
    best = None
    for low, high in BANDS[goal]:
        part = spec[:, :, (freq >= low) & (freq < high)]
        band = part.sum(axis=(2, 3))
        norm = part / np.maximum(1e-20, band[:, :, None, None])
        shared = np.minimum(norm[0], norm[1]).sum(axis=(1, 2))
        strong = np.all(band >= np.maximum(1e-5, power * .015), axis=0)
        paired = strong & (shared >= .45) & (common >= 3) & (band[1] >= band[0] * .25)
        for a, b in np.flatnonzero(np.diff(np.r_[False, paired, False])).reshape(-1, 2):
            overlap = int(common[a:b].sum()) * 10
            if overlap < (30 if goal == "kick_bass" else 150):
                continue
            score = float((np.min(band[:, a:b], axis=0) * shared[a:b]).sum())
            if best and best[0] >= score:
                continue
            levels = 10 * np.log10(band[:, a:b].mean(axis=1))
            span = [start + a / 10, start + b / 10]
            best = score, dict(band_hz=[low, high], focus_dbfs=round(float(levels[0]), 1),
                               competing_dbfs=round(float(levels[1]), 1), overlap_ms=overlap,
                               spectral_overlap=round(float(shared[a:b].mean()), 2),
                               seconds=[round(float(t), 4) for t in span], bars=[round(float(t / bar), 4) for t in span],
                               flags=["possible_masking"])
    return best


def context(arr, paths, rows):
    """Rows outside the explicit scope are never opened or paired."""
    sections, limited = _sections(arr)
    bar = A.bars_to_seconds(arr, 1)
    roles, tracks, clips = {}, {}, {}
    for track in arr["tracks"]:
        tid = track["id"]
        if tid in paths:
            roles.setdefault(_role(arr, track), []).append(tid)
            tracks[tid] = track
    holds = {row["id"]: row["hold"] for row in rows if row.get("hold")}
    findings, pairs, skipped = [], [], set()
    for goal in BANDS:
        a, b = goal.split("_")
        members = product(roles.get(a, []), roles.get(b, []))
        for i, ids in enumerate(members):
            if i >= MAX_PAIRS:
                limited = True
                break
            pair = dict(goal=goal, focus=ids[0], competing=ids[1])
            checks = dict(**pair, windows=0)
            pairs.append(checks)
            try:
                for tid in ids:
                    if tid not in clips:
                        info = sf.info(paths[tid])
                        clips[tid] = sorted(_clips(arr, tracks[tid], info.frames / info.samplerate))
                for section in sections:
                    best = None
                    lo, hi = (v * bar for v in section["bars"])
                    for start, duration in _windows(clips[ids[0]], clips[ids[1]], lo, hi):
                        audio = [_audio(paths[tid], tracks[tid], clips[tid], start, duration) for tid in ids]
                        checks["windows"] += 1
                        result = _evidence(*audio, goal, start, bar)
                        if result and (not best or result[0] > best[0]):
                            best = result
                    if best:
                        evidence = dict(**pair, section=section["name"], **best[1])
                        blocked = {tid: holds[tid] for tid in ids if tid in holds}
                        if blocked:
                            evidence["hold"] = "review_pair_before_processing"
                            evidence["holds"] = blocked
                        findings.append((best[0], evidence))
            except (OSError, ValueError, RuntimeError, RocciaError, OverflowError):
                skipped.update(ids)
                checks["partial"] = True
    findings.sort(key=lambda item: -item[0])
    return dict(sections=sections, pairs=pairs, findings=[row for _, row in findings], limited=limited,
                partial_tracks=sorted(skipped), scope="12 kHz dry estimates with score gains, balance, pitch and fades. "
                "Before inserts, automation, buses and sidechain. Possible masking requires an in-context listening check.")
