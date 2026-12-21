"""Resumable local preview bank for the **bundled** synth presets.

The audition is one pitched note, usable directly in a sample lane. The original
preset id stays in sounds.source so a new melody can be rendered by synth_render.
No patches or cartridges are copied into the bank.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
from contextlib import closing
from pathlib import Path

import numpy as np
import soundfile as sf

from ..core import paths
from ..core.audio import SR
from ..lock import heavy_job
from ..synth import host, recipes
from . import _measure, ear, index

DEMO = ("surge:Basses/Sub 1", "surge:Pads/Assymetry", "surge:Plucks/ACME", "surge:Leads/Acidofil",
        "dexed:SynprezFM_01/0", "dexed:SynprezFM_01/8", "dexed:SynprezFM_01/14", "dexed:SynprezFM_02/5")
META = {"name": "presets", "version": "1", "generator": "roccia.preview/1", "model": ear.MODEL}


def _content(entry):
    layer = entry["layer"]
    if entry["engine"] == "surge":
        root = paths.plugins_dir() / "VST3" / "SurgeXTData"
        file = host.find_surge_patch(layer["patch"])
    else:
        root = paths.plugins_dir() / "Dexed" / "Cartridges"
        file = host.find_cartridge(layer["cartridge"])
    if not file.resolve().is_relative_to(root.resolve()):
        raise ValueError(f"{entry['id']} is outside the bundled content")
    return file


def _identifier(entry):
    suffix = hashlib.sha256(entry["id"].encode()).hexdigest()[:12]
    name = re.sub("[^a-z0-9]+", "-", entry["name"].lower()).strip("-")[:48]
    return f"{entry['engine']}/{entry['role']}/{name or 'preset'}-{suffix}"


def _render(entry, target):
    root = 36 if entry["role"] == "bass" else 60
    hold = 1.65 if entry["role"] in ("pad", "strings") else 0.9
    # Without MPE expression some patches output only a tiny residual signal.
    # Retry those at another key instead of indexing the noise as a note.
    minimum_peak = .01 if entry["id"].startswith("surge:3rdparty/LinnStrument MPE/") else 1e-4
    with heavy_job("preset-preview"):
        # Split keyboards and velocity-sensitive patches can be silent in one
        # register. Keep the actual successful note as the sampler's root.
        for note, duration, velocity in ((root, hold, .82), (48, 1.65, .99), (72, 1.65, .99)):
            x = recipes.render(entry["id"], [(0.0, note, duration, velocity)], tail_s=1.3)
            level = np.max(np.abs(x), axis=0)
            if not np.isfinite(level).all():
                raise ValueError("invalid render")
            if level.size and level.max() >= minimum_peak:
                break
        else:
            raise ValueError(f"silent on MIDI {root}, 48 and 72")
    end = int(np.flatnonzero(level > level.max() * .001)[-1]) + int(SR * .035)
    x = x[:, :end].copy()
    n = min(int(.015 * SR), x.shape[1])
    x[:, -n:] *= np.linspace(1., 0., n)
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".flac", delete=False) as tmp:
        name = tmp.name
    try:
        sf.write(name, x.T, SR, subtype="PCM_16")
        os.replace(name, target)
    finally:
        Path(name).unlink(missing_ok=True)
    return {
        "path": target.name, "kind": "oneshot", "category": "synth", "subcategory": entry["category"],
        "role": entry["role"], "root_midi": note, "duration_s": round(x.shape[1] / SR, 6), "sample_rate": SR,
        "channels": x.shape[0], "peak_db": _measure.db(np.max(np.abs(x))),
        "loudness_lufs": _measure.integrated_lufs(x, SR), "bands": _measure.band_balance(x.mean(axis=0), SR),
        # Same source policy as synth_render for the rendered music. Do not authorize sample-pack redistribution.
        "licence": "plugin-render", "music_use": "free", "redistributable": False, "author": entry["author"],
        "source": entry["id"], "description": f"{entry['name']} · {entry['id']} · {entry['author']}".translate({0: None, 127: None}),
    }


def _playable(path):
    if not path.is_file() or path.is_symlink():
        return False
    try:
        info = sf.info(path)
        return info.format == "FLAC" and info.frames > 0
    except (OSError, RuntimeError):
        return False


def build(directory: Path, entries: list[dict], *, clap=True, limit=None, progress=None):
    """Retry missing files/embeddings only. Each successfully rendered item survives interruption."""
    if clap and not (ear.model_ready() and ear.available()):
        raise RuntimeError("CLAP is not installed locally. Use --render-only for previews without embeddings.")
    if not entries:
        raise ValueError("No matching bundled presets found")
    db = str(directory / "index.sqlite")
    manifest = directory / "pack.json"
    files = directory / "files"
    if manifest.exists():
        if json.loads(manifest.read_text(encoding="utf-8")) != META:
            raise ValueError(f"Incompatible preview bank in {directory}")
    elif directory.exists() and any(directory.iterdir()):
        raise ValueError("Use an empty folder or an existing Roccia preview bank")
    else:
        directory.mkdir(parents=True, exist_ok=True)
        manifest.write_text(json.dumps(META, indent=2) + "\n", encoding="utf-8")
    files.mkdir(exist_ok=True)
    index.create(db, META)
    # Upgrade only our locally generated previews, including early banks
    # which inherited the oscillator licence, without re-running synths.
    with closing(index.connect(db)) as con, con:
        con.execute("""UPDATE sounds SET licence='plugin-render'
                       WHERE licence IN ('CC0-1.0','unknown') AND redistributable=0 AND music_use='free'
                       AND (source LIKE 'surge:%' OR source LIKE 'dexed:%') AND length(quality_notes)=64""")
    with closing(index.connect(db, readonly=True)) as con:
        previous = {r["id"]: (r["source"], r["path"], r["quality_notes"], index.clap_vector(r["clap"]) is not None)
                    for r in con.execute("SELECT id, source, path, clap, quality_notes FROM sounds")}
    report = {"rendered": 0, "embedded": 0, "skipped": 0, "failures": []}
    attempted = 0
    for entry in entries:
        if limit is not None and attempted >= limit:
            break
        sid = _identifier(entry)
        old = previous.get(sid)
        attempted += 1
        try:
            digest = hashlib.sha256(_content(entry).read_bytes()).hexdigest()
            filename = sid.split("/")[-1] + ".flac"
            path = files / filename
            rendered = old and old[:3] == (entry["id"], filename, digest) and _playable(path)
            if rendered and (not clap or old[3]):
                report["skipped"] += 1
                attempted -= 1
                continue
            if not rendered:
                row = _render(entry, path)
                index.add(db, [dict(row, id=sid, quality_notes=digest)])
                report["rendered"] += 1
            if clap:
                vector = np.asarray(ear.embed_audio(str(path)), dtype=np.float32)
                if vector.shape != (512,) or not np.isfinite(vector).all() or not np.linalg.norm(vector):
                    raise ValueError("invalid CLAP vector")
                with closing(index.connect(db)) as con, con:
                    con.execute("UPDATE sounds SET clap=? WHERE id=?", (vector.tobytes(), sid))
                report["embedded"] += 1
            if progress:
                progress(entry["id"])
        except Exception as exc:
            report["failures"].append({"preset": entry["id"], "error": str(exc)})
    with closing(index.connect(db, readonly=True)) as con:
        report["total"] = con.execute("SELECT COUNT(*) FROM sounds").fetchone()[0]
        report["with_clap"] = sum(index.clap_vector(r["clap"]) is not None
                                  for r in con.execute("SELECT clap FROM sounds WHERE clap IS NOT NULL"))
    return report


def projection(db):
    """2-D PCA of stored CLAP vectors, without PyTorch. Maps ids to [0,1] coordinate pairs."""
    with closing(index.connect(db, readonly=True)) as con:
        rows = con.execute("SELECT id, clap FROM sounds WHERE length(clap)=2048 ORDER BY id").fetchall()
    if len(rows) < 3:
        return {}
    matrix = np.stack([np.frombuffer(r["clap"], dtype=np.float32) for r in rows])
    if not np.isfinite(matrix).all():
        return {}
    matrix -= matrix.mean(axis=0)
    # A bounded power iteration avoids a full SVD on thousands of sounds.
    basis = np.random.default_rng(42).standard_normal((512, 2), dtype=np.float32)
    for _ in range(16):
        basis, _ = np.linalg.qr(matrix.T @ (matrix @ basis))
    xy = matrix @ basis
    xy -= xy.min(axis=0)
    xy /= np.maximum(xy.max(axis=0), 1e-8)
    return {row["id"]: (float(point[0]), float(point[1])) for row, point in zip(rows, xy, strict=True)}
