"""Audit installed sound packs and the repository starter, without downloading or changing them.

Run python3 scripts/audit_library.py /path/to/motore/packs --json /path/to/report.json
Exit 1 requires review, including incomplete installs or missing evidence. The inventory
checks local metadata and file coverage only. It cannot verify licences at the source.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from roccia_music.instruments import sfz  # noqa: E402
from roccia_music.sounds import policy  # noqa: E402

REVIEW = re.compile(
    r"\b(?:flag:|unverified|unclear|not verif\w*|non[- ]commercial|pending|to verify|unknown origin"
    r"|licen[cs]e (?:caveat|only|unknown)|weaker evidence|testing purpose|no redistribution)", re.I
)


def inventory(root, issues):
    files = set()
    if not root.is_dir() or root.is_symlink():
        issues["invalid_files_directory"].append("files")
        return files

    def on_error(error):
        raise error

    for folder, dirs, names in os.walk(root, onerror=on_error):
        for name in dirs:
            path = Path(folder) / name
            if path.is_symlink():
                issues["symlink"].append(str(path.relative_to(root)))
        for name in names:
            path = Path(folder) / name
            if path.is_symlink():
                issues["symlink"].append(str(path.relative_to(root)))
            elif not path.is_file() or not path.stat().st_size:
                issues["invalid_file"].append(str(path.relative_to(root)))
            else:
                files.add(path)
    return files


def dependencies(path, files):
    """Check all #include targets before using the player's region and opcode parser."""
    includes = set()

    def visit(file, stack):
        if file in stack or len(stack) >= 24:
            raise ValueError(f"Recursive or deep SFZ include at {file.name}")
        if file in includes:
            return
        includes.add(file)
        text = sfz._strip_comments(file.read_text(encoding="utf-8", errors="replace"))
        for rel in re.findall(r'^\s*#include\s+"([^"]+)"', text, re.M):
            for base in (file.parent, path.parent):
                child = Path(os.path.normpath(base / rel.replace("\\", "/")))
                if child in files:
                    visit(child, stack + (file,))
                    break
                if child.exists():
                    raise ValueError(f"External or invalid SFZ include {rel!r}")
            else:
                raise ValueError(f"Missing SFZ include {rel!r}")

    visit(path, ())
    samples = {Path(r["_file"]) for r in sfz.read_sfz(str(path))}
    if not samples:
        raise ValueError("No external samples resolved")
    return includes | samples


def check_row(row, preset):
    if preset:
        if (row["licence"] != "plugin-render" or row["music_use"] != "free" or row["redistributable"] != 0
                or not re.fullmatch(r"(?:surge|dexed):.+", row["source"] or "")
                or not re.fullmatch(r"[a-f0-9]{64}", row["quality_notes"] or "")):
            yield "invalid_preview_metadata"
        return
    if policy.licence_hold(row["id"], row["path"], row["source"]):
        yield "licence_hold"
    if policy.correct_source(dict(row))["source_url"] != row["source_url"]:
        yield "outdated_source_url"
    if row["licence"] not in policy.PACK_ALLOWED or row["redistributable"] != 1:
        yield "not_pack_licensed"
    if row["music_use"] != policy.music_use_for(row["licence"]):
        yield "inconsistent_music_use"
    if not (row["source"] or "").strip():
        yield "missing_source"
    if not (row["credit"] or "").strip():
        if row["licence"] not in policy.FREE_LICENCES:
            yield "missing_required_credit"
        if not (row["author"] or "").strip():
            yield "missing_author_and_credit"
    url = (row["source_url"] or "").strip()
    if not url:
        yield "missing_source_url"
    else:
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in {"https", "http"} or not parsed.hostname or re.search(r"\s", url):
                yield "invalid_source_url"
        except ValueError:
            yield "invalid_source_url"
    if any(REVIEW.search(row[k] or "") for k in ("description", "quality_notes", "credit")):
        yield "review_provenance_note"


def read_rows(directory):
    db = directory / "index.sqlite"
    if not db.is_file() or db.is_symlink():
        raise ValueError("Invalid or missing index.sqlite")
    with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as con:
        con.execute("PRAGMA query_only=ON")
        if con.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite quick_check failed")
        meta = dict(con.execute("SELECT key,value FROM meta"))
        con.row_factory = sqlite3.Row
        rows = list(con.execute("SELECT id,path,kind,licence,music_use,redistributable,source,source_url,"
                                "credit,author,quality_notes,description FROM sounds ORDER BY id"))
        return meta, rows


