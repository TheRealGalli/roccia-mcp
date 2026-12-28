"""One native premaster, three level-matched auditions, one explicit branch on selection."""
from __future__ import annotations

import hashlib
import json
import re
import tempfile
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from ..core.audio import SR
from ..core.audio import save as save_audio
from ..core.toolkit import tool_result
from ..engine import arrangement as A
from ..engine.buses import process_bus
from ..engine.inserts import chain
from ..engine.master import master
from ..engine.mixer import Mixer
from ..engine.protections import assert_locks
from ..engine.render import _end_cut
from ..lock import heavy_job
from . import folder
from .diagnosis import _source
from .live import _writer
from .master_files import MIB, PROFILES, _digest
from .multiverse import _hash, _project, _read, _require, _span

SCHEMA = "roccia.masters/1"
STALE = "The audition or its source changed. Preview the current version again."
CONTEXT = 2 * SR
MAX_MANIFEST = 2 * MIB


def _score_digest(root, version, expected):
    path = root / "arrangements" / f"{version}.json"
    _require(path.is_file() and not path.is_symlink(), STALE)
    data = path.read_bytes()
    _require(_hash(json.loads(data)) == expected, STALE)
    return hashlib.sha256(data).hexdigest()


def _audio_hash(root, arr):
    refs = {t["stem"] if "stem" in t else arr["sounds"][t["sound"]]["file"]
            for t in arr["tracks"] if not t.get("mute")}
    hashes = {}
    for ref in sorted(refs):
        path = _source(root, ref)
        _require(path, "Use audio in the project or a registered sound library")
        hashes[ref] = _digest(path)
    return _hash(hashes)


def _directory(root, create=False):
    for name in ("auditions", "masters"):
        root = root / name
        _require(not root.is_symlink(), "Use a local audition folder")
        if create:
            root.mkdir(exist_ok=True)
        _require(root.is_dir(), "No master auditions yet")
    return root


def _premaster(arr):
    """Match render(normal) before master inserts, without clipping bus WAVs or summing a mastered file."""
    buses = Mixer(arr).run()
    tail = float(arr["end"]["tail_s"])
    end = int(A.bars_to_seconds(arr, arr["end"]["bar"]) * SR + tail * SR)
    mix = np.zeros((2, end))
    warnings = []
    for name in list(buses):
        audio, notes = process_bus(name, buses.pop(name), arr["buses"].get(name) or {})
        warnings.extend(notes)
        mix += _end_cut(audio, end, int(tail * SR))
        del audio
    return mix, warnings


def _window(arr, lo, hi):
    end = arr["end"]["bar"]
    bar = A.bars_to_seconds(arr, 1)
    if lo is None and hi is None:
        _require(bar * end >= 1, "Use at least one second of audio")
        return None
    _span(lo, hi, end)
    a, b = round(lo * bar * SR), round(hi * bar * SR)
    _require(SR <= b - a <= 30 * SR, "Choose a 1 to 30 second window")
    return a, b


def _active_window(mix, end):
    """Highest-energy contiguous 16 s, half-second hops, no extra full-length envelope."""
    if end <= 16 * SR:
        return 0, end
    step = SR // 2
    power = [np.sum(mix[:, i:i + step] ** 2) for i in range(0, end - step + 1, step)]
    energy = np.convolve(power, np.ones(32), mode="valid")
    start = int(np.argmax(energy)) * step
    if np.sum(mix[:, end - 16 * SR:end] ** 2) > energy.max():
        start = end - 16 * SR
    return start, start + 16 * SR


def _sections(arr, first, last):
    sections = {}
    if not isinstance(arr.get("sections"), dict):
        return sections
    for label, bars in arr["sections"].items():
        if isinstance(bars, list) and len(bars) == 2 and all(type(b) in (float, int) for b in bars):
            a, b = (A.bars_to_seconds(arr, bar) for bar in bars)
            if min(b, last) > max(a, first):
                sections[label] = [max(a, first) - first, min(b, last) - first]
    return sections


