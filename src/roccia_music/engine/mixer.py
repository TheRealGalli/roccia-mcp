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

import os

import numpy as np

from ..core import dsp
from ..core.audio import SR, load
from . import arrangement as A
from .track_cache import TrackAudio, TrackCache, fingerprint
from .vocal_layers import sculpt_indices

_TMP = "__track__"


def _source_stamp(path):
    stat = os.stat(path)
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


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
        self.n = int((arr["bars"] + 2) * self.bar * SR)
        self.sources: dict[str, str] = {}        # ref -> resolved path (for manifests / licence audit)

    # ------------------------------------------------------------------ helpers
    def buffer(self, name: str) -> np.ndarray:
        if name not in self.buses:
            self.buses[name] = np.zeros((2, self.n))
        return self.buses[name]

    def place(self, bus: str, x: np.ndarray, t: float, g: float, pan: float = 0.0,
              until: float | None = None, capture: TrackAudio | None = None, skip: int = 0,
              release_ms: float = 4) -> None:
        i = int(round(t * SR))
        if i >= self.n:
            return
        source = id(x)  # all source arrays stay alive in _add until the track is complete
        x = x[:, skip:skip + self.n - i]
        cut = False
        if until is not None:
            m = max(0, int(round(until * SR)) - i)
            if m < x.shape[1]:
                cut = True
                x = x[:, :m].copy()
                f = min(m, round(release_ms * SR / 1000))
                if f:
                    x[:, -f:] *= np.linspace(1, 0, f)
        if pan:
            x = dsp.pan(x, pan)
        scaled = g * x
        if skip:
            fade = min(round(.005 * SR), scaled.shape[1])
            scaled[:, :fade] *= np.linspace(0, 1, fade)
        self.buffer(bus)[:, i:i + x.shape[1]] += scaled
        if capture is not None:
            capture.append(i, scaled, (source, skip, x.shape[1], cut, g, pan))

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
        stamp = _source_stamp(path) if self.cache else None
        key = fingerprint(path, cache_track, sound, events, self.bar, self.n) if self.cache else None
        bus = track["bus"]
        if key is not None:
            cached = self.cache.get(key)
            if cached is not None:
                cached.mix_into(self.buffer(bus))
                self.stats["reused"].append(track["id"])
                return
        self.stats["rendered"].append(track["id"])
        capture = TrackAudio() if key is not None else None
        # Avoid the general audio cache, which keys only on mtime and retains decoded stems.
        source = load(path, cache=False)
        if capture is not None and _source_stamp(path) != stamp:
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
            for au in track.get("automation") or []:
                x = self._automate(x, au)
            if split is not None:
                x = chain(track["inserts"][split:], self.arr["bpm"], x=x)
            self.buffer(bus)[:] += x
            if capture is not None:
                capture.append(0, x)
        else:
            self._add(track, bus, source, events, capture)
        if capture is not None:
            self.cache.put(key, capture)

    def _curve(self, points: list) -> np.ndarray:
        """[[bar, value], ...] -> one value per sample (straight lines, held before the first and after the last)."""
        pts = sorted((float(b) * self.bar, float(v)) for b, v in points)
        t = np.arange(self.n) / SR
        return np.interp(t, [p[0] for p in pts], [p[1] for p in pts])

    def _automate(self, x: np.ndarray, au: dict) -> np.ndarray:
        typ = au["type"]
        if typ in ("lp", "hp"):
            return dsp.svf_automated(x, typ, [(b * self.bar, hz) for b, hz in au["points"]], au.get("q", 0.8),
                                     v5_window=au.get("v5_window", False))
        c = self._curve(au["points"])
        if typ == "volume":
            return x * 10 ** (c / 20)
        if typ == "pan":
            c = np.clip(c, -1, 1)
            return x * np.vstack([np.minimum(1, 1 - c), np.minimum(1, 1 + c)])
        if typ == "reverb":                       # send level 0..1 moves; the tail keeps ringing after it closes
            from .buses import reverb_send
            s = x * np.clip(c, 0, 1)
            rv = {"room": 0.85, "hp": 250, **(au.get("reverb") or {}), "wet": 1.0}
            y, _w = reverb_send(s, rv)
            return x + (y - s)
        raise ValueError(f"unknown automation type {typ!r}")

    def _add(self, T: dict, bus: str, source: np.ndarray, ev: list | None,
             capture: TrackAudio | None = None) -> None:
        g0 = 10 ** (T.get("gain_db", 0) / 20)
        pan = T.get("pan", 0.0)
        if "stem" in T:
            x = source
            for lp in A.stem_loops(self.arr, T, x.shape[1] / SR):
                start = round(lp.get("offset_s", 0) * SR)
                if start >= x.shape[1]:
                    continue
                self.place(bus, x, lp["t"], g0 * lp["gain"], pan, until=lp["cut_at"], capture=capture, skip=start)
            return
        S = self.arr["sounds"][T["sound"]]
        base = source * 10 ** (S.get("gain_db", 0) / 20)
        root = S.get("root_midi")
        cache: dict[float, np.ndarray] = {}
        for j, e in enumerate(ev):
            st = (e["note"] - root) if (e["note"] is not None and root is not None) else 0.0
            if st not in cache:
                cache[st] = dsp.pitch_resample(base, st)
            x = cache[st]
            t = e["t"]
            if e["align_end"]:   # the sound ENDS at the given time (risers, reverses)
                t = t - x.shape[1] / SR
            until = ev[j + 1]["t"] if (e["choke"] and j + 1 < len(ev)) else None
            if e["max_s"]:
                until = min(until, t + e["max_s"]) if until is not None else t + e["max_s"]
            self.place(bus, x, max(0.0, t), g0 * e["vel"], pan, until=until, capture=capture,
                       release_ms=T.get("release_ms", 4))

    # ------------------------------------------------------------------ sidechain / tape stop
    def sidechain_curve(self, sc: dict) -> np.ndarray | None:
        t = sorted(x for k in sc["from"] for x in self.hits.get(k, []))
        if not t:
            return None
        g = np.ones(self.n)
        rel = sc.get("release_ms", 140) / 1000
        prof = 1 - (1 - 10 ** (sc["db"] / 20)) * np.exp(-np.arange(int(rel * 4 * SR)) / (rel * SR))
        att = int(0.002 * SR)
        for x in t:
            i = int(x * SR)
            if i >= self.n:
                continue
            seg = prof[: self.n - i]
            g[i:i + len(seg)] = np.minimum(g[i:i + len(seg)], seg)
            if i - att > 0:
                g[i - att:i] = np.minimum(g[i - att:i], np.linspace(1, prof[0], att))
        return g

    def apply_sidechain(self, sc: dict) -> None:
        g = self.sidechain_curve(sc)
        if g is None:
            return
        for b in sc.get("to") or []:
            if b in self.buses:
                self.buses[b] *= g

    def apply_tape_stop(self, ts: dict) -> None:
        i0 = int(round((ts["bar"] * self.bar + ts.get("step", 0) * self.step) * SR))
        n = min(int(round(ts.get("steps", 4) * self.step * SR)), self.n - i0)
        if n <= 0:
            return
        hold = int(round(ts.get("silence_steps", 0) * self.step * SR))   # optional silence after the stop
        names = ts.get("buses") or [k for k in self.buses if k not in A.NO_TAPE_STOP_BUSES]
        for b in names:
            if b in self.buses:
                self.buses[b] = dsp.varispeed_stop(self.buses[b], i0, n, ts.get("shape", 1.6))
                if hold:   # 4 ms fade (the stop's high-pass leaves a small offset), then silence
                    f = min(n, int(0.004 * SR))
                    self.buses[b][:, i0 + n - f:i0 + n] *= np.linspace(1, 0, f)
                    self.buses[b][:, i0 + n:i0 + n + hold] = 0.0

    def run(self) -> dict[str, np.ndarray]:
        """All tracks -> sidechains -> tape stops. Returns {bus name: (2, n) array} (unprocessed buses)."""
        for t in self.arr["tracks"]:
            self.add_track(t)
        for sc in self.arr.get("sidechain") or []:
            self.apply_sidechain(sc)
        for ts in self.arr.get("tape_stops") or []:
            self.apply_tape_stop(ts)
        return self.buses
