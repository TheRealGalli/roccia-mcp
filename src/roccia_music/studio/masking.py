"""Small aligned dry windows, never a full render or an inference from track names alone."""
from __future__ import annotations

import math
import re
from itertools import product

import numpy as np
import soundfile as sf
import soxr

from ..core.dsp import pan
from ..core.errors import RocciaError
from ..engine import arrangement as A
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
    if words & {"kick", "cassa", "bd", "grancassa"}:
        return "kick"
    if words & {"bass", "sub", "808", "basso", "subbass"}:
        return "bass"
    if words & (MUSIC | {"backing", "base", "instrumental", "piano", "beat", "cori"}):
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


def _clips(arr, t, duration, *, with_pitch=False):
    """Expand only bounded scores. Clip times, offsets, playback speeds and amplitudes follow Mixer._add."""
    bar = A.bars_to_seconds(arr, 1)
    if "stem" in t:
        default = max(1, round(duration / bar))
        count = 0
        for p in t["parts"]:
            length = p.get("length_bars") or default
            if not (0 <= p["from"] < p["to"] <= min(1e6, arr["bars"] + 2) and length >= 1e-8):
                raise ValueError("Invalid stem placement")
            count += math.ceil((p["to"] - p["from"]) / length)
        if count > MAX_EVENTS:
            raise ValueError("Too many loops")
        for clip in A.stem_loops(arr, t, duration):
            start, skip = clip["t"], clip.get("offset_s", 0)
            stop = min(start + duration - skip, clip["cut_at"] or math.inf)
            if skip >= 0 and stop > start:
                row = (start, stop, skip, 1., clip["gain"])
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
        speed = 2 ** ((event["note"] - root) / 12) if root is not None and event["note"] is not None else 1.
        # Score-only checks never resample. Bound aligned audio probes more tightly.
        limit = 16 if with_pitch else 4
        if not 1 / limit <= speed <= limit:
            raise ValueError("Extreme transposition")
        start = event["t"] - (duration / speed if event["align_end"] else 0)
        stop = max(0, start) + duration / speed
        if event["max_s"]:
            stop = min(stop, start + event["max_s"])
        if event["choke"] and i + 1 < len(events):
            stop = min(stop, events[i + 1]["t"])
        if stop > max(0, start) and event["vel"] > 0:
            row = (max(0, start), stop, 0., speed, event["vel"] * 10 ** (sound.get("gain_db", 0) / 20))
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


def _audio(path, track, clips, start, duration, sr=SR):
    out = np.zeros((round(duration * sr), 2))
    budget, reads = MAX_READ, 0
    with sf.SoundFile(path) as f:
        if not (8000 <= f.samplerate <= 192000 and 1 <= f.channels <= 2):
            raise ValueError("Unsupported audio")
        for onset, end, skip, speed, gain in clips:
            lo, hi = max(start, onset), min(start + duration, end)
            if hi <= lo:
                continue
            budget -= (hi - lo) * speed
            reads += 1
            if budget < -1e-6 or reads > 48:
                raise ValueError("Dense polyphony")
            f.seek(round((skip + (lo - onset) * speed) * f.samplerate))
            x = f.read(round((hi - lo) * speed * f.samplerate), dtype="float32", always_2d=True)
            if not len(x):
                continue
            x = soxr.resample(x, f.samplerate * speed, sr)
            pos = round((lo - start) * sr)
            dest = out[pos:pos + len(x)]
            dest += gain * x[:len(dest)]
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
                partial_tracks=sorted(skipped), scope="Aligned dry excerpts with score gains, balance and pitch. "
                "Before inserts, automation, buses and sidechain. Possible masking requires an in-context listening check.")
