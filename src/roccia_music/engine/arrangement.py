'''Arrangement format "roccia.arrangement/1" (THE shared contract between composer, engine, export and the skill).

English port of the original engine's Italian JSON. Bars count from 0; a bar = 16 steps (4/4).
Full reference with examples: docs/arrangement-format.md.

{
  "schema": "roccia.arrangement/1",
  "title": "demo", "bpm": 130, "bars": 80, "key": "G minor",
  "sounds": {                                   # one-shots / samples used by "sound" tracks
    "kick": {"file": "pack:roccia-core/drums/kick/hardtekk-01",   # pack id, or path (relative to project dir), or "starter:<id>"
             "root_midi": 27.6,                 # measured pitch of the sample (null = unpitched, never retuned)
             "gain_db": 0}
  },
  "tracks": [
    {"id": "kick", "bus": "drums", "sound": "kick", "gain_db": 0, "pan": 0.0,
     "note": 31,                                # default MIDI note to tune the sample to
     "choke": true,                             # a new hit cuts the previous one
     "release_ms": 4,                           # fade within cut sample hits (4..250 ms)
     "max_s": null,                             # max length of each hit
     "align_end": false,                        # true: the sound ENDS at the hit time (risers, reverses)
     "eq": [[90, 2, 0.8]],                      # optional track bells [Hz, dB, Q] for both sounds and stems
     "parts": [
       {"from": 8, "to": 24, "pattern16": "x...x...x...x...",   # or a list of patterns cycled bar by bar
        "last": "x.o.x.o.x.o.xooo",             # pattern of the last bar of the part (fills), optional
        "vel": 1.0, "note": 31, "gain_db": 0},
       {"hits": [[bar, step16, vel, note_or_null, dur_steps_or_null], ...]}
     ],
     "automation": [{"type": "lp", "points": [[bar_float, hz], ...], "q": 0.8},   # optional: filter "lp"/"hp" (Hz),
                    {"type": "volume", "points": [[bar, dB]]}, {"type": "pan", "points": [[bar, -1..1]]},
                    {"type": "reverb", "points": [[bar, send 0..1]], "reverb": {"room": 0.85, "hp": 250 | "ir": ...}}]
    },
    {"id": "hook", "bus": "music", "stem": "parts/hook_8b.wav",  # rendered part looped from "from"
     "gain_db": -2, "parts": [{"from": 32, "to": 48, "length_bars": 8, "gain_db": 0}]}
  ],
  "sidechain": [{"from": ["kick"], "to": ["bass", "music"], "db": -6, "release_ms": 140}],   # a single object is accepted too
  "buses": {
    "drums": {"hp": 30, "lp": 16000, "eq": [[90, 4, 1.0]], "saturate": 1.5,
              "compressor": {"threshold_db": -18, "ratio": 2, "attack_ms": 20, "release_ms": 120},  # linked bus sum
              "wide": {"db": 3, "above": 1500}, "mono_below": 150,
              "density": 0.2,                   # Airwindows Density2 (skipped with a warning if not installed)
              "ott": 0.3,                       # OTT depth (skipped with a warning if not installed)
              "reverb": {"room": 0.85, "wet": 0.25, "hp": 250, "damping": 0.4, "width": 0.9}
                     # or {"ir": "hall-large", "wet": 0.2, "tail_s": 3, "predelay_ms": 20, "lowcut": 200, "highcut": 8000}
             }
  },
  "tape_stops": [{"bar": 59, "step": 8, "steps": 8, "shape": 1.6, "buses": ["drums", "bass", "music"]}],
                 # buses default: all except "fx" and "sd" (sound design stays intact so the stop fill sounds clean)
                 # optional "silence_steps": 4 -> those buses stay silent for 4 more steps after the stop
  "master": {"lufs": -9.0, "ceiling_db": -1.0,
             "glue": {"threshold_db": -12, "ratio": 2, "attack_ms": 30, "release_ms": 120},
             "console": true},                  # Airwindows Console7Buss if installed
  "end": {"bar": 80, "tail_s": 1.5},            # hard ending: audio stops tail_s after the end bar (squared fade)
  "slowed": {"factor": 0.89, "buses": {...per-bus overrides, e.g. longer reverbs...}, "tail_s": 4.0}
}

Filter automations hold their first and last values across the track. Use "v5_window": true on an individual
lp/hp automation only to reproduce the legacy filter window of an approved V5 render.

Optional extras: "sections": {"drop1": [16, 32], ...} and "intro": [0, 8] (bars; used by the measurements of a render),
"main": "<track id>" or a track with "main": true (the main sound, checked for spam), "mute": true on a track,
free-text "notes"/"description" and a free "meta" dict.
Microtuning: "tuning" (a core.tuning name such as "rast", "bayati", "makam-hicaz", "24-tet", or a .scl path relative to
the project dir) and "tuning_root" (tonic: "D", "D4" or a MIDI number) at the top level or on a track (the track wins;
"tuning": null on a track turns it off). Written notes are mapped through Tuning.pitch before rendering.

Pattern16 characters: x accent (1.0), o normal (0.78), g ghost (0.45), . rest. Any other character is an error.
Sound refs: "pack:<pack>/<id>" -> sounds.index.resolve(); "starter:<id>" -> package starter set; anything else is a
path relative to the project dir (or absolute).
'''
from __future__ import annotations

import copy
import json
import math
import os
import re
from collections import Counter
from pathlib import Path
from typing import Any

from ..core.audio import SR
from ..core.errors import MissingSound, NotImplementedYet, RocciaError

SCHEMA = "roccia.arrangement/1"
VELOCITY = {"x": 1.0, "o": 0.78, "g": 0.45}

DEFAULT_MASTER = {"lufs": -9.0, "ceiling_db": -1.0, "console": True}
DEFAULT_TAIL_S = 1.5
DEFAULT_SLOWED = {"factor": 0.89, "buses": {}, "tail_s": 4.0}
NO_TAPE_STOP_BUSES = ("fx", "sd")

# ---------------------------------------------------------------- strict key sets (unknown keys -> validation error)
TOP_KEYS = {"schema", "title", "bpm", "bars", "key", "genre", "sounds", "tracks", "sidechain", "buses", "tape_stops",
            "master", "end", "slowed", "sections", "intro", "main", "notes", "description", "meta", "tuning", "tuning_root",
            "_loaded"}
SOUND_KEYS = {"file", "root_midi", "gain_db", "role", "description", "licence"}
TRACK_KEYS = {"id", "bus", "sound", "stem", "gain_db", "pan", "note", "choke", "max_s", "release_ms", "align_end", "parts",
              "eq", "inserts", "automation", "main", "mute", "role", "description", "tuning", "tuning_root"}
PART_KEYS = {"from", "to", "pattern16", "last", "vel", "note", "gain_db", "choke", "max_s", "align_end", "hits", "length_bars", "offset_s"}
AUTOMATION_KEYS = {"type", "points", "q", "reverb", "v5_window"}
AUTOMATION_TYPES = {"lp": (20, 22000, "hz"), "hp": (20, 22000, "hz"), "volume": (-80, 12, "dB"), "pan": (-1, 1, "-1..1"),
                    "reverb": (0, 1, "send 0..1")}
