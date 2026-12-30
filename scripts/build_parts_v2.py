#!/usr/bin/env python3
"""Turn the pack v2 content folders (<v2>/<part>/<source-id>/) into packable part dirs. Rerunnable.

  python -I scripts/build_parts_v2.py --v2 "<v2 root>" --out "<parts dir>" --dry-run        # check only, writes nothing
  python -I scripts/build_parts_v2.py --v2 "<v2 root>" --out "<parts dir>" [--part keys ...] [--repo-credits]
  then, per part:
  python -I scripts/build_pack.py --from-part-dir "<parts dir>/<part>" --name <part> --version 1 --kind part \
      --requires core --title "..." --description "..." --out "<release dir>"

INPUT  one folder per part (keys, band, drums-plus, winds-orch, synths-vintage, textures-space, world, crate, ...),
  one folder per source inside it, each with:
    catalog-fragment.json  {catalog_id: catalog entry with "pack": <part>, "sfz": "<source-id>/<rel>.sfz", "licence",
                            "credit", "family", ...}  (the same entries scripts/merge_fragments.py merges into
                            src/roccia_music/instruments/catalog.json)
    oneshots.json          [entries] | {"oneshots": [entries]} | {"files": [entries]}; an entry: {"file": <rel to
                            the source folder>, "category": <label>, "licence", "credit", "root_midi", "bpm", "key",
                            "kind", "description" | "notes" | "use", "source_url", ...}
    CREDITS.json           any of the shapes the content agents wrote: top-level licence + credit | credit_line,
                            a "sources" list or dict, an "instruments" map, or named sub-sources ({"unruly": {...},
                            "bop_kit": {...}}); every dict that carries a "licence" is read as one credited source
                            (name, author, licence, licence_url, credit | credit_line, url | source_urls | ...,
                            files | folder | files_used, instruments).
    FLAC/SFZ/licence texts.
  Skipped: the "demo-voices" part, every folder whose name starts with "_quarantine", "." or "_".

OUTPUT  <out>/<part>/{index.sqlite, files/<source-id>/..., LICENSES/<key>.txt, sources.json, credits.json,
  build-report.json}: the inside of a .rmpack (scripts/build_pack.py --from-part-dir adds pack.json and CREDITS.md).
  Index rows: one "multisample" row per catalogue instrument (id "instruments/<catalog id>", path = its SFZ), one row
  per one-shot / loop / IR entry. Every row passes sounds.policy.index_row_problems (pack licence, source url, credit
  line for CC BY / BY-SA). CC BY-SA files must sit in their own sub-folder (no other licence inside it, nothing
  BY-SA loose in a mixed source root): that is checked, and they get their own sources.json / LICENSES entry.
  Files are hard-linked when possible (no extra disk), else copied (--copy forces copies). Audio not referenced by
  any SFZ or oneshots.json entry is left out (listed in the report; --keep-unreferenced keeps it).
  --repo-credits rewrites the "pack v2 parts" block of the repository CREDITS.md from every <out>/<part>/credits.json.
Policy problems stop the run (nothing is written). --skip-bad drops index rows that break the policy (listed as
skipped_rows) and goes on; folder-level problems (BY-SA isolation, missing files, licence mismatches) always stop.
Reads the content as data only (python -I; never executes anything from it).
"""
from __future__ import annotations

import argparse
import datetime as _dt
import glob
import json
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, "src"))
sys.path.insert(0, HERE)

import build_pack as BP  # noqa: E402

from roccia_music.sounds import index as IDX  # noqa: E402
from roccia_music.sounds.policy import (  # noqa: E402
    FREE_LICENCES,
    SHARE_ALIKE_LICENCES,
    index_row_problems,
    licence_hold,
    music_use_for,
    normalize_licence,
)
from roccia_music.sounds.user import AUDIO_EXT, guess_category  # noqa: E402

SKIP_PARTS = {"demo-voices"}
META_FILES = {"catalog-fragment.json", "oneshots.json", "CREDITS.json"}
LICENCE_FILE_RX = re.compile(r"(licen[cs]e|copying|readme)", re.I)
URL_KEYS = ("source_url", "url", "source_page", "official_page", "page", "source_repo", "repo", "homepage",
            "download_base")
URL_LIST_KEYS = ("source_urls", "official_pages", "urls", "other_urls", "sources")
FAMILY_CATEGORY = {"synth": "synth", "bass": "bass", "keys": "keys", "woodwind": "woodwinds", "woodwinds": "woodwinds",
                   "strings": "strings", "brass": "brass", "percussion": "perc", "perc": "perc", "guitar": "guitar",
                   "vocal": "vocal", "choir": "choir", "mallets": "keys", "world": "world", "drums": "drums",
                   "fx": "fx", "texture": "ambience", "crate": "keys"}
