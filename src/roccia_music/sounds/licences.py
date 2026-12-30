"""Licence audit and credits.

audit() walks an arrangement: its "sounds", every "stem" and, recursively, the .roccia.json manifests of rendered
parts, collecting every source sound. Verdict per source:
  ok            CC0 / PD / Public Domain Mark / Unlicense / our own / user-declared free
  credit        attribution required (CC BY ...) -> goes in CREDITS.txt
  share-alike   CC BY-SA: allowed in music, credit + note
  blocked       personal-only / NC / ND / unknown / pending (KOGL Type 1 until confirmed) / reference audio
                -> export refused until replaced (drafts are fine)

Legacy Italian arrangement keys ("suoni", "tracce", "file", "stem") are understood too: any string value under a
file-like key, or any "pack:/starter:/user:" ref anywhere in the JSON, is treated as a source.
"""
from __future__ import annotations

import json
import os

from ..core.errors import MissingSound, RocciaError
from ..core.manifest import read_manifest
from . import index
from .policy import PENDING_LICENCES, licence_hold, music_use_for, normalize_licence, verdict

REF_PREFIXES = ("pack:", "starter:", "user:")
FILE_KEYS = {"file", "stem", "sample", "path", "ir", "source", "audio"}
AUDIO_EXT = (".wav", ".flac", ".aif", ".aiff", ".ogg", ".mp3", ".m4a", ".sfz")
SHARE_ALIKE_NOTE = ("CC BY-SA sounds: credit them; if you redistribute the samples themselves (not your music), "
                    "keep them as separate files under the same licence.")


def _looks_like_source(key: str | None, v: str) -> bool:
    if v.startswith(REF_PREFIXES):
        return True
    return (key or "").lower() in FILE_KEYS and v.lower().endswith(AUDIO_EXT)


def _collect(arr: dict) -> list[tuple[str, set[str]]]:
    """[(ref_or_path, {used_by track ids})] from an arrangement (English or legacy Italian keys)."""
    sounds = arr.get("sounds") or arr.get("suoni") or {}
    tracks = arr.get("tracks") or arr.get("tracce") or []
    used: dict[str, set[str]] = {}
    sound_ref: dict[str, str] = {}
    if isinstance(sounds, dict):
        for name, s in sounds.items():
            v = s if isinstance(s, str) else (s or {}).get("file") if isinstance(s, dict) else None
            if isinstance(v, str):
                sound_ref[name] = v
                used.setdefault(v, set())
    for t in tracks if isinstance(tracks, list) else []:
        if not isinstance(t, dict):
            continue
        tid = str(t.get("id") or t.get("nome") or "?")
        snd = t.get("sound") or t.get("suono")
        if isinstance(snd, str) and snd in sound_ref:
            used[sound_ref[snd]].add(tid)
        elif isinstance(snd, str) and snd.startswith(REF_PREFIXES):
            used.setdefault(snd, set()).add(tid)
        for k in ("stem", "file"):
            v = t.get(k)
            if isinstance(v, str):
                used.setdefault(v, set()).add(tid)

    def walk(o, key=None):
        if isinstance(o, dict):
            for k, v in o.items():
                walk(v, k)
        elif isinstance(o, list):
            for v in o:
                walk(v, key)
        elif isinstance(o, str) and _looks_like_source(key, o):
            used.setdefault(o, set())
    walk(arr)
    return [(k, v) for k, v in used.items()]


def _from_info(d: dict) -> dict:
    lic = d.get("licence") or "unknown"
    mu = d.get("music_use") or music_use_for(lic)
    return {"licence": lic, "music_use": mu, "credit": d.get("credit") or "", "author": d.get("author") or "",
            "source_url": d.get("source_url") or ""}