BUS_KEYS = {"compressor", "hp", "lp", "eq", "saturate", "wide", "mono_below", "density", "ott", "reverb"}
WIDE_KEYS = {"db", "above"}
REVERB_KEYS = {"room", "wet", "hp", "damping", "width", "ir", "tail_s", "predelay_ms", "lowcut", "highcut"}
SIDECHAIN_KEYS = {"from", "to", "db", "release_ms"}
TAPE_KEYS = {"bar", "step", "steps", "shape", "buses", "silence_steps"}
MASTER_KEYS = {"inserts", "lufs", "ceiling_db", "glue", "console"}
GLUE_KEYS = {"threshold_db", "ratio", "attack_ms", "release_ms"}
END_KEYS = {"bar", "tail_s"}
SLOWED_KEYS = {"factor", "buses", "tail_s"}

# ---------------------------------------------------------------- legacy (Italian) -> English key maps
_L_TOP = {"battute": "bars", "titolo": "title", "suoni": "sounds", "tracce": "tracks", "bus": "buses",
          "nastro": "tape_stops", "tonalita": "key", "sezioni": "sections", "fine": "end", "lento": "slowed"}
_L_SOUND = {"midi": "root_midi"}
_L_TRACK = {"suono": "sound", "nota": "note", "taglia": "choke", "allinea_fine": "align_end", "parti": "parts",
            "automazione": "automation", "principale": "main"}
_L_PART = {"da": "from", "a": "to", "ultima": "last", "nota": "note", "taglia": "choke", "allinea_fine": "align_end",
           "colpi": "hits", "lunghezza_battute": "length_bars"}
_L_AUTO = {"tipo": "type", "punti": "points"}
_L_SC = {"da": "from", "su": "to", "rilascio_ms": "release_ms"}
_L_BUS = {"satura": "saturate", "largo": "wide", "mono_sotto": "mono_below", "densita": "density", "riverbero": "reverb"}
_L_WIDE = {"sopra": "above"}
_L_REVERB = {"stanza": "room", "smorza": "damping", "largo": "width"}
_L_TAPE = {"battuta": "bar", "passo": "step", "passi": "steps", "forma": "shape", "bus": "buses"}
_L_MASTER = {"tetto_db": "ceiling_db", "colla": "glue", "console": "console"}
_L_GLUE = {"soglia_db": "threshold_db", "rapporto": "ratio", "attacco_ms": "attack_ms", "rilascio_ms": "release_ms"}
_L_END = {"battuta": "bar", "coda_s": "tail_s"}
_L_SLOWED = {"fattore": "factor", "bus": "buses", "coda_s": "tail_s"}
_LEGACY_MARKERS = {"battute", "tracce", "suoni"}


def _ren(d: dict, m: dict) -> dict:
    return {m.get(k, k): v for k, v in d.items()} if isinstance(d, dict) else d


def _migrate_bus(c: dict) -> dict:
    c = _ren(c, _L_BUS)
    if isinstance(c.get("wide"), dict):
        c["wide"] = _ren(c["wide"], _L_WIDE)
    if isinstance(c.get("reverb"), dict):
        c["reverb"] = _ren(c["reverb"], _L_REVERB)
    return c


def _migrate(a: dict) -> dict:
    a = _ren(a, _L_TOP)
    a["sounds"] = {k: _ren(v, _L_SOUND) for k, v in (a.get("sounds") or {}).items()}
    tracks = []
    for t in a.get("tracks") or []:
        t = _ren(t, _L_TRACK)
        t["parts"] = [_ren(p, _L_PART) for p in t.get("parts") or []]
        if t.get("automation"):
            t["automation"] = [_ren(x, _L_AUTO) for x in t["automation"]]
        tracks.append(t)
    a["tracks"] = tracks
    sc = a.get("sidechain")
    if sc:
        a["sidechain"] = [_ren(s, _L_SC) for s in (sc if isinstance(sc, list) else [sc])]
    a["buses"] = {k: _migrate_bus(v) for k, v in (a.get("buses") or {}).items()}
    a["tape_stops"] = [_ren(n, _L_TAPE) for n in a.get("tape_stops") or []]
    m = _ren(a.get("master") or {}, _L_MASTER)
    if isinstance(m.get("glue"), dict):
        m["glue"] = _ren(m["glue"], _L_GLUE)
    m.setdefault("lufs", -7.5)          # the original engine's defaults
    m.setdefault("console", True)       # the original always ran Console7Buss when installed
    a["master"] = m
    if isinstance(a.get("end"), dict):
        a["end"] = _ren(a["end"], _L_END)
    if isinstance(a.get("slowed"), dict):
        s = _ren(a["slowed"], _L_SLOWED)
        s["buses"] = {k: _migrate_bus(v) for k, v in (s.get("buses") or {}).items()}
        a["slowed"] = s
    return a


def _finite(x) -> bool:
    # JSON integers may be much larger than a float. Booleans are not musical values.
    try:
        return type(x) in (int, float) and math.isfinite(x)
    except OverflowError:
        return False


def _infer_bars(a: dict) -> int:
    """Infer from well-formed positions. Leave diagnostics for the indexed validation pass."""
    hi = 0
    for t in a.get("tracks") or []:
        if not isinstance(t, dict) or not isinstance(t.get("parts"), (list, tuple)):
            continue
        for p in t["parts"]:
            if not isinstance(p, dict):
                continue
            if _finite(p.get("to")):
                hi = max(hi, math.ceil(p["to"]))
            if isinstance(p.get("hits"), (list, tuple)):
                for h in p["hits"]:
                    if isinstance(h, (list, tuple)) and h and _finite(h[0]):
                        hi = max(hi, int(h[0]) + 1)
    return hi


def load(src: str | dict, project_dir: str | None = None) -> dict:
    """Read an arrangement (path to .json or dict), fill defaults, normalise single-object fields to lists
    (sidechain), and return a NEW dict. Also accepts the legacy Italian keys of the original engine
    (bpm/battute/suoni/tracce/parti/da/a/colpi/ultima/taglia/nastro/...) and converts them (migration aid).
    The result carries "_loaded": {"path", "project_dir", "legacy", "defaults": [filled keys]} for the engine."""
    path = None
    if isinstance(src, (str, os.PathLike)):
        path = os.path.abspath(os.path.expanduser(str(src)))
        if not os.path.exists(path):
            raise RocciaError(f"arrangement not found: {src}", hint="give the path of an arrangement .json")
        with open(path, encoding="utf-8") as f:
            a = json.load(f)
    else:
        a = copy.deepcopy(src)
    if not isinstance(a, dict):
        raise RocciaError("an arrangement must be a JSON object", hint="see roccia://docs/arrangement-format")
    a.pop("_loaded", None)
    legacy = bool(_LEGACY_MARKERS & set(a))
    if legacy:
        a = _migrate(a)
    defaults: list[str] = []
    a.setdefault("schema", SCHEMA)
    a.setdefault("title", "untitled")
    a.setdefault("sounds", {})
    a.setdefault("tracks", [])
    a.setdefault("buses", {})
    a.setdefault("tape_stops", [])
    sc = a.get("sidechain") or []
    a["sidechain"] = sc if isinstance(sc, list) else [sc]
    if "bars" not in a:
        a["bars"] = _infer_bars(a)
        defaults.append("bars")
    m = a.get("master")
    if not isinstance(m, dict):
        m = {}
    if "lufs" not in m:
        defaults.append("master.lufs")
    a["master"] = {**DEFAULT_MASTER, **m}
    if a.get("end") is not None and not isinstance(a["end"], dict):
        raise RocciaError("end: expected an object with bar and tail_s")
    end = a.get("end") or {}
    a["end"] = {"bar": end.get("bar", a["bars"]), "tail_s": end.get("tail_s", DEFAULT_TAIL_S), **end}
    sl = a.get("slowed") if isinstance(a.get("slowed"), dict) else {}
    a["slowed"] = {**copy.deepcopy(DEFAULT_SLOWED), **sl}
    if project_dir is None and path:
        project_dir = default_project_dir(path)
    a["_loaded"] = {"path": path, "project_dir": os.path.abspath(project_dir) if project_dir else None,
                    "legacy": legacy, "defaults": defaults}
    return a