def audit(directory, starter=False):
    if directory.is_symlink():
        raise ValueError("Pack directory is a symlink")
    root = directory / "files"
    issues = defaultdict(list)
    files = inventory(root, issues)
    meta, rows = read_rows(directory)
    manifest = directory / ("credits.json" if starter else "pack.json")
    if manifest.is_symlink() or not manifest.is_file():
        issues["missing_manifest"].append(manifest.name)
        pack = {}
    else:
        pack = json.loads(manifest.read_text(encoding="utf-8"))
    name = "starter" if starter else pack.get("name")
    preset = name == "presets" and pack.get("generator") == "roccia.preview/1"
    if not rows or meta.get("name") != name or meta.get("schema") != "roccia.index/1":
        issues["index_mismatch"].append(meta.get("name"))
    if not starter and ("version" not in pack or ("version" in meta and str(pack["version"]) != meta["version"])):
        issues["version_mismatch"].append(meta.get("version"))
    if (not preset and pack.get("count") != len(rows)) or ("count" in meta and int(meta["count"]) != len(rows)):
        issues["count_mismatch"].append(pack.get("count"))
    licences = Counter(r["licence"] for r in rows)
    if "licences" in pack and licences != pack["licences"]:
        issues["licence_counts_mismatch"].append(pack["licences"])
    if starter:
        sources = {s["key"]: s for s in pack.get("sources", [])}
        for row in rows:
            src = sources.get(row["source"], {})
            if src.get("licence") != row["licence"] or src.get("url") != row["source_url"]:
                issues["starter_credits_mismatch"].append(row["id"])
    elif not preset:
        credits = directory / "CREDITS.md"
        if credits.is_symlink() or not credits.is_file() or not credits.stat().st_size:
            issues["missing_credits_document"].append("CREDITS.md")
        for src in sorted({r["source"] or "" for r in rows}):
            document = directory / "LICENSES" / f"{src}.txt"
            local = root / src / "LICENSE-SOURCE.txt"
            if (not src or "/" in src or "\\" in src or src in (".", "..") or
                    (local not in files and (document.parent.is_symlink() or document.is_symlink()
                                             or not document.is_file() or not document.stat().st_size))):
                issues["missing_source_document"].append(src)

    covered = defaultdict(set)
    installed = Counter()
    sources = defaultdict(Counter)
    flags = set()
    incomplete = set()
    for row in rows:
        rel = row["path"]
        path = root / rel
        source = row["source"]
        licence = row["licence"]
        descriptor = source.split(":", 1)[0] if preset and source else source
        key = (descriptor, licence, row["source_url"])
        sources[key]["rows"] += 1
        detail = {"id": row["id"], "source": source, "path": rel}
        problems = list(check_row(row, preset))
        if "review_provenance_note" in problems:
            flags.add(source)
            detail["note"] = " | ".join(dict.fromkeys(row[k] for k in ("description", "quality_notes", "credit")
                                                     if REVIEW.search(row[k] or "")))
        if not rel or Path(rel).is_absolute() or ".." in Path(rel).parts or "\\" in rel:
            issues["invalid_path"].append(detail)
            continue
        if row["kind"] == "collection":
            members = {f for f in files if f.is_relative_to(path) and f.suffix.lower() in sfz.AUDIO_EXT}
        else:
            members = {path} if path in files else set()
        detail["present"] = bool(members)
        for problem in problems:
            issues[problem].append(detail)
        if not members:
            issues["missing_index_target"].append(detail)
            continue
        installed[licence] += 1
        sources[key]["present"] += 1
        if path.suffix.lower() == ".sfz":
            try:
                refs = dependencies(path, files)
                for absent in sorted(refs - files):
                    issues["missing_sfz_target"].append({**detail, "sample": os.path.relpath(absent, root)})
                    incomplete.add(row["id"])
                members |= refs & files
            except (OSError, ValueError) as error:
                issues["invalid_sfz"].append({**detail, "reason": str(error)})
                incomplete.add(row["id"])
        elif row["kind"] == "multisample" or (row["kind"] != "collection" and path.suffix.lower() not in sfz.AUDIO_EXT):
            issues["unexpected_index_type"].append(detail)
        for member in members:
            covered[member].add(licence)
    for path in sorted(files):
        if path not in covered and path.name not in {"LICENSE-SOURCE.txt", "provenance.json"}:
            reason = "unmapped_asset" if path.suffix.lower() in (*sfz.AUDIO_EXT, ".sfz") else "unmapped_other_file"
            issues[reason].append(str(path.relative_to(root)))
        elif len(covered.get(path, set())) > 1:
            issues["conflicting_licences"].append(str(path.relative_to(root)))
    return {
        "pack": directory.name, "kind": "local_previews" if preset else "samples",
        "indexed": len(rows), "present": sum(installed.values()), "licences": licences, "present_licences": installed,
        "audio_files": sum(p.suffix.lower() in sfz.AUDIO_EXT for p in files),
        "sfz_files": sum(p.suffix.lower() == ".sfz" for p in files),
        "incomplete_instruments": sorted(incomplete),
        "sources": [{"source": s, "licence": lic, "url": url, "review_notes": s in flags, **counts}
                    for (s, lic, url), counts in sources.items()],
        "issue_counts": {k: len(v) for k, v in issues.items()}, "issues": issues,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packs", type=Path)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    packs = sorted(p for p in args.packs.resolve().iterdir() if p.is_dir() and not p.name.startswith("."))
    if not packs:
        parser.error("No installed packs found")
    starter = ROOT / "src/roccia_music/sounds/starter"
    results = []
    for directory in [starter, *packs]:
        try:
            result = audit(directory, directory == starter)
        except (OSError, ValueError, sqlite3.Error, KeyError, TypeError, AttributeError) as error:
            result = {"pack": directory.name, "error": str(error)}
        results.append(result)
        print(directory.name, result.get("present"), "/", result.get("indexed"), result.get("issue_counts", result.get("error")))
    review = any(r.get("error") or r.get("issues") for r in results)
    if args.json:
        report = {"scope": "Local inventory and index declarations only. No upstream or audio identity verification.",
                  "review_required": review, "packs": results}
        args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return int(review)


if __name__ == "__main__":
    sys.exit(main())
