"""Multisample player (port of class Strumento + rendi/rendi_curve/rendi_sezione). Rules preserved:
  * nearest sampled note (in semitones) and nearest velocity layer; transposition by high-quality resampling,
    never beyond max_st without a warning; ties prefer transposing DOWN;
  * round robin per (note, layer);
  * sample start aligned to the real attack (threshold_db below peak, back to -50 dB, minus 3 ms), with
    `lead_s` (pre-roll) for slow-speaking bowed/wind instruments;
  * natural release: squared fade over release_s, never a hard cut; piano pedal holds notes to the pedal end;
  * curves (slide, bend, vibrato) by variable-rate reading of the first note's sample;
  * sections: N voices with neighbouring samples (offset 0, +-1, +-2 st, retuned), fixed detune within +-cents,
    spread delays, velocity +-12 %, constant-power panorama.
Extensions: SFZ `volume`/`amplitude`/`offset` opcodes, and sustain loops (loop_start/loop_end) when a note is longer
than its sample.
"""
from __future__ import annotations

import os
from collections import OrderedDict

import numpy as np

from ..core.audio import SR, load
from ..core.dsp import pitch_resample
from ..core.errors import MissingSound
from . import catalog
from .sfz import zone_dicts

_CACHE: OrderedDict = OrderedDict()
_CACHE_BYTES = [0]
CACHE_LIMIT = 512 * 1024 * 1024     # transposed samples kept in RAM (8 GB machines: stay modest)


def _cached(key, make):
    if key in _CACHE:
        _CACHE.move_to_end(key)
        return _CACHE[key]
    v = make()
    _CACHE[key] = v
    _CACHE_BYTES[0] += v.nbytes
    while _CACHE_BYTES[0] > CACHE_LIMIT and len(_CACHE) > 1:
        _, old = _CACHE.popitem(last=False)
        _CACHE_BYTES[0] -= old.nbytes
    return v


def _file_sr(path: str) -> int:
    try:
        import soundfile as sf
        return int(sf.info(path).samplerate)
    except Exception:
        return SR


def _keep(rf: dict | None):
    if not rf:
        return None
    inc = rf.get("path_contains")
    exc = rf.get("path_excludes")

    def keep(d):
        f = d["_file"].replace("\\", "/")
        if inc and inc not in f:
            return False
        return not (exc and exc in f)
    return keep


