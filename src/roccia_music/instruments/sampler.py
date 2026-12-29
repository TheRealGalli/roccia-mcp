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

SFZ playback (sfzformat.com as reference, sfizz behaviour as oracle; the SFZ is read as text, nothing is executed):
  * key-mapped SFZs (every attack region has key/lokey/hikey and the map has no holes, or every region is a single
    key as in drum kits) select regions by lokey/hikey + lovel/hivel + loccN/hiccN; all matching regions sound
    together (layers, mics, crossfades) and regions that differ only by lorand/hirand/seq_position are round
    robins. A note no region contains falls back to the nearest-root rule. SFZs that give only roots, or have holes
    in their key map, keep the nearest-root rule above.
  * xfin_/xfout_ lovel/hivel, lokey/hikey, loccN/hiccN crossfades (xf_velcurve/xf_keycurve/xf_cccurve power|gain);
    CC values come from the note's `dyn` (CC1, default = velocity), its `cc` dict, <control> set_ccN, else MIDI
    defaults (CC7 100, CC10 64, CC11 127); amplitude_onccN / volume_onccN scale the gain.
  * trigger=release regions play at the effective note end (pedal included), rt_decay dB/s attenuation.
  * group / off_by / off_mode (fast | normal | time + off_time) choke, e.g. open hat cut by the closed hat.
  * ampeg_delay/start/attack/hold/decay/sustain (+ ampeg_vel2*) shape; ampeg_release (+ vel2release) replaces the
    catalogue release_s for its region unless release_s was passed explicitly to Instrument().
  * pan / width / position (equal-power, centre = unity), amp_veltrack, amp_velcurve_N, pitch_keytrack,
    pitch_veltrack, loop_crossfade, loop_mode=one_shot.