def _auditions(arr, window):
    from ..engine.master_profiles import master_baseline, master_variants
    from ..measure.master_audit import audit_masters

    shared = master_baseline(arr).get("inserts") or []
    mix, warnings = _premaster(arr)
    # Timeline edits in the user's inserts keep their original bar positions and run only once.
    if shared:
        mix = chain(shared, arr["bpm"], x=mix)
    bar = A.bars_to_seconds(arr, 1)
    i, j = window or _active_window(mix, int(arr["end"]["bar"] * bar * SR))
    j = min(j, mix.shape[1])
    start, stop = max(0, i - CONTEXT), min(mix.shape[1], j + CONTEXT)
    _require(SR <= j - i <= 30 * SR, "Choose a 1 to 30 second window")
    before = mix[:, i:j].copy()
    details = {}
    variants = master_variants(arr, before, details=details, whole_mix=mix)
    context = mix[:, start:stop].copy()
    del mix
    versions, notes = {}, {}
    for key in PROFILES:
        config = variants[key]
        steps = config.get("inserts") or []
        _require(steps[:len(shared)] == shared, "Master profile changed the original insert chain")
        trial = chain(steps[len(shared):], arr["bpm"], x=context.copy())
        signal, info = master(trial, config)
        versions[key] = signal[:, i - start:j - start].copy()
        notes[key] = info["warnings"]
        del trial, signal
    audit = audit_masters(before, versions, sections=_sections(arr, i / SR, j / SR),
                          ceilings={k: v["ceiling_db"] for k, v in variants.items()}, sr=SR)
    result = dict(window=dict(start_s=i / SR, end_s=j / SR, from_bar=i / SR / bar, to_bar=j / SR / bar,
                              context_before_s=(i - start) / SR, context_after_s=(stop - j) / SR),
                  before=audit["before"], target_lufs=audit["target_lufs"], warnings=warnings,
                  profile_metrics=details["metrics"], candidates=[])
    for key in PROFILES:
        metrics = audit["candidates"][key]
        versions[key] *= 10 ** (metrics["trim_db"] / 20)
        result["candidates"].append(dict(id=key, name=key.capitalize(), file=key + ".wav", master=variants[key],
                                         metrics=metrics, warnings=notes[key], reasons=details["reasons"][key]))
    return result, versions


def _preview(root, version, raw, arr, window, verify):
    with heavy_job("studio_masters"):
        if verify:
            verify()
        source, files = _hash(raw), _audio_hash(root, arr)
        result, versions = _auditions(arr, window)
        result.update(schema=SCHEMA, created_at=datetime.now(timezone.utc).isoformat(), version=version,
                      source_hash=source, source_bytes_sha256=_score_digest(root, version, source), audio_hash=files)
        if verify:
            verify()
        parent = _directory(root, create=True)
        with tempfile.TemporaryDirectory(dir=parent) as work:
            for row in result["candidates"]:
                path = Path(work) / row["file"]
                save_audio(versions[row["id"]], str(path), bits=24)
                row["wav_sha256"] = _digest(path)
            token = _hash(result)[:24]
            result["preview_id"] = token
            out = parent / token
            data = json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False)
            encoded = (data + "\n").encode("utf-8")
            _require(len(encoded) <= MAX_MANIFEST, "Master manifest too large")
            (Path(work) / "manifest.json").write_bytes(encoded)
            _require(_audio_hash(root, arr) == files and _score_digest(root, version, source) == result["source_bytes_sha256"], STALE)
            _require(not out.exists() and not out.is_symlink(), "Audition folder already exists")
            if verify:
                verify()
            Path(work).rename(out)
    return {**result, "saved": False, "manifest": str(out / "manifest.json")}