class Instrument:
    def __init__(self, instrument_id: str, sfz_path: str | None = None, **overrides):
        """Look up `instrument_id` in catalog (pack instruments + user-registered SFZs) and index its zones.
        Raises core.MissingSound with hint "sounds_install" if the pack holding it is not installed.
        `instrument_id` may also be a path to an .sfz file; `sfz_path` forces the SFZ (tests, staging checks);
        `overrides` replace catalogue fields (max_st, lead_s, release_s, threshold_db, vel_curve, tune_st...)."""
        self.id = instrument_id
        self.warnings: list[str] = []
        if sfz_path is None and str(instrument_id).lower().endswith(".sfz") and os.path.exists(os.path.expanduser(instrument_id)):
            sfz_path = os.path.abspath(os.path.expanduser(instrument_id))
            self.id = os.path.splitext(os.path.basename(sfz_path))[0]
        if sfz_path:
            entries = catalog.all_entries()
            base = entries.get(instrument_id, {}) if not str(instrument_id).lower().endswith(".sfz") else {}
            if not base:
                # a catalogue instrument played by path (pack or starter SFZ): keep its licence and credit
                known = catalog.find_by_sfz(sfz_path)
                if known:
                    base = {k: v for k, v in entries[known].items() if k not in ("path", "sfz", "starter_sfz", "build")}
            self.entry = {**catalog.DEFAULTS, **base, "id": self.id, "sfz_abs": os.path.abspath(sfz_path), "installed": True}
            if not base:
                self.entry["licence"] = "user-declared:unknown"
        else:
            self.entry = catalog.get(instrument_id)
            if not self.entry["installed"]:
                raise MissingSound(f"instrument {instrument_id!r} is not installed (pack {self.entry.get('pack')!r})",
                                   hint="call sounds_status / sounds_install to download the sound pack that holds it")
        self.entry.update(overrides)
        e = self.entry
        self.p = {"max_st": float(e["max_st"]), "lead_s": float(e["lead_s"]), "release_s": float(e["release_s"]),
                  "threshold_db": float(e["threshold_db"]), "vel_curve": float(e["vel_curve"])}
        zs = zone_dicts(e["sfz_abs"], _keep(e.get("region_filter")))
        tune = float(e.get("tune_st") or 0.0)
        for z in zs:
            z["root"] = float(z["root"]) + tune
        if not zs:
            raise MissingSound(f"no playable samples for {self.id!r} in {e['sfz_abs']}",
                               hint="the SFZ points to missing files; reinstall the pack (sounds_install)")
        self.zones = zs
        self.layers = sorted({z["layer"] for z in zs})
        self._rr: dict = {}
        self._onset: dict = {}
        lic = e.get("licence", "unknown")
        self.sources = [{"id": f"instrument:{self.id}", "licence": lic, "credit": e.get("credit", ""),
                         "redistributable": not str(lic).startswith(("unknown", "user-declared:unknown"))}]

    # ---- choosing samples
    def pick_zone(self, midi: float, vel: float) -> tuple[dict, float]:
        L = self.layers
        layer = L[min(len(L) - 1, int(round(max(0.0, min(1.0, vel)) * (len(L) - 1))))] if len(L) > 1 else L[0]
        cand = [z for z in self.zones if z["layer"] == layer] or self.zones
        d = min(abs(z["root"] - midi) for z in cand)
        # equal distance: prefer transposing DOWN (darkens less than going up and does not speed up the attack)
        near = sorted({z["root"] for z in cand if abs(abs(z["root"] - midi) - d) < 1e-9}, key=lambda r: (r < midi, r))
        r0 = near[0]
        takes = [z for z in cand if z["root"] == r0]
        k = self._rr.get((r0, layer), 0)
        self._rr[(r0, layer)] = k + 1
        z = takes[k % len(takes)]
        st = midi - r0
        if abs(st) > self.p["max_st"] + 1e-9:
            self.warnings.append(f"{self.id}: note {midi:g} transposed {st:+.2f} st from {os.path.basename(z['file'])}")
        return z, st

    def pick(self, midi: float, vel: float) -> tuple[str, float]:
        """-> (sample file, semitones to transpose)."""
        z, st = self.pick_zone(midi, vel)
        return z["file"], st

    # ---- audio
    def raw(self, z: dict) -> np.ndarray:
        """Untransposed sample (2, n) at SR, from the SFZ offset/end on."""
        def make():
            x = load(z["file"])
            reg = z["region"]
            if "offset" in reg or "end" in reg:
                k = SR / _file_sr(z["file"])
                a = int(float(reg.get("offset", 0)) * k)
                b = int(float(reg["end"]) * k) if "end" in reg else x.shape[1]
                x = x[:, a:b]
            return np.ascontiguousarray(x)
        return _cached((z["file"], z["region"].get("offset"), z["region"].get("end"), "raw"), make)

    def audio(self, z: dict, st: float) -> np.ndarray:
        return _cached((z["file"], z["region"].get("offset"), round(st, 4)), lambda: pitch_resample(self.raw(z), st))

    def gain(self, z: dict) -> float:
        reg = z["region"]
        return 10 ** (float(reg.get("volume", 0)) / 20) * float(reg.get("amplitude", 100)) / 100

    def loop_span(self, z: dict, st: float) -> tuple[int, int] | None:
        reg = z["region"]
        if reg.get("loop_mode") in ("loop_continuous", "loop_sustain") and "loop_start" in reg and "loop_end" in reg:
            k = SR / _file_sr(z["file"]) / 2 ** (st / 12)
            off = float(reg.get("offset", 0))
            a, b = int((float(reg["loop_start"]) - off) * k), int((float(reg["loop_end"]) - off) * k)
            if b - a > 64:
                return a, b
        return None

    def onset(self, z: dict) -> int:
        """Attack index of the untransposed sample: first sample above threshold_db re. the peak, back to -50 dB,
        minus 3 ms."""
        key = (z["file"], z["region"].get("offset"))
        if key not in self._onset:
            e = np.abs(self.raw(z)).max(axis=0)
            pk = e.max() if e.size else 0.0
            if pk <= 0:
                self._onset[key] = 0
            else:
                i = int(np.argmax(e > pk * 10 ** (self.p["threshold_db"] / 20)))
                j = i
                floor = pk * 10 ** (-50 / 20)
                while j > 0 and e[j] > floor:
                    j -= 1
                self._onset[key] = max(0, min(j, i - int(0.003 * SR)))
        return self._onset[key]