def _evaluate(src: str, base_dir: str, used_by: set[str], out: dict, seen: set[str], via: str | None = None,
              recorded: dict | None = None) -> None:
    """Evaluate one source (ref or file) and recurse into rendered-part manifests."""
    key = src
    if src.startswith(REF_PREFIXES):
        try:
            d = _from_info(index.info(src))
            reason = ""
        except MissingSound as e:
            if recorded and recorded.get("licence"):
                lic = recorded["licence"]
                d = {"licence": lic, "music_use": recorded.get("music_use") or music_use_for(lic),
                     "credit": recorded.get("credit") or "", "author": "", "source_url": ""}
                reason = "not installed here; licence as recorded in the part manifest"
            else:
                d = {"licence": "unknown", "music_use": "unknown", "credit": "", "author": "", "source_url": ""}
                reason = f"cannot resolve: {e}"
        _add(out, {"ref": src, **d}, used_by, via, reason)
        return
    path = src if os.path.isabs(src) else os.path.join(base_dir, src)
    path = os.path.abspath(path)
    key = path
    if key in seen:
        _merge_used(out, key, used_by)
        return
    seen.add(key)
    man = read_manifest(path) if os.path.exists(path) or os.path.exists(os.path.splitext(path)[0] + ".roccia.json") else None
    if man is not None:
        # a part we rendered: its own audio is ours; what matters is every source that went into it
        for s in man.get("sources") or []:
            if not isinstance(s, dict):
                continue
            sref = s.get("id") or s.get("ref")
            sfile = s.get("file")
            if isinstance(sref, str) and sref.startswith(REF_PREFIXES):
                _evaluate(sref, os.path.dirname(path), used_by, out, seen, via=os.path.basename(path), recorded=s)
            elif isinstance(sfile, str):
                if os.path.exists(sfile if os.path.isabs(sfile) else os.path.join(os.path.dirname(path), sfile)):
                    _evaluate(sfile, os.path.dirname(path), used_by, out, seen, via=os.path.basename(path), recorded=s)
                else:
                    lic = s.get("licence") or "unknown"
                    mu = s.get("music_use") or music_use_for(lic)
                    _add(out, {"file": sfile, "licence": lic, "music_use": mu, "credit": s.get("credit") or "",
                               "author": "", "source_url": ""}, used_by, os.path.basename(path), "file not on disk; as recorded")
            else:
                # any other recorded source (instrument:<id>, roccia:synthesis, plugin presets...): judge it by the
                # licence the renderer wrote down; a source with no licence at all is unknown -> blocked
                lic = s.get("licence") or "unknown"
                mu = s.get("music_use") or music_use_for(lic)
                _add(out, {"ref": sref if isinstance(sref, str) and sref else f"{os.path.basename(path)}:source",
                           "licence": lic, "music_use": mu, "credit": s.get("credit") or "", "author": "",
                           "source_url": ""}, used_by, os.path.basename(path), "licence as recorded in the part manifest")
        return
    if not os.path.exists(path):
        _add(out, {"file": path, "licence": "unknown", "music_use": "unknown", "credit": ""}, used_by, via,
             "file not found")
        return
    found = index.find_by_path(path)
    if found:
        _add(out, {"file": path, "ref": found.get("ref"), **_from_info(found)}, used_by, via, "")
        return
    if recorded and recorded.get("licence"):
        lic = recorded["licence"]
        _add(out, {"file": path, "licence": lic, "music_use": recorded.get("music_use") or music_use_for(lic),
                   "credit": recorded.get("credit") or ""}, used_by, via, "licence as recorded in the part manifest")
        return
    _add(out, {"file": path, "licence": "unknown", "music_use": "unknown", "credit": ""}, used_by, via,
         "plain file with no manifest and not in any index: register its folder with user_samples_add (declaring "
         "its licence) or replace it with a pack sound")


def _merge_used(out: dict, key: str, used_by: set[str]) -> None:
    if key in out:
        out[key]["used_by"] = sorted(set(out[key]["used_by"]) | used_by)


def _add(out: dict, rec: dict, used_by: set[str], via: str | None, reason: str) -> None:
    key = rec.get("ref") or rec.get("file")
    if key in out:
        _merge_used(out, key, used_by)
        if via and via not in out[key].get("via", []):
            out[key].setdefault("via", []).append(via)
        return
    rec = dict(rec)
    hold = licence_hold(rec.get("ref"), rec.get("file"))
    if hold:
        rec.update(licence="unknown", music_use="unknown", credit="")
        reason = hold
    lic = rec.get("licence") or "unknown"
    if not lic.startswith("user-declared:"):
        rec["licence"] = normalize_licence(lic)
    if rec["licence"] in ("unknown", "user-declared:unknown", "user-declared:"):
        rec["music_use"] = "unknown"    # an unknown licence is never free, whatever music_use was claimed
    if rec["licence"] in PENDING_LICENCES:
        rec["music_use"] = "unknown"    # recognised, but not confirmed yet: blocked until someone reads the licence
        pend = f"licence {rec['licence']} is pending confirmation"
        reason = f"{reason}; {pend}" if reason else pend
    rec["verdict"] = verdict(rec.get("music_use"))
    if rec["verdict"] in ("credit", "share-alike") and not rec.get("credit"):
        rec["credit"] = _fallback_credit(rec)
    rec["used_by"] = sorted(used_by)
    if via:
        rec["via"] = [via]
    if reason:
        rec["reason"] = reason
    out[key] = rec


