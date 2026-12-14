"""Drum hits and kits: layer real samples (and synth layers), shape them with ONE common chain so a kit is coherent
(port of drumkit/colore.py), optional 80s treatments (gated plate, room, tape; port of fabbrica_gta6_batteria.py)."""
from __future__ import annotations

import json
import math
import os
import re

import numpy as np

from ..core.audio import SR, peak_db
from ..core.dsp import pitch_resample
from ..core.errors import RocciaError
from ..core.notes import midi_to_note, note_to_midi
from ..fx import _dsp, _io
from ..fx.pitched import detect_pitch
from . import synth

ROLES = ["kick", "kick_hard", "sub", "808", "snare", "clap", "rim", "hat_closed", "hat_open", "shaker", "ride", "crash",
         "tom", "perc", "impact", "reverse", "fill"]

# crest target (peak minus RMS of the 200 ms from the peak, dB), from the anatomy of modern kits
CREST = {"kick": 5.5, "kick_hard": 7.5, "sub": 5.0, "808": 6.5, "snare": 8.5, "clap": 8.5, "rim": 12.0, "perc": 12.0,
         "hat_closed": 14.0, "hat_open": 14.0, "shaker": 13.0, "ride": 14.0, "crash": 14.0, "tom": 9.0, "impact": 7.0,
         "reverse": 11.0, "fill": None}
MIN_LENGTH = {"kick": 0.42, "kick_hard": 0.42, "perc": 0.15, "rim": 0.15, "hat_closed": 0.2, "hat_open": 0.2, "shaker": 0.25,
              "snare": 0.3, "clap": 0.3, "tom": 0.4}
TONAL = {"kick", "kick_hard", "sub", "808", "tom", "perc", "impact"}


# ------------------------------------------------------------------ the common chain (colore.py)
def _hp1(x: np.ndarray, fc: float) -> np.ndarray:
    """one-pole high-pass via FFT: H = jf / (jf + fc)"""
    n = x.shape[-1]
    N = 1 << ((n - 1).bit_length() + 1)
    f = np.fft.rfftfreq(N, 1 / SR)
    return np.fft.irfft(np.fft.rfft(x, N) * ((1j * f) / (1j * f + fc)), N)[..., :n]


def _mono_below(x: np.ndarray, fc: float = 150.0) -> np.ndarray:
    n = x.shape[-1]
    N = 1 << ((n - 1).bit_length() + 1)
    X = np.fft.rfft(x, N)
    f = np.fft.rfftfreq(N, 1 / SR)
    w = np.clip((f - fc * 0.8) / (fc * 0.4), 0, 1)       # 120-180 Hz crossfade
    X = X.mean(0)[None] * (1 - w) + X * w
    return np.fft.irfft(X, N)[..., :n]


def _colour(x: np.ndarray, drive: float) -> np.ndarray:
    """asymmetric tanh (+ light 2nd harmonic)"""
    return np.tanh(drive * x + 0.08 * drive * x * x) / math.tanh(drive)


def crest200(x: np.ndarray) -> float:
    """crest over the 200 ms starting 10 ms before the peak (not from the file start: slow-rising sounds would
    otherwise push the drive to the maximum)"""
    mm = x.mean(0)
    ip = max(0, int(np.argmax(np.abs(mm))) - int(0.01 * SR))
    m = mm[ip:ip + int(0.2 * SR)]
    return 20 * math.log10(np.abs(x).max() + 1e-12) - 20 * math.log10(math.sqrt((m ** 2).mean()) + 1e-12)


def _finish(x: np.ndarray, drive: float) -> np.ndarray:
    x = _colour(x, drive)
    x = _mono_below(x, 150)          # tanh on L/R separately recreates a little side below 150 Hz
    x = _hp1(x, 5.0)                 # DC only (18 Hz here tilted flat 49 Hz crests: +3 dB of peaks)
    lim = 10 ** (-0.1 / 20)
    x = x / (np.abs(x).max() + 1e-12) * lim * 1.05
    return np.clip(x, -lim, lim)