def _extend_loop(x: np.ndarray, span: tuple[int, int], need: int) -> np.ndarray:
    """Repeat x[a:b] (5 ms equal-power seams) until x is `need` samples long."""
    a, b = span
    if x.shape[1] >= need or b > x.shape[1]:
        return x
    seg = x[:, a:b]
    f = min(int(0.005 * SR), seg.shape[1] // 4)
    out = [x[:, :b]]
    total = b
    fi, fo = np.sqrt(np.linspace(0, 1, f)), np.sqrt(np.linspace(1, 0, f))
    while total < need:
        nxt = seg.copy()
        if f:
            prev = out[-1]
            prev[:, -f:] = prev[:, -f:] * fo + nxt[:, :f] * fi
            nxt = nxt[:, f:]
        out.append(nxt)
        total += nxt.shape[1]
    return np.concatenate(out, 1)


def _place(out, seg, env, g, j):
    m = seg.shape[1]
    j0, j1 = max(0, j), min(out.shape[1], j + m)
    if j1 > j0:
        out[:, j0:j1] += g * (seg * env)[:, j0 - j:j1 - j]


def render_notes(inst: Instrument, notes: list[tuple], duration_s: float, pedal: list[tuple[float, float]] | None = None,
                 pad_s: float = 1.0) -> tuple[np.ndarray, int]:
    """notes [(t_s, midi, dur_s, vel)] -> ((2, n + 2*pad) audio, pad samples). Times may be negative down to -pad_s.
    pedal: [(t0, t1)]: a note starting inside a span sounds at least until t1."""
    n = int(round(duration_s * SR))
    P = int(pad_s * SR)
    out = np.zeros((2, n + 2 * P))
    rel = inst.p["release_s"]
    for t, midi, dur, vel in sorted(notes):
        z, st = inst.pick_zone(midi, vel)
        x = inst.audio(z, st)
        i0 = int(inst.onset(z) / 2 ** (st / 12))
        end = t + dur
        for a, b in pedal or []:
            if a - 1e-6 <= t < b:
                end = max(end, b)
        t_on = t - inst.p["lead_s"]
        length = int((end - t_on + rel) * SR)
        span = inst.loop_span(z, st)
        if span and x.shape[1] < i0 + length:
            x = _extend_loop(x, span, i0 + length)
        seg = x[:, i0:i0 + length]
        m = seg.shape[1]
        if m == 0:
            continue
        env = np.ones(m)
        a = min(m, int(0.002 * SR))
        env[:a] = np.linspace(0, 1, a)
        r0 = int((end - t_on) * SR)
        if r0 < m:
            env[r0:] = np.linspace(1, 0, m - r0) ** 2            # damper-like fade, never a cut
        else:
            f = min(m, int(0.01 * SR))                             # sample shorter than the note: tiny fade
            env[m - f:] *= np.linspace(1, 0, f) ** 2
        g = max(0.0, vel) ** inst.p["vel_curve"] * inst.gain(z)
        _place(out, seg, env, g, int(round(t_on * SR)) + P)
    return out, P


def render_curves(inst: Instrument, phrases: list[tuple], duration_s: float, pad_s: float = 1.0) -> tuple[np.ndarray, int]:
    """phrases [(t_s, points [(dt_s, midi), ...], dur_s, vel, vib_cents, vib_hz)] -> slides/bends/vibrato (guitar).
    Between points the pitch glides linearly (in semitones); vibrato enters after 150 ms. The sample is the one of
    the first point, read at a variable rate. Same padding as render_notes (sum the two)."""
    n = int(round(duration_s * SR))
    P = int(pad_s * SR)
    out = np.zeros((2, n + 2 * P))
    rel = inst.p["release_s"]
    for t, points, dur, vel, vib_c, vib_hz in sorted(phrases, key=lambda f: f[0]):
        z, _ = inst.pick_zone(float(points[0][1]), vel)
        x = inst.raw(z)
        i0 = inst.onset(z)
        length = int((dur + rel) * SR)
        tt = np.arange(length) / SR
        pitch = np.interp(tt, [p[0] for p in points], [p[1] for p in points])
        if vib_c:
            pitch = pitch + np.clip((tt - 0.15) / 0.25, 0, 1) * vib_c / 100 * np.sin(2 * np.pi * vib_hz * tt)
        pos = i0 + np.concatenate([[0], np.cumsum(2 ** ((pitch[:-1] - z["root"]) / 12))])
        pos = pos[pos < x.shape[1] - 1]
        k = pos.astype(int)
        f = pos - k
        seg = x[:, k] * (1 - f) + x[:, k + 1] * f
        m = seg.shape[1]
        if m == 0:
            continue
        env = np.ones(m)
        a = min(m, int(0.002 * SR))
        env[:a] = np.linspace(0, 1, a)
        r0 = int(dur * SR)
        if r0 < m:
            env[r0:] = np.linspace(1, 0, m - r0) ** 2
        g = max(0.0, vel) ** inst.p["vel_curve"] * inst.gain(z)
        _place(out, seg, env, g, int(round(t * SR)) + P)
    return out, P


class _Voice:
    """One voice of a section: plays the sample `offset` semitones away (another take -> another timbre) brought back
    to the right pitch, with a fixed detune in cents (so the resampling cache is reused)."""

    def __init__(self, inst: Instrument, offset: int, cents: float):
        self.inst, self.p, self.offset, self.cents = inst, inst.p, offset, cents

    def pick_zone(self, midi, vel):
        z, st = self.inst.pick_zone(midi + self.offset, vel)
        return z, st - self.offset + self.cents / 100

    def audio(self, z, st):
        return self.inst.audio(z, st)

    def onset(self, z):
        return self.inst.onset(z)

    def loop_span(self, z, st):
        return self.inst.loop_span(z, st)

    def gain(self, z):
        return self.inst.gain(z)


def render_section(inst: Instrument, notes: list[tuple], duration_s: float, voices: int = 6, cents: float = 9.0,
                   spread_s: float = 0.035, width: float = 0.85, seed: int = 1, pad_s: float = 1.0) -> tuple[np.ndarray, int]:
    """A section (choir, strings) from one voice/section library: `voices` copies, each with a nearby take
    (offset 0, +-1, +-2 st brought back to pitch), fixed detune within +-cents, delay 0..spread_s, velocity -12 %,
    spread over the panorama (width 0..1, constant power). Same interface as render_notes."""
    rng = np.random.default_rng(seed)
    offsets = ([0, -1, 1, -2, 2, 0, -1, 1, 0, -2, 2, 0] * 4)[:max(1, voices)]
    n = int(round(duration_s * SR))
    P = int(pad_s * SR)
    out = np.zeros((2, n + 2 * P))
    pans = np.linspace(-width, width, len(offsets))
    rng.shuffle(pans)
    for i, off in enumerate(offsets):
        v = _Voice(inst, off, rng.uniform(-cents, cents))
        delay = rng.uniform(0, spread_s)
        nn = [(t + delay + rng.uniform(0, 0.01), m, d, vel * rng.uniform(0.88, 1.0)) for t, m, d, vel in notes]
        y, _ = render_notes(v, nn, duration_s, pad_s=pad_s)
        mono = y.mean(axis=0)
        a = (pans[i] + 1) * np.pi / 4
        out += np.stack([np.cos(a) * mono, np.sin(a) * mono]) * np.sqrt(2) * 0.5 + 0.5 * y
    return out / np.sqrt(len(offsets)), P


def fold_loop(x: np.ndarray, pad: int, n: int) -> np.ndarray:
    """Fold a padded render into a seamless loop of n samples (tails wrap to the start, pre-roll to the end)."""
    y = x[:, pad:pad + n].copy()
    if y.shape[1] < n:
        y = np.concatenate([y, np.zeros((2, n - y.shape[1]))], 1)
    tail = x[:, pad + n:]
    k = 0
    while k < tail.shape[1]:
        c = tail[:, k:k + n]
        y[:, :c.shape[1]] += c
        k += n
    if pad:
        h = x[:, :pad][:, -min(pad, n):]
        y[:, n - h.shape[1]:] += h
    return y