def default_project_dir(arr_path: str) -> str:
    """<project>/arrangements/v1.json -> <project>; otherwise the arrangement's folder."""
    d = os.path.dirname(os.path.abspath(arr_path))
    up = os.path.dirname(d)
    if os.path.basename(d) == "arrangements" and os.path.exists(os.path.join(up, "project.json")):
        return up
    return d


def project_dir_of(arr: dict, project_dir: str | None = None) -> str | None:
    return project_dir or (arr.get("_loaded") or {}).get("project_dir")


LOOP_REF = re.compile(r"\.\./\.\./suoni-miei/loops/([a-z0-9][a-z0-9_-]*\.wav)")


def resolve_loop(ref: str, project_dir: str | None) -> str:
    """A global one-shot has one portable spelling relative to progetti/<name>."""
    match = LOOP_REF.fullmatch(ref)
    project = Path(os.path.abspath(project_dir or "."))
    if not match or not project_dir or project.parent.name != "progetti":
        raise MissingSound("invalid Roccia MCP sound reference")
    root = project.parent.parent
    library = root / "suoni-miei" / "loops"
    path = library / match[1]
    if any(p.is_symlink() for p in (project.parent, project, library.parent, library, path, path.with_suffix(".roccia.json"))):
        raise MissingSound("Roccia MCP library paths cannot be symbolic links")
    if not path.is_file():
        raise MissingSound(f"Roccia MCP sound missing: {ref}")
    return str(path)


def resolve_ref(ref: str, project_dir: str | None = None) -> str:
    """Sound/stem reference -> absolute file path. Uses sounds.index.resolve() for "pack:" and "starter:" refs
    (contract owned by package C). Raises core.MissingSound with a hint (e.g. "run sounds_install")."""
    if not isinstance(ref, str) or not ref:
        raise MissingSound(f"bad sound reference {ref!r}", hint="use pack:<pack>/<id>, starter:<id> or a file path")
    if ref.startswith("../../suoni-miei/loops/"):
        return resolve_loop(ref, project_dir)
    if ref.startswith(("pack:", "starter:", "user:")):
        from ..sounds import index
        try:
            return index.resolve(ref)
        except NotImplementedYet:
            if ref.startswith("starter:"):
                p = _starter_fallback(ref[len("starter:"):])
                if p:
                    return p
            raise MissingSound(f"cannot resolve {ref}: the sound index is not available",
                               hint="run sounds_status / sounds_install, or use a file path") from None
    p = os.path.expanduser(ref)
    if not os.path.isabs(p):
        p = os.path.join(project_dir or os.getcwd(), p)
    p = os.path.abspath(p)
    if not os.path.exists(p):
        raise MissingSound(f"file not found: {ref}" + (f" (looked in {os.path.dirname(p)})" if not os.path.isabs(ref) else ""),
                           hint="paths are relative to the project dir; find a sound with sounds_search or render the part first")
    return p


def _starter_fallback(sid: str) -> str | None:
    from ..core.paths import starter_dir
    base = starter_dir()
    for ext in ("", ".wav", ".flac", ".ogg"):
        p = base / (sid + ext)
        if p.is_file():
            return str(p)
    return None


def bars_to_seconds(arr: dict, bar: float) -> float:
    """bar (float allowed) -> seconds at arr["bpm"] in 4/4."""
    return bar * 4 * 60.0 / arr["bpm"]


# ---------------------------------------------------------------- event expansion (shared by mixer and MIDI export)

def pattern_steps(pat: str) -> list[tuple[int, float]]:
    return [(i, VELOCITY[c]) for i, c in enumerate(pat) if c in VELOCITY]


def track_tuning(arr: dict, track: dict):
    """The core.tuning.Tuning that applies to `track` (track "tuning"/"tuning_root" override the arrangement's), or
    None. "tuning": null on a track (or "12-tet") switches it off for that track (e.g. unpitched percussion)."""
    name = track["tuning"] if "tuning" in track else arr.get("tuning")
    if not name:
        return None
    root = track["tuning_root"] if "tuning_root" in track else arr.get("tuning_root")
    from ..core.tuning import get_tuning
    return get_tuning(str(name), root=root, base_dir=project_dir_of(arr))


def track_events(arr: dict, track: dict) -> list[dict]:
    """Events of a "sound" track sorted by time: {"t", "vel", "note", "choke", "max_s", "align_end"}.
    vel already includes the part's vel and gain_db (the track gain is applied by the mixer).
    With a "tuning" (arrangement or track), "note" is the retuned fractional MIDI pitch (Tuning.pitch of the written
    note; the written note is kept in "key"): the sampler plays it exactly and the MIDI export writes the key plus a
    pitch bend."""
    tun = track_tuning(arr, track)
    if tun is not None:
        ev = track_events({**arr, "tuning": None}, {**track, "tuning": None})
        for e in ev:
            if e["note"] is not None:
                e["key"] = e["note"]                     # the written note (MIDI export keeps it as the key)
                e["note"] = tun.pitch(float(e["note"]))
        return ev
    bar = bars_to_seconds(arr, 1)
    step = bar / 16
    ev = []
    for p in track.get("parts") or []:
        max_s = p.get("max_s", track.get("max_s"))
        align = p.get("align_end", track.get("align_end", False))
        note0 = p.get("note", track.get("note"))
        choke = p.get("choke", track.get("choke", False))
        g = p.get("vel", 1.0) * 10 ** (p.get("gain_db", 0) / 20)
        if "hits" in p:
            for h in p["hits"]:
                ms = max_s
                if len(h) > 4 and h[4]:
                    d = h[4] * step
                    ms = min(ms, d) if ms else d
                note = h[3] if (len(h) > 3 and h[3] is not None) else note0
                ev.append({"t": h[0] * bar + h[1] * step, "vel": h[2] * g, "note": note, "choke": choke,
                           "max_s": ms, "align_end": align})
            continue
        pats = p["pattern16"] if isinstance(p["pattern16"], list) else [p["pattern16"]]
        for k, b in enumerate(range(int(p["from"]), int(p["to"]))):
            pat = p["last"] if (b == p["to"] - 1 and p.get("last")) else pats[k % len(pats)]
            for s, v in pattern_steps(pat):
                ev.append({"t": b * bar + s * step, "vel": v * g, "note": note0, "choke": choke,
                           "max_s": max_s, "align_end": align})
    ev.sort(key=lambda e: e["t"])
    return ev


