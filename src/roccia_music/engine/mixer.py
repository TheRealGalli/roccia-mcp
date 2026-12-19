"""Mixer: places sounds/stems on buses, sidechain, tape stops. Port of class Monta (original engine).

Behaviour to preserve from the original (tested by acceptance tests):
  * buffer length = (bars + 2) bars; hits placed at round(t * SR);
  * sample retune by resampling (pitch+length) from root_midi to note; cache per semitone offset;
  * choke: a hit ends where the next hit of the same track starts (4 ms fade); max_s caps length;
  * align_end: the sound is placed so it ENDS at the hit time;
  * stems loop every length_bars from "from", last loop cut at "to" (4 ms fade);
  * automation: track rendered to a temporary bus, then in order: filtered with core.dsp.svf_automated ("lp"/"hp"),
    volume in dB, pan (balance law) and a reverb send whose level moves ("reverb"), summed into its bus;
  * sidechain: gain curve 1 -> 10^(db/20) with exponential release, 2 ms pre-attack, applied to destination buses;
  * tape stops via core.dsp.varispeed_stop (rate 1 -> 0 over `steps`, 30 ms fade to zero at the end); then silence
    for the optional `silence_steps` (the rest of the stop window, filled by fx/sd buses).
"""
from __future__ import annotations

import numpy as np

from ..core import dsp
from ..core.audio import SR, load
from . import arrangement as A

_TMP = "__track__"


class Mixer:
    def __init__(self, arr: dict, project_dir: str | None = None):
        """arr: a loaded (arrangement.load) arrangement."""
        self.arr = arr
        self.project_dir = A.project_dir_of(arr, project_dir)
        self.buses: dict[str, np.ndarray] = {}
        self.hits: dict[str, list[float]] = {}   # track id -> hit times (s), used by sidechain
        self.bar = A.bars_to_seconds(arr, 1)
        self.step = self.bar / 16
        self.n = int((arr["bars"] + 2) * self.bar * SR)
        self.sources: dict[str, str] = {}        # ref -> resolved path (for manifests / licence audit)

    # ------------------------------------------------------------------ helpers
    def _read(self, ref: str) -> np.ndarray:
        p = A.resolve_ref(ref, self.project_dir)
        self.sources[ref] = p
        return load(p)

    def buffer(self, name: str) -> np.ndarray:
        if name not in self.buses:
            self.buses[name] = np.zeros((2, self.n))
        return self.buses[name]

    def place(self, bus: str, x: np.ndarray, t: float, g: float, pan: float = 0.0, until: float | None = None) -> None:
        i = int(round(t * SR))
        if i >= self.n:
            return
        x = x[:, : self.n - i]
        if until is not None:
            m = max(0, int(round(until * SR)) - i)
            if m < x.shape[1]:
                x = x[:, :m].copy()
                f = min(m, int(0.004 * SR))
                if f:
                    x[:, -f:] *= np.linspace(1, 0, f)
        if pan:
            x = dsp.pan(x, pan)
        self.buffer(bus)[:, i:i + x.shape[1]] += g * x

    # ------------------------------------------------------------------ tracks
    def add_track(self, track: dict) -> None:
        if track.get("mute"):
            return
        if track.get("automation"):
            self.buses.pop(_TMP, None)
            self._add(track, _TMP)
            x = self.buses.pop(_TMP, None)
            if x is None:
                return
            for au in track["automation"]:
                x = self._automate(x, au)
            self.buffer(track["bus"])[:] += x
            return
        self._add(track, track["bus"])

    def _curve(self, points: list) -> np.ndarray:
        """[[bar, value], ...] -> one value per sample (straight lines, held before the first and after the last)."""
        pts = sorted((float(b) * self.bar, float(v)) for b, v in points)
        t = np.arange(self.n) / SR
        return np.interp(t, [p[0] for p in pts], [p[1] for p in pts])

    def _automate(self, x: np.ndarray, au: dict) -> np.ndarray:
        typ = au["type"]
        if typ in ("lp", "hp"):
            return dsp.svf_automated(x, typ, [(b * self.bar, hz) for b, hz in au["points"]], au.get("q", 0.8))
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

    def _add(self, T: dict, bus: str) -> None:
        g0 = 10 ** (T.get("gain_db", 0) / 20)
        pan = T.get("pan", 0.0)
        if "stem" in T:
            x = self._read(T["stem"])
            for lp in A.stem_loops(self.arr, T, x.shape[1] / SR):
                self.place(bus, x, lp["t"], g0 * lp["gain"], pan, until=lp["cut_at"])
            return
        S = self.arr["sounds"][T["sound"]]
        base = self._read(S["file"]) * 10 ** (S.get("gain_db", 0) / 20)
        ev = A.track_events(self.arr, T)
        self.hits[T["id"]] = [e["t"] for e in ev if not e["align_end"]]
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
            self.place(bus, x, max(0.0, t), g0 * e["vel"], pan, until=until)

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