Notes are (t, midi, dur, vel), (t, midi, dur, vel, dyn), (t, midi, dur, vel, dyn, cc) or dicts
{"t", "midi", "dur", "vel", "dyn", "cc"}; dyn and cc values are 0..1 (cc keys = controller numbers).
"""
from __future__ import annotations

import bisect
import math
import os
import re
import threading
from collections import OrderedDict

import numpy as np

from ..core.audio import SR, _file_stamp, _readonly, load
from ..core.dsp import pitch_resample
from ..core.errors import MissingSound
from . import catalog
from .sfz import note_value, read_sfz, region_root, zone_dicts

_CACHE: OrderedDict = OrderedDict()
_CACHE_BYTES = [0]
_CACHE_LOCK = threading.Lock()
CACHE_LIMIT = 512 * 1024 * 1024     # transposed samples kept in RAM (8 GB machines: stay modest)


def _cached(key, make):
    # Decoding and transposition can be slow. Never hold the lock during either operation.
    with _CACHE_LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
    v = _readonly(make())
    if _file_stamp(key[0]) != key[1]:
        raise OSError("sample changed during preparation")
    if not 0 < v.nbytes <= CACHE_LIMIT:
        return v
    with _CACHE_LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
        _CACHE[key] = v
        _CACHE_BYTES[0] += v.nbytes
        while _CACHE_BYTES[0] > CACHE_LIMIT or len(_CACHE) > 4096:
            _, old = _CACHE.popitem(last=False)
            _CACHE_BYTES[0] -= old.nbytes
    return v


def _region_key(z):
    path = z["file"]
    return path, _file_stamp(path), z["region"].get("offset"), z["region"].get("end")


def _sample(key, st):
    path, _, offset, end = key

    def decode():
        try:
            x = load(path)
        except Exception as exc:
            raise OSError("sample could not be decoded") from exc
        if offset is not None or end is not None:
            k = SR / _file_sr(path)
            a = int(float(offset or 0) * k)
            b = int(float(end) * k) if end is not None else x.shape[1]
            section = x[:, a:b]
            if section.shape[1] != x.shape[1]:
                # A tiny region must not keep an entire recording alive after cache eviction.
                return section.copy()
        return x

    if abs(st) < 1e-3:  # pitch_resample returns the input unchanged here
        return _cached((*key, 0), decode)
    return _cached((*key, st), lambda: pitch_resample(_sample(key, 0), st))


FAST_OFF_S = 0.006                  # off_mode=fast (the SFZ default) choke time
_DEFAULT_CC = {7: 100.0, 10: 64.0, 11: 127.0}
_XF_RX = re.compile(r"xf(in|out)_(lo|hi)(vel|key|cc(\d+))")
_CCR_RX = re.compile(r"(lo|hi)cc(\d+)")
_CCGAIN_RX = re.compile(r"(amplitude|volume)_(?:on)?cc(\d+)")
_VELPT_RX = re.compile(r"amp_velcurve_(\d+)")
_ENV = ("delay", "start", "attack", "hold", "decay", "sustain", "vel2delay", "vel2attack", "vel2hold", "vel2decay",
        "vel2sustain")
_DECAY_K = math.exp(-5.0)


def _num(reg: dict, k: str, default):
    v = reg.get(k)
    if v is None:
        return default
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    return f if math.isfinite(f) else default


def _keynum(reg: dict, k: str, default):
    v = reg.get(k)
    if v is None:
        return default
    try:
        return float(note_value(v))
    except (TypeError, ValueError):
        return default


def _pan_matrix(pan: float, width: float, position: float):
    """2x2 matrix: pan (balance) -> width (mid/side) -> position (balance), equal power, centre = unity."""
    def bal(p):
        a = (max(-100.0, min(100.0, p)) / 100 + 1) * math.pi / 4
        return np.diag([math.sqrt(2) * math.cos(a), math.sqrt(2) * math.sin(a)])
    w = max(-100.0, min(100.0, width)) / 100
    W = np.array([[(1 + w) / 2, (1 - w) / 2], [(1 - w) / 2, (1 + w) / 2]])
    return bal(position) @ W @ bal(pan)


def region_spec(reg: dict, root: float, tune: float = 0.0) -> dict:
    """Numeric view of a region's opcodes used at render time (malformed values fall back to SFZ defaults)."""
    off = reg.get("_note_offset", 0)
    kd = _keynum(reg, "key", None)
    lk = _keynum(reg, "lokey", kd if kd is not None else 0.0) + off
    hk = _keynum(reg, "hikey", kd if kd is not None else 127.0) + off
    ccr, xfd, cc_amp, cc_vol, velpts = {}, {}, [], [], {}
    for k in reg:
        if "cc" in k:
            m = _CCR_RX.fullmatch(k)
            if m:
                lohi = ccr.setdefault(int(m.group(2)), [0.0, 127.0])
                lohi[m.group(1) == "hi"] = _num(reg, k, lohi[m.group(1) == "hi"])
                continue
            m = _CCGAIN_RX.fullmatch(k)
            if m:
                (cc_amp if m.group(1) == "amplitude" else cc_vol).append((int(m.group(2)), _num(reg, k, 0.0)))
                continue
        if k.startswith("xf"):
            m = _XF_RX.fullmatch(k)
            if m:
                src = int(m.group(4)) if m.group(4) else m.group(3)
                d = xfd.setdefault((m.group(1), src), [0.0, 0.0] if m.group(1) == "in" else [127.0, 127.0])
                d[m.group(2) == "hi"] = _num(reg, k, d[m.group(2) == "hi"])
        elif k.startswith("amp_velcurve_"):
            m = _VELPT_RX.fullmatch(k)
            if m:
                velpts[min(127, int(m.group(1)))] = _num(reg, k, 0.0)
    curves = {"vel": reg.get("xf_velcurve", "power"), "key": reg.get("xf_keycurve", "power")}
    xf = tuple((d, src, lo, hi, (curves.get(src) if isinstance(src, str) else reg.get("xf_cccurve", "power")) != "gain")
               for (d, src), (lo, hi) in sorted(xfd.items(), key=lambda kv: str(kv[0])))
    kc = _keynum(reg, "pitch_keycenter", None)
    if kc is None:
        kc = kd if kd is not None else _keynum(reg, "lokey", 60.0)
    base = kc + off + tune
    env = None
    if any(("ampeg_" + e) in reg for e in _ENV):
        env = {e: _num(reg, "ampeg_" + e, 100.0 if e == "sustain" else 0.0) for e in _ENV}
    pan, width, position = _num(reg, "pan", 0.0), _num(reg, "width", 100.0), _num(reg, "position", 0.0)
    has_rr = any(k in reg for k in ("lorand", "hirand", "seq_position"))
    lv, hv = _num(reg, "lovel", 1.0), _num(reg, "hivel", 127.0)
    ccr_t = tuple(sorted((n, lo, hi) for n, (lo, hi) in ccr.items()))
    off_by = _num(reg, "off_by", None)
    return {
        "lk": lk, "hk": hk, "lv": lv, "hv": hv, "ccr": ccr_t, "xf": xf, "cc_amp": tuple(cc_amp), "cc_vol": tuple(cc_vol),
        "has_range": kd is not None or "lokey" in reg or "hikey" in reg,
        "base": base, "root": root, "kt": _num(reg, "pitch_keytrack", 100.0) / 100, "pvt": _num(reg, "pitch_veltrack", 0.0),
        "gain": 10 ** (_num(reg, "volume", 0.0) / 20) * _num(reg, "amplitude", 100.0) / 100,
        "vt": _num(reg, "amp_veltrack", None), "velpts": tuple(sorted(velpts.items())),
        "env": env, "rel": _num(reg, "ampeg_release", None), "v2rel": _num(reg, "ampeg_vel2release", 0.0),
        "mat": None if (pan == 0 and width == 100 and position == 0) else _pan_matrix(pan, width, position),
        "group": int(_num(reg, "group", 0.0)), "off_by": None if off_by is None else int(off_by),
        "off_mode": reg.get("off_mode", "fast"), "off_time": max(0.0, _num(reg, "off_time", FAST_OFF_S)),
        "rt_decay": _num(reg, "rt_decay", 0.0), "loop_xf": max(0.0, _num(reg, "loop_crossfade", 0.0)),
        "one_shot": reg.get("loop_mode") == "one_shot",
        "slot": (lk, hk, lv, hv, ccr_t, xf, "rr" if has_rr else (reg.get("_file"), reg.get("offset"), id(reg))),
    }