def _fallback_credit(rec: dict) -> str:
    who = rec.get("author") or "unknown author"
    what = rec.get("ref") or os.path.basename(rec.get("file") or "")
    return f"{what} by {who}, {rec.get('licence')}" + (f", {rec['source_url']}" if rec.get("source_url") else "")


def audit(arrangement_path: str, project_dir: str | None = None) -> dict:
    """{"ok": bool, "sources": [{ref|file, licence, music_use, verdict, used_by: [track ids]}], "blocked": [...],
    "credits": [credit lines]}"""
    ap = os.path.abspath(os.path.expanduser(arrangement_path))
    try:
        with open(ap, encoding="utf-8") as f:
            arr = json.load(f)
    except (OSError, ValueError) as e:
        raise RocciaError(f"cannot read arrangement {arrangement_path}: {e}", hint="pass the arrangement JSON path") from e
    base = os.path.abspath(project_dir) if project_dir else os.path.dirname(ap)
    out: dict[str, dict] = {}
    seen: set[str] = set()
    for src, used_by in _collect(arr):
        _evaluate(src, base, set(used_by), out, seen)
    sources = list(out.values())
    blocked = [s for s in sources if s["verdict"] == "blocked"]
    credits = list(dict.fromkeys(s["credit"] for s in sources if s["verdict"] in ("credit", "share-alike") and s.get("credit")))
    sa = [s for s in sources if s["verdict"] == "share-alike"]
    summary = {v: sum(1 for s in sources if s["verdict"] == v) for v in ("ok", "credit", "share-alike", "blocked")}
    res = {"ok": not blocked, "export_allowed": not blocked, "sources": sources, "blocked": blocked, "credits": credits,
           "share_alike": [s.get("ref") or s.get("file") for s in sa], "summary": summary}
    if blocked:
        res["hint"] = ("replace the blocked sounds (sounds_search licence='free') or, if the user owns them, register their "
                       "folder with user_samples_add and the real licence; drafts may keep them, exports may not")
    return res


_HEADERS = {
    "en": "Sounds and credits",
    "it": "Suoni e crediti",
    "es": "Sonidos y créditos",
    "fr": "Sons et crédits",
    "de": "Sounds und Credits",
    "pt": "Sons e créditos",
}


def credits_text(audit_result: dict, language: str = "en") -> str:
    """CREDITS.txt body (always English legal lines; an optional translated header)."""
    lang = (language or "en").split("-")[0].lower()
    lines = []
    if lang != "en" and lang in _HEADERS:
        lines.append(_HEADERS[lang])
    lines.append("Sounds and credits")
    lines.append("")
    credits = audit_result.get("credits") or []
    if credits:
        lines.append("This track uses the following sounds, credited as their licences require:")
        lines += [f"- {c}" for c in credits]
    else:
        lines.append("All sounds used are public domain / CC0 or original: no credit is required.")
    if audit_result.get("share_alike"):
        lines += ["", SHARE_ALIKE_NOTE]
    free = [s for s in audit_result.get("sources", []) if s.get("verdict") == "ok"]
    if free:
        lines += ["", f"Other sounds ({len(free)}) are CC0 / public domain / original and need no credit."]
    if audit_result.get("blocked"):
        lines += ["", "WARNING: some sounds have an unknown or personal-only licence; this file is not valid for a release:"]
        lines += [f"- {s.get('ref') or s.get('file')} ({s.get('licence')})" for s in audit_result["blocked"]]
    lines += ["", "Made with Roccia MCP, built in collaboration with Claude (Anthropic)."]
    return "\n".join(lines) + "\n"