def written_gate(events: list[dict], index: int, sr: int) -> float | None:
    """Maximum written duration in seconds. None is open, zero occupies no mixer sample.

    Keep silent events in the input sequence because they can cut a preceding note.
    For end-aligned samples the onset depends on the source, not the next attack.
    """
    event = events[index]
    duration = event["max_s"]
    if duration is not None and (type(duration) not in (int, float) or not math.isfinite(duration)):
        raise RocciaError("Expected a finite duration")
    duration = duration or None  # The mixer treats max_s=0 as an open gate.
    if event["align_end"]:
        return duration
    start = event["t"]
    # Mixer._add clamps the onset at song zero but leaves the end on
    # the original clock. A pickup may have no audible samples left.
    onset = max(0., start)
    sample = round(onset * sr)
    if duration is not None:
        end = start + duration
        if round(end * sr) <= sample:
            return 0.
        if start < 0:
            duration = end
    if event["choke"] and index + 1 < len(events):
        stop = events[index + 1]["t"]
        if type(stop) not in (int, float) or not math.isfinite(stop):
            raise RocciaError("Expected a finite choke time")
        if round(stop * sr) <= sample:
            return 0.
        duration = min(duration, stop - onset) if duration is not None else stop - onset
    return duration


def _stem_period(part, default):
    """Apply the same per-part loop budget as Studio Live, also for imported scores."""
    start, stop = part["from"], part["to"]
    length = part.get("length_bars")
    if length is None:
        length = default
    if (not all(_finite(v) for v in (start, stop, length))
            or length <= 0 or start + length <= start or (stop - start) / length > 65536):
        raise RocciaError("Invalid stem length_bars. Use a positive period with at most 65536 repeats per part.")
    return length


def stem_loops(arr: dict, track: dict, stem_seconds: float) -> list[dict]:
    """Placements of a "stem" track: {"t", "gain", "cut_at" (s) or None, "bar"}."""
    return list(iter_stem_loops(arr, track, stem_seconds))


def iter_stem_loops(arr: dict, track: dict, stem_seconds: float):
    """Stream placements so a reader can stop before expanding a dense track."""
    bar = bars_to_seconds(arr, 1)
    for p in track.get("parts") or []:
        L = _stem_period(p, max(1, round(stem_seconds / bar)))
        b = p["from"]
        while b < p["to"] - 1e-9:
            if b + L <= b:
                raise RocciaError("Stem length_bars is too small to advance the clock")
            yield {"t": b * bar, "bar": b, "gain": 10 ** (p.get("gain_db", 0) / 20),
                   "cut_at": p["to"] * bar if b + L > p["to"] or "offset_s" in p else None,
                   **({"offset_s": p["offset_s"]} if "offset_s" in p else {})}
            b += L


# ---------------------------------------------------------------- validation

def _unknown(d: Any, allowed: set, where: str, errors: list) -> None:
    if not isinstance(d, dict):
        errors.append(f"{where}: must be an object")
        return
    bad = [k for k in d if k not in allowed]
    if bad:
        errors.append(f"{where}: unknown key(s) {bad} (allowed: {sorted(allowed - {'_loaded'})})")


def _track_bars(arr: dict, t: dict) -> set[int]:
    bars: set[int] = set()
    if "stem" in t:
        for p in t.get("parts") or []:
            bars.update(range(int(p.get("from", 0)), int(p.get("to", 0))))
        return bars
    try:
        bar = bars_to_seconds(arr, 1)
        for e in track_events(arr, t):
            bars.add(int(e["t"] / bar + 1e-9))
    except (KeyError, TypeError, IndexError, ValueError, RocciaError):
        pass
    return bars


def tape_stop_frames(stop: dict, bar_s: float, sr: int) -> tuple[int, int, int]:
    """Absolute start, slowdown length and subsequent hold, rounded separately like the mixer."""
    if not isinstance(stop, dict) or "bar" not in stop:
        raise RocciaError("tape stop needs a bar")
    buses = stop.get("buses")
    if buses is not None and (not isinstance(buses, (list, tuple))
                              or not all(isinstance(b, str) and b.strip() for b in buses)):
        raise RocciaError("tape stop buses must be a list of names")
    step_s = bar_s / 16
    try:
        for key in ("bar", "step", "steps", "silence_steps", "shape"):
            v = stop.get(key, 0)
            if type(v) not in (int, float) or not math.isfinite(v):
                raise RocciaError(f"tape stop {key} must be a finite number")
        start = stop["bar"] * bar_s + stop.get("step", 0) * step_s
        if start < 0:
            raise RocciaError("tape stop starts before the song", hint="check bar and step together")
        if stop.get("shape", 1.6) <= 0:
            raise RocciaError("tape stop shape must be positive")
        if stop.get("silence_steps", 0) < 0:
            raise RocciaError("tape stop silence_steps cannot be negative")
        frames = round(stop.get("steps", 4) * step_s * sr)
        if frames <= 0:
            raise RocciaError("tape stop steps must cover at least one sample")
        return round(start * sr), frames, round(stop.get("silence_steps", 0) * step_s * sr)
    except (ValueError, OverflowError) as error:
        raise RocciaError("tape stop timing outside the numeric range") from error


def tape_stop_targets(stop, buses):
    """Use each available bus once. By default sound design keeps playing."""
    selected = stop.get("buses")
    if selected:
        return [b for b in dict.fromkeys(selected) if b in buses]
    return [b for b in buses if b not in NO_TAPE_STOP_BUSES]


def sidechain_parameters(rule, *, curve_only=False):
    """Shared guard for imported arrangements, the mixer and Studio's bounded bus comparison."""
    if not isinstance(rule, dict):
        raise RocciaError("sidechain must be an object")
    for key in ("from", "to"):
        if key == "to" and curve_only and key not in rule:
            continue
        ids = rule.get(key)
        if not isinstance(ids, (list, tuple)) or not ids or not all(isinstance(v, str) and v.strip() for v in ids):
            raise RocciaError(f"sidechain {key} must be a non-empty list of names")
    db = rule.get("db")
    release = rule.get("release_ms", 140)
    try:
        if type(db) not in (int, float) or not math.isfinite(db) or db > 0:
            raise RocciaError("sidechain db must be finite and at most 0 (e.g. -6)")
        if type(release) not in (int, float) or not math.isfinite(release) or release <= 0:
            raise RocciaError("sidechain release_ms must be finite and positive (e.g. 140)")
    except OverflowError as error:
        raise RocciaError("sidechain db or release_ms outside the numeric range") from error
    return db, release