def _xf_gain(xf, v127: float, key: float, ccv: dict) -> float:
    g = 1.0
    for d, src, lo, hi, power in xf:
        x = v127 if src == "vel" else key if src == "key" else ccv.get(src, 0.0)
        if d == "in":
            pos = 0.0 if x < lo else 1.0 if x >= hi else (x - lo) / (hi - lo)
        else:
            pos = 1.0 if x <= lo else 0.0 if x > hi else (hi - x) / (hi - lo)
        g *= math.sqrt(pos) if power else pos
        if g <= 0:
            return 0.0
    return g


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
                                   hint="the sound library is incomplete: sounds_install() installs all of it "
                                        "(ask the user first, it shows the size)")
        self.entry.update(overrides)
        e = self.entry
        self.p = {"max_st": float(e["max_st"]), "lead_s": float(e["lead_s"]), "release_s": float(e["release_s"]),
                  "threshold_db": float(e["threshold_db"]), "vel_curve": float(e["vel_curve"])}
        self._user_release = "release_s" in overrides
        keep = _keep(e.get("region_filter"))
        regions = read_sfz(e["sfz_abs"])
        zs = zone_dicts(e["sfz_abs"], keep, regions=regions)
        tune = float(e.get("tune_st") or 0.0)
        self._tune = tune
        for z in zs:
            z["root"] = float(z["root"]) + tune
        if not zs:
            raise MissingSound(f"no playable samples for {self.id!r} in {e['sfz_abs']}",
                               hint="the SFZ points to missing files; reinstall the pack (sounds_install)")
        self.zones = zs
        self.layers = sorted({z["layer"] for z in zs})
        self._rr: dict = {}
        self._onset: dict = {}
        self._build_map(regions, keep, {z["file"] for z in zs})
        lic = e.get("licence", "unknown")
        self.sources = [{"id": f"instrument:{self.id}", "licence": lic, "credit": e.get("credit", ""),
                         "redistributable": not str(lic).startswith(("unknown", "user-declared:unknown"))}]

    def _build_map(self, regions: list[dict], keep, files_ok: set) -> None:
        """Index attack and release regions by key for range-based selection (see module doc)."""
        attack, release = [], []
        self._set_cc: dict = {}
        for d in regions:
            if any(k in d for k in ("sw_last", "sw_down", "sw_up")) or (keep is not None and not keep(d)):
                continue
            trig = d.get("trigger", "attack")
            if trig not in ("attack", "first", "legato", "release"):
                continue
            if trig == "release" and not os.path.exists(d["_file"]):
                continue
            if trig != "release" and d["_file"] not in files_ok:
                continue
            try:
                root = region_root(d) + self._tune
            except (ValueError, TypeError):
                continue
            self._set_cc.update(d.get("_set_cc", {}))
            z = {"root": root, "layer": 0, "rr": 0, "file": d["_file"], "region": d}
            z["_s"] = region_spec(d, root, self._tune)
            (release if trig == "release" else attack).append(z)
        order = lambda z: (_num(z["region"], "lorand", 0.0), _num(z["region"], "seq_position", 1.0))  # noqa: E731
        attack.sort(key=order)
        release.sort(key=order)
        cover = np.zeros(128, bool)
        for z in attack:
            sp = z["_s"]
            cover[max(0, int(math.ceil(sp["lk"]))):max(0, min(127, int(sp["hk"])) + 1)] = True
        idx = np.flatnonzero(cover)
        holes = idx.size > 0 and bool((~cover[idx[0]:idx[-1] + 1]).any())
        single = all(z["_s"]["lk"] == z["_s"]["hk"] for z in attack)
        self.mapped = bool(attack) and all(z["_s"]["has_range"] for z in attack) and (not holes or single)
        self._by_key = self._index(attack) if self.mapped else None
        self._rel_by_key = self._index(release) if release else None
        specs = [z["_s"] for z in attack + release]
        self.has_choke = any(sp["off_by"] is not None for sp in specs)
        self._uses_cc = any(sp["ccr"] or sp["cc_amp"] or sp["cc_vol"] or any(not isinstance(x[1], str) for x in sp["xf"])
                            for sp in specs)

    @staticmethod
    def _index(zs: list[dict]) -> list[list[dict]]:
        by = [[] for _ in range(128)]
        for z in zs:
            sp = z["_s"]
            for k in range(max(0, int(math.ceil(sp["lk"]))), min(127, int(sp["hk"])) + 1):
                by[k].append(z)
        return by

    def spec(self, z: dict) -> dict:
        """Numeric opcodes of a zone (computed once, kept in the zone dict)."""
        sp = z.get("_s")
        if sp is None:
            sp = z["_s"] = region_spec(z["region"], z["root"], self._tune)
        return sp

    def cc_values(self, vel: float, dyn: float | None = None, cc: dict | None = None) -> dict:
        """Controller values 0..127 for a note: MIDI defaults < set_ccN < CC1 = dyn (default velocity) < cc dict."""
        v = dict(_DEFAULT_CC)
        v.update(self._set_cc)
        v[1] = 127.0 * max(0.0, min(1.0, float(vel if dyn is None else dyn)))
        for k, x in (cc or {}).items():
            try:
                v[int(k)] = 127.0 * max(0.0, min(1.0, float(x)))
            except (TypeError, ValueError):
                pass
        return v

    def _select(self, by_key, midi: float, vel: float, ccv: dict, tag: str) -> list[tuple[dict, float, float]]:
        key = int(round(midi))
        if not 0 <= key <= 127:
            return []
        v127 = max(1.0, min(127.0, round(vel * 127)))
        slots: dict = {}
        for z in by_key[key]:
            sp = z["_s"]
            if not sp["lv"] <= v127 <= sp["hv"]:
                continue
            if sp["ccr"] and not all(lo <= ccv.get(n, 0.0) <= hi for n, lo, hi in sp["ccr"]):
                continue
            slots.setdefault(sp["slot"], []).append(z)
        out = []
        for slot, takes in slots.items():
            if len(takes) > 1:
                k = self._rr.get((tag, slot), 0)
                self._rr[(tag, slot)] = k + 1
                z = takes[k % len(takes)]
            else:
                z = takes[0]
            sp = z["_s"]
            g = _xf_gain(sp["xf"], v127, key, ccv) if sp["xf"] else 1.0
            if g <= 0:
                continue
            out.append((z, self._st(sp, midi, vel), g * self._cc_gain(sp, ccv)))
        return out

    @staticmethod
    def _st(sp: dict, midi: float, vel: float) -> float:
        st = (midi - sp["base"]) * sp["kt"] + (sp["base"] - sp["root"])
        return st + sp["pvt"] * max(0.0, min(1.0, vel)) / 100 if sp["pvt"] else st

    @staticmethod
    def _cc_gain(sp: dict, ccv: dict) -> float:
        g = 1.0
        if sp["cc_amp"]:
            g *= max(0.0, sum(d / 100 * ccv.get(n, 0.0) / 127 for n, d in sp["cc_amp"]))
        if sp["cc_vol"]:
            g *= 10 ** (sum(d * ccv.get(n, 0.0) / 127 for n, d in sp["cc_vol"]) / 20)
        return g

    def note_voices(self, midi: float, vel: float, dyn: float | None = None,
                    cc: dict | None = None) -> list[tuple[dict, float, float]]:
        """Attack regions a note plays: [(zone, semitones, gain from crossfades/CC)]."""
        ccv = self.cc_values(vel, dyn, cc) if self._uses_cc else {}
        if self.mapped:
            vs = self._select(self._by_key, midi, vel, ccv, "a")
            if vs:
                for z, st, _ in vs:
                    if abs(st) > self.p["max_st"] + 1e-9 and z["_s"]["kt"]:
                        self.warnings.append(f"{self.id}: note {midi:g} transposed {st:+.2f} st from {os.path.basename(z['file'])}")
                return vs
        z, st = self.pick_zone(midi, vel)
        sp = self.spec(z)
        if sp["kt"] != 1 or sp["pvt"]:
            st = self._st(sp, midi, vel)
        return [(z, st, self._cc_gain(sp, ccv) if ccv else 1.0)]

    def release_voices(self, midi: float, vel: float, held_s: float = 0.0, dyn: float | None = None,
                       cc: dict | None = None) -> list[tuple[dict, float, float]]:
        """trigger=release regions for a note that ended after held_s seconds (rt_decay applied to the gain)."""
        if self._rel_by_key is None:
            return []
        ccv = self.cc_values(vel, dyn, cc) if self._uses_cc else {}
        vs = self._select(self._rel_by_key, midi, vel, ccv, "r")
        return [(z, st, g * 10 ** (-z["_s"]["rt_decay"] * max(0.0, held_s) / 20)) for z, st, g in vs]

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
        """Read-only untransposed sample (2, n) at SR, from the SFZ offset/end on."""
        return self.audio(z, 0)

    def audio(self, z: dict, st: float) -> np.ndarray:
        """Read-only sample. A transient read failure must never become a cached silent note."""
        try:
            return _sample(_region_key(z), st)
        except OSError:
            warning = f"{self.id}: sample {os.path.basename(z['file'])} could not be read: skipped"
            if warning not in self.warnings:
                self.warnings.append(warning)
            return np.zeros((2, 1))

    def gain(self, z: dict) -> float:
        return self.spec(z)["gain"]

    def vel_gain(self, z: dict, vel: float) -> float:
        """Velocity -> gain: vel**vel_curve, or the SFZ amp_veltrack / amp_velcurve_N when the region sets them."""
        sp = self.spec(z)
        vel = max(0.0, min(1.0, vel)) if (sp["vt"] is not None or sp["velpts"]) else max(0.0, vel)
        if sp["vt"] is None and not sp["velpts"]:
            return vel ** self.p["vel_curve"]
        if sp["velpts"]:
            pts = dict([(0, 0.0), (127, 1.0)] + list(sp["velpts"]))
            xs = sorted(pts)
            c = float(np.interp(vel * 127, xs, [pts[k] for k in xs]))
        else:
            c = vel ** self.p["vel_curve"]
        vt = (100.0 if sp["vt"] is None else sp["vt"]) / 100
        return max(0.0, 1 - vt * (1 - c) if vt >= 0 else 1 + vt * c)

    def release_time(self, z: dict, vel: float) -> float:
        sp = self.spec(z)
        if sp["rel"] is None or self._user_release:
            return self.p["release_s"]
        return max(0.0, sp["rel"] + sp["v2rel"] * max(0.0, min(1.0, vel)))

    def loop_span(self, z: dict, st: float) -> tuple[int, int] | None:
        reg = z["region"]
        if reg.get("loop_mode") in ("loop_continuous", "loop_sustain") and "loop_start" in reg and "loop_end" in reg:
            k = SR / _file_sr(z["file"]) / 2 ** (st / 12)
            off = _num(reg, "offset", 0)
            start, end = _num(reg, "loop_start", None), _num(reg, "loop_end", None)
            if start is None or end is None or start < off:
                return None
            a, b = int((start - off) * k), int((end - off) * k)
            if b - a > 64:
                return a, b
        return None

    def onset(self, z: dict) -> int:
        """Attack index of the untransposed sample: first sample above threshold_db re. the peak, back to -50 dB,
        minus 3 ms."""
        try:
            region = _region_key(z)
            path, stamp, offset, end = region
            key = path, offset, end, self.p["threshold_db"]
            memo = self._onset.get(key)
            if memo is not None and memo[0] == stamp:
                return memo[1]
            e = np.abs(_sample(region, 0)).max(axis=0)
        except OSError:
            return 0
        pk = e.max() if e.size else 0.0
        onset = 0
        if pk > 0:
            i = int(np.argmax(e > pk * 10 ** (self.p["threshold_db"] / 20)))
            j = i
            floor = pk * 10 ** (-50 / 20)
            while j > 0 and e[j] > floor:
                j -= 1
            onset = max(0, min(j, i - int(0.003 * SR)))
        self._onset[key] = stamp, onset
        return onset


