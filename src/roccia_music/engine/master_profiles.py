"""Plan restorable Studio masters using only the ordinary arrangement processors.

The caller supplies the same stereo excerpt *after* the user's existing master
inserts to all three profiles. Only appended inserts need to be previewed again.
"""
from __future__ import annotations

import math
from copy import deepcopy

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..measure.loudness import SILENCE, integrated_lufs, true_peak_db
from ..measure.spectrum import power_spectrum
from .arrangement import DEFAULT_MASTER, GLUE_KEYS, MASTER_KEYS

_PROFILES = ("naturale", "definito", "potente")
_EQ = {"eq", "ZL Equalizer 2"}
_DYNAMICS = {"compressor", "ZL Compressor", "saturate", "CHOWTapeModel", "Airwindows Consolidated", "BYOD"}


def _processors(steps):
    # Respect even bypassed controls. Adding another instance would reverse
    # a user's choice to remove the processor from audition.
    names = set()
    for step in steps:
        name = step.get("effect")
        if name == "plugin" and isinstance(step.get("params"), dict):
            name = step["params"].get("name")
        if isinstance(name, str):
            names.add(name)
    return names


def _settings(cfg):
    if not isinstance(cfg, dict) or set(cfg) - MASTER_KEYS:
        raise RocciaError("Check master settings before auditioning profiles.")
    master = {**DEFAULT_MASTER, **deepcopy(cfg)}
    for key in ("lufs", "ceiling_db"):
        value = master[key]
        if type(value) not in (int, float) or not -70 < value <= 0:
            raise RocciaError(f"Check master.{key} before auditioning profiles.")
    if master["lufs"] >= master["ceiling_db"]:
        raise RocciaError("Choose a loudness target below the master ceiling.")
    glue = master.get("glue")
    if glue is not None and glue is not False:
        if (not isinstance(glue, dict) or set(glue) - GLUE_KEYS
                or any(type(v) not in (int, float) or not math.isfinite(v) for v in glue.values())
                or glue.get("ratio", 2) < 1 or min(glue.get("attack_ms", 30), glue.get("release_ms", 120)) < 0):
            raise RocciaError("Check master.glue before auditioning profiles.")
    steps = master.get("inserts", [])
    if not isinstance(steps, list) or len(steps) > 32 or not all(isinstance(s, dict) for s in steps):
        raise RocciaError("Check master inserts before auditioning profiles.")
    return master


def _is_profile_eq(step, profile):
    p = step.get("params")
    if (set(step) != {"effect", "params"} or step.get("effect") != "eq"
            or not isinstance(p, dict) or set(p) != {"hz", "db", "q"} or type(p["db"]) not in (int, float)):
        return False
    if profile == "potente":
        return p["hz"] == 90 and p["q"] == .75 and .25 <= p["db"] <= .65
    if profile == "definito":
        return ((p["hz"] == 310 and p["q"] == .8 and -1.1 <= p["db"] <= -.3)
                or (p["hz"] == 3100 and p["q"] == .75 and .25 <= p["db"] <= .75)
                or (p["hz"] == 3100 and p["q"] == .85 and -.85 <= p["db"] <= -.3))
    return False


def _targets(base, plr):
    # Reserve more room for transients as peak-to-loudness ratio increases.
    # Limit the contribution of single outliers to this planning estimate.
    plr = min(19, max(6, plr))
    strongest = min(-8., base["lufs"], base["ceiling_db"] - max(4.5, plr - 5))
    separation = min(2., max(.9, (plr - 2) / 6))
    return {key: min(base["lufs"], round(strongest - offset * separation, 2))
            for key, offset in zip(_PROFILES, [2, 1, 0], strict=True)}