def score_clock(arr: dict, errors: list | None = None):
    """Validate the written clock without resolving audio. The map and mixer share these bounds."""
    issues = []
    bpm, bars = arr.get("bpm"), arr.get("bars")
    end = arr.get("end", {})
    if not isinstance(end, dict):
        issues.append("end: expected an object with bar and tail_s")
        end = {}
    if type(bars) is not int or not _finite(bars) or bars <= 0:
        issues.append("bars: expected a positive integer")
        bars = None
    stop = end.get("bar", bars or 0)
    tail = end.get("tail_s", DEFAULT_TAIL_S)
    if not _finite(stop) or stop < 0:
        issues.append("end.bar: expected a finite non-negative bar")
        stop = 0
    elif bars and stop > bars:
        issues.append(f"end.bar {stop} is after bars {bars}")
    if not _finite(tail) or tail < 0:
        issues.append("end.tail_s: expected finite non-negative seconds")
        tail = 0
    bar_s = 240.0 / bpm if _finite(bpm) and bpm > 0 else None
    if not bar_s or not math.isfinite(bar_s) or bar_s * SR < 1:
        issues.append("bpm: expected a positive finite tempo with at least one sample per bar")
    elif not issues:
        # Keep integer sample positions representable in the double precision mixer clock.
        if (bars + 2) * bar_s * SR >= 2**53:
            issues.append("bars: mixer span outside sample clock range")
        elif not 1 <= bars_to_seconds(arr, stop) * SR + tail * SR < 2**53:
            issues.append("end: duration outside sample clock range")
    if issues:
        if errors is None:
            raise RocciaError(issues[0])
        errors.extend(issues)
        bar_s = None
    return bars, stop, tail, bar_s


def event_gain(obj: dict, where: str) -> float:
    """Check event defaults before any expansion. Signed velocities preserve polarity."""
    cap = obj.get("max_s")
    if cap is not None and (not _finite(cap) or cap < 0 or cap * SR >= 2**53):
        raise RocciaError(f"{where}.max_s: expected non-negative seconds within the sample clock")
    for field in ("note", "root_midi"):
        if obj.get(field) is not None and not _finite(obj[field]):
            raise RocciaError(f"{where}.{field}: expected a finite MIDI note or null")
    vel, db = obj.get("vel", 1), obj.get("gain_db", 0)
    if not _finite(vel) or not _finite(db):
        raise RocciaError(f"{where}: expected finite vel and gain_db")
    try:
        gain = vel * 10 ** (db / 20)
        if not _finite(gain):
            raise OverflowError
        return gain
    except OverflowError:
        raise RocciaError(f"{where}: vel and gain_db overflow the mixer") from None


def check_part_clock(part: dict, bar_s: float | None, where: str) -> None:
    """Validate positions and levels without loading the sound or materializing events."""
    if not isinstance(part, dict):
        raise RocciaError(f"{where}: expected a part")
    gain = event_gain(part, where)
    if "hits" not in part:
        if not _finite(part.get("from")) or not _finite(part.get("to")):
            raise RocciaError(f"{where}: needs finite 'from' and 'to' bars or 'hits'")
        if bar_s and max(abs(part["from"]), abs(part["to"])) * bar_s * SR >= 2**53:
            raise RocciaError(f"{where}: part outside sample clock range")
        return
    if not isinstance(part["hits"], (list, tuple)):
        raise RocciaError(f"{where}.hits: expected a list of hits")
    for i, h in enumerate(part["hits"]):
        if not isinstance(h, (list, tuple)) or len(h) < 3 or not (_finite(h[0]) and _finite(h[1]) and _finite(h[2])):
            raise RocciaError(f"{where}.hits[{i}]: expected finite [bar, step16, vel, (note), (dur_steps)]")
        if len(h) > 3 and h[3] is not None and not _finite(h[3]):
            raise RocciaError(f"{where}.hits[{i}]: expected a finite MIDI note or null")
        duration = h[4] if len(h) > 4 and h[4] is not None else 0
        if not _finite(duration) or duration < 0:
            raise RocciaError(f"{where}.hits[{i}]: expected non-negative dur_steps or null")
        if not _finite(h[2] * gain):
            raise RocciaError(f"{where}.hits[{i}]: velocity overflows the part gain")
        if bar_s:
            at = h[0] * bar_s + h[1] * (bar_s / 16)
            if not abs(at) * SR < 2**53 or duration * (bar_s / 16) * SR >= 2**53:
                raise RocciaError(f"{where}.hits[{i}]: time outside sample clock range")


def _part_work(part):
    if "hits" in part:
        return len(part["hits"])
    # Legacy patterns may be longer than a bar. Include their actual cost before expanding.
    pattern = part.get("pattern16", "")
    patterns = pattern if isinstance(pattern, list) else [pattern]
    size = max(16, len(str(part.get("last") or "")), max((len(str(p)) for p in patterns), default=0))
    return size * max(0, int(part["to"]) - int(part["from"]))


def check_track_clock(track, bar_s, where, budget):
    """Bound a timing-only read before expanding a track. Never resolve samples or tuning files."""
    event_gain(track, where)
    for j, part in enumerate(track.get("parts") or []):
        name = f"{where}.parts[{j}]"
        if isinstance(part, dict) and isinstance(part.get("hits"), (list, tuple)) and len(part["hits"]) > budget:
            raise RocciaError(f"{name}: Too many written hits for one timing map")
        check_part_clock(part, bar_s, name)
        if "stem" in track:
            if "hits" in part:
                raise RocciaError(f"{name}: use from and to on a stem")
            continue
        budget -= _part_work(part)
        if budget < 0:
            raise RocciaError(f"{name}: Too many written steps for one timing map")
    return budget