#: one-shot "category" labels of the v2 content -> (index category, role); first substring match wins
LABEL_RULES = [
    ("synth_kick", "drums", "kick"), ("synth_snare", "drums", "snare"), ("synth_hat", "drums", "hat_closed"),
    ("synth_tom", "drums", "tom"), ("synth_perc", "perc", "perc"), ("synth_zap", "fx", "fx"), ("synth_fx", "fx", "fx"),
    ("clap", "drums", "clap"), ("castanet", "perc", "perc"), ("cajon", "perc", "perc"), ("darbuka", "perc", "perc"),
    ("latin_", "perc", "perc"), ("timpani", "perc", "perc"), ("bell", "perc", "perc"), ("vox", "vocal", None),
    ("guitar", "guitar", None), ("bass", "bass", None), ("erhu", "world", None), ("dizi", "world", None),
    ("dan_tranh", "world", None), ("didgeridoo", "world", None), ("piano", "keys", None), ("brass", "brass", None),
    ("bow", "strings", "texture"), ("vinyl", "fx", "texture"), ("ambient", "ambience", "texture"),
    ("fx_bed", "ambience", "texture"), ("glitch", "fx", "fx"), ("pad", "synth", "pad"), ("tonal", "fx", "texture"),
    ("fx", "fx", "fx"),
]


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ------------------------------------------------------------------------------------------------------------ inputs

def load_json(path: str, default=None):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def oneshot_entries(data) -> list[dict]:
    """The three oneshots.json shapes -> list of entries ("_comment"-style keys ignored)."""
    if data is None:
        return []
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        items = data.get("oneshots")
        if items is None:
            items = data.get("files")
        if items is None:
            items = []
    else:
        items = []
    return [e for e in items if isinstance(e, dict) and e.get("file")]


def _first_url(d: dict) -> str:
    for k in URL_KEYS:
        v = d.get(k)
        if isinstance(v, str) and v.startswith(("http://", "https://")):
            return v
    for k in URL_LIST_KEYS:
        v = d.get(k)
        if isinstance(v, list):
            for u in v:
                if isinstance(u, str) and u.startswith(("http://", "https://")):
                    return u
                if isinstance(u, dict) and str(u.get("url", "")).startswith(("http://", "https://")):
                    return u["url"]
    return ""


_URL_HINT_KEYS = URL_KEYS + ("upstream", "licence_page", "download", "via")
_NOT_SOURCE_URL = ("creativecommons.org", "unlicense.org", "opensource.org", "spdx.org")


def _any_url(d, depth: int = 0) -> str:
    """First source-like http(s) URL anywhere inside d (licence pages excluded); preferred keys first."""
    if depth > 6:
        return ""
    if isinstance(d, dict):
        for k in _URL_HINT_KEYS + URL_LIST_KEYS:
            v = d.get(k)
            for u in ([v] if isinstance(v, str) else v if isinstance(v, list) else []):
                if isinstance(u, str) and u.startswith(("http://", "https://")) and not any(x in u for x in _NOT_SOURCE_URL):
                    return u
        for k, v in d.items():
            if k in ("files_sha256", "member_sha256", "downloads_sha256", "sha256"):
                continue
            u = _any_url(v, depth + 1)
            if u:
                return u
    elif isinstance(d, list):
        for x in d:
            u = _any_url(x, depth + 1)
            if u:
                return u
    return ""


def _str_list(v) -> list[str]:
    if isinstance(v, str):
        return [v]
    if isinstance(v, list):
        return [x for x in v if isinstance(x, str)]
    return []