def shape(x: np.ndarray, role: str, tune_midi: float | None = None, gate_s: float | None = None, drive: float | None = None,
          crest_db: float | None = None, transient_db: float = 0.0, tail_db: float = -60, min_length_s: float | None = None) -> np.ndarray:
    """Port of colora(): DC/HP 18 Hz, mono below 150 Hz, crest-targeted saturation (binary search on drive), peak -0.1 dBFS,
    tail trimmed at tail_db with 5 ms fade, padded to the role's typical length.
    tune_midi: retune (by resampling) from the detected pitch; gate_s: fade out from there (10 ms); drive: fixed
    saturation instead of the crest search; transient_db: boost (or cut) the first 5 ms, back to 0 dB by 25 ms."""
    x = _dsp.st2(x)
    if not x.size or np.abs(x).max() <= 0:
        raise RocciaError("silent input", hint="check the layer sources")
    if tune_midi is not None:
        root = detect_pitch(x, 25, 1200, from_s=0.03 if x.shape[1] > int(0.2 * SR) else 0.0)
        if root is None:
            raise RocciaError("tune: no stable pitch in this hit", hint="drop `tune` or use a tonal layer (kick body, 808, tom)")
        x = pitch_resample(x, float(tune_midi) - root)
    x = _hp1(x, 18.0)
    x = _mono_below(x, 150)
    x = x / (np.abs(x).max() + 1e-12)
    if transient_db:
        t = np.arange(x.shape[1]) / SR
        g_db = transient_db * np.clip((0.025 - t) / 0.02, 0, 1)
        x = x * 10 ** (g_db / 20)
        x = x / (np.abs(x).max() + 1e-12)
    if gate_s:
        g = int(gate_s * SR)
        if g < x.shape[1]:
            f = min(int(0.01 * SR), x.shape[1] - g)
            x = x[:, :g + f].copy()
            x[:, g:] *= np.cos(np.linspace(0, np.pi / 2, f)) ** 2
    target = crest_db if crest_db is not None else CREST.get(role)
    if drive is not None:
        y = _finish(x, max(1.0001, float(drive)))
    elif target is not None:
        lo, hi = 1.0001, 40.0
        if crest200(_finish(x, lo)) <= target:
            hi = lo                                  # already denser than the target: no extra drive
        else:
            for _ in range(28):
                d = math.sqrt(lo * hi)
                if crest200(_finish(x, d)) > target:
                    lo = d
                else:
                    hi = d
        y = _finish(x, hi)
    else:
        y = _finish(x, 1.5)
    y = _dsp.trim_tail(y, tail_db, 0.005, hop=48)
    ml = min_length_s if min_length_s is not None else MIN_LENGTH.get(role)
    if ml and y.shape[1] < int(ml * SR):     # digital silence up to the typical kit file length
        y = np.concatenate([y, np.zeros((2, int(ml * SR) - y.shape[1]))], 1)
    return y


# ------------------------------------------------------------------ layering
VOICE_FUNCS = ("kick", "snare", "hat", "fm_drum")