def validate(arr: dict, project_dir: str | None = None) -> dict:
    """Check structure, references and musical sanity WITHOUT rendering.
    Returns {"errors": [str], "warnings": [str], "summary": {"bars", "seconds", "tracks", "buses", "sounds_missing": [...]}}.
    Errors: unknown keys in strict places, bad pattern chars, parts outside 0..bars, missing sound/stem files,
    sidechain from a track id that does not exist. Warnings: main sound present in > 70 % of bars ("spammed"),
    no silence/thinning in the first 4 bars (intro does not grow), audio after end bar, missing master target."""
    E: list[str] = []
    W: list[str] = []
    missing: list[str] = []
    pdir = project_dir_of(arr, project_dir)
    _unknown(arr, TOP_KEYS, "arrangement", E)
    nbars, end_bar, tail_s, bar_s = score_clock(arr, E)
    bpm = arr["bpm"] if bar_s else None
    if isinstance(arr.get("end"), dict):
        _unknown(arr["end"], END_KEYS, "end", E)
    sounds = arr.get("sounds") or {}
    checked: dict[str, bool] = {}

    def check_file(ref: str, where: str) -> None:
        if ref in checked:
            return
        try:
            resolve_ref(ref, pdir)
            checked[ref] = True
        except MissingSound as e:
            checked[ref] = False
            missing.append(ref)
            E.append(f"{where}: {e} ({e.hint})" if e.hint else f"{where}: {e}")

    for sid, s in sounds.items():
        _unknown(s, SOUND_KEYS, f"sounds.{sid}", E)
        if isinstance(s, dict):
            try:
                event_gain(s, f"sounds.{sid}")
            except RocciaError as error:
                E.append(str(error))
            if not s.get("file"):
                E.append(f"sounds.{sid}: missing 'file'")
            else:
                check_file(s["file"], f"sounds.{sid}")
    ids: list[str] = []
    stems: set[str] = set()
    buses_used: set[str] = set()
    limit = (nbars + 2) if nbars else None
    for i, t in enumerate(arr.get("tracks") or []):
        tid = t.get("id") if isinstance(t, dict) else None
        where = f"tracks[{i}]" + (f" ({tid})" if tid else "")
        _unknown(t, TRACK_KEYS, where, E)
        if not isinstance(t, dict):
            continue
        if not tid:
            E.append(f"{where}: missing 'id'")
        elif tid in ids:
            E.append(f"{where}: duplicate track id {tid!r}")
        ids.append(tid)
        if not t.get("bus"):
            E.append(f"{where}: missing 'bus'")
        else:
            buses_used.add(t["bus"])
        if ("sound" in t) == ("stem" in t):
            E.append(f"{where}: give exactly one of 'sound' (one-shot) or 'stem' (rendered part)")
        if "sound" in t and t["sound"] not in sounds:
            E.append(f"{where}: sound {t['sound']!r} is not defined in 'sounds'")
        try:
            event_gain(t, where)
        except RocciaError as error:
            E.append(str(error))
        if "release_ms" in t:
            release = t["release_ms"]
            if "sound" not in t or type(release) not in (int, float) or not 4 <= release <= 250:
                E.append(f"{where}.release_ms: expected 4..250 ms on a sound track")
        if "stem" in t:
            if isinstance(tid, str):
                stems.add(tid)
            check_file(t["stem"], where)
        if "inserts" in t and bpm and nbars:
            from .inserts import chain
            try:
                chain(t["inserts"], bpm, int((nbars + 2) * bar_s * SR))
            except RocciaError as error:
                E.append(f"{where}: {error}")
        if "eq" in t:
            bands = t["eq"]
            if not isinstance(bands, (list, tuple)):
                E.append(f"{where}.eq: expected a list of [hz, db, q] bands")
            else:
                for k, band in enumerate(bands):
                    if not (isinstance(band, (list, tuple)) and len(band) == 3
                            and all(type(v) in (int, float) for v in band)
                            and 20 <= band[0] <= 22000 and -24 <= band[1] <= 24 and 0.1 <= band[2] <= 30):
                        E.append(f"{where}.eq[{k}]: expected [hz 20..22000, db -24..24, q 0.1..30]")
        for k, au in enumerate(t.get("automation") or []):
            _unknown(au, AUTOMATION_KEYS, f"{where}.automation[{k}]", E)
            if isinstance(au, dict):
                typ = au.get("type")
                if typ not in AUTOMATION_TYPES:
                    E.append(f"{where}.automation[{k}]: type must be one of {sorted(AUTOMATION_TYPES)}")
                elif not au.get("points"):
                    E.append(f"{where}.automation[{k}]: needs points [[bar, {AUTOMATION_TYPES[typ][2]}], ...]")
                else:
                    lo, hi, unit = AUTOMATION_TYPES[typ]
                    try:
                        if not all(_finite(b) and _finite(v) for b, v in au["points"]):
                            raise ValueError
                        vals = [v for _b, v in au["points"]]
                        bad = [v for v in vals if not lo <= v <= hi]
                        if bad:
                            E.append(f"{where}.automation[{k}]: {typ} values must be {lo}..{hi} ({unit}), got {bad[:3]}")
                    except (TypeError, ValueError):
                        E.append(f"{where}.automation[{k}]: points must be finite [[bar, value], ...]")
                if "v5_window" in au and (typ not in ("lp", "hp") or not isinstance(au["v5_window"], bool)):
                    E.append(f"{where}.automation[{k}]: v5_window is a boolean for lp/hp only")
                if au.get("reverb") is not None and typ != "reverb":
                    E.append(f"{where}.automation[{k}]: 'reverb' settings only go with type 'reverb'")
        if t.get("parts") is not None and not isinstance(t["parts"], (list, tuple)):
            E.append(f"{where}.parts: expected a list of parts")
            continue
        if not t.get("parts"):
            W.append(f"{where}: no parts (the track is silent)")
        for j, p in enumerate(t.get("parts") or []):
            pw = f"{where}.parts[{j}]"
            _unknown(p, PART_KEYS, pw, E)
            if not isinstance(p, dict):
                continue
            try:
                check_part_clock(p, bar_s, pw)
            except RocciaError as error:
                E.append(str(error))
                continue
            if "offset_s" in p:
                offset = p["offset_s"]
                if ("stem" not in t or not _finite(offset) or offset < 0):
                    E.append(f"{pw}: offset_s must be a non-negative number of seconds on a stem")
            if "hits" in p:
                if "stem" in t:
                    E.append(f"{pw}: use from and to on a stem")
                    continue
                for h in p["hits"]:
                    if limit is not None and not 0 <= h[0] < limit:
                        E.append(f"{pw}: hit at bar {h[0]} outside 0..{nbars}")
                    elif (bar_s and not p.get("align_end", t.get("align_end"))
                          and h[0] * bar_s + h[1] * (bar_s / 16) >= end_bar * bar_s + tail_s):
                        W.append(f"{pw}: hit at bar {h[0]} step {h[1]} is after the end (bar {end_bar} + {tail_s} s): it will be cut")
                continue
            if "stem" in t and p.get("length_bars") is not None:
                try:
                    _stem_period(p, 1)
                except RocciaError as error:
                    E.append(f"{pw}: {error}")
                    continue
            if p["to"] <= p["from"] or p["from"] < 0 or (nbars and (p["from"] >= nbars or p["to"] > nbars + 2)):
                E.append(f"{pw}: bars {p['from']}..{p['to']} outside the arrangement (0..{nbars})")
            elif p["to"] > end_bar + 1:
                W.append(f"{pw}: runs to bar {p['to']}, after the end bar {end_bar}: audio after the end is cut")
            if "sound" in t:
                pats = p.get("pattern16")
                if pats is None or pats == []:
                    E.append(f"{pw}: needs 'pattern16' (or 'hits')")
                    continue
                pats = pats if isinstance(pats, list) else [pats]
                if p.get("last"):
                    pats = [*pats, p["last"]]
                for s in pats:
                    bad = sorted({c for c in str(s) if c not in "xog."})
                    if bad or not isinstance(s, str):
                        E.append(f"{pw}: pattern {s!r} has bad character(s) {bad}: use x o g .")
                    elif len(s) != 16:
                        W.append(f"{pw}: pattern {s!r} has {len(s)} steps, not 16")
    for k, sc in enumerate(arr.get("sidechain") or []):
        _unknown(sc, SIDECHAIN_KEYS, f"sidechain[{k}]", E)
        if not isinstance(sc, dict):
            continue
        try:
            sidechain_parameters(sc)
        except RocciaError as error:
            E.append(f"sidechain[{k}]: {error}")
            continue
        for src in sc["from"]:
            if src not in ids:
                E.append(f"sidechain[{k}]: source track {src!r} does not exist")
            elif src in stems:
                W.append(f"sidechain[{k}]: stem {src!r} sends no triggers. Use a sound track with written hits.")
        for b in sc.get("to") or []:
            if b not in buses_used:
                W.append(f"sidechain[{k}]: destination bus {b!r} has no tracks")
    for name, c in (arr.get("buses") or {}).items():
        _check_bus(c, f"buses.{name}", E)
        if name not in buses_used:
            W.append(f"buses.{name}: settings for a bus with no tracks")
    sl = arr.get("slowed") or {}
    _unknown(sl, SLOWED_KEYS, "slowed", E)
    for name, c in (sl.get("buses") or {}).items():
        _check_bus(c, f"slowed.buses.{name}", E)
    factor = sl.get("factor", DEFAULT_SLOWED["factor"])
    tail = sl.get("tail_s", DEFAULT_SLOWED["tail_s"])
    if not _finite(tail) or tail < 0 or tail * SR >= 2**53:
        E.append("slowed.tail_s: expected finite non-negative seconds within the sample clock")
    if not _finite(factor) or not 0.5 <= factor <= 1.0:
        E.append("slowed.factor must be between 0.5 and 1.0")
    stops = arr.get("tape_stops") or []
    if not isinstance(stops, list):
        E.append("tape_stops must be a list")
        stops = []
    for k, ts in enumerate(stops):
        _unknown(ts, TAPE_KEYS, f"tape_stops[{k}]", E)
        if isinstance(ts, dict) and bar_s:
            try:
                first, _, _ = tape_stop_frames(ts, bar_s, SR)
            except RocciaError as error:
                E.append(f"tape_stops[{k}]: {error}")
                continue
            if limit is not None and first >= int(limit * bar_s * SR):
                W.append(f"tape_stops[{k}]: starts outside the mixer buffer")
            for b in ts.get("buses") or []:
                if b not in buses_used:
                    W.append(f"tape_stops[{k}]: bus {b!r} has no tracks")
    m = arr.get("master") or {}
    _unknown(m, MASTER_KEYS, "master", E)
    if "inserts" in m and bar_s:
        from .inserts import chain
        try:
            chain(m["inserts"], bpm, int((end_bar * bar_s + tail_s) * SR))
        except RocciaError as error:
            E.append(f"master: {error}")
    if isinstance(m.get("glue"), dict):
        _unknown(m["glue"], GLUE_KEYS, "master.glue", E)
    if "master.lufs" in (arr.get("_loaded") or {}).get("defaults", []):
        W.append(f"master: no loudness target, using {DEFAULT_MASTER['lufs']} LUFS (set master.lufs from the genre template)")
    # Do not expand a rejected arrangement just to generate advisory warnings.
    work = 0
    if nbars and bpm and not E:
        # Advisory density checks must not allocate a huge event list for a long repeated pattern.
        work = sum(_part_work(p) for t in arr.get("tracks") or [] if not t.get("mute") for p in t.get("parts") or [])
        if work > 200_000:
            W.append("Skipped bar density advice above 200,000 written steps")
    if nbars and bpm and not E and work <= 200_000:
        per_track = {t.get("id"): _track_bars(arr, t) for t in arr.get("tracks") or [] if isinstance(t, dict) and not t.get("mute")}
        mains = arr.get("main")
        mains = [mains] if isinstance(mains, str) else list(mains or [])
        mains += [t["id"] for t in arr.get("tracks") or [] if isinstance(t, dict) and t.get("main") and t.get("id")]
        span = max(1, end_bar)
        for mid in mains:
            if mid not in per_track:
                W.append(f"main: track {mid!r} does not exist")
                continue
            frac = len([b for b in per_track[mid] if b < span]) / span
            if frac > 0.7:
                W.append(f"main sound {mid!r} plays in {frac:.0%} of the bars (> 70 %): it gets spammed; present it, then let it rest")
        if span >= 8 and per_track:
            # A fractional end still includes the final partial bar.
            count = Counter(b for occupied in per_track.values() for b in occupied if 0 <= b < span)
            if count and min(count[b] for b in range(4)) >= 0.8 * max(count.values()):
                W.append("intro does not grow: the first 4 bars are as full as the busiest bar (start thinner, add parts over time)")
    for where, obj in [("arrangement", arr)] + [(f"tracks[{i}]", t) for i, t in enumerate(arr.get("tracks") or [])
                                                 if isinstance(t, dict)]:
        if obj.get("tuning"):
            if not isinstance(obj["tuning"], str):
                E.append(f"{where}.tuning: must be a tuning name or a .scl path")
                continue
            try:
                from ..core.tuning import get_tuning
                get_tuning(obj["tuning"], root=obj.get("tuning_root"), base_dir=pdir)
            except RocciaError as e:
                E.append(f"{where}.tuning: {e}" + (f" ({e.hint})" if getattr(e, "hint", None) else ""))
        elif obj.get("tuning_root") is not None and where == "arrangement" and not any(
                isinstance(t, dict) and t.get("tuning") for t in arr.get("tracks") or []):
            W.append("tuning_root without a tuning: it does nothing")
    _check_sections(arr, end_bar, E, W)
    seconds = round(end_bar * bar_s + tail_s, 2) if bar_s else None
    return {"errors": E, "warnings": W,
            "summary": {"bars": nbars, "end_bar": end_bar, "seconds": seconds, "tracks": len(arr.get("tracks") or []),
                        "buses": sorted(buses_used), "sounds_missing": missing,
                        "legacy_migrated": (arr.get("_loaded") or {}).get("legacy", False)}}