def master_baseline(arr: dict) -> dict:
    """Return the user's settings, backing out a prior pristine profile exactly once."""
    current = _settings(arr.get("master", {}))
    meta = arr.get("meta")
    if not isinstance(meta, dict) or "roccia_master_profile" not in meta:
        return current
    prior = meta["roccia_master_profile"]
    stale = RocciaError("The previous master profile has changed. Check the master or choose the pre-profile version.")
    if not isinstance(prior, dict) or prior.get("id") not in _PROFILES:
        raise stale
    if current != _settings(prior.get("applied")):
        raise stale
    base = _settings(prior.get("base_master"))
    # Project metadata cannot introduce other processors, remove a pre-existing
    # EQ or change console and ceiling through a purported previous profile.
    original = base.get("inserts", [])
    steps = current.get("inserts", [])
    extra = steps[len(original):]
    profile = prior["id"]
    names = _processors(original)
    if any(current[k] != base[k] for k in ("console", "ceiling_db")):
        raise stale
    if not _targets(base, 19)[profile] <= current["lufs"] <= _targets(base, 6)[profile]:
        raise stale
    if original != steps[:len(original)] or not all(_is_profile_eq(s, profile) for s in extra):
        raise stale
    bands = [s["params"]["hz"] for s in extra]
    if (extra and names & _EQ) or bands != sorted(set(bands)):
        raise stale
    if "glue" in base and ("glue" not in current or current["glue"] != base["glue"]):
        raise stale
    if "glue" not in base and "glue" in current:
        g = current["glue"]
        if (profile != "potente" or names & _DYNAMICS or not g or set(g) != GLUE_KEYS or not -80 <= g["threshold_db"] <= 0
                or not 1.3 <= g["ratio"] <= 1.55 or not 14 <= g["attack_ms"] <= 28 or not 75 <= g["release_ms"] <= 180):
            raise stale
    return base


def _peak_reference(x):
    """Whole-song sample peaks in bounded memory, including any fractional final block."""
    x = np.asarray(x)
    if x.ndim != 2 or x.shape[0] != 2 or not x.shape[1] or x.dtype.kind not in "fi":
        raise RocciaError("Invalid premaster reference.")
    peak, position = 0., 0
    for start in range(0, x.shape[1], 8 * SR):
        chunk = np.abs(x[:, start:start + 8 * SR].astype(np.float64, copy=False))
        idx = int(np.argmax(chunk))
        value = float(chunk.flat[idx])
        if not math.isfinite(value) or value > 1e6:
            raise RocciaError("Invalid master signal. Check levels and plugin output.")
        if value > peak:
            peak, position = value, start + idx % chunk.shape[1]
    return round(20 * math.log10(max(peak, 1e-12)), 2), round(position / SR, 4)


