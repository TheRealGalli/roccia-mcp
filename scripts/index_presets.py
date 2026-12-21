#!/usr/bin/env python3
"""Verify and rebuild Roccia's local preview bank from the installed plugins-v1.
Never downloads models, plugins or samples. See docs/presets.md.

    python -I scripts/index_presets.py --check
    python -I scripts/index_presets.py --catalog
    python -I scripts/index_presets.py --render-only --demo
    python -I scripts/index_presets.py --render-only
    python -I scripts/index_presets.py --limit 50
    python -I scripts/index_presets.py
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import sys
from collections import Counter
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from roccia_music.core import paths, plugins  # noqa: E402
from roccia_music.core.errors import RocciaError  # noqa: E402
from roccia_music.sounds import ear, index, preset_bank  # noqa: E402
from roccia_music.synth import presets  # noqa: E402

MANIFEST = Path(__file__).with_name("presets-v1.json")


def fingerprint(entries):
    """Match both synth IDs and pack refs, independently of local paths, timestamps and traversal order."""
    hashes, records = {}, {}
    sources = Counter()
    for entry in entries:
        source = entry["id"]
        patch = preset_bank._content(entry)
        if patch not in hashes:
            hashes[patch] = hashlib.sha256(patch.read_bytes()).hexdigest()
        records[source] = (preset_bank._identifier(entry), hashes[patch])
        sources["dexed" if entry["engine"] == "dexed" else
                "surge_3rdparty" if source.startswith("surge:3rdparty/") else "surge_factory"] += 1
    if len(records) != len(entries) or len({sid.split("/")[-1] for sid, _ in records.values()}) != len(records):
        raise ValueError("Duplicate preset ID or preview filename")
    rows = sorted((key, *row) for key, row in records.items())
    digest = hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()
    return records, dict(sources), digest


def inputs():
    spec = json.loads(MANIFEST.read_text(encoding="utf-8"))
    folder = paths.plugins_dir()
    info = folder / "plugins.json"
    if not info.is_file():
        raise ValueError("Missing plugins-v1. Complete Roccia's plugin installation before indexing.")
    installed = json.loads(info.read_text(encoding="utf-8"))
    if installed.get("schema") != "roccia.plugins/1" or installed.get("version") != spec["bundle"]:
        raise ValueError("Expected the plugins-v1 bundle")
    for name, version in spec["plugins"].items():
        if installed.get("plugins", {}).get(name, {}).get("version") != version or not plugins.bundled(plugins.find(name)):
            raise ValueError(f"Expected bundled {name} {version}. Check plugins-v1 and ROCCIA_MUSIC_VST3.")
    surge = folder / "VST3" / "SurgeXTData"
    dexed = folder / "Dexed" / "Cartridges"
    if (paths.surge_data_dirs()[0].resolve() != surge.resolve()
            or Path(os.environ.get("SURGE_DATA_HOME", surge)).resolve() != surge.resolve()
            or paths.dexed_cartridge_dirs()[0].resolve() != dexed.resolve()):
        raise ValueError("External patch/cartridge directories override the bundled content. Unset the overrides.")
    # Do not export the system/user catalogue. Verify the entire set before allowing even a filtered export.
    entries = presets._catalog((str(surge),), (str(dexed),))
    records, sources, digest = fingerprint(entries)
    if sources != spec["sources"] or digest != spec["catalog_sha256"]:
        raise ValueError("Preset inventory differs from presets-v1.json. Check the original plugins-v1 content.")
    excluded = spec.get("no_preview", {})
    if not excluded.keys() <= records.keys() or not all(excluded.values()):
        raise ValueError("Invalid preview exclusions in presets-v1.json")
    return entries, records, excluded


def status(directory, selected, records):
    """Inspect installed files and embeddings without loading a synth or model."""
    db = directory / "index.sqlite"
    rows = {}
    if db.exists():
        if json.loads((directory / "pack.json").read_text(encoding="utf-8")) != preset_bank.META:
            raise ValueError("Incompatible preview bank")
        with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)) as con:
            con.row_factory = sqlite3.Row
            rows = {r["id"]: r for r in con.execute(
                "SELECT id, path, source, quality_notes, licence, redistributable, clap FROM sounds")}
    audio = vectors = legacy = 0
    for e in selected:
        sid, digest = records[e["id"]]
        row = rows.get(sid)
        filename = sid.split("/")[-1] + ".flac"
        if not row or row["source"] != e["id"] or row["path"] != filename or row["quality_notes"] != digest:
            continue
        if not preset_bank._playable(directory / "files" / filename):
            continue
        audio += 1
        if row["licence"] != "plugin-render" or row["redistributable"]:
            legacy += 1
        vectors += int(index.clap_vector(row["clap"]) is not None)
    return {"selected": len(selected), "previews": audio, "with_clap": vectors, "legacy_metadata": legacy,
            "model_cached": ear.model_ready()}


def catalog_row(entry, exclusion=None):
    # Some DX7 cartridges use NUL and DEL as display padding. The ID, role
    # and preview filename continue to use the original preset as indexed.
    out = {k: entry[k] for k in ("id", "engine", "category", "role", "author")}
    out["name"] = entry["name"].translate({0: None, 127: None}).strip()
    if exclusion:
        out["no_preview"] = exclusion
    return out


def check_space(directory, selected, records, limit):
    # A stereo 48 kHz / 16-bit preview lasts at most three seconds. Keep room
    # for tags, database pages, embeddings and the user's final 5 GiB.
    probe = directory.resolve()
    while not probe.exists():
        probe = probe.parent
    free = shutil.disk_usage(probe).free - 5 * 1024**3
    count = min(limit or len(selected), len(selected))
    if free < count * 640 * 1024 and (directory / "index.sqlite").is_file():
        # A resume may only need a handful of files or some embeddings.
        reported = status(directory, selected, records)
        count = min(count, len(selected) - reported["previews"])
        free -= 8192 * (len(selected) - reported["with_clap"])
    if free < count * 640 * 1024:
        raise ValueError("Insufficient space to keep 5 GiB free. Use a smaller --limit or another --out volume.")


def main(argv=None):
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, help="Defaults to the local packs folder, presets-v1")
    parser.add_argument("--limit", type=int, help="Maximum new items this run")
    parser.add_argument("--engine", choices=["surge", "dexed"])
    parser.add_argument("--role")
    parser.add_argument("--demo", action="store_true", help="Eight contrasting factory sounds")
    parser.add_argument("--render-only", action="store_true", help="Save single-note previews now and compute CLAP later")
    read = parser.add_mutually_exclusive_group()
    read.add_argument("--catalog", action="store_true", help="Print verified preset metadata as JSON, without rendering audio")
    read.add_argument("--check", action="store_true", help="Inspect verified sources, previews and embeddings without rendering")
    parser.add_argument("--require-complete", action="store_true", help="With --check, return 1 for incomplete work")
    args = parser.parse_args(argv)
    if args.require_complete and not args.check:
        parser.error("--require-complete needs --check")
    if args.limit is not None and (args.limit < 1 or args.check or args.catalog):
        parser.error("--limit must be positive and is only for builds")
    try:
        entries, records, excluded = inputs()
        selected = [e for e in entries if (not args.engine or e["engine"] == args.engine)
                    and (not args.role or e["role"] == args.role) and (not args.demo or e["id"] in preset_bank.DEMO)]
        if not selected:
            parser.error("No matching bundled presets found")
        if args.catalog:
            print(json.dumps([catalog_row(e, excluded.get(e["id"])) for e in selected]))
            return 0
        skipped = {e["id"]: excluded[e["id"]] for e in selected if e["id"] in excluded}
        selected = [e for e in selected if e["id"] not in skipped]
        directory = args.out or paths.packs_dir() / "presets-v1"
        if args.check:
            report = status(directory, selected, records)
            print(json.dumps({**report, "no_preview": skipped}, indent=2))
            ready = report["previews" if args.render_only else "with_clap"]
            return int(args.require_complete and (ready != len(selected) or report["legacy_metadata"] > 0))
        check_space(directory, selected, records, args.limit)
        result = preset_bank.build(directory, selected, limit=args.limit, clap=not args.render_only,
                                   progress=lambda s: print(s, file=sys.stderr, flush=True))
    except (OSError, ValueError, RuntimeError, RocciaError, sqlite3.Error) as exc:
        parser.error(str(exc))
    print(json.dumps({**result, "no_preview": skipped}, indent=2, ensure_ascii=False))
    return int(bool(result["failures"]))


if __name__ == "__main__":
    sys.exit(main())