def _check_sections(arr: dict, end_bar: float, errors: list, warnings: list) -> None:
    sections = arr.get("sections", {})
    if not isinstance(sections, dict):
        errors.append("sections: expected an object keyed by section id")
        return
    spans = []
    for key, v in sections.items():
        if not (isinstance(v, (list, tuple)) and len(v) == 2 and
                all(_finite(x) for x in v) and v[1] > v[0]):
            errors.append(f"sections.{key}: must be [from_bar, to_bar]")
        else:
            spans.append((v[0], v[1], key))
    # Legacy arrangements may only mark a few regions for measurement.
    # Styling issues should never block a render.
    meta = arr.get("meta")
    if not isinstance(meta, dict) or "roccia_scene" not in meta:
        return
    scene = meta["roccia_scene"]
    if not isinstance(scene, dict):
        warnings.append("meta.roccia_scene: expected an object keyed by section id")
        return
    cursor = 0
    for start, stop, key in sorted(spans):
        if start != cursor:
            problem = "gap" if start > cursor else "overlap"
            warnings.append(f"sections.{key}: {problem} at bar {start}, expected {cursor}")
        cursor = max(cursor, stop)
        item = scene.get(key)
        title = item.get("title") if isinstance(item, dict) else None
        if not isinstance(title, str) or not 1 <= len(" ".join(title.split())) <= 24:
            warnings.append(f"meta.roccia_scene.{key}: provide a title of 1–24 characters")
        if isinstance(item, dict) and "color" in item and not re.fullmatch(r"#[a-fA-F0-9]{6}", str(item["color"])):
            warnings.append(f"meta.roccia_scene.{key}.color: use #RRGGBB")
    if cursor != end_bar:
        warnings.append(f"sections: canvas ends at bar {cursor}, expected {end_bar}")
    for key in scene:
        if key not in sections:
            warnings.append(f"meta.roccia_scene.{key}: no matching section")


