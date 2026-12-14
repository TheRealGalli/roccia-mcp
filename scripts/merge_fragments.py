#!/usr/bin/env python3
"""Merge the pack v2 catalog fragments into src/roccia_music/instruments/catalog.json. Idempotent.

  python -I scripts/merge_fragments.py --v2 "<v2 root>" [--dry-run] [--catalog <path>]

Reads <v2>/<part>/<source-id>/catalog-fragment.json ({catalog_id: entry}) for every part folder (skipping
"demo-voices" and folders starting with "_" or "."). Each entry gets "pack" = its part name; its "sfz" stays relative
to the part's files/ dir ("<source-id>/<rel>.sfz"), which is where scripts/build_parts_v2.py puts it, so
instruments/catalog.py finds it once that part is installed (sounds_install("<part>")).

Refused (nothing is written): an id that already belongs to the shipped catalogue (core) or to another fragment, an
entry whose "pack" names a different part, an entry without sfz / licence / credit / notes / range, a licence that
may not go into a pack, a local absolute path (a home folder or a Windows drive) in any value.
The ids merged by this script are listed under "_merged_fragments" ({id: "<part>/<source-id>"}); a re-run replaces
them (and drops ids whose fragment is gone), so running it twice gives the same file.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, "src"))

from roccia_music.sounds.policy import PACK_ALLOWED, SHARE_ALIKE_LICENCES, normalize_licence  # noqa: E402

CATALOG = os.path.join(REPO, "src", "roccia_music", "instruments", "catalog.json")
SKIP_PARTS = {"demo-voices"}
MERGED_KEY = "_merged_fragments"
LOCAL_PATH_RX = re.compile(r"(/(Users|home)/\w|[A-Za-z]:\\\\)")
REQUIRED = ("sfz", "licence", "credit", "notes", "range")


def _skip(name: str) -> bool:
    return name.startswith((".", "_"))


def read_fragments(v2: str) -> tuple[list[tuple[str, str, str, dict]], list[str]]:
    """-> ([(id, part, source_id, entry)], problems)."""
    out, problems = [], []
    for part in sorted(os.listdir(v2)):
        pdir = os.path.join(v2, part)
        if not os.path.isdir(pdir) or _skip(part) or part in SKIP_PARTS:
            continue
        for sid in sorted(os.listdir(pdir)):
            f = os.path.join(pdir, sid, "catalog-fragment.json")
            if _skip(sid) or not os.path.isfile(f):
                continue
            try:
                with open(f, encoding="utf-8") as fh:
                    data = json.load(fh)
            except ValueError as e:
                problems.append(f"{part}/{sid}: unreadable catalog-fragment.json: {e}")
                continue
            if not isinstance(data, dict):
                problems.append(f"{part}/{sid}: catalog-fragment.json is not an object")
                continue
            for iid, e in data.items():
                if iid.startswith("_"):
                    continue
                if not isinstance(e, dict):
                    problems.append(f"{part}/{sid}: {iid} is not an object")
                    continue
                out.append((iid, part, sid, e))
    return out, problems


def check_entry(iid: str, part: str, sid: str, e: dict) -> list[str]:
    p = []
    if not re.fullmatch(r"[a-z0-9_\-]+", iid):
        p.append(f"{iid}: id must be lowercase letters, digits, _ or -")
    if e.get("pack") not in (None, part):
        p.append(f"{iid}: pack {e.get('pack')!r} but the fragment sits in part {part!r}")
    for k in REQUIRED:
        if not e.get(k):
            p.append(f"{iid}: missing {k}")
    sfz = str(e.get("sfz") or "")
    if sfz and (not sfz.endswith(".sfz") or ".." in sfz.split("/") or sfz.startswith("/") or "\\" in sfz
                or not sfz.startswith(sid + "/")):
        p.append(f"{iid}: sfz {sfz!r} must be '<source-id>/<rel>.sfz' inside {sid}/")
    lic = normalize_licence(e.get("licence"))
    if lic not in PACK_ALLOWED:
        p.append(f"{iid}: licence {e.get('licence')!r} -> {lic} may not go into a pack")
    elif lic != e.get("licence"):
        p.append(f"{iid}: licence {e.get('licence')!r} is not a licence id (use {lic})")
    if isinstance(e.get("range"), list) and len(e["range"]) != 2:
        p.append(f"{iid}: range must be [low, high]")
    if LOCAL_PATH_RX.search(json.dumps(e)):
        p.append(f"{iid}: contains a local path")
    return p


def merge(catalog: dict, frags: list[tuple[str, str, str, dict]]) -> tuple[dict, dict]:
    """-> (new catalog, report). Raises ValueError listing every refusal."""
    merged_before = dict(catalog.get(MERGED_KEY) or {})
    base = {k: v for k, v in catalog.items() if k not in merged_before and k != MERGED_KEY}
    problems, seen = [], {}
    for iid, part, sid, e in frags:
        problems += check_entry(iid, part, sid, e)
        if iid in base:
            problems.append(f"{iid}: already in the shipped catalogue (pack {base[iid].get('pack', 'core')!r}): "
                            f"refusing to overwrite it from {part}/{sid}")
        if iid in seen:
            problems.append(f"{iid}: defined twice ({seen[iid]} and {part}/{sid})")
        seen[iid] = f"{part}/{sid}"
    if problems:
        raise ValueError("\n".join(problems))
    new = dict(base)
    for iid, part, _sid, e in sorted(frags, key=lambda t: (t[1], t[0])):
        ent = {"pack": part, **{k: v for k, v in e.items() if k != "pack"}}
        if normalize_licence(ent["licence"]) in SHARE_ALIKE_LICENCES:
            ent.setdefault("share_alike", True)
        new[iid] = ent
    new[MERGED_KEY] = {iid: seen[iid] for iid in sorted(seen)}
    added = sorted(set(seen) - set(merged_before))
    removed = sorted(set(merged_before) - set(seen))
    by_part: dict[str, int] = {}
    for _iid, part, _, _ in frags:
        by_part[part] = by_part.get(part, 0) + 1
    return new, {"merged": len(seen), "added": added, "removed": removed, "by_part": by_part,
                 "catalog_instruments": sum(1 for k in new if not k.startswith("_"))}


def main(argv=None) -> dict:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--v2", required=True, help="the v2 content root (one folder per part)")
    ap.add_argument("--catalog", default=CATALOG)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    frags, problems = read_fragments(os.path.abspath(a.v2))
    if problems:
        raise SystemExit("STOP:\n" + "\n".join(problems))
    with open(a.catalog, encoding="utf-8") as f:
        catalog = json.load(f)
    try:
        new, rep = merge(catalog, frags)
    except ValueError as e:
        raise SystemExit(f"STOP: fragments refused:\n{e}") from None
    if not a.dry_run:
        with open(a.catalog, "w", encoding="utf-8") as f:
            json.dump(new, f, indent=1, ensure_ascii=False)
            f.write("\n")
    rep["dry_run"] = a.dry_run
    print(json.dumps(rep, indent=1))
    return rep


if __name__ == "__main__":
    main()