def voice_hit(spec: dict) -> np.ndarray:
    """One hit from the modelled drum voices (drums/voices.py, ports of the DaisySP / Plaits / Peaks drum models) or
    a PhISEM shaker (synth/voices/phisem.py). spec = {"voice": name, ...params}; "note" ("G1") may replace "freq".
    name: a drum preset (808_boom, hardtekk_kick, 909_kick, snare_analog, snare_synth_crack, hat_closed, hat_open,
    tom_low, zap), a model (kick, snare, hat, fm_drum + its knobs: model, tone, decay, accent, fm_amount, attack_fm,
    self_fm, drive, dirtiness, fm_decay, snappy, noisiness, noise), or "phisem" with kind = maraca, cabasa, sekere,
    tambourine, sleighbells, bamboo, guiro, water (+ intensity, decay, tune)."""
    from ..core.notes import midi_to_hz
    from . import voices
    p = dict(spec)
    name = str(p.pop("voice", ""))
    if p.get("note") is not None:
        p["freq"] = float(midi_to_hz(float(note_to_midi(p.pop("note")))))
    p.pop("note", None)
    try:
        if name in voices.PRESETS:
            return voices.preset(name, **p)
        if name in VOICE_FUNCS:
            return getattr(voices, name)(**p)
        if name == "phisem" or name.startswith("phisem:"):
            from ..synth.voices import phisem
            kind = name.split(":", 1)[1] if ":" in name else p.pop("kind", "maraca")
            p.pop("freq", None)
            return phisem.shaker(kind, 1, **p)
    except (TypeError, ValueError) as e:
        raise RocciaError(f"bad drum voice parameters for {name!r}: {e}") from e
    raise RocciaError(f"unknown drum voice {name!r}",
                      hint=f"presets {sorted(voices.PRESETS)}, models {list(VOICE_FUNCS)}, or 'phisem' + kind")


def _load_layer(spec: dict) -> tuple[np.ndarray, list[dict]]:
    src = spec.get("source")
    if isinstance(src, dict) and src.get("voice"):
        return voice_hit(src), [_io.OURS]
    if isinstance(src, dict):
        p = dict(src)
        role = p.pop("synth", None) or p.pop("role", None)
        if not role:
            raise RocciaError("synth layer needs {'synth': role}", hint=f"roles: {sorted(synth.GENERATORS)}")
        note = p.pop("note", None)
        seed = int(p.pop("seed", 0))
        x = synth.synth_hit(role, None if note is None else float(note_to_midi(note)), seed, **p)
        return x, [_io.OURS]
    if not src:
        raise RocciaError("layer without source",
                          hint='each layer needs "source": sound ref | file | {"synth": "kick"} | {"voice": "909_kick"}')
    return _io.load_sound(src)


def _layer(layers: list[dict]) -> tuple[np.ndarray, list[dict]]:
    if not layers:
        raise RocciaError("no layers", hint='layers: [{"source": ..., "gain_db": 0}, ...]')
    parts, sources = [], []
    for spec in layers:
        if isinstance(spec, str):
            spec = {"source": spec}
        x, src = _load_layer(spec)
        sources += src
        x = _dsp.st2(x)
        if spec.get("start_s"):
            x = x[:, int(float(spec["start_s"]) * SR):]
        x = x[:, _dsp.onset(x, -50.0, 0.5):]                       # phase-aligned on the attack
        if spec.get("length_s"):
            x = _dsp.fade(x[:, :int(float(spec["length_s"]) * SR)], 0, 0.005)
        if spec.get("tune_st"):
            x = pitch_resample(x, float(spec["tune_st"]))
        if spec.get("hp"):
            x = _dsp.hp(x, float(spec["hp"]))
        if spec.get("lp"):
            x = _dsp.lp(x, float(spec["lp"]))
        x = x * 10 ** (float(spec.get("gain_db", 0)) / 20)
        off = int(float(spec.get("offset_ms", 0)) * SR / 1000)
        parts.append((x, max(0, off)))
    n = max(x.shape[1] + o for x, o in parts)
    y = np.zeros((2, n))
    for x, o in parts:
        _dsp.place(y, x, o)
    return y, sources


def layer(layers: list[dict]) -> np.ndarray:
    """[{"source": sound id | path | {"synth": "kick", ...params}, "gain_db", "tune_st", "hp", "lp", "offset_ms",
         "start_s", "length_s"}] -> one hit, phase-aligned on the attack."""
    return _layer(layers)[0]


