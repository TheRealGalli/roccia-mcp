"""Acceptance 7C.7: the starter set in git is <= 50 MB, CC0/PD/ours only, and listed in CREDITS.md."""
from __future__ import annotations

import json
import os
import re
import sqlite3
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
STARTER = REPO / "src" / "roccia_music" / "sounds" / "starter"


def _rows():
    if not (STARTER / "index.sqlite").exists():
        pytest.skip("starter set not built")
    con = sqlite3.connect(STARTER / "index.sqlite")
    con.row_factory = sqlite3.Row
    return [dict(r) for r in con.execute("SELECT * FROM sounds")]


def test_starter_size_licences_and_credits():
    rows = _rows()
    size = sum(f.stat().st_size for f in STARTER.rglob("*") if f.is_file() and f.suffix not in (".py", ".pyc"))
    assert size <= 50 * 1000 * 1000, f"starter set is {size / 1e6:.1f} MB"
    assert rows and all(r["licence"] in ("CC0-1.0", "PD", "Unlicense") and r["music_use"] == "free" for r in rows)
    for r in rows:
        assert (STARTER / "files" / r["path"]).exists(), r["path"]
    credits = (REPO / "CREDITS.md").read_text(encoding="utf-8")
    meta = json.loads((STARTER / "credits.json").read_text())
    assert "Starter set" in credits
    for s in meta["sources"]:
        assert s["credit"] in credits, s["key"]
    assert {r["source"] for r in rows} <= {s["key"] for s in meta["sources"]}
    # every audio file on disk is covered by an indexed sound (directly or inside an indexed instrument folder)
    indexed = {r["path"] for r in rows}
    roots = {os.path.dirname(r["path"]) for r in rows if r["kind"] in ("multisample", "collection")}
    for f in (STARTER / "files").rglob("*"):
        if f.is_file() and f.suffix.lower() in (".flac", ".wav", ".ogg", ".mp3"):
            rel = f.relative_to(STARTER / "files").as_posix()
            assert rel in indexed or any(rel.startswith(r + "/") for r in roots), rel


def test_starter_has_a_beat_kit():
    rows = _rows()
    subs = {r["subcategory"] for r in rows}
    assert {"kick", "snare", "clap"} <= subs and any("hat" in (s or "") for s in subs)
    assert any(r["subcategory"] == "808" or "808" in r["id"] for r in rows)


PRIVATE_PATH = re.compile(r"/Users/|/home/[a-z]|C:\\\\Users", re.I)


def test_no_private_paths_in_package_c_files():
    files = list((REPO / "src" / "roccia_music" / "sounds").rglob("*.py")) + \
        list((REPO / "src" / "roccia_music" / "research").rglob("*.py")) + \
        [REPO / "scripts" / "build_pack.py", REPO / "scripts" / "audit_sources.py", REPO / "CREDITS.md",
         REPO / "docs" / "NOT-INCLUDED.md"]
    for f in files:
        if f.exists():
            assert not PRIVATE_PATH.search(f.read_text(encoding="utf-8")), f
    con = sqlite3.connect(STARTER / "index.sqlite") if (STARTER / "index.sqlite").exists() else None
    if con:
        for row in con.execute("SELECT id, path, description, quality_notes, author, source_url FROM sounds"):
            assert not any(PRIVATE_PATH.search(str(v or "")) for v in row), row


def test_no_starter_file_is_silent_or_unreadable():
    """Every starter sample must open with libsndfile alone (no ffmpeg) and contain sound."""
    import numpy as np
    import soundfile as sf

    from roccia_music.core import paths
    bad = []
    for p in sorted(paths.starter_dir().rglob("*")):
        if p.suffix.lower() in (".flac", ".wav"):
            try:
                y, _ = sf.read(str(p))
                if y.size == 0 or float(np.abs(y).max()) < 1e-4:
                    bad.append(f"silent: {p.name}")
            except Exception as e:                              # noqa: BLE001
                bad.append(f"unreadable: {p.name} ({e})")
    assert not bad, bad
