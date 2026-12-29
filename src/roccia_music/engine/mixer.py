"""Mixer: places sounds/stems on buses, sidechain, tape stops. Port of class Monta (original engine).

Behaviour to preserve from the original (tested by acceptance tests):
  * buffer length = (bars + 2) bars; hits placed at round(t * SR);
  * sample retune by resampling (pitch+length) from root_midi to note; cache per semitone offset;
  * choke: a hit ends where the next hit of the same track starts (4 ms default fade); max_s caps length;
  * align_end: the sound is placed so it ENDS at the hit time;
  * stems loop every length_bars from "from", last loop cut at "to" (4 ms fade);
  * automation: track rendered to a temporary bus, then in order: filtered with core.dsp.svf_automated ("lp"/"hp"),
    volume in dB, pan (balance law) and a reverb send whose level moves ("reverb"), summed into its bus;
  * sidechain: gain curve 1 -> 10^(db/20) with exponential release, 2 ms pre-attack, applied to destination buses;
  * tape stops via core.dsp.varispeed_stop (rate 1 -> 0 over `steps`, 30 ms fade to zero at the end); then silence
    for the optional `silence_steps` (the rest of the stop window, filled by fx/sd buses).
"""
from __future__ import annotations

from collections import OrderedDict
from collections.abc import Callable
from typing import NamedTuple

import numpy as np

from ..core import dsp
from ..core.audio import SR, _file_stamp, load
from ..core.errors import RocciaError
from . import arrangement as A
from .track_cache import TrackAudio, TrackCache, fingerprint
from .vocal_layers import sculpt_indices

_TMP = "__track__"
PITCH_CACHE_BYTES = 64 * 1024**2  # Repeated pitches of one track, separate from the render cache.


class SampleReader(NamedTuple):
    """Lazy stereo source on the mixer clock. Read only the audible [start, stop) slice."""
    frames: int
    read: Callable[[int, int], np.ndarray]


def trigger_frame(seconds):
    """Use the same sample clock as Mixer.place, including pickups before time zero."""
    try:
        return max(0, round(seconds * SR))
    except (ValueError, OverflowError, TypeError) as error:
        raise RocciaError("Expected a finite sidechain trigger time") from error


