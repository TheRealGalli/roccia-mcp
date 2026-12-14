#!/usr/bin/env python3
"""Licence audit of a source tree (work package C): lists every source folder with its licence (from provenance.json /
LICENSE files), how many audio files it has, and whether the pack builder would accept it. Flags anything unknown,
unverified or not redistributable. Reads files as data only.

  python -I scripts/audit_sources.py <staging dir> [--json out.json]

A <dir> may also be a single source folder. Exit code 1 if any source is refused (useful in CI before a release).
"""
from __future__ import annotations

import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "src"))

from roccia_music.sounds.policy import PACK_ALLOWED, has_doubt, music_use_for, normalize_licence  # noqa: E402
from roccia_music.sounds.user import AUDIO_EXT  # noqa: E402


def audit_source(d: str) -> dict:
    key = os.path.basename(os.path.normpath(d))
    n_audio, size, n_sfz = 0, 0, 0
    for dp, dns, fns in os.walk(d):
        dns[:] = [x for x in dns if not x.startswith(".")]
        for f in fns:
            ext = os.path.splitext(f)[1].lower()
            if ext in AUDIO_EXT:
                n_audio += 1
                size += os.path.getsize(os.path.join(dp, f))
            elif ext == ".sfz":
                n_sfz += 1
    rec = {"source": key, "audio_files": n_audio, "sfz_files": n_sfz, "size_mb": round(size / 1e6, 1)}
    pj = os.path.join(d, "provenance.json")
    lic_file = next((c for c in ("LICENSE-SOURCE.txt", "LICENSE", "LICENSE.txt", "LICENSE.md")
                     if os.path.exists(os.path.join(d, c))), None)
    rec["licence_file"] = lic_file
    if not os.path.exists(pj):
        rec.update(licence="unknown", verdict="refused", reason="no provenance.json")
        return rec
    try:
        p = json.load(open(pj, encoding="utf-8"))
    except ValueError as e:
        rec.update(licence="unknown", verdict="refused", reason=f"provenance.json unreadable: {e}")
        return rec
    raw = p.get("licence") or p.get("license") or ""
    lic = normalize_licence(raw)
    rec.update(licence_statement=raw, licence=lic, music_use=music_use_for(lic), author=p.get("author", ""),
               url=p.get("official_page") or p.get("url") or p.get("page") or "", credit=p.get("credit_line") or p.get("credit") or "")
    if p.get("include") is False or p.get("exclude"):
        rec.update(verdict="refused", reason="marked include=false")
    elif lic not in PACK_ALLOWED:
        rec.update(verdict="refused", reason=f"{lic} is not redistributable under the project rules")
    elif has_doubt(raw):
        rec.update(verdict="refused", reason="licence statement says it is not verified")
    elif not lic_file:
        rec.update(verdict="warning", reason="no licence text file (LICENSE-SOURCE.txt)")
    elif lic not in ("CC0-1.0", "PD", "Unlicense") and not rec["credit"]:
        rec.update(verdict="warning", reason="attribution licence without a credit line")
    else:
        rec.update(verdict="ok", reason="")
    if n_audio == 0 and rec["verdict"] == "ok":
        rec.update(verdict="warning", reason="no audio files")
    return rec


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("dir")
    ap.add_argument("--json", default=None)
    a = ap.parse_args(argv)
    d = os.path.abspath(a.dir)
    if os.path.exists(os.path.join(d, "provenance.json")):
        recs = [audit_source(d)]
    else:
        recs = [audit_source(os.path.join(d, x)) for x in sorted(os.listdir(d))
                if os.path.isdir(os.path.join(d, x)) and not x.startswith((".", "_"))]
    for r in recs:
        print(f"{r['verdict']:8s} {r['licence']:14s} {r['audio_files']:6d} files {r['size_mb']:8.1f} MB  {r['source']}"
              + (f"  ({r['reason']})" if r.get("reason") else ""))
    tot = {v: sum(1 for r in recs if r["verdict"] == v) for v in ("ok", "warning", "refused")}
    print(f"\n{tot['ok']} ok, {tot['warning']} warnings, {tot['refused']} refused; "
          f"{sum(r['size_mb'] for r in recs if r['verdict'] != 'refused'):.0f} MB acceptable")
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(recs, f, indent=1)
    return 1 if tot["refused"] else 0


if __name__ == "__main__":
    sys.exit(main())