def credit_sources(credits, source_id: str) -> list[dict]:
    """Normalise one CREDITS.json (any shape) -> [{"name", "author", "licence", "licence_raw", "licence_url",
    "credit", "url", "files": [rel prefixes], "instruments": [ids]}]. Every dict with a "licence" counts as one
    credited source; values missing in a nested source are inherited from its parents."""
    out: list[dict] = []

    def walk(d, inherited: dict, key: str | None):
        if not isinstance(d, dict):
            if isinstance(d, list):
                for x in d:
                    walk(x, inherited, key)
            return
        here = dict(inherited)
        for k in ("author", "licence_url"):
            if isinstance(d.get(k), str):
                here[k] = d[k]
        authors = d.get("authors")
        if isinstance(authors, list) and not here.get("author"):
            here["author"] = ", ".join(a for a in authors if isinstance(a, str))
        url = _first_url(d)
        if url:
            here["url"] = url
        cred = d.get("credit") if isinstance(d.get("credit"), str) else d.get("credit_line")
        if isinstance(cred, str) and cred.strip():
            here["credit"] = cred.strip()
        lic = d.get("licence") if isinstance(d.get("licence"), str) else d.get("license")
        if isinstance(lic, str) and lic.strip():
            if not url:
                own = _any_url({k: v for k, v in d.items() if k not in ("sources", "instruments")})
                if own:
                    here["url"] = own
            files = _str_list(d.get("files")) + _str_list(d.get("folder")) + _str_list(d.get("files_used"))
            insts = _str_list(d.get("instruments"))
            if isinstance(d.get("instruments"), dict):
                insts = list(d["instruments"])
            name = d.get("name") or d.get("title") or d.get("library") or d.get("id") or key or source_id
            out.append({"name": str(name), "author": here.get("author", ""), "licence_raw": lic,
                        "licence": normalize_licence(lic), "licence_url": here.get("licence_url", ""),
                        "credit": here.get("credit", ""), "url": here.get("url", ""),
                        "files": [f.rstrip("/").replace("\\", "/") for f in files if f and not f.startswith("http")],
                        "instruments": insts + ([key] if key and not insts and key != source_id else []),
                        "mixed": bool(re.search(r"\s\+\s|;|\band\b", lic))})
        for k, v in d.items():
            if isinstance(v, dict) and k not in ("downloads", "sha256", "member_sha256", "files_sha256"):
                walk(v, here, k)
            elif isinstance(v, list) and k in ("sources", "instruments"):
                for x in v:
                    walk(x, here, None)

    walk(credits, {}, None)
    if any(not c["mixed"] for c in out):        # "CC-BY-4.0 (chops) + CC0-1.0 (orks)": the nested ones are exact
        out = [c for c in out if not c["mixed"]]
    doc_url = _any_url(credits)
    for c in out:
        if not c["url"]:
            c["url"] = doc_url
    # de-duplicate (same licence + credit): keep the first, merge file/instrument hints
    uniq: dict[tuple, dict] = {}
    for c in out:
        k = (c["licence"], c["credit"] or c["name"])
        if k in uniq:
            uniq[k]["files"] += c["files"]
            uniq[k]["instruments"] += c["instruments"]
            uniq[k]["url"] = uniq[k]["url"] or c["url"]
        else:
            uniq[k] = c
    return list(uniq.values())


def _words(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]{4,}", (s or "").lower())}


def match_source(cands: list[dict], licence: str, credit: str, rel: str | None = None, inst: str | None = None):
    """Best credited source for a row: listed instrument > file/folder prefix > same licence and overlapping
    credit text > same licence > the only one."""
    if inst:
        for c in cands:
            if inst in c["instruments"]:
                return c
    if rel:
        best, blen = None, -1
        for c in cands:
            for f in c["files"]:
                f2 = f.rstrip("/")
                if f2 and (rel == f2 or rel.startswith(f2 + "/")) and len(f2) > blen:
                    best, blen = c, len(f2)
        if best is not None:
            return best
    same = [c for c in cands if c["licence"] == licence]
    if credit and same:
        cw = _words(credit)
        scored = sorted(same, key=lambda c: -len(cw & _words(c["credit"] + " " + c["name"])))
        if cw & _words(scored[0]["credit"] + " " + scored[0]["name"]):
            return scored[0]
    if len(same) >= 1:
        return same[0]
    return cands[0] if len(cands) == 1 else None


# ------------------------------------------------------------------------------------------------------------ rows

def oneshot_category(label: str, rel: str) -> tuple[str, str | None, str | None, str]:
    """-> (category, subcategory, role, kind default)."""
    lab = (label or "").lower().replace("-", "_").strip()
    if lab == "ir" or rel.lower().startswith("ir/"):
        return "ir", None, None, "ir"
    for key, cat, role in LABEL_RULES:
        if key in lab:
            return cat, lab or None, role, "oneshot"
    cat, sub, role = guess_category(f"{lab}/{rel}")
    if cat == "unknown":
        cat = "fx"
    return cat, lab or sub or None, role or None, "oneshot"


def _num(v):
    try:
        return None if v is None or v == "" else float(v)
    except (TypeError, ValueError):
        return None


