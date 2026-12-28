"""Small, read-only A/B probes of a saved or live phrase, before mastering."""
from __future__ import annotations

import json
import math

import numpy as np
import soundfile as sf

from ..core.audio import SR, resample, to_stereo
from ..core.errors import RocciaError
from ..engine import arrangement as A
from ..engine.mixer import Mixer
from ..measure.loudness import SILENCE, integrated_lufs
from ..measure.rhythm import bounce
from ..measure.spectrum import band_balance
from . import mix_review
from .multiverse import _hash, _project, _require, _scope, _span

MAX_SECONDS = 8
MAX_TRACKS = 64
PREROLL = SR // 4
LOOKAHEAD = SR // 4 + 2   # a note's release can start before the window ends
LIMIT = "Choose a shorter or less dense phrase. No incomplete comparison was returned."


def _stamp(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


def _snapshot(root, version):
    if version != "live":
        return mix_review.snapshot(root, version)[0], None
    path = root / "arrangements/live.json"
    _require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 32 * 1024**2, "Missing local draft")
    raw = json.loads(path.read_bytes())
    _require(isinstance(raw, dict) and isinstance(raw.get("meta"), dict), "Invalid live draft")
    rev = ((raw.get("meta") or {}).get("roccia_live") or {}).get("revision")
    _require(raw.get("schema") == A.SCHEMA and type(rev) is int and rev > 0, "Invalid live revision")
    return raw, rev


