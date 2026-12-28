"""Publish generated audio to the active Studio, independent of the DSP and indexing implementations."""
from __future__ import annotations

import hashlib
import secrets
import tempfile
from pathlib import Path

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..core.manifest import read_manifest
from ..fx import _dsp, cinematic
from ..fx.cinematic import DEFAULTS, GRAINS, KINDS, ROLES
from ..lock import heavy_job
from ..sounds.generated import publish
from .config import folder


def render(recipe):
    """Render a saved recipe through the Studio insert registry without publishing."""
    from ..engine.inserts import chain
    return cinematic.render(recipe, chain=chain)


def _preview(audio, sources):
    """Four most recent distinct 24-bit trials. The heavy job lock serializes writers."""
    import soundfile as sf

    from ..core.paths import cache_dir
    from ..sounds.generated import _rights

    if sources:
        _rights(sources)
    cache = cache_dir() / "sound-previews"
    if cache.is_symlink():
        raise RocciaError("Sound preview cache cannot be a symbolic link")
    cache.mkdir(mode=0o700, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        stage = Path(tmp) / "preview.wav"
        sf.write(stage, audio.T, SR, subtype="PCM_24")
        token = hashlib.sha256(stage.read_bytes()).hexdigest()[:24]
        path = cache / f"trial-{token}.wav"
        stage.replace(path)
    older = [f for f in cache.glob("trial-" + "[0-9a-f]" * 24 + ".wav")
             if f != path and not f.is_symlink() and f.is_file()]
    for old in sorted(older, key=lambda f: f.stat().st_mtime_ns, reverse=True)[3:]:
        old.unlink(missing_ok=True)
    return str(path)


def create(kind, name, duration_s=4., seed=None, root_midi=None, motion=.62, grit=.58, color=.55,
           space=.48, width=.68, sub=.5, source=None, pitch=0., offset_s=0., role=None, layers=None,
           inserts=None, modulation=None, bus_inserts=None, bpm=120., preview=False):
    """A new seed by default. A preview never enters the permanent library."""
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
    if bpm != 120:
        p["bpm"] = bpm
    for key, value in (("inserts", inserts), ("modulation", modulation), ("bus_inserts", bus_inserts)):
        if value is not None:
            p[key] = value
    with heavy_job("cinematic_sound"):
        y, sources = render(p)
        metrics = {"lufs": round(_dsp.lufs(y), 2), "peak_db": round(float(20 * np.log10(np.max(np.abs(y)))), 2)}
        if preview:
            save_args = {k: v for k, v in p.items() if k != "schema"}
            save_args["root_midi"] = root_midi
            return {"preview": True, "wav": _preview(y, sources), "save_args": save_args,
                    "sources": sources, **metrics}
        pitched = root if role != "fx" and (kind not in (*GRAINS, "sample") or root_midi is not None) else None
        tags = list(dict.fromkeys(["cinematic", "roccia-v7", kind, *(layer["kind"] for layer in p["layers"])]))
        result = publish(Path(folder()[0]), name, y, SR, p, role=kind if role == "fx" else role, category=role,
                         subcategory=kind, root_midi=pitched, tags=tags, description=f"{name} · {kind} · Roccia V7",
                         sources=sources or None)
    return {**result, "recipe": p, "sound": {"file": result["ref"], "root_midi": pitched, "role": role},
            **metrics}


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