def _select(root, version, raw, arr, preview_id, choice, title, verify):
    from ..engine.master_profiles import master_baseline

    _require(isinstance(preview_id, str) and re.fullmatch("[0-9a-f]{24}", preview_id), "Supply the reviewed preview_id")
    _require(choice in PROFILES, "Choose naturale, definito or potente")
    directory = _directory(root) / preview_id
    path = directory / "manifest.json"
    _require(not directory.is_symlink() and path.is_file() and not path.is_symlink(), STALE)
    _require(path.stat().st_size <= MAX_MANIFEST, STALE)
    report = json.loads(path.read_text(encoding="utf-8"))
    _require(isinstance(report, dict) and report.pop("preview_id", None) == preview_id, STALE)
    _require(_hash(report)[:24] == preview_id and report.get("schema") == SCHEMA
             and report["version"] == version and report["source_hash"] == _hash(raw), STALE)
    row = next((r for r in report["candidates"] if r["id"] == choice), None)
    audio = directory / f"{choice}.wav"
    _require(row and row["file"] == audio.name and audio.is_file() and not audio.is_symlink()
             and audio.stat().st_size <= 9 * MIB and _digest(audio) == row["wav_sha256"], STALE)
    _require(not row["metrics"]["blocked"], "Quality checks blocked this choice. Correct the mix and preview again.")
    branch = deepcopy(raw)
    branch["title"] = title.strip() or f"{raw.get('title') or root.name} · {row['name']}"
    branch["master"] = row["master"]
    meta = branch.setdefault("meta", {})
    meta.pop("studio", None)
    for name in ("production", "auto_master"):
        if isinstance(meta.get(name), dict):
            meta[name].pop("print", None)
    meta["roccia_master_profile"] = dict(base_master=master_baseline(arr), applied=row["master"], id=choice,
                                         base=version, preview_id=preview_id)
    # A local manifest can be edited and rehashed. Validate the selected chain against the original settings.
    master_baseline(branch)
    assert_locks(raw, branch)
    check = A.validate(A.load(branch, str(root)), str(root))
    _require(not check["errors"], "; ".join(check["errors"][:8]))
    _require(_audio_hash(root, arr) == report["audio_hash"], STALE)
    if verify:
        verify()
    with _writer(root):
        _require(_score_digest(root, version, report["source_hash"]) == report["source_bytes_sha256"], STALE)
        if verify:
            verify()
        name, path = folder.write_new_version(root, branch, base=version)
    return dict(base=version, saved=True, version=name, variant=branch["meta"]["roccia_variant"], path=str(path),
                preview_id=preview_id, choice=choice,
                master=row["master"], warnings=check["warnings"] + row["warnings"] + row["metrics"]["warnings"])


def masters(project_dir, version, from_bar=None, to_bar=None, preview_id=None, choice=None, save=False, title="", *, verify=None):
    root = _project(project_dir)
    raw = _read(root, version)
    arr = A.load(raw, str(root))
    _require(type(save) is bool and isinstance(title, str), "Use a boolean save flag and a text title")
    if save:
        _require(from_bar is None and to_bar is None, "Select a preview_id without changing its window")
        return _select(root, version, raw, arr, preview_id, choice, title, verify)
    _require(preview_id is None and choice is None, "To branch a reviewed candidate use save=true, preview_id and choice")
    errors = A.validate(arr, str(root))["errors"]
    _require(not errors, "; ".join(errors[:8]))
    return _preview(root, version, raw, arr, _window(arr, from_bar, to_bar), verify)


def register(server):
    @server.tool()
    def studio_masters(project_dir: str, version: str, from_bar: float | None = None, to_bar: float | None = None,
                       preview_id: str | None = None, choice: str | None = None, save: bool = False, title: str = "") -> dict:
        """Audition three native master profiles on numbered vN. Use job_start. Supply both zero-based from_bar and
        to_bar (1–30 s), or omit both for an active excerpt up to 16 s. Writes three level-matched listening WAVs
        and manifest under auditions/masters. Ask the user to listen. Only after selection pass the same version,
        preview_id, choice (naturale, definito, potente), save=true and optional title, without bars. Saves a new
        editable version with the selected settings, excluding playback trim. Render and measure it before delivery."""
        return tool_result(masters, project_dir, version, from_bar, to_bar, preview_id, choice, save, title)
