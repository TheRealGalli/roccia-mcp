"""Verify SFZ maps against local files. Stream audio only for one explicitly selected instrument."""
from __future__ import annotations

import os
import re
import stat
from pathlib import Path

from ..core.notes import midi_to_note
from . import sfz
from .sampler import _keep

_FILE_LIMIT = 128
_VALUE_LIMIT = 12_000_000
_BLOCK = 4096


def _includes(program: Path) -> int:
    """Missing includes are silently skipped by the player. Bound nested map reads before parsing."""
    missing = set()
    budget = 4 * 1024 * 1024
    visits = 0

    def visit(path, stack):
        nonlocal budget, visits
        if path in stack:
            return
        visits += 1
        if visits > 256 or len(stack) >= 24 or path.suffix.lower() not in {".sfz", ".inc", ".sfh", ".txt"}:
            raise ValueError("Unsupported SFZ include")
        if not path.is_file() or path.stat().st_size > budget:
            raise ValueError("SFZ map too large or unavailable")
        with path.open("rb") as f:
            raw = f.read(budget + 1)
        budget -= len(raw)
        if budget < 0:
            raise ValueError("SFZ map too large")
        text = sfz._strip_comments(raw.decode("utf-8", errors="replace"))
        for value in re.findall(r'^\s*#include\s+"([^"]+)"', text, re.M):
            rel = value.replace("\\", "/")
            for base in (path.parent, program.parent):
                child = Path(os.path.normpath(base / rel))
                if child.exists():
                    visit(child, stack + (path,))
                    break
            else:
                missing.add(path.parent / rel)

    visit(program, ())
    return len(missing)


def _available(path: str) -> bool:
    try:
        info = os.stat(path)
    except (FileNotFoundError, NotADirectoryError):
        return False
    return stat.S_ISREG(info.st_mode) and info.st_size > 0


def _decode(path, budget):
    """Debit channel samples before reading. Errors expose only the file name and measurements."""
    import numpy as np
    import soundfile as sf

    evidence = {"file": Path(path).name, "frames_read": 0}
    try:
        with sf.SoundFile(path) as stream:
            frames, channels = stream.frames, stream.channels
            if not 1 <= channels <= 32 or frames * channels > budget:
                return budget, "unchecked", evidence
            if frames < 1:
                return budget, "empty", evidence
            budget -= frames * channels
            evidence.update(declared_frames=frames, sample_rate=stream.samplerate)
            nonzero = False
            while evidence["frames_read"] < frames:
                request = min(_BLOCK, frames - evidence["frames_read"])
                block = stream.read(request, dtype="float32")
                evidence["frames_read"] += len(block)
                if len(block) != request:
                    return budget, "short_read", evidence
                if not np.isfinite(block).all():
                    return budget, "nonfinite", evidence
                nonzero = nonzero or bool(block.any())
            return budget, None if nonzero else "silent", evidence
    except (OSError, RuntimeError, ValueError, ArithmeticError):
        return budget, "decode_error", evidence


def _audio_check(files, releases, zones, tune, partial):
    paths = sorted(files) + sorted(releases - files)
    budget = _VALUE_LIMIT
    decoded, failed = set(), []
    for path in paths[:_FILE_LIMIT]:
        if budget <= 0:
            break
        budget, issue, evidence = _decode(path, budget)
        if issue is None:
            decoded.add(path)
        elif issue != "unchecked":
            failed.append({"issue": issue, **evidence})
    result = {"decoded": len(decoded), "failed": len(failed), "unchecked": len(paths) - len(decoded) - len(failed)}
    if failed:
        result["examples"] = failed[:3]
    if files and (partial or failed or result["unchecked"]):
        roots = sorted({round(z["root"] + tune) for z in zones if z["file"] in decoded})
        if len(roots) <= 12:
            result["decoded_attack_roots"] = [midi_to_note(n) for n in roots]
    return result


def check_samples(entry: dict, *, decode: bool = False) -> dict:
    """Inspect only the renderer's attack and release dependencies for this catalogue variant."""
    try:
        path = entry["sfz_abs"]
        missing_includes = _includes(Path(path).absolute())
        regions = sfz.read_sfz(path)
        keep = _keep(entry.get("region_filter"))
        attacks = set()

        def attack(region):
            if keep and not keep(region):
                return False
            attacks.add(region["_file"])
            return True

        zones = sfz.zone_dicts(path, keep=attack, regions=regions)
        missing = {f for f in attacks if not _available(f)}
        releases = {r["_file"] for r in regions if r.get("trigger") == "release"
                    and not any(k in r for k in ("sw_last", "sw_down", "sw_up")) and (not keep or keep(r))}
        available_releases = {f for f in releases if _available(f)}
        files = {z["file"] for z in zones} - missing
        issues = {"missing_attack_files": len(missing), "missing_release_files": len(releases - available_releases),
                  "missing_includes": missing_includes}
        status = "empty" if not files else "partial" if any(issues.values()) else "complete"
        result = {"status": status, "attack_files": len(files), **{k: v for k, v in issues.items() if v}}
        tune = float(entry.get("tune_st") or 0)
        if files and missing:
            # A wide catalogue range can disguise excessive retuning from the few remaining roots.
            if not decode:
                roots = sorted({round(z["root"] + tune) for z in zones if z["file"] in files})
                if len(roots) <= 12:
                    result["remaining_roots"] = [midi_to_note(n) for n in roots]
            result["max_shift_st"] = entry["max_st"]
        if decode:
            result["audio"] = _audio_check(files, available_releases, zones, tune, bool(missing))
        return result
    except (OSError, ValueError, TypeError, ArithmeticError, RecursionError):
        return {"status": "unchecked"}
