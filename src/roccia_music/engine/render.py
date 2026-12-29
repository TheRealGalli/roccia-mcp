"""Full render: arrangement -> out_dir/{mix.wav, mix.mp3, stems/<bus>.wav, report.json, mix.roccia.json}.

Variants:
  "normal": as written.
  "slowed": a SEPARATE render with arr["slowed"]["buses"] overrides merged into "buses" (longer reverbs on the
            characteristic sounds; drums and bass stay dry), end tail = slowed.tail_s, then the whole mix is slowed
            by resampling (pitch+tempo, like asetrate) by slowed.factor (default 0.89). Output names get "-slowed".
Always runs inside lock.heavy_job("render").

Details: the pre-master mix (and every stem) is cut tail_s after the end bar with a squared fade over the tail, as the
original engine did; stems are 32-bit float WAV at pre-master level (they sum to the pre-master mix); the slowed
variant is slowed BEFORE mastering, so the master hits its target on the final audio.
"""
from __future__ import annotations

import copy
import json
import logging
import os
import time

import numpy as np

from ..core import audio
from ..core.audio import SR
from ..core.errors import NotInstalled, RocciaError
from ..core.manifest import file_sha256, read_manifest, write_manifest
from ..lock import heavy_job
from . import arrangement as A
from .buses import process_bus
from .master import master as do_master
from .mixer import Mixer
from .track_cache import render_cache
from .vocal_layers import vocal_layers

log = logging.getLogger(__name__)
VARIANTS = ("normal", "slowed")


def slow_down(x: np.ndarray, factor: float) -> np.ndarray:
    """Pitch + tempo change like ffmpeg asetrate=SR*factor,aresample=SR: length n/factor, pitch 12*log2(factor) st."""
    if abs(factor - 1) < 1e-9:
        return x
    return audio.resample(x, SR * factor, SR)


def variant_arrangement(arr: dict, variant: str) -> dict:
    """The arrangement as rendered for `variant` (slowed: bus overrides merged per bus, end tail = slowed.tail_s)."""
    if variant not in VARIANTS:
        raise RocciaError(f"unknown variant {variant!r}", hint='use "normal" or "slowed"')
    if variant == "normal":
        return arr
    a = copy.deepcopy(arr)
    sl = a.get("slowed") or {}
    for bus, over in (sl.get("buses") or {}).items():
        a["buses"][bus] = {**(a["buses"].get(bus) or {}), **over}
    a["end"] = {**a["end"], "tail_s": sl.get("tail_s", A.DEFAULT_SLOWED["tail_s"])}
    return a


def _end_cut(x: np.ndarray, end_i: int, tail_i: int) -> np.ndarray:
    x = x[:, :end_i].copy()
    if x.shape[1] < end_i:
        x = np.pad(x, ((0, 0), (0, end_i - x.shape[1])))
    f = min(tail_i, x.shape[1])
    if f:
        x[:, -f:] *= np.linspace(1, 0, f) ** 2
    return x


def _level(x: np.ndarray) -> dict:
    from ..measure.loudness import integrated_lufs
    return {"lufs": round(integrated_lufs(x), 2), "peak_db": round(audio.peak_db(x), 2)}


def _sources(M: Mixer) -> list[dict]:
    """Every sound/stem used, with licence info when the index knows it, plus the sources of rendered parts."""
    out = []
    for ref, path in M.sources.items():
        row: dict = {"id": ref} if ref.startswith(("pack:", "starter:", "user:")) else {"file": path}
        if "id" in row:
            try:
                from ..sounds import index
                info = index.info(ref)
                row.update({k: info.get(k) for k in ("licence", "credit", "redistributable", "music_use") if k in info})
            except Exception:  # index not available yet: the licence audit resolves it later
                pass
        out.append(row)
        man = read_manifest(path)
        if man:
            out.extend(man.get("sources") or [])
    seen, uniq = set(), []
    for s in out:
        k = json.dumps(s, sort_keys=True, default=str)
        if k not in seen:
            seen.add(k)
            uniq.append(s)
    return uniq