def sidechain_envelope(frames, db, release_ms, *, first, last, total):
    """Evaluate the gain on [first, last) directly, retaining attacks from outside the cut."""
    attack = round(.002 * SR)
    tau = max(.25, release_ms / 1000 * SR)
    # A release much longer than the song never reaches its terminal taper.
    length = int(4 * tau) if tau <= total else total * 4
    hits = sorted({i for i in frames if 0 <= i < total and first - length < i < last + attack})
    if not hits:
        return None
    gain = np.ones(last - first)
    deep = 10 ** (db / 20)
    ramp = np.linspace(1., deep, attack, endpoint=False)
    fade = min(attack, length // 8)

    def tail(a, b):
        # Keep the exponential, easing the small remaining gain difference to zero at four time constants.
        t = np.arange(a, b)
        depth = (1 - deep) * np.exp(-t / tau)
        if fade and b > length - fade:
            j = max(0, length - fade - a)
            depth[j:] *= .5 - .5 * np.cos(np.pi * (length - t[j:]) / fade)
        return 1 - depth

    # Only the latest release and nearest upcoming attack can win the minimum.
    # Cache the common prefix, then generate longer tails in bounded blocks.
    block = 65536
    prefix = tail(0, min(length, block, last - first))
    prev = first
    for j, i in enumerate(hits):
        lo, hi = max(prev, i - attack), min(i, last)
        if lo < hi:
            part = gain[lo-first:hi-first]
            np.minimum(part, ramp[lo-i+attack:hi-i+attack], out=part)
        end = min(i + length, hits[j+1] if j+1 < len(hits) else last, last)
        for start in range(max(first, i), end, block):
            stop = min(start + block, end)
            gain[start-first:stop-first] = prefix[:stop-start] if start == i else tail(start-i, stop-i)
        prev = max(first, i)
    return gain


class Mixer:
    def __init__(self, arr: dict, project_dir: str | None = None, *, cache: TrackCache | None = None):
        """arr: a loaded (arrangement.load) arrangement."""
        self.arr = arr
        self.cache = cache
        self.stats = {"reused": [], "rendered": []}
        self.project_dir = A.project_dir_of(arr, project_dir)
        self.buses: dict[str, np.ndarray] = {}
        self.hits: dict[str, list[float]] = {}   # track id -> hit times (s), used by sidechain
        self.bar = A.bars_to_seconds(arr, 1)
        self.step = self.bar / 16
        self.first = 0  # Absolute frame of the first bus sample.
        self._full_frames = None  # Passage readers retain the original limit when shortening the bus.
        self.n = int((arr["bars"] + 2) * self.bar * SR)
        self.sources: dict[str, str] = {}        # ref -> resolved path (for manifests / licence audit)

    # ------------------------------------------------------------------ helpers
    def buffer(self, name: str) -> np.ndarray:
        if name not in self.buses:
            self.buses[name] = np.zeros((2, self.n))
        return self.buses[name]

    def place(self, bus: str, x: np.ndarray | SampleReader, t: float, g: float, pan: float = 0.0,
              until: float | None = None, capture: TrackAudio | None = None, skip: int = 0,
              release_ms: float = 4, source_key=None) -> None:
        # Round on the song clock. Rounding relative seconds can move a half-sample
        # by a frame. Compute fades on the whole clip before intersecting the bus.
        onset = round(t * SR)
        last = self.first + self.n
        if onset >= last:
            return
        limit = self.n if self._full_frames is None else self._full_frames
        frames = x.frames if isinstance(x, SampleReader) else x.shape[1]
        length = max(0, min(frames - skip, limit - onset))
        release = 0
        if until is not None:
            m = max(0, round(until * SR) - onset)
            if m < length:
                length = m
                release = min(m, round(release_ms * SR / 1000))
        attack = min(round(.005 * SR), length) if skip else 0
        lo, hi = max(0, self.first - onset), min(length, last - onset)
        dest = self.buffer(bus)
        if hi <= lo:
            return
        x = x.read(skip+lo, skip+hi) if isinstance(x, SampleReader) else x[:, skip+lo:skip+hi]
        i, n = onset + lo - self.first, hi - lo
        if capture is not None:
            # A released pitch buffer may have its Python id reused by another pitch.
            source = object() if source_key is None else source_key
            token = (source, skip, lo, n, length, release, g, pan)
            repeat = capture.record_repeat(i, token, n * 2 * 8)
            if repeat is not None:
                dest[:, i:i+n] += repeat
                return
            if capture.full:
                capture = None
        # A cache entry owns its whole scaled clip. All other placements need only
        # one scratch block, unless source and destination overlap.
        block = n if capture is not None or np.may_share_memory(x, dest) else 65536
        release_start = length - release - lo
        tail = np.linspace(1., 0., release) if n > release_start else None
        balance = dsp.pan_gains(pan) if pan else None
        for start in range(0, n, block):
            stop = min(start + block, n)
            part = x[:, start:stop]
            # Keep the original operation order: release, balance, gain, trim fade.
            if tail is not None and stop > release_start:
                part = part.copy()
                a = max(start, release_start)
                part[:, a-start:] *= tail[a-release_start:stop-release_start]
                if balance is not None:
                    part *= balance
                part *= g
                scaled = part
            elif balance is not None:
                scaled = part * balance
                scaled *= g
            else:
                scaled = g * part
            if not start and lo < attack:
                fade_end = min(attack, hi)
                scaled[:, :fade_end-lo] *= np.linspace(0., 1., attack)[lo:fade_end]
            dest[:, i+start:i+stop] += scaled
            if capture is not None:
                capture.append(i, scaled, token)
    # ------------------------------------------------------------------ tracks
    def add_track(self, track: dict) -> None:
        if track.get("mute"):
            return
        sound = self.arr["sounds"][track["sound"]] if "sound" in track else None
        ref = sound["file"] if sound else track["stem"]
        path = self.sources[ref] = A.resolve_ref(ref, self.project_dir)
        events = A.track_events(self.arr, track) if sound else None
        if events is not None:
            self.hits[track["id"]] = [e["t"] for e in events if not e["align_end"]]
        # Legacy scores retain their original insert order. V8 places the Forma
        # rack after the track EQ and automation, as in the browser.
        meta = self.arr.get("meta")
        racks = meta.get("roccia_rack") if isinstance(meta, dict) else None
        rack = racks.get(track["id"]) if isinstance(racks, dict) else None
        block = sculpt_indices(self.arr, track)
        split = block.start if block and isinstance(rack, dict) and rack.get("order") == "post_eq" else None
        cache_track = track if split is None else {**track, "_post_eq": split}
        stamp = _file_stamp(path) if self.cache else None
        key = fingerprint(path, cache_track, sound, events, self.bar, self.n) if self.cache else None
        bus = track["bus"]
        if key is not None:
            cached = self.cache.get(key)
            if cached is not None and _file_stamp(path) == stamp:
                cached.mix_into(self.buffer(bus))
                self.stats["reused"].append(track["id"])
                return
        self.stats["rendered"].append(track["id"])
        capture = TrackAudio() if key is not None else None
        # The track cache already holds the processed audio. Do not retain decoded stems as well.
        source = load(path, cache=False)
        if capture is not None and _file_stamp(path) != stamp:
            capture = None  # the file changed during decoding
        eq = [band for band in track.get("eq") or [] if band[1]]
        if eq or track.get("automation") or track.get("inserts"):
            self.buses.pop(_TMP, None)
            self._add(track, _TMP, source, events)
            x = self.buses.pop(_TMP, None)
            if x is None:
                return
            if track.get("inserts"):
                from .inserts import chain
                if split != 0:
                    x = chain(track["inserts"][:split], self.arr["bpm"], x=x)
            if eq:
                # The same bells as bus EQ, but only on the current track.
                # Apply after retuning the samples and before any reverb send.
                from .buses import process_bus
                x, _ = process_bus(track["id"], x, {"eq": eq})
            x = self._automations(x, track.get("automation") or [])
            if split is not None:
                x = chain(track["inserts"][split:], self.arr["bpm"], x=x)
            self.buffer(bus)[:] += x
            if capture is not None:
                capture.append(0, x)
        else:
            self._add(track, bus, source, events, capture)
        if capture is not None:
            self.cache.put(key, capture)

    def _curve_blocks(self, points, first=0):
        """Straight lines on the absolute sample clock, held outside the written points."""
        pts = sorted((float(b) * self.bar, float(v)) for b, v in points)
        if not pts:
            raise RocciaError("Automation needs at least one control point")
        times, levels = np.asarray(pts, dtype=np.float64).T.copy()
        del pts
        step = 32768
        for start in range(0, self.n, step):
            end = min(start + step, self.n)
            seconds = np.arange(first + start, first + end, dtype=np.float64)
            seconds /= SR
            # Keep neighbours on each side and all duplicate points exactly on an edge.
            lo = max(0, times.searchsorted(seconds[0], side="left") - 1)
            hi = times.searchsorted(seconds[-1], side="right") + 1
            yield slice(start, end), np.interp(seconds, times[lo:hi], levels[lo:hi])

    def _curve(self, points: list) -> np.ndarray:
        """Materialize one control lane only when its samples are explicitly requested."""
        values = np.empty(self.n)
        for span, part in self._curve_blocks(points):
            values[span] = part
        return values

    def _automate(self, x: np.ndarray, au: dict) -> np.ndarray:
        return self._automations(x, (au,))

    def _automations(self, x, lanes, *, first=0):
        """Apply lanes in order. Only reuse a private gain buffer, never a caller's input."""
        owned = False
        for au in lanes:
            typ = au["type"]
            if typ in ("lp", "hp"):
                x = dsp.svf_automated(x, typ, [(b * self.bar, hz) for b, hz in au["points"]], au.get("q", .8),
                                      v5_window=au.get("v5_window", False), first_frame=first)
                owned = False
                continue
            if typ not in ("volume", "pan", "reverb"):
                raise ValueError(f"unknown automation type {typ!r}")
            if x.shape[-1] != self.n:
                raise RocciaError("Automation length does not match the track")
            shape = (2, self.n) if typ == "pan" else x.shape
            out = x if owned and typ != "reverb" and x.shape == shape else np.empty(shape)
            for span, c in self._curve_blocks(au["points"], first):
                if typ == "volume":
                    c /= 20
                    np.power(10., c, out=c)
                elif typ == "pan":
                    np.clip(c, -1, 1, out=c)
                    stereo = x if x.shape == shape else np.broadcast_to(x, shape)
                    np.multiply(stereo[0, span], np.minimum(1, 1 - c), out=out[0, span])
                    np.multiply(stereo[1, span], np.minimum(1, 1 + c), out=out[1, span])
                    del stereo
                    continue
                else:
                    np.clip(c, 0, 1, out=c)
                np.multiply(x[..., span], c, out=out[..., span])
            if typ == "reverb":
                # Process the whole send once so its tail crosses block and automation boundaries.
                from .buses import reverb_send
                rv = {"room": .85, "hp": 250, **(au.get("reverb") or {}), "wet": 1.}
                wet, _ = reverb_send(out, rv)
                np.subtract(wet, out, out=out)
                out += x
                del wet
            x, owned = out, True
            del out
        return x

    def _add(self, T: dict, bus: str, source: np.ndarray, ev: list | None,
             capture: TrackAudio | None = None) -> None:
        batch = object()  # Distinguish sources without retaining decoded or retuned audio.
        g0 = 10 ** (T.get("gain_db", 0) / 20)
        pan = T.get("pan", 0.0)
        if "stem" in T:
            x = source
            for lp in A.stem_loops(self.arr, T, x.shape[1] / SR):
                start = round(lp.get("offset_s", 0) * SR)
                if start >= x.shape[1]:
                    continue
                self.place(bus, x, lp["t"], g0 * lp["gain"], pan, until=lp["cut_at"], capture=capture, skip=start,
                           source_key=batch)
            return
        S = self.arr["sounds"][T["sound"]]
        source_gain = 10 ** (S.get("gain_db", 0) / 20)
        base = source if source_gain == 1. else None
        root = S.get("root_midi")
        last = {e["note"]: j for j, e in enumerate(ev)
                if e["note"] is not None and e["vel"]} if root is not None else {}
        cache = OrderedDict()
        used = 0
        for j, e in enumerate(ev):
            t = e["t"]
            start = round(max(0., t) * SR)
            aligned = e["align_end"]
            if not aligned and start >= self.first + self.n:
                continue
            until = ev[j + 1]["t"] if (e["choke"] and j + 1 < len(ev)) else e.get("_until")
            if not aligned and e["max_s"]:
                stop = t + e["max_s"]
                until = min(until, stop) if until is not None else stop
            gain = g0 * e["vel"]
            empty = not aligned and until is not None and round(until * SR) <= start
            if start < self.first + self.n and (not gain or empty):
                # Preserve bus presence for inserts and cache hits. Chokes and sidechain keys
                # still use the original event sequence, including muted triggers.
                self.buffer(bus)
                if capture is not None and not capture.steps:
                    capture.append(0, np.empty((2, 0)))
                continue

            if base is None:
                base = source * source_gain
            note = e["note"]
            st = note - root if note is not None and root is not None else 0.
            if abs(st) < .001:
                st, x = 0., base
            else:
                x = cache.pop(st, None)
                if x is None:
                    x = dsp.pitch_resample(base, st)
                else:
                    used -= x.nbytes
                if last.get(note, -1) > j and 0 < x.nbytes <= PITCH_CACHE_BYTES:
                    while used + x.nbytes > PITCH_CACHE_BYTES or len(cache) >= 4096:
                        used -= cache.popitem(last=False)[1].nbytes
                    cache[st] = x
                    used += x.nbytes
            if aligned:
                t -= x.shape[1] / SR
                if e["max_s"]:
                    stop = t + e["max_s"]
                    until = min(until, stop) if until is not None else stop
            self.place(bus, x, max(0., t), gain, pan, until=until, capture=capture,
                       release_ms=T.get("release_ms", 4), source_key=(batch, st))
            del x

    # ------------------------------------------------------------------ sidechain / tape stop
    def sidechain_curve(self, sc: dict) -> np.ndarray | None:
        db, release_ms = A.sidechain_parameters(sc, curve_only=True)
        frames = (trigger_frame(x) for k in dict.fromkeys(sc["from"]) for x in self.hits.get(k, []))
        return sidechain_envelope(frames, db, release_ms, first=0, last=self.n, total=self.n)

    def apply_sidechain(self, sc: dict) -> None:
        A.sidechain_parameters(sc)
        g = self.sidechain_curve(sc)
        if g is None:
            return
        for b in dict.fromkeys(sc["to"]):
            if b in self.buses:
                self.buses[b] *= g

    def apply_tape_stop(self, ts: dict, *, inplace: bool = False) -> None:
        i0, frames, hold = A.tape_stop_frames(ts, self.bar, SR)
        n = min(frames, self.n - i0)
        if n <= 0:
            return
        for b in A.tape_stop_targets(ts, self.buses):
            self.buses[b] = dsp.varispeed_stop(self.buses[b], i0, n, ts.get("shape", 1.6), inplace=inplace)
            if hold:   # 4 ms fade (the stop's high-pass leaves a small offset), then silence
                f = min(n, int(0.004 * SR))
                self.buses[b][:, i0 + n - f:i0 + n] *= np.linspace(1, 0, f)
                self.buses[b][:, i0 + n:i0 + n + hold] = 0.0

    def run(self) -> dict[str, np.ndarray]:
        """All tracks -> sidechains -> tape stops. Returns {bus name: (2, n) array} (unprocessed buses)."""
        # Only a fresh mix owns every bus. Cached clips and source samples are added into
        # these buffers, never assigned to them, so repeated stops can reuse their storage.
        owns_buses = not self.buses
        for t in self.arr["tracks"]:
            self.add_track(t)
        for sc in self.arr.get("sidechain") or []:
            self.apply_sidechain(sc)
        for ts in self.arr.get("tape_stops") or []:
            self.apply_tape_stop(ts, inplace=owns_buses)
        return self.buses