def oneshot_row(e: dict, source_id: str, cs: dict | None) -> dict:
    rel = e["file"].replace("\\", "/").lstrip("/")
    cat, sub, role, kind = oneshot_category(e.get("category"), rel)
    if e.get("subcategory"):
        sub = str(e["subcategory"])
    if kind != "ir":
        if e.get("kind") in ("loop", "oneshot", "ambience"):
            kind = e["kind"]
        elif e.get("loopable") or e.get("seamless_loop") or rel.lower().startswith("loops/"):
            kind = "loop"
    lic = normalize_licence(e.get("licence") or (cs or {}).get("licence_raw"))
    credit = (e.get("credit") or (cs or {}).get("credit") or "").strip()
    stem = os.path.splitext(os.path.basename(rel))[0]
    desc = e.get("description") or e.get("notes") or e.get("use") or e.get("variant") or e.get("articulation") or ""
    qn = [x for x in (e.get("notes") if e.get("description") else None, e.get("bpm_note")) if x]
    root = e.get("root_midi") if e.get("root_midi") is not None else e.get("measured_midi")
    return {"id": f"{cat}/{BP.slug(sub or cat)}/{BP.slug(source_id + '-' + stem)}",
            "path": f"{source_id}/{rel}", "kind": kind, "category": cat, "subcategory": sub, "role": role,
            "genre_tags": [], "mood_tags": [], "root_midi": _num(root), "key": e.get("key") or None,
            "bpm": _num(e.get("bpm")), "duration_s": _num(e.get("duration_s") or e.get("dur_s") or e.get("length_s")),
            "sample_rate": int(e["sample_rate"]) if _num(e.get("sample_rate")) else None,
            "channels": int(e["channels"]) if _num(e.get("channels")) else None,
            "licence": lic, "redistributable": 1, "music_use": music_use_for(lic),
            "author": (cs or {}).get("author", ""), "source_url": e.get("source_url") or (cs or {}).get("url", ""),
            "credit": credit if lic not in FREE_LICENCES else credit, "description": str(desc)[:400],
            "quality_notes": "; ".join(str(x) for x in qn)[:400], "star": None, "source": source_id}


def instrument_row(cid: str, v: dict, cs: dict | None) -> dict:
    fam = (v.get("family") or "").lower()
    cat = FAMILY_CATEGORY.get(fam, fam if fam in BP.CATEGORIES else "keys")
    lic = normalize_licence(v.get("licence") or (cs or {}).get("licence_raw"))
    return {"id": f"instruments/{cid}", "path": v["sfz"], "kind": "multisample", "category": cat,
            "subcategory": fam if fam and fam != cat else None, "role": None, "genre_tags": [], "mood_tags": [],
            "root_midi": None, "key": None, "bpm": None, "licence": lic, "redistributable": 1,
            "music_use": music_use_for(lic), "author": (cs or {}).get("author", ""),
            "source_url": v.get("source_url") or (cs or {}).get("url", ""), "credit": (v.get("credit") or "").strip(),
            "description": (v.get("notes") or "")[:400], "quality_notes": "", "star": v.get("star"),
            "source": cid}


# ------------------------------------------------------------------------------------------------------------ scan

def _skip_dir(name: str) -> bool:
    return name.startswith((".", "_"))


def list_parts(v2: str, only: list[str] | None = None) -> list[str]:
    out = []
    for d in sorted(os.listdir(v2)):
        p = os.path.join(v2, d)
        if not os.path.isdir(p) or _skip_dir(d) or d in SKIP_PARTS:
            continue
        if only and d not in only:
            continue
        out.append(d)
    return out


def walk_files(root: str) -> list[str]:
    """Relative POSIX paths of every file under root, skipping dot and _quarantine* (any "_" folder)."""
    out = []
    for dp, dns, fns in os.walk(root):
        dns[:] = sorted(x for x in dns if not _skip_dir(x))
        for fn in sorted(fns):
            if fn.startswith("."):
                continue
            out.append(os.path.relpath(os.path.join(dp, fn), root).replace(os.sep, "/"))
    return out


def _sa_folder(rel: str) -> str:
    return rel.split("/", 1)[0] if "/" in rel else ""


