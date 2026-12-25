"""Publish generated audio to the active Studio, independent of the DSP and indexing implementations."""
from __future__ import annotations

import secrets
from pathlib import Path

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.manifest import read_manifest
from ..fx import _dsp
from ..fx.cinematic import DEFAULTS, GRAINS, KINDS, ROLES, render
from ..lock import heavy_job
from ..sounds.generated import publish
from .config import folder


def create(kind, name, duration_s=4., seed=None, root_midi=None, motion=.62, grit=.58, color=.55,
           space=.48, width=.68, sub=.5, source=None, pitch=0., offset_s=0., role=None, layers=None):
    """A new seed by default. Every successful call saves a reusable star."""
    if kind not in KINDS:
        raise RocciaError(f"Unknown kind {kind!r}", hint=", ".join(KINDS))
    role = role or ROLES.get(kind, "fx")
    if role not in ("fx", "bass", "pad", "choir", "brass", "synth"):
        raise RocciaError("role must be fx, bass, pad, choir, brass or synth")
    if not isinstance(name, str) or not name.strip() or len(name) > 100:
        raise RocciaError("Give this sound a name (1–100 characters)")
    seed = secrets.randbits(32) if seed is None else seed
    root = DEFAULTS[kind] if root_midi is None else root_midi
    p = dict(schema="roccia.cinematic/1", kind=kind, name=name, duration_s=duration_s, seed=seed, root_midi=root,
             motion=motion, grit=grit, color=color, space=space, width=width, sub=sub, source=source,
             pitch=pitch, offset_s=offset_s, role=role, layers=[] if layers is None else layers)
    with heavy_job("cinematic_sound"):
        y, sources = render(p)
        pitched = root if role != "fx" and (kind not in GRAINS or root_midi is not None) else None
        tags = list(dict.fromkeys(["cinematic", "roccia-v7", kind, *(layer["kind"] for layer in p["layers"])]))
        result = publish(Path(folder()[0]), name, y, SR, p, role=kind if role == "fx" else role, category=role,
                         subcategory=kind, root_midi=pitched, tags=tags, description=f"{name} · {kind} · Roccia V7",
                         sources=sources or None)
    return {**result, "recipe": p, "sound": {"file": result["ref"], "root_midi": pitched, "role": role},
            "lufs": round(_dsp.lufs(y), 2), "peak_db": round(float(20 * np.log10(np.max(np.abs(y)))), 2)}


def design_star(kind, out_path, bpm, bars, note, source, params, library):
    """Also index short sound_design assets made for Studio. Preserve the project's output on index errors."""
    from ..core.audio import load
    from ..core.notes import note_to_midi
    from ..fx.api import GENERATORS, sound_design
    result = sound_design(kind, out_path, bpm, bars, note, source, params)
    path = Path(result["path"]).resolve()
    studio = folder()[0].resolve()
    if library is False or (library is None and (kind not in GENERATORS or not path.is_relative_to(studio / "progetti"))):
        return result
    try:
        if result["duration_s"] > 60:
            raise RocciaError("Studio stars are limited to 60 seconds")
        part = read_manifest(str(path))
        category = {"drone": "pad", "sub_drop": "bass"}.get(kind, "fx")
        root = note_to_midi(note) if note is not None and category != "fx" else None
        result["star"] = publish(studio, path.stem, load(str(path), cache=False), SR,
                                 {"schema": "roccia.sound_design/1", **part["params"]}, sources=part["sources"],
                                 category=category, role=kind if category == "fx" else category, subcategory=kind,
                                 root_midi=root, tags=["sound-design", kind], description=f"{path.stem} · {kind}")
    except Exception as exc:
        result["library_warning"] = f"Saved project audio. Could not publish a library star: {exc}"
    return result