# ------------------------------------------------------------------ treatments (80s factory)
def tape(x: np.ndarray, drive: float = 0.55, saturation: float = 0.5) -> np.ndarray:
    """Tape colour: CHOWTapeModel if installed (wow/flutter off for one-shots), else a built-in approximation
    (soft asymmetric saturation, head bump, HF loss)."""
    x = _dsp.st2(x)
    try:
        from ..core import plugins
        from ..synth.host import quiet_stdout
        with quiet_stdout():
            c = plugins.load("CHOWTapeModel", "drums-tape")
        settings = {"wow_flutter_on_off": False, "tape_drive": drive, "tape_saturation": saturation, "tape_bias": 0.5,
                    "dry_wet": 100.0, "loss_on_off": True, "tape_speed": 15.0, "input_gain": 0.0, "output_gain": 0.0,
                    "compression_on_off": False, "degrade_on_off": False, "chew_on_off": False}
        for k, v in settings.items():
            if k in c.parameters:
                setattr(c, k, v)
        pad = np.zeros((2, int(0.05 * SR)))
        with quiet_stdout():
            y = c(np.ascontiguousarray(np.hstack([pad, x, pad]), dtype=np.float32), SR, reset=True).astype(np.float64)
        return y[:, pad.shape[1]:]
    except Exception:
        from pedalboard import LowpassFilter, LowShelfFilter
        d = 1 + 3 * drive * saturation
        y = np.tanh(d * x + 0.05 * d * x * x) / d * (1 + 0.3 * drive)
        return _dsp.pb(y, LowShelfFilter(90, 1.5, 0.7), LowpassFilter(14000))


def treat(x: np.ndarray, fx: list[dict] | None) -> tuple[np.ndarray, list[str]]:
    """fx items: {"gated_reverb": {rt60_s, hold_s, release_s, wet}} | {"room": {rt60_s, wet}} | {"tape": {drive, saturation}}
    | any synth fx item ({"pb": "Compressor", "args": {...}}, {"vst": ..., "param": {...}}, {"ir": "plate-short", "mix": .2})."""
    from ..fx.space import gated_reverb, room
    from ..synth.host import fx_chain
    warnings: list[str] = []
    for item in fx or []:
        if "gated_reverb" in item:
            x = gated_reverb(x, **(item["gated_reverb"] or {}))
        elif "room" in item:
            x = room(x, **(item["room"] or {}))
        elif "tape" in item:
            x = tape(x, **(item["tape"] or {}))
        else:
            chain = fx_chain([item])
            x = chain(x, SR)
            warnings += getattr(chain, "warnings", [])
    return x, warnings


# ------------------------------------------------------------------ tools
def _hit(role: str, layers: list[dict], tune=None, gate_s=None, drive=None, crest_db=None, fx=None, transient_db=0.0,
         tail_db=-60.0):
    if role not in ROLES:
        raise RocciaError(f"unknown role {role!r}", hint=f"roles: {ROLES}")
    x, sources = _layer(layers)
    x, warnings = treat(x, fx)
    tune_midi = None if tune in (None, "") else float(note_to_midi(tune))
    y = shape(x, role, tune_midi=tune_midi, gate_s=gate_s, drive=drive, crest_db=crest_db, transient_db=transient_db,
              tail_db=tail_db)
    return y, sources, warnings


def drum_make(role: str, layers: list[dict], out_path: str, tune: str | float | None = None, gate_s: float | None = None,
              drive: float | None = None, crest_db: float | None = None, fx: list[dict] | None = None,
              transient_db: float = 0.0, tail_db: float = -60.0) -> dict:
    """layer() + shape() + save + manifest (sources = every layer's sources). Returns {"path", "manifest", "pitch_midi", "peak_db"}."""
    from ..lock import heavy_job
    with heavy_job(f"drum_make:{role}"):
        y, sources, warnings = _hit(role, layers, tune, gate_s, drive, crest_db, fx, transient_db, tail_db)
    pitch = _hit_pitch(y, role, tune)
    params = {"role": role, "layers": layers, "tune": tune, "gate_s": gate_s, "drive": drive, "crest_db": crest_db,
              "fx": fx, "transient_db": transient_db, "tail_db": tail_db}
    r = _io.write_part(y, out_path, "drum_make", params, sources, role=role,
                       pitch_midi=None if pitch is None else round(pitch, 2), crest_db=round(crest200(y), 2))
    r.update({"pitch_midi": None if pitch is None else round(pitch, 2),
              "pitch": None if pitch is None else midi_to_note(round(pitch)), "crest_db": round(crest200(y), 2),
              "peak_db": round(peak_db(y), 2), "warnings": warnings})
    return r