def plan_part(v2: str, part: str) -> dict:
    """Read one part: rows, files to copy, credited sources, problems (no writing)."""
    pdir = os.path.join(v2, part)
    rows: list[dict] = []
    copies: list[tuple[str, str]] = []
    problems: list[str] = []
    warnings: list[str] = []
    sources: dict[str, dict] = {}
    unreferenced: list[str] = []
    for sid in sorted(os.listdir(pdir)):
        sdir = os.path.join(pdir, sid)
        if not os.path.isdir(sdir) or _skip_dir(sid):
            continue
        try:
            frag = load_json(os.path.join(sdir, "catalog-fragment.json"), {}) or {}
            shots = oneshot_entries(load_json(os.path.join(sdir, "oneshots.json")))
            creds = load_json(os.path.join(sdir, "CREDITS.json"))
        except ValueError as e:
            problems.append(f"{part}/{sid}: unreadable json: {e}")
            continue
        if creds is None:
            problems.append(f"{part}/{sid}: no CREDITS.json")
            continue
        cands = credit_sources(creds, sid)
        if not cands:
            problems.append(f"{part}/{sid}: CREDITS.json names no licence")
            continue
        files = walk_files(sdir)
        fileset = set(files)
        src_rows: list[tuple[dict, dict | None]] = []
        needed: set[str] = set()
        sa_files: set[str] = set()
        other_files: set[str] = set()
        for cid, v in frag.items():
            if cid.startswith("_") or not isinstance(v, dict):
                continue
            if v.get("pack") != part:
                problems.append(f"{part}/{sid}: instrument {cid} has pack {v.get('pack')!r}, expected {part!r}")
            sfz = str(v.get("sfz") or "")
            if not sfz.startswith(sid + "/") or ".." in sfz.split("/"):
                problems.append(f"{part}/{sid}: instrument {cid} sfz {sfz!r} is not inside its source folder")
                continue
            rel_sfz = sfz[len(sid) + 1:]
            if rel_sfz not in fileset:
                problems.append(f"{part}/{sid}: instrument {cid}: {sfz} missing (or quarantined)")
                continue
            cs = match_source(cands, normalize_licence(v.get("licence")), v.get("credit", ""), rel_sfz, cid)
            row = instrument_row(cid, v, cs)
            samples = BP.sfz_samples(os.path.join(sdir, *rel_sfz.split("/")))
            refs = []
            for s in samples:
                r = os.path.relpath(s, sdir).replace(os.sep, "/")
                if r.startswith("../") or r not in fileset:
                    problems.append(f"{part}/{sid}: instrument {cid}: sample {r} missing or outside the source")
                    continue
                refs.append(r)
            if not refs:
                problems.append(f"{part}/{sid}: instrument {cid}: no playable samples")
                continue
            group = refs + [rel_sfz]
            needed.update(group)
            (sa_files if row["licence"] in SHARE_ALIKE_LICENCES else other_files).update(group)
            src_rows.append((row, cs))
        for e in shots:
            rel = e["file"].replace("\\", "/").lstrip("/")
            if rel not in fileset:
                problems.append(f"{part}/{sid}: one-shot {rel} missing (or quarantined)")
                continue
            cs = match_source(cands, normalize_licence(e.get("licence")), e.get("credit", ""), rel)
            row = oneshot_row(e, sid, cs)
            needed.add(rel)
            (sa_files if row["licence"] in SHARE_ALIKE_LICENCES else other_files).add(rel)
            src_rows.append((row, cs))
        # every SFZ in the source travels (helpers / includes), non-audio files too; loose audio only if referenced
        for rel in files:
            if os.path.basename(rel) in META_FILES:
                continue
            ext = os.path.splitext(rel)[1].lower()
            if ext == ".sfz":
                for s in BP.sfz_samples(os.path.join(sdir, *rel.split("/"))):
                    r = os.path.relpath(s, sdir).replace(os.sep, "/")
                    if r in fileset:
                        needed.add(r)
                needed.add(rel)
            elif ext not in AUDIO_EXT:
                needed.add(rel)
        for rel in files:
            if os.path.splitext(rel)[1].lower() in AUDIO_EXT and rel not in needed:
                unreferenced.append(f"{sid}/{rel}")
        # CC BY-SA isolation: own sub-folder, nothing else inside it, nothing BY-SA loose in a mixed root
        if sa_files:
            mixed = bool(other_files)
            sa_dirs = {_sa_folder(r) for r in sa_files}
            if mixed and "" in sa_dirs:
                problems.append(f"{part}/{sid}: CC BY-SA files sit in the source root next to other licences")
            for r in other_files:
                if _sa_folder(r) in sa_dirs - {""}:
                    problems.append(f"{part}/{sid}: {r} (not BY-SA) is inside the BY-SA folder {_sa_folder(r)}/")
            lic_dirs = (sa_dirs - {""}) if mixed else {""}
            for d in lic_dirs:
                if not any((r.startswith(d + "/") if d else True) and LICENCE_FILE_RX.search(os.path.basename(r))
                           for r in files):
                    warnings.append(f"{part}/{sid}: BY-SA folder {d or '(source root)'}/ has no licence text file")
        # credited sources -> keys (one per source folder, plus one per extra credited source in use)
        used: dict[int, str] = {}
        for row, cs in src_rows:
            if cs is None:
                cs = next((c for c in cands if c["licence"] == row["licence"]), None)
            if cs is None:
                cs = {"name": sid, "author": "", "licence": row["licence"], "licence_raw": row["licence"],
                      "licence_url": "", "credit": row["credit"], "url": row["source_url"], "files": [],
                      "instruments": []}
                cands.append(cs)
            k = id(cs)
            if k not in used:
                key = sid if not used else f"{sid}--{BP.slug(cs['name'])[:40]}"
                while key in sources:
                    key += "-x"
                used[k] = key
                sources[key] = {"name": cs["name"], "author": cs["author"], "licence": cs["licence"],
                                "licence_url": cs["licence_url"], "credit": cs["credit"], "url": cs["url"],
                                "folder": sid, "files": cs["files"], "count": 0}
            row["source"] = used[k]
            if not row["source_url"]:
                row["source_url"] = cs["url"]
            if not row["author"]:
                row["author"] = cs["author"]
            if row["licence"] not in FREE_LICENCES and not row["credit"]:
                row["credit"] = cs["credit"]
            sources[used[k]]["count"] += 1
            if sources[used[k]]["licence"] != row["licence"]:
                problems.append(f"{row['id']}: licence {row['licence']} differs from its credited source "
                                f"{cs['name']} ({sources[used[k]]['licence']})")
            rows.append(row)
        for rel in sorted(needed):
            if reason := licence_hold(f"{sid}/{rel}"):
                problems.append(f"{sid}/{rel}: {reason}")
                continue
            copies.append((os.path.join(sdir, *rel.split("/")), f"{sid}/{rel}"))
    # unique ids
    seen: set[str] = set()
    for r in rows:
        base, k = r["id"], 2
        while r["id"] in seen:
            r["id"] = f"{base}-{k}"
            k += 1
        seen.add(r["id"])
    for r in rows:
        problems += index_row_problems(r)
    return {"part": part, "rows": rows, "copies": copies, "sources": sources, "problems": problems,
            "warnings": warnings, "unreferenced": unreferenced,
            "input_bytes": sum(os.path.getsize(s) for s, _ in copies)}