class _Window(Mixer):
    """Reuse the sampler and track automation. Never allocate a whole-song bus."""

    def __init__(self, arr, first, last, post_bus=False):
        super().__init__(arr)
        self.post_bus = post_bus
        self.trigger_frames = {}
        self.trigger_events = {}
        self.first = max(0, first - PREROLL)
        if post_bus:
            from .bus_probe import CONTEXT
            # Align 0.5 ms compressor frames to the song clock.
            self.first = max(0, first - CONTEXT) // (SR//2000) * (SR//2000)
        self.trim = first - self.first
        self.last = last
        self.n = last - self.first
        self.budget = 420 * SR

    def _charge(self, frames):
        self.budget -= frames
        _require(self.budget >= 0, LIMIT)

    def events(self, track):
        _require(track.get("tuning", self.arr.get("tuning")) in (None, "12-tet"), "Use standard tuning for passage probes")
        _require(0 <= track.get("release_ms", 4) <= 250, "Check the sample release")
        for part in track["parts"]:
            if "hits" not in part:
                pattern = part["pattern16"]
                patterns = pattern if isinstance(pattern, list) else [pattern]
                _require(patterns and all(len(pat) == 16 for pat in patterns), "Use 16 steps per pattern")
        count = sum(len(p["hits"]) if "hits" in p else 16 * max(0, int(p["to"]) - int(p["from"])) for p in track["parts"])
        _require(count <= 8192, LIMIT)
        events = A.track_events(self.arr, track)
        if self.post_bus:
            self.trigger_frames[track["id"]] = [int(e["t"]*SR) for e in events if not e["align_end"]]
        return events

    def _samples(self, track, f):
        _require(0 < f.frames <= f.samplerate * 30, "Use a stem for long recordings")
        events = self.trigger_events.pop(track["id"], None)
        if events is None:
            events = self.events(track)
        root = self.arr["sounds"][track["sound"]].get("root_midi")
        selected, pitches = [], set()
        cached_frames = 0
        anchor = self.first
        for i, ev in enumerate(events):
            note = ev["note"]
            st = note-root if root is not None and note is not None else 0
            _require(math.isfinite(st) and abs(st) <= 48, "Out-of-range sample transposition")
            frames = math.ceil(f.frames * SR / f.samplerate / (2**(st/12) if abs(st) >= .001 else 1)) + 2
            start = max(0, round(ev["t"] * SR) - (frames if ev["align_end"] else 0))
            if start >= self.last or start + frames + 3 <= self.first:
                continue
            _require(frames <= 32 * SR + 2 and len(selected) < 1024, LIMIT)
            if st not in pitches:
                cached_frames += frames
                _require(cached_frames <= 80 * SR, LIMIT)
                self._charge(frames)
                pitches.add(st)
            self._charge(min(frames, self.last-start+LOOKAHEAD))
            # Preserve the next attack even when it lies outside the crop.
            if ev["choke"] and i+1 < len(events):
                selected.append(dict(ev, choke=False))
                selected[-1]["_until"] = events[i+1]["t"]
            else:
                selected.append(dict(ev))
            anchor = min(anchor, max(0, start - 2))
        if not selected:
            return None
        self._charge(math.ceil(f.frames * SR / f.samplerate))
        source = resample(to_stereo(f.read(always_2d=True).T), f.samplerate)
        for ev in selected:
            if "_until" in ev:
                gate = ev.pop("_until") - ev["t"]
                if ev["align_end"]:
                    shift = ev["note"]-root if root is not None and ev["note"] is not None else 0
                    gate += round(source.shape[1] / (2**(shift/12) if abs(shift) >= .001 else 1)) / SR
                if gate <= 0:
                    ev["vel"] = 0
                else:
                    ev["max_s"] = min(gate, ev["max_s"] or gate)
            ev["t"] -= anchor / SR
        self.buses.clear()
        self.n = self.last - anchor + LOOKAHEAD
        self._add(track, "probe", source, selected)
        audio = self.buffer("probe")[:, self.first-anchor:self.last-anchor].copy()
        self.buses.clear()
        return audio

    def _stem(self, track, f):
        bar = self.bar
        count = 0
        for part in track["parts"]:
            length = part.get("length_bars") or max(1, round(f.frames / f.samplerate / bar))
            _require(length >= 1.e-8 and 0 <= part["from"] < part["to"] <= min(self.arr["bars"] + 2, 1.e6), LIMIT)
            count += math.ceil((part["to"] - part["from"]) / length)
        _require(count <= 8192, LIMIT)
        out = np.zeros((2, self.last - self.first))
        for loop in A.stem_loops(self.arr, track, f.frames / f.samplerate):
            onset = round(loop["t"] * SR)
            skip = round(loop.get("offset_s", 0) * SR)
            _require(skip >= 0, "Negative recording offset")
            natural = onset + round(f.frames * SR / f.samplerate) - skip
            stop = min(natural, round(loop["cut_at"] * SR)) if loop["cut_at"] is not None else natural
            lo, hi = max(self.first, onset), min(self.last, stop)
            if hi <= lo:
                continue
            # Keep source and output sample clocks on the same rational grid.
            unit = SR // math.gcd(SR, f.samplerate)
            at = skip + lo - onset
            base = max(0, (at - SR//10) // unit * unit)
            length = at - base + hi - lo + SR//10
            self._charge(length)
            f.seek(round(base*f.samplerate/SR))
            x = resample(to_stereo(f.read(math.ceil(length*f.samplerate/SR), always_2d=True).T), f.samplerate)
            x = x[:, at-base:at-base+hi-lo]
            _require(x.shape[1] == hi-lo, "Incomplete stem slice")
            if stop < natural:
                fade = min(round(.004*SR), stop-onset)
                start = max(lo, stop-fade)
                if start < hi:
                    x[:, start-lo:] *= np.linspace(1, 0, fade)[start-stop+fade:hi-stop+fade]
            if skip:
                fade = min(round(.005*SR), stop-onset)
                end = min(hi, onset+fade)
                if end > lo:
                    x[:, :end-lo] *= np.linspace(0, 1, fade)[lo-onset:end-onset]
            from ..core.dsp import pan
            out[:, lo-self.first:hi-self.first] += pan(x, track.get("pan", 0)) * (loop["gain"] * 10**(track.get("gain_db", 0)/20))
        return out

    def track(self, track, path):
        with sf.SoundFile(path) as f:
            _require(8000 <= f.samplerate <= 192000 and f.channels in (1, 2) and f.frames > 0, "Unsupported audio")
            x = self._stem(track, f) if "stem" in track else self._samples(track, f)
        if x is None:
            return None
        self.n = x.shape[1]
        if self.post_bus:
            from .bus_probe import apply_chain, inserts
            self.direct = x[:, self.trim:].copy()
            before, after = inserts(self, track)
            x = apply_chain(self, x, before)
        eq = [band for band in track.get("eq") or [] if band[1]]
        if eq:
            from ..engine.buses import process_bus
            x, _ = process_bus(track["id"], x, {"eq": eq})
        for au in track.get("automation") or []:
            if self.post_bus or au["type"] in ("volume", "pan", "hp", "lp"):
                _require(not au.get("v5_window"), "Legacy filter requires a full render")
                shift = self.first / SR / self.bar
                x = self._automate(x, dict(au, points=[[b-shift, v] for b, v in au["points"]]))
        if self.post_bus:
            x = apply_chain(self, x, after)
        _require(np.isfinite(x).all(), "Nonfinite source signal")
        return x if self.post_bus else x[:, self.trim:]


def _power(x):
    return float(np.mean(x*x))


def _ratio(num, den):
    return round(10*math.log10(max(1.e-12, num/den)), 2) if den > 1.e-12 else None


def _levels(x, bpm):
    level = integrated_lufs(x)
    if level == SILENCE:
        return {"status": "silent_or_gated"}
    low = band_balance(x, bands=[(30, 110)])[0]
    movement = bounce(x, bpm) if low > -45 and _power(x.mean(0)) > 1.e-8 and x.shape[1] >= 120*SR/bpm else None
    return dict(status="ok", lufs=round(level, 2), peak_dbfs=round(20*math.log10(float(np.abs(x).max())), 2),
                mono_db=_ratio(_power(x.mean(0)), _power(x)), low_bounce_db=None if movement is None else round(movement, 2))


def _frames(x):
    """Stereo power per 50 ms frame and octave band. Never null anti-phase stereo by summing channels."""
    size = SR//20
    blocks = np.pad(x, ((0, 0), (0, -x.shape[1] % size))).reshape(2, -1, size)
    # Frames do not overlap. A taper here would suppress on-grid transients at every boundary.
    power = np.abs(np.fft.rfft(blocks))**2
    edges = [1, 3, 6, 12, 25, 50, 100, 200, 400, 800, size//2+1]
    return np.stack([power[:, :, a:b].sum((0, 2)) for a, b in zip(edges, edges[1:], strict=False)], axis=1)


def _contrast(focus, backing, remove, start, bar, direct=None, alternate=None):
    """Quantify competing energy, not subjective masking or musical quality."""
    target = _frames(focus)
    energy = target.sum(1)
    if _power(focus) < 1.e-10 or not energy.max():
        if direct is not None and _power(direct) >= 1.e-10:
            return dict(status="focus_suppressed")
        return dict(status="focus_silent")
    active = energy >= energy.max()*1.e-4
    if direct is not None:
        notes = _frames(direct).sum(1)
        if _power(direct) < 1.e-10 or not notes.max():
            return dict(status="focus_silent", tail_only=True)
        active &= notes >= notes.max()*1.e-4
        if not active.any():
            return dict(status="no_direct_overlap")
    weights = target / np.maximum(energy[:, None], 1.e-30)
    a = (_frames(backing + remove)*weights).sum(1)
    b = (_frames(backing)*weights).sum(1)
    t = (target*weights).sum(1)
    simultaneous = active & ((_frames(remove)*weights).sum(1) > t*1.e-4)
    def duration(mask):
        samples = np.minimum(SR//20, focus.shape[1] - np.flatnonzero(mask) * (SR//20))
        return round(float(samples.sum()) * 1000 / SR)
    result = dict(status="ok", focus_ms=duration(active), shared_band_ms=duration(simultaneous),
                  focus_over_backing_db=_ratio(t[active].sum(), a[active].sum()))
    if alternate is not None:
        # The same mute can release a compressor on the lead as well as on its backing.
        changed = (_frames(alternate)*weights).sum(1)
        result["focus_change_db"] = _ratio(changed[active].sum(), t[active].sum())
        result["focus_over_backing_after_db"] = _ratio(changed[active].sum(), b[active].sum())
    if simultaneous.any():
        i = int(np.argmax(np.where(simultaneous, abs(a-b), -1)))
        result.update(listen_bar=round((start+i*.05)/bar, 3),
                      backing_change_db=_ratio(b[active].sum(), a[active].sum()))
    return result


def probe(project_dir, version, bars, tracks=None, without=None, post_bus=False):
    """Compare the same signal twice from a single read, with a virtual mute after track processing."""
    from .diagnosis import _source
    root = _project(project_dir)
    raw, revision = _snapshot(root, version)
    fingerprint = _hash(raw)
    arr = A.load(raw, str(root))
    _require(isinstance(bars, list) and len(bars) == 2, "Use bars=[start,end], zero-based, end excluded")
    _span(*bars, min(arr["bars"], arr["end"]["bar"]))
    _require(0 < arr["bpm"] <= 500, "Invalid tempo")
    bar = A.bars_to_seconds(arr, 1)
    start, stop = [round(b*bar*SR) for b in bars]
    _require(.4*SR <= stop-start <= MAX_SECONDS*SR, "Choose 0.4 to 8 seconds of complete audio")
    _scope(tracks)
    _scope(without)
    focus, omit = set(tracks or []), set(without or [])
    _require(not focus & omit and max(len(focus), len(omit)) <= 8, "Use separate focus and without IDs, up to 8 each")
    rows = [t for t in arr["tracks"] if not t.get("mute") and t.get("parts")]
    ids = {t["id"] for t in rows}
    _require(len(ids) == len(rows) and len(ids) <= MAX_TRACKS and focus | omit <= ids, "Check active track IDs (64 tracks max)")
    reader = _Window(arr, start, stop, post_bus)
    active, ignored, stamps = [], [], {}

    def read(track):
        key = track["id"]
        ref = track.get("stem") or arr["sounds"][track["sound"]]["file"]
        path = _source(root, ref)
        _require(path is not None, f"Unavailable source for {key}. No partial mix compared.")
        stamps.setdefault(path, _stamp(path))
        try:
            signal = reader.track(track, path)
        except (ValueError, KeyError, TypeError, ArithmeticError, RuntimeError, OSError) as exc:
            raise RocciaError(f"Cannot probe {key}: {exc}") from exc
        if signal is not None and np.any(signal[:, reader.trim:] if post_bus else signal):
            active.append(key)
            has_inserts = any(not step.get("bypass") and step.get("mix", 1) for step in track.get("inserts") or [])
            if not post_bus and (has_inserts or any(a["type"] == "reverb" for a in track.get("automation") or [])):
                ignored.append(key)
        return signal

    if post_bus:
        from .bus_probe import compare
        full, reduced, lead, backing, remove, direct, details = compare(reader, rows, focus, omit, read)
    else:
        direct = None
        lead, backing, remove = np.zeros((3, 2, stop-start))
        for track in rows:
            signal = read(track)
            if signal is not None:
                key = track["id"]
                group = lead if key in focus else remove if key in omit else backing
                group += signal
        full, reduced = lead+backing+remove, lead+backing
        details = dict(scope="48 kHz track balance, EQ and filter automation with 250 ms context. Excludes inserts, sends, buses, "
                             "sidechain, tape stops and mastering. Overlap is a listening cue, not a quality score.")
    _require(all(_stamp(path) == old for path, old in stamps.items()) and _hash(_snapshot(root, version)[0]) == fingerprint,
             "Score or audio changed during the comparison. Retry on the current revision.")
    a = _levels(full, arr["bpm"])
    result = dict(version=version, bars=bars, active_tracks=len(active), with_all=a, fingerprint=fingerprint, **details)
    if revision:
        result["revision"] = revision
    if ignored:
        result["unheard_fx"] = ignored
    if focus:
        result["focus"] = sorted(focus)
        alternate = reduced-backing if post_bus and omit else None
        result["competition"] = _contrast(lead, backing, remove, start/SR, bar, direct, alternate)
    if omit:
        b = _levels(reduced, arr["bpm"])
        result.update(without=sorted(omit), with_mute=b, muted_active=sorted(omit.intersection(active)))
        if "lufs" in a and "lufs" in b:
            target = min(a["lufs"], b["lufs"])
            ga, gb = target-a["lufs"], target-b["lufs"]
            x, y = full*10**(ga/20), reduced*10**(gb/20)
            result["matched"] = dict(gain_db=[round(ga, 2), round(gb, 2)],
                                     residual_vs_full_db=_ratio(_power(x-y), _power(x)))
        else:
            result["matched"] = {"status": "silent_or_gated"}
    return result