def _hit_pitch(y: np.ndarray, role: str, tune=None) -> float | None:
    """Measured pitch of a finished hit (MIDI float). Measured like shape() does (past the click); if the shaped,
    saturated hit no longer gives a stable reading but it was tuned, the tuned note is the answer."""
    if role not in TONAL and tune in (None, ""):
        return None
    p = detect_pitch(y, 25, 1200, from_s=0.03 if y.shape[-1] > int(0.2 * SR) else 0.0)
    if p is None:
        p = detect_pitch(y, 25, 2000)
    if p is None and tune not in (None, ""):
        p = float(note_to_midi(tune))
    return p


def build_kit(spec: dict, out_dir: str) -> dict:
    """spec {"name", "bpm"?, "key"?, "hits": {"kick": {"layers": [...], "shape": {...}, "fx": [...]}, ...}} -> writes
    <out_dir>/<name>/<role>_<n>.wav (+ manifests) and kit.json. Returns {"kit_dir", "files": {role: path}}.
    A hit may also be a list of variants (role_1, role_2 ...); "role" inside a hit overrides the key (e.g. key
    "snare_gated" with "role": "snare"). shape keys: tune, gate_s, drive, crest_db, transient_db, tail_db."""
    from ..lock import heavy_job
    name = re.sub(r"[^A-Za-z0-9 _\-]+", "", str(spec.get("name") or "kit")).strip() or "kit"
    hits = spec.get("hits") or {}
    if not hits:
        raise RocciaError("spec has no hits", hint='spec = {"name": ..., "hits": {"kick": {"layers": [...]}}}')
    kit_dir = os.path.join(os.path.abspath(os.path.expanduser(out_dir)), name)
    files: dict[str, str] = {}
    variants: dict[str, list[str]] = {}
    report = {}
    warnings: list[str] = []
    with heavy_job(f"drum_kit_build:{name}"):
        for key, val in hits.items():
            for k, h in enumerate(val if isinstance(val, list) else [val], 1):
                role = h.get("role", key)
                sh = dict(h.get("shape") or {})
                y, sources, w = _hit(role, h.get("layers") or [], sh.get("tune"), sh.get("gate_s"), sh.get("drive"),
                                     sh.get("crest_db"), h.get("fx"), sh.get("transient_db", 0.0), sh.get("tail_db", -60.0))
                warnings += w
                pitch = _hit_pitch(y, role, sh.get("tune"))
                path = os.path.join(kit_dir, f"{key}_{k}.wav")
                r = _io.write_part(y, path, "drum_make", {"role": role, **h}, sources, role=role, kit=name,
                                   pitch_midi=None if pitch is None else round(pitch, 2))
                variants.setdefault(key, []).append(r["path"])
                files.setdefault(key, r["path"])
                report[os.path.basename(path)] = {"role": role, "pitch_midi": None if pitch is None else round(pitch, 2),
                                                  "crest_db": round(crest200(y), 2), "duration_s": r["duration_s"],
                                                  "sources": _io.dedupe(sources)}
    kit = {"schema": "roccia.kit/1", "name": name, "bpm": spec.get("bpm"), "key": spec.get("key"),
           "files": {k: [os.path.basename(p) for p in v] for k, v in variants.items()}, "hits": report, "spec": spec}
    with open(os.path.join(kit_dir, "kit.json"), "w", encoding="utf-8") as f:
        json.dump(_io.jsonable(kit), f, indent=1, ensure_ascii=False)
    return {"kit_dir": kit_dir, "files": files, "variants": variants, "kit_json": os.path.join(kit_dir, "kit.json"),
            "warnings": warnings}