# ------------------------------------------------------------------------------------------------------------ write

def _place(src: str, dst: str, copy: bool) -> None:
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.exists(dst):
        os.remove(dst)
    if not copy:
        try:
            os.link(src, dst)
            return
        except OSError:
            pass
    shutil.copy2(src, dst)


def _licence_texts(v2_source_dir: str, s: dict) -> str:
    """Licence/readme texts shipped in the source (inside its sub-folder when the source names one)."""
    roots = [os.path.join(v2_source_dir, *f.split("/")) for f in s.get("files", [])
             if os.path.isdir(os.path.join(v2_source_dir, *f.split("/")))] or [v2_source_dir]
    texts = []
    for root in roots:
        cands = [os.path.join(root, f) for f in sorted(os.listdir(root))]
        for sub in ("licences", "licenses", "LICENSES"):
            if os.path.isdir(os.path.join(root, sub)):
                cands += [os.path.join(root, sub, f) for f in sorted(os.listdir(os.path.join(root, sub)))]
        for p in cands:
            if os.path.isfile(p) and os.path.splitext(p)[1].lower() in (".txt", ".md", "") \
                    and LICENCE_FILE_RX.search(os.path.basename(p)) and os.path.getsize(p) < 200_000:
                with open(p, encoding="utf-8", errors="replace") as f:
                    texts.append(f"----- {os.path.basename(p)} -----\n{f.read()}")
    return "\n\n".join(texts)


def analyse_rows(rows: list[dict], files_dir: str) -> None:
    from roccia_music.sounds.user import quick_analysis
    for i, r in enumerate(rows):
        if r["kind"] == "multisample":
            continue
        if i % 200 == 0:
            log(f"  analysing {i}/{len(rows)}")
        a = quick_analysis(os.path.join(files_dir, *r["path"].split("/")), max_s=20.0)
        for k in ("duration_s", "sample_rate", "channels", "loudness_lufs", "peak_db", "bands"):
            if r.get(k) is None and a.get(k) is not None:
                r[k] = a[k]