def _metrics(x):
    x = np.asarray(x)
    if (x.ndim != 2 or x.shape[0] != 2 or x.shape[1] < int(.4 * SR)
            or x.dtype.kind not in "fi" or not np.isfinite(x).all()):
        raise RocciaError("Master audition needs at least 400 ms of finite stereo audio.")
    lufs = integrated_lufs(x)
    peak = true_peak_db(x)
    if lufs <= SILENCE and np.any(x):
        raise RocciaError("No complete 400 ms block above the loudness gate. Choose a longer sustained passage.")
    if lufs <= SILENCE or not math.isfinite(lufs + peak):
        raise RocciaError("Choose a non-silent passage for the master comparison.")

    # Add powers instead of collapsing to mono. A phase-inverted channel must
    # not appear to be a silent band and trigger unnecessary brightening.
    hz, left = power_spectrum(x[0])
    _, right = power_spectrum(x[1])
    power = left + right
    total = max(float(power[hz >= 20].sum()), 1e-30)

    def relative(lo, hi):
        share = float(power[(hz >= lo) & (hz < hi)].sum()) / total
        return round(10 * math.log10(max(share, 1e-12)), 2)

    # Percentiles on non-silent 50 ms blocks ignore leading/trailing gaps.
    size = SR // 20
    blocks = np.abs(x[:, :x.shape[1] // size * size]).reshape(2, -1, size).max(axis=(0, 2))
    active = blocks[blocks >= blocks.max() * .01]
    p25, p90 = np.percentile(20 * np.log10(np.maximum(active, 1e-12)), [25, 90])
    return dict(lufs=round(lufs, 2), true_peak_db=round(peak, 2), plr_db=round(peak - lufs, 2),
                peak_p90_db=round(float(p90), 2), peak_spread_db=round(float(p90 - p25), 2),
                body_db=relative(55, 130), low_mid_db=relative(200, 480), presence_db=relative(2000, 4600))


def _tone(cfg, reasons, hz, db, q, observation):
    if len(cfg.get("inserts", [])) >= 32:
        if "Catena completa." not in reasons:
            reasons.append("Catena completa.")
        return
    params = dict(hz=hz, db=round(db, 2), q=q)
    cfg.setdefault("inserts", []).append({"effect": "eq", "params": params})
    reasons.append(f"{observation}, {params['db']:+.2f} dB a {hz} Hz.")


def _glue(metrics, bpm):
    # Limit static reduction to around 3 dB at the measured peak, even with
    # rare, large hits. Let attacks through and recover on a sixteenth note.
    peak = max(metrics["true_peak_db"], metrics.get("mix_sample_peak_dbfs", -120))
    threshold = max(peak - 8, min(peak - 3, metrics["peak_p90_db"] - 3))
    strength = max(0., min(1., (metrics["plr_db"] - 7) / 9))
    return dict(threshold_db=round(max(-80., min(0., threshold)), 2),
                ratio=round(1.3 + .25 * strength, 2), attack_ms=round(14 + 14 * strength),
                release_ms=round(max(75, min(180, 15000 / bpm))))


def master_variants(arr: dict, premaster: np.ndarray, details: dict | None = None,
                    *, whole_mix: np.ndarray | None = None) -> dict[str, dict]:
    """Return three independent master configs. The original target is an upper bound.

    premaster is 48 kHz stereo (2, N) after baseline inserts, before master().
    whole_mix is the aligned full song after those same inserts. Its peak protects
    the compressor from being set too low when the excerpt is a quiet passage.
    details optionally receives display text and the measurements behind it.
    """
    base = master_baseline(arr)
    m = _metrics(premaster)
    profiles = {key: deepcopy(base) for key in _PROFILES}
    reasons = {key: [] for key in _PROFILES}
    if whole_mix is not None:
        m["mix_sample_peak_dbfs"], m["mix_sample_peak_s"] = _peak_reference(whole_mix)
        m["peak_gap_db"] = round(max(0., m["mix_sample_peak_dbfs"] - _peak_reference(premaster)[0]), 2)
    targets = _targets(base, m["plr_db"])
    if targets["naturale"] <= -70:
        raise RocciaError("Master targets fall below the loudness meter gate. Check the target and ceiling.")
    for key, target in targets.items():
        profiles[key]["lufs"] = target
        reasons[key].append(f"Obiettivo {target:g} LUFS, tetto {base['ceiling_db']:g} dBTP.")
    reasons["naturale"].append("Catena originale, più margine per gli attacchi.")

    steps = base.get("inserts", [])
    names = _processors(steps)
    defined, powerful = profiles["definito"], profiles["potente"]
    if names & _EQ:
        for key in ("definito", "potente"):
            reasons[key].append("EQ del master già impostato. Nessuna sovrapposizione.")
    else:
        mids, presence, body = m["low_mid_db"], m["presence_db"], m["body_db"]
        if mids > -10:
            _tone(defined, reasons["definito"], 310, -min(1.1, .3 + (mids + 10) * .1), .8, "Medio-bassi in evidenza")
        if -32 < presence < -15:
            _tone(defined, reasons["definito"], 3100, min(.75, .25 + (-15 - presence) * .06), .75, "Presenza ridotta")
        elif presence > -6:
            _tone(defined, reasons["definito"], 3100, -min(.85, .3 + (presence + 6) * .1), .85, "Presenza marcata")
        if len(defined.get("inserts", [])) == len(steps):
            reasons["definito"].append("Equilibrio mantenuto. Spinta intermedia.")
        if -27 < body < -12:
            _tone(powerful, reasons["potente"], 90, min(.65, .25 + (-12 - body) * .05), .75, "Bassi leggeri")

    if "glue" in base or names & _DYNAMICS:
        reasons["potente"].append("Dinamica del master già impostata. Nessun compressore aggiunto.")
    elif m.get("peak_gap_db", 0) >= 8:
        reasons["potente"].append("Passaggio troppo quieto per regolare il compressore. Nessuna aggiunta.")
    elif m["plr_db"] >= 7 and m["peak_spread_db"] >= 2 and max(m["true_peak_db"], m.get("mix_sample_peak_dbfs", -120)) <= 3:
        bpm = arr.get("bpm", 120)
        if type(bpm) not in (int, float) or not math.isfinite(bpm) or bpm <= 0:
            raise RocciaError("Master compression needs a positive BPM.")
        powerful["glue"] = glue = _glue(m, bpm)
        reasons["potente"].append(f"Picchi variabili, compressione {glue['ratio']:g}∶1 con attacco di {glue['attack_ms']} ms.")
    else:
        reasons["potente"].append("Nessuna compressione aggiuntiva sui picchi.")
    if m.get("peak_gap_db", 0) >= 6:
        minutes, seconds = divmod(int(m["mix_sample_peak_s"]), 60)
        for lines in reasons.values():
            lines.append(f"Picco più alto di {m['peak_gap_db']:g} dB a {minutes}:{seconds:02d}. Prova anche quel passaggio.")
    if details is not None:
        details.update(metrics=m, reasons=reasons)
    return profiles