def _check_bus(c: Any, where: str, E: list) -> None:
    _unknown(c, BUS_KEYS, where, E)
    if not isinstance(c, dict):
        return
    if "compressor" in c:
        cfg = c["compressor"]
        _unknown(cfg, GLUE_KEYS, f"{where}.compressor", E)
        if isinstance(cfg, dict):
            limits = {"threshold_db": (-80, 0), "ratio": (1, 20), "attack_ms": (.5, 500), "release_ms": (1, 1000)}
            for key, value in cfg.items():
                if key in limits:
                    lo, hi = limits[key]
                    if type(value) not in (int, float) or not lo <= value <= hi:
                        E.append(f"{where}.compressor.{key}: expected a number in {lo}..{hi}")
    if isinstance(c.get("wide"), dict):
        _unknown(c["wide"], WIDE_KEYS, f"{where}.wide", E)
    if isinstance(c.get("reverb"), dict):
        _unknown(c["reverb"], REVERB_KEYS, f"{where}.reverb", E)
    for b in c.get("eq") or []:
        if not (isinstance(b, (list, tuple)) and len(b) == 3):
            E.append(f"{where}.eq: each band is [hz, db, q], got {b!r}")


# ---------------------------------------------------------------- example

EXAMPLE_SOUNDS = {   # starter-set ids (package C ships them in sounds/starter/); root_midi as measured in the index
    "kick": {"file": "starter:drums/kick/roccia-hardtekk-kick-hard-g1", "root_midi": 31.0},
    "clap": {"file": "starter:drums/snare/roccia-hardtekk-clap-tekk", "root_midi": None},
    "hat": {"file": "starter:drums/hat-closed/renoise-forum-cc0-sample17-clsdhat1", "root_midi": None, "role": "hat_closed"},
    "bass": {"file": "starter:bass/misc/roccia-hardtekk-bass-808-g1", "root_midi": 31.0},
    "lead": {"file": "starter:synth/misc/beat-oneshots-scr-a", "root_midi": 66.01},
    "riser": {"file": "starter:fx/riser/retro-drum-kit-riser-2-roll-spam-2b", "root_midi": None},
    "impact": {"file": "starter:fx/impact/retro-drum-kit-impact-1-kick-sub-crash-g1", "root_midi": None},
}


def example(genre: str = "hardtekk") -> dict[str, Any]:
    """A small, valid, renderable arrangement using only starter sounds (used by tests and by the skill as a template).
    genre: "hardtekk" (130 BPM, four on the floor) or "trap" (140 BPM, half-time); anything else -> hardtekk.
    Form (bars): intro 0-8 (grows), drop1 8-16, break 16-20 (tape stop into it), drop2 20-28, hard end at 28."""
    trap = str(genre).lower() in ("trap", "phonk", "drill", "epic trap")
    bpm = 140 if trap else 130
    kick_pat = "x.........x....." if trap else "x...x...x...x..."
    clap_pat = "........x......." if trap else "....x.......x..."
    hat_pat = "x.x.x.x.x.xox.x." if trap else "..x...x...x...x."
    # G minor riff for the main sound: G Bb D F / Eb D Bb G (MIDI), one note per beat on the off-steps
    riff = [67, 70, 74, 77, 75, 74, 70, 67]

    def lead_hits(b0: int, b1: int, vel: float) -> list:
        return [[b, s, vel, riff[(2 * (b - b0) + k) % len(riff)], 3] for b in range(b0, b1) for k, s in enumerate((2, 10))]

    bass_notes = [31, 31, 34, 29]  # G G Bb F (one per bar)

    def bass_hits(b0: int, b1: int) -> list:
        steps = (0, 10) if trap else (2, 6, 10, 14)
        return [[b, s, 1.0, bass_notes[(b - b0) % 4], 1.75] for b in range(b0, b1) for s in steps]   # short notes: bounce

    return {
        "schema": SCHEMA, "title": f"example {('trap' if trap else 'hardtekk')}", "bpm": bpm, "bars": 28, "key": "G minor",
        "sections": {"intro": [0, 8], "drop1": [8, 16], "break": [16, 20], "drop2": [20, 28]},
        "intro": [0, 8],
        "sounds": copy.deepcopy(EXAMPLE_SOUNDS),
        "tracks": [
            {"id": "kick", "bus": "drums", "sound": "kick", "note": 31, "choke": True, "max_s": 0.22,
             "parts": [{"from": 4, "to": 8, "pattern16": kick_pat, "vel": 0.8, "last": "x...x...x.x.xxxx" if not trap else kick_pat},
                       {"from": 8, "to": 16, "pattern16": kick_pat},
                       {"from": 20, "to": 28, "pattern16": kick_pat},
                       {"hits": [[28, 0, 1.0]]}]},
            {"id": "clap", "bus": "drums", "sound": "clap", "gain_db": -3,
             "parts": [{"from": 8, "to": 16, "pattern16": clap_pat}, {"from": 20, "to": 28, "pattern16": clap_pat}]},
            {"id": "hat", "bus": "drums", "sound": "hat", "gain_db": -9, "pan": 0.15,
             "parts": [{"from": 6, "to": 16, "pattern16": hat_pat}, {"from": 18, "to": 28, "pattern16": hat_pat}],
             "automation": [{"type": "hp", "points": [[6, 6000], [7.9, 400], [8, 20]]}]},
            {"id": "bass", "bus": "bass", "sound": "bass", "choke": True,
             "parts": [{"hits": bass_hits(8, 16) + bass_hits(20, 28)}]},
            {"id": "lead", "bus": "music", "sound": "lead", "gain_db": -4, "main": True,
             "parts": [{"hits": lead_hits(0, 4, 0.6)}, {"hits": lead_hits(8, 12, 0.9)}, {"hits": lead_hits(20, 24, 1.0)}],
             "automation": [{"type": "lp", "points": [[0, 600], [3.9, 6000], [4, 20000]]}]},
            {"id": "riser", "bus": "fx", "sound": "riser", "gain_db": -8, "align_end": True,
             "parts": [{"hits": [[8, 0, 1.0], [20, 0, 1.0]]}]},
            {"id": "impact", "bus": "fx", "sound": "impact", "gain_db": -6,
             "parts": [{"hits": [[8, 0, 1.0], [20, 0, 1.0], [28, 0, 1.0]]}]},
        ],
        "sidechain": [{"from": ["kick"], "to": ["bass", "music"], "db": -6, "release_ms": 140}],
        "buses": {
            "drums": {"hp": 30, "saturate": 1.4, "eq": [[5000, 1.5, 0.8]]},
            "bass": {"mono_below": 150},
            "music": {"hp": 120, "wide": {"db": 2, "above": 1500}, "reverb": {"room": 0.8, "wet": 0.18, "hp": 300}},
            "fx": {"hp": 80, "mono_below": 150},
        },
        "tape_stops": [{"bar": 15, "step": 8, "steps": 8, "shape": 1.6}],
        "master": {"lufs": -9.0, "ceiling_db": -1.0, "glue": {"threshold_db": -14, "ratio": 2, "attack_ms": 30, "release_ms": 120},
                   "console": True},
        "end": {"bar": 28, "tail_s": 1.5},
        "slowed": {"factor": 0.89, "tail_s": 4.0,
                   "buses": {"music": {"hp": 120, "reverb": {"room": 0.94, "wet": 0.32, "hp": 300, "damping": 0.3}},
                             "fx": {"hp": 80, "mono_below": 150, "reverb": {"room": 0.92, "wet": 0.25, "hp": 300}}}},
    }