def write_part(P: dict, v2: str, out: str, copy: bool = False, analyse: bool = True) -> dict:
    part = P["part"]
    pdir = os.path.join(out, part)
    if os.path.isdir(pdir):
        if not (os.path.exists(os.path.join(pdir, "index.sqlite")) or os.path.exists(os.path.join(pdir, ".parts-v2"))):
            raise SystemExit(f"STOP: {pdir} exists and is not a part dir made by this script: not touching it")
        shutil.rmtree(pdir)
    os.makedirs(os.path.join(pdir, "files"))
    open(os.path.join(pdir, ".parts-v2"), "w").close()
    for i, (src, rel) in enumerate(P["copies"]):
        if i % 500 == 0:
            log(f"  {part}: files {i}/{len(P['copies'])}")
        _place(src, os.path.join(pdir, "files", *rel.split("/")), copy)
    if analyse:
        analyse_rows(P["rows"], os.path.join(pdir, "files"))
    db = os.path.join(pdir, "index.sqlite")
    created = _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    IDX.create(db, {"name": part, "kind": "part", "created": created, "count": len(P["rows"]),
                    "sources": sorted(P["sources"])})
    IDX.add(db, P["rows"])
    os.makedirs(os.path.join(pdir, "LICENSES"))
    for key, s in P["sources"].items():
        text = _licence_texts(os.path.join(v2, part, s["folder"]), s)
        head = (f"Source: {s['name']}\nLicence: {s['licence']} ({s.get('licence_url', '')})\nAuthor: {s['author']}\n"
                f"URL: {s['url']}\nCredit: {s['credit'] or '-'}\n\n")
        with open(os.path.join(pdir, "LICENSES", f"{key}.txt"), "w", encoding="utf-8") as f:
            f.write(head + (text or f"Licence: {s['licence']} (see the official licence text online)."))
    with open(os.path.join(pdir, "sources.json"), "w", encoding="utf-8") as f:
        json.dump({k: {kk: vv for kk, vv in s.items() if kk != "files"} for k, s in P["sources"].items()}, f, indent=1)
    cred = part_credits(P, pdir)
    with open(os.path.join(pdir, "credits.json"), "w", encoding="utf-8") as f:
        json.dump(cred, f, indent=1)
    rep = report(P)
    with open(os.path.join(pdir, "build-report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=1)
    return {**rep, "part_dir": pdir, "size_gb": cred["size_gb"]}


def part_credits(P: dict, pdir: str | None = None) -> dict:
    """{"name", "count", "size_gb", "sources": [...], "counts": {key: n}, "per_sound": [...]} (build_pack shape)."""
    size = 0
    if pdir and os.path.isdir(pdir):
        size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(pdir) for f in fs)
    else:
        size = P["input_bytes"]
    srcs = [{"key": k, "name": s["name"], "author": s["author"], "licence": s["licence"], "url": s["url"],
             "credit": s["credit"], "music_use": music_use_for(s["licence"])} for k, s in P["sources"].items()]
    per: dict[str, dict] = {}
    for r in P["rows"]:
        s = P["sources"].get(r["source"], {})
        if r["licence"] in FREE_LICENCES or not r.get("credit") or r["credit"] == s.get("credit"):
            continue
        d = per.setdefault(r["credit"], {"credit": r["credit"], "licence": r["licence"], "source": r["source"],
                                         "count": 0})
        d["count"] += 1
    return {"name": P["part"], "count": len(P["rows"]), "size_gb": round(size / 1e9, 2), "sources": srcs,
            "counts": {k: s["count"] for k, s in P["sources"].items()},
            "per_sound": sorted(per.values(), key=lambda d: (d["source"], d["credit"].lower()))}


def report(P: dict) -> dict:
    kinds: dict[str, int] = {}
    lics: dict[str, int] = {}
    for r in P["rows"]:
        kinds[r["kind"]] = kinds.get(r["kind"], 0) + 1
        lics[r["licence"]] = lics.get(r["licence"], 0) + 1
    return {"part": P["part"], "rows": len(P["rows"]), "kinds": kinds, "licences": lics, "files": len(P["copies"]),
            "input_gb": round(P["input_bytes"] / 1e9, 3), "sources": len(P["sources"]), "problems": P["problems"],
            "warnings": P["warnings"], "unreferenced_audio": len(P["unreferenced"]),
            "unreferenced_examples": P["unreferenced"][:20], "skipped_rows": P.get("skipped", [])}


# ------------------------------------------------------------------------------------------------------------ CREDITS.md

PARTS_BEGIN = "<!-- pack-v2-parts:begin -->"
PARTS_END = "<!-- pack-v2-parts:end -->"


def parts_credits_block(creds: list[dict]) -> str:
    lines = [PARTS_BEGIN, "### Sound pack v2 parts (optional downloads: `sounds_install(\"<part>\")`)", ""]
    for c in sorted(creds, key=lambda c: c["name"]):
        lines.append(BP.credits_markdown(c["sources"], f"Part `{c['name']}` ({c['count']} entries, {c['size_gb']} GB)",
                                         c["counts"], c.get("per_sound")).replace("### Part", "#### Part", 1))
    lines.append(PARTS_END)
    return "\n".join(lines)


def update_repo_credits(creds: list[dict], path: str | None = None) -> str:
    """Insert or replace the pack v2 parts block in CREDITS.md (before "## Thanks"); the rest is left as it is."""
    path = path or os.path.join(REPO, "CREDITS.md")
    txt = open(path, encoding="utf-8").read() if os.path.exists(path) else "# Credits\n\n## Thanks\n"
    block = parts_credits_block(creds)
    if PARTS_BEGIN in txt and PARTS_END in txt:
        a, rest = txt.split(PARTS_BEGIN, 1)
        txt = a + block + rest.split(PARTS_END, 1)[1]
    elif "## Thanks" in txt:
        a, b = txt.split("## Thanks", 1)
        txt = a.rstrip() + "\n\n" + block + "\n\n## Thanks" + b
    else:
        txt = txt.rstrip() + "\n\n" + block + "\n"
    with open(path, "w", encoding="utf-8") as f:
        f.write(txt)
    return path


# ------------------------------------------------------------------------------------------------------------ main

def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--v2", required=True, help="the v2 content root (one folder per part)")
    ap.add_argument("--out", required=True, help="output folder for the part dirs (outside the repo)")
    ap.add_argument("--part", action="append", help="only these parts (repeatable; default all)")
    ap.add_argument("--dry-run", action="store_true", help="read and check only; write nothing")
    ap.add_argument("--copy", action="store_true", help="copy files instead of hard-linking them")
    ap.add_argument("--no-analyse", action="store_true", help="skip loudness/peak analysis of one-shots")
    ap.add_argument("--skip-bad", action="store_true", help="drop rows that break the policy instead of stopping")
    ap.add_argument("--keep-unreferenced", action="store_true",
                    help="also ship audio no SFZ or oneshots.json entry references")
    ap.add_argument("--repo-credits", action="store_true",
                    help="rewrite the pack v2 parts block of the repository CREDITS.md from <out>/*/credits.json")
    ap.add_argument("--min-free-gb", type=float, default=3.0)
    return ap.parse_args(argv)


def _inside(path: str, root: str) -> bool:
    """True if path is root or below it (paths on different Windows drives are simply not inside)."""
    try:
        return os.path.commonpath([os.path.abspath(path), os.path.abspath(root)]) == os.path.abspath(root)
    except ValueError:
        return False


def main(argv=None) -> dict:
    a = parse_args(argv)
    v2, out = os.path.abspath(a.v2), os.path.abspath(a.out)
    if _inside(out, REPO):
        raise SystemExit("STOP: --out must be outside the repository")
    parts = list_parts(v2, a.part)
    if a.part and set(a.part) - set(parts):
        raise SystemExit(f"STOP: unknown part(s): {sorted(set(a.part) - set(parts))}")
    result: dict = {"parts": {}}
    plans = []
    for part in parts:
        log(f"reading {part}")
        P = plan_part(v2, part)
        if a.keep_unreferenced:
            P["copies"] += [(os.path.join(v2, part, *u.split("/")), u) for u in P["unreferenced"]]
        if P["problems"] and a.skip_bad:
            ids = {r["id"] for r in P["rows"]}
            bad_ids = {p.split(": ", 1)[0] for p in P["problems"]} & ids
            P["rows"] = [r for r in P["rows"] if r["id"] not in bad_ids]
            P["skipped"] = sorted(bad_ids)
            # folder-level problems (BY-SA isolation, missing files, licence mismatches) are never skipped
            P["problems"] = [p for p in P["problems"] if p.split(": ", 1)[0] not in bad_ids]
        plans.append(P)
    problems = [p for P in plans for p in P["problems"]]
    if problems:
        result["parts"] = {P["part"]: report(P) for P in plans}
        result["stopped"] = f"{len(problems)} policy problem(s): nothing written (fix them; --skip-bad only drops bad rows)"
        print(json.dumps(result, indent=1))
        return result
    if a.dry_run:
        result["parts"] = {P["part"]: report(P) for P in plans}
        result["dry_run"] = True
        print(json.dumps(result, indent=1))
        return result
    os.makedirs(out, exist_ok=True)
    same_disk = os.stat(v2).st_dev == os.stat(out).st_dev
    need = 0 if (same_disk and not a.copy) else sum(P["input_bytes"] for P in plans)
    free = shutil.disk_usage(out).free
    if free - need < a.min_free_gb * 1e9:
        raise SystemExit(f"STOP: copying {need / 1e9:.2f} GB would leave less than {a.min_free_gb} GB free")
    for P in plans:
        result["parts"][P["part"]] = write_part(P, v2, out, copy=a.copy, analyse=not a.no_analyse)
    if a.repo_credits:
        creds = [load_json(p) for p in sorted(glob.glob(os.path.join(out, "*", "credits.json")))]
        result["credits_md"] = update_repo_credits([c for c in creds if c])
    print(json.dumps(result, indent=1))
    return result


if __name__ == "__main__":
    main()