def _extend_loop(x: np.ndarray, span: tuple[int, int], need: int, xf: int | None = None) -> np.ndarray:
    """Repeat x[a:b] (equal-power seams: 5 ms, or `xf` samples from SFZ loop_crossfade) until x is `need` long."""
    a, b = span
    if x.shape[1] >= need or not 0 <= a < b <= x.shape[1]:
        return x
    size = b - a
    f = min(int(0.005 * SR), size // 4) if xf is None else min(max(1, int(xf)), size // 2)
    step = size - f
    out = np.empty((x.shape[0], need), dtype=x.dtype)
    out[:, :b] = x[:, :b]
    # All joins are identical. Only the very last pass keeps its original, unblended tail.
    full = (need - b - 1) // step
    last = b + full * step
    cycles = out[:, b:last].reshape(x.shape[0], full, step)
    cycles[:] = x[:, None, a + f:b]
    if f:
        fi, fo = np.sqrt(np.linspace(0, 1, f)), np.sqrt(np.linspace(1, 0, f))
        seam = x[:, b - f:b] * fo + x[:, a:a + f] * fi
        out[:, b - f:b] = seam
        cycles[:, :, -f:] = seam[:, None, :]
    out[:, last:] = x[:, a + f:a + f + need - last]
    return out


def _place(out, seg, env, g, j, mat=None):
    m = seg.shape[1]
    j0, j1 = max(0, j), min(out.shape[1], j + m)
    if j1 > j0:
        y = (seg[:, j0 - j:j1 - j] * env[j0 - j:j1 - j]) * g
        out[:, j0:j1] += y if mat is None else mat @ y


def _adsr(m: int, e: dict, vel: float, r0: int | None) -> np.ndarray:
    """SFZ ampeg delay/start/attack/hold/decay/sustain (+ vel2*), held at its level from the note-off (r0) on."""
    v = max(0.0, min(1.0, vel))
    n = lambda k: max(0, int(round((e[k] + e["vel2" + k] * v) * SR)))  # noqa: E731
    d, a, h, dc = n("delay"), n("attack"), n("hold"), n("decay")
    sus = max(0.0, min(1.0, (e["sustain"] + e["vel2sustain"] * v) / 100))
    st = max(0.0, min(1.0, e["start"] / 100))
    parts = [np.zeros(d), np.linspace(st, 1, a, endpoint=False), np.ones(h)]
    if dc:
        x = np.arange(dc) / dc
        parts.append(sus + (1 - sus) * (np.exp(-5.0 * x) - _DECAY_K) / (1 - _DECAY_K))
    env = np.concatenate(parts)[:m]
    if env.shape[0] < m:
        env = np.concatenate([env, np.full(m - env.shape[0], sus if dc or sus < 1 else 1.0)])
    if r0 is not None and 0 <= r0 < m:
        env[r0:] = env[r0 - 1] if r0 > 0 else 0.0
    return env


def _norm_notes(notes, sort: bool = True) -> list[tuple]:
    """Notes -> [(t, midi, dur, vel, dyn|None, cc|None)]; tuples of 4..6 items or dicts."""
    out = []
    for nt in notes:
        if isinstance(nt, dict):
            t = nt.get("t", nt.get("time", nt.get("start", 0.0)))
            out.append((float(t), nt.get("midi", nt.get("pitch")), float(nt.get("dur", nt.get("duration", 0.0))),
                        float(nt.get("vel", nt.get("velocity", 0.8))), nt.get("dyn"), nt.get("cc")))
        else:
            dyn = nt[4] if len(nt) > 4 else None
            cc = nt[5] if len(nt) > 5 and isinstance(nt[5], dict) else None
            out.append((nt[0], nt[1], nt[2], nt[3], dyn, cc))
    if sort:
        out.sort(key=lambda v: v[:4])
    return out


def _voices(inst, notes, pedal) -> list[list]:
    """Voices [start_s, end_s | None (plays to the sample end), zone, st, gain, vel, is_release_trigger, choke]."""
    vs = []
    lead = inst.p["lead_s"]
    has_rel = getattr(inst, "_rel_by_key", None) is not None
    for t, midi, dur, vel, dyn, cc in notes:
        if vel <= 0:  # a rest must not select a take, trigger a release or choke a previous voice
            continue
        end = t + dur
        for a, b in pedal or []:
            if a - 1e-6 <= t < b:
                end = max(end, b)
        for z, st, g in inst.note_voices(midi, vel, dyn, cc):
            vs.append([t - lead, end, z, st, g, vel, False, None])
        if has_rel:
            for z, st, g in inst.release_voices(midi, vel, end - t, dyn, cc):
                vs.append([end, None, z, st, g, vel, True, None])
    if getattr(inst, "has_choke", False):
        starts: dict = {}
        for v in vs:
            starts.setdefault(inst.spec(v[2])["group"], []).append(v[0] + (0.0 if v[6] else lead))
        for ts in starts.values():
            ts.sort()
        for v in vs:
            sp = inst.spec(v[2])
            ts = starts.get(sp["off_by"]) if sp["off_by"] is not None else None
            if ts:
                i = bisect.bisect_right(ts, v[0] + (0.0 if v[6] else lead) + 1e-9)
                if i < len(ts):
                    off = (inst.release_time(v[2], v[5]) if sp["off_mode"] == "normal"
                           else sp["off_time"] if sp["off_mode"] == "time" else FAST_OFF_S)
                    v[7] = (ts[i], max(off, 1.0 / SR))
    return vs


def _play(inst, out, P, t_on, end, z, st, g, vel, is_rel, choke) -> None:
    sp = inst.spec(z)
    x = inst.audio(z, st)
    i0 = 0 if is_rel else int(inst.onset(z) / 2 ** (st / 12))
    rel = inst.release_time(z, vel)
    if end is None or sp["one_shot"]:
        length, r0 = x.shape[1] - i0, None
    else:
        length, r0 = int((end - t_on + rel) * SR), int((end - t_on) * SR)
        span = inst.loop_span(z, st)
        if span and x.shape[1] < i0 + length:
            xf = int(sp["loop_xf"] * SR / 2 ** (st / 12)) if sp["loop_xf"] else None
            x = _extend_loop(x, span, i0 + length, xf)
    c0 = None
    if choke is not None:
        c0 = max(0, int((choke[0] - t_on) * SR))
        if c0 < length:
            length = c0 + max(1, int(choke[1] * SR))
        else:
            c0 = None
    seg = x[:, i0:i0 + length]
    m = seg.shape[1]
    if m == 0:
        return
    env = np.ones(m)
    a = min(m, int(0.002 * SR))
    env[:a] = np.linspace(0, 1, a)
    if r0 is not None and r0 < m:
        env[r0:] = np.linspace(1, 0, m - r0) ** 2            # damper-like fade, never a cut
    else:
        f = min(m, int(0.01 * SR))                             # sample shorter than the note: tiny fade
        env[m - f:] *= np.linspace(1, 0, f) ** 2
    if sp["env"] is not None:
        env *= _adsr(m, sp["env"], vel, r0)
    if c0 is not None and c0 < m:
        env[c0:] *= np.linspace(1, 0, m - c0) ** 2             # choked (group / off_by)
    _place(out, seg, env, g * inst.vel_gain(z, vel), int(round(t_on * SR)) + P, sp["mat"])


def render_notes(inst: Instrument, notes: list, duration_s: float, pedal: list[tuple[float, float]] | None = None,
                 pad_s: float = 1.0) -> tuple[np.ndarray, int]:
    """notes [(t_s, midi, dur_s, vel[, dyn[, cc]])] or dicts -> ((2, n + 2*pad) audio, pad samples). Times may be
    negative down to -pad_s. pedal: [(t0, t1)]: a note starting inside a span sounds at least until t1 (release
    regions play at that effective end). dyn 0..1 = CC1 for mod-wheel libraries (default: the velocity)."""
    n = int(round(duration_s * SR))
    P = int(pad_s * SR)
    out = np.zeros((2, n + 2 * P))
    for v in _voices(inst, _norm_notes(notes), pedal):
        _play(inst, out, P, *v)
    return out, P


def render_curves(inst: Instrument, phrases: list[tuple], duration_s: float, pad_s: float = 1.0) -> tuple[np.ndarray, int]:
    """phrases [(t_s, points [(dt_s, midi), ...], dur_s, vel, vib_cents, vib_hz)] -> slides/bends/vibrato (guitar).
    Between points the pitch glides linearly (in semitones); vibrato enters after 150 ms. The sample is the one of
    the first point, read at a variable rate. Same padding as render_notes (sum the two)."""
    n = int(round(duration_s * SR))
    P = int(pad_s * SR)
    out = np.zeros((2, n + 2 * P))
    for t, points, dur, vel, vib_c, vib_hz in sorted(phrases, key=lambda f: f[0]):
        if vel <= 0:
            continue
        p0 = float(points[0][1])
        for z, st0, xg in inst.note_voices(p0, vel):
            x = inst.raw(z)
            i0 = inst.onset(z)
            rel = inst.release_time(z, vel)
            length = int((dur + rel) * SR)
            tt = np.arange(length) / SR
            pitch = np.interp(tt, [p[0] for p in points], [p[1] for p in points])
            if vib_c:
                pitch = pitch + np.clip((tt - 0.15) / 0.25, 0, 1) * vib_c / 100 * np.sin(2 * np.pi * vib_hz * tt)
            pos = i0 + np.concatenate([[0], np.cumsum(2 ** ((pitch[:-1] - p0 + st0) / 12))])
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
            sp = inst.spec(z)
            if sp["env"] is not None:
                env *= _adsr(m, sp["env"], vel, r0)
            _place(out, seg, env, xg * inst.vel_gain(z, vel), int(round(t * SR)) + P, sp["mat"])
        for z, st, g in inst.release_voices(float(points[-1][1]), vel, dur):
            _play(inst, out, P, t + dur, None, z, st, g, vel, True, None)
    return out, P


class _Voice:
    """One voice of a section: plays the sample `offset` semitones away (another take -> another timbre) brought back
    to the right pitch, with a fixed detune in cents (so the resampling cache is reused). Everything else is the
    instrument's."""

    def __init__(self, inst: Instrument, offset: int, cents: float):
        self.inst, self.p, self.offset, self.cents = inst, inst.p, offset, cents

    def __getattr__(self, name):
        return getattr(self.inst, name)

    def pick_zone(self, midi, vel):
        z, st = self.inst.pick_zone(midi + self.offset, vel)
        return z, st - self.offset + self.cents / 100

    def note_voices(self, midi, vel, dyn=None, cc=None):
        d = -self.offset + self.cents / 100
        return [(z, st + d, g) for z, st, g in self.inst.note_voices(midi + self.offset, vel, dyn, cc)]

    def release_voices(self, midi, vel, held_s=0.0, dyn=None, cc=None):
        d = -self.offset + self.cents / 100
        return [(z, st + d, g) for z, st, g in self.inst.release_voices(midi + self.offset, vel, held_s, dyn, cc)]


def render_section(inst: Instrument, notes: list, duration_s: float, voices: int = 6, cents: float = 9.0,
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
    # Filter before drawing random timing and velocity offsets for the section.
    base = [n for n in _norm_notes(notes, sort=False) if n[3] > 0]
    for i, off in enumerate(offsets):
        v = _Voice(inst, off, rng.uniform(-cents, cents))
        delay = rng.uniform(0, spread_s)
        nn = [(t + delay + rng.uniform(0, 0.01), m, d, vel * rng.uniform(0.88, 1.0), dyn, cc) for t, m, d, vel, dyn, cc in base]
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