def render(arr: str | dict, out_dir: str, variant: str = "normal", project_dir: str | None = None,
           stems: bool = True, mp3: bool = True, measure: bool = True) -> dict:
    """Returns {"mix": path, "mp3": path|None, "stems": {bus: path}, "report": path,
    "buses": {bus: {"lufs", "peak_db"}}, "pre_master": {...}, "master": {...}, "warnings": [...],
    "measurements": measure.report.measure_mix(...) result if measure=True (sections taken from arr["sections"] if present)}."""
    from ..studio.multiverse import _hash
    src_path = os.fspath(arr) if isinstance(arr, (str, os.PathLike)) else None
    if src_path is not None:
        src_path = os.path.abspath(os.path.expanduser(src_path))
        if not os.path.exists(src_path):
            raise RocciaError(f"arrangement not found: {src_path}", hint="give the path of an arrangement .json")
        with open(src_path, encoding="utf-8") as file:
            arr = json.load(file)
        project_dir = project_dir or A.default_project_dir(src_path)
    a = A.load(arr, project_dir)
    a["_loaded"]["path"] = src_path
    v = A.validate(a, project_dir)
    if v["errors"]:
        raise RocciaError("the arrangement has errors: " + "; ".join(v["errors"][:8]),
                          hint="fix them (arrangement_validate lists all of them) and render again")
    a = variant_arrangement(a, variant)
    suffix = "-slowed" if variant == "slowed" else ""
    factor = float(a["slowed"].get("factor", 0.89)) if variant == "slowed" else 1.0
    out_dir = os.path.abspath(os.path.expanduser(out_dir))
    os.makedirs(out_dir, exist_ok=True)
    warnings = list(v["warnings"])
    t0 = time.time()
    with heavy_job("render"):
        M = Mixer(a, project_dir, cache=render_cache)
        buses = M.run()
        end_s = A.bars_to_seconds(a, a["end"]["bar"])
        tail_s = float(a["end"]["tail_s"])
        end_i, tail_i = int(end_s * SR + tail_s * SR), int(tail_s * SR)
        mix = np.zeros((2, end_i))
        bus_levels, stem_paths = {}, {}
        for name in list(buses):
            x, w = process_bus(name, buses.pop(name), a["buses"].get(name) or {})
            warnings += w
            x = _end_cut(x, end_i, tail_i)
            mix += x
            if factor != 1.0:
                x = slow_down(x, factor)
            bus_levels[name] = _level(x)
            if measure and name in ("bass", "drums", "voce", "vocals", "music"):
                from ..measure.phone import phone_check
                bus_levels[name]["phone"] = phone_check(x)
            if stems:
                stem_paths[name] = audio.save(x, os.path.join(out_dir, "stems", f"{name}{suffix}.wav"), bits=32)
            del x
        del buses, M.buses
        if factor != 1.0:
            mix = slow_down(mix, factor)
        pre = _level(mix)
        if a["master"].get("inserts"):
            from .inserts import chain
            mix = chain(a["master"]["inserts"], a["bpm"] * factor, x=mix)
        mix, minfo = do_master(mix, a["master"])
        warnings += minfo.pop("warnings", [])
        mix_path = audio.save(mix, os.path.join(out_dir, f"mix{suffix}.wav"), bits=24)
        # Bind the report to the encoded WAV while the render lock is still held.
        mix_sha256 = file_sha256(mix_path)
        mp3_path = mp3_info = None
        if mp3:
            try:
                dst = os.path.join(out_dir, f"mix{suffix}.mp3")
                mp3_info = audio.encode_delivery(mix_path, dst, minfo["ceiling_db"])
                mp3_path = dst
            except (NotInstalled, OSError) as e:
                warnings.append(f"mp3 not written ({e}); the WAV is complete. ffmpeg is part of the package: see doctor.")
        meas = None
        if measure:
            from ..measure.report import measure_array
            meas = measure_array(mix, a["bpm"], sections=a.get("sections"), intro=a.get("intro"), end_bar=a["end"]["bar"],
                                 speed_factor=factor, expected_tail_s=tail_s / factor)
    sources = _sources(M)
    report = {"schema": "roccia.render/1", "title": a.get("title"), "variant": variant, "bpm": a["bpm"],
              "bpm_out": round(a["bpm"] * factor, 2), "factor": factor, "bars": a["bars"], "end": a["end"],
              "tuning": a.get("tuning"),
              "arrangement": src_path and os.path.abspath(src_path), "project_dir": A.project_dir_of(a, project_dir),
              "mix": mix_path, "mp3": mp3_path, "stems": stem_paths, "buses": bus_levels, "pre_master": pre,
              "master": minfo, "duration_s": round(mix.shape[1] / SR, 3), "render_s": round(time.time() - t0, 1),
              "warnings": warnings, "measurements": meas, "track_cache": M.stats}
    from ..studio.inspection import handoff
    report["arrangement_fingerprint"] = _hash(arr)
    report["mix_sha256"] = mix_sha256
    report["studio_handoff"] = handoff(a)
    report["vocal_layers"] = vocal_layers(a)
    for tid, layer in report["vocal_layers"].items():
        layer["source"] = ("muted" if layer["muted"] else "cached" if tid in M.stats["reused"]
                           else "rendered" if tid in M.stats["rendered"] else "missing")
    if mp3_info:
        report["mp3_delivery"] = mp3_info
    report_path = os.path.join(out_dir, f"report{suffix}.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1, ensure_ascii=False)
    params = {"arrangement": report["arrangement"], "variant": variant, "title": a.get("title")}
    write_manifest(mix_path, "render", params=params, sources=sources, bpm=report["bpm_out"], key=a.get("key"))  # mix.roccia.json
    log.info("render %s done in %.1fs", variant, time.time() - t0)
    return {**report, "report": report_path}
