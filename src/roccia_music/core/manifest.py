"""Part manifests: every audio file Roccia Music renders gets a sidecar `<name>.roccia.json` next to it.

They make three things possible: licence audit/credits (which source sounds ended up in this file), MIDI export
(which notes were played), and re-rendering (which generator + params made it).

    {
      "schema": "roccia.part/1",
      "generator": "instrument_render" | "synth_render" | "fx_apply" | "sound_design" | "drum_make" | "render" | "user",
      "params": {...},                     # the tool arguments (JSON) that produced the file
      "bpm": 108, "key": "G minor",        # optional
      "notes": [[t_s, midi, dur_s, vel], ...],   # optional, for MIDI export
      "sources": [                         # every sound that contributed, recursively flattened
        {"id": "pack:roccia-core/piano/salamander/C4v8", "licence": "CC-BY-3.0",
         "credit": "Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0", "redistributable": true},
        {"file": "/abs/user/sample.wav", "licence": "user-declared:CC0-1.0", "credit": "", "redistributable": true}
      ],
      "plugins": ["Surge XT"]              # plugins used (no licence issue for the output, recorded for reproducibility)
    }
"""
from __future__ import annotations

import json
import os
from typing import Any

SUFFIX = ".roccia.json"


def manifest_path(audio_path: str) -> str:
    base, _ = os.path.splitext(audio_path)
    return base + SUFFIX


def write_manifest(audio_path: str, generator: str, params: dict | None = None, sources: list[dict] | None = None,
                   notes: list | None = None, **extra: Any) -> str:
    m = {"schema": "roccia.part/1", "generator": generator, "params": params or {}, "sources": sources or [], **extra}
    if notes is not None:
        m["notes"] = [list(n) for n in notes]
    p = manifest_path(audio_path)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=1, ensure_ascii=False)
    return p


def read_manifest(audio_path: str) -> dict | None:
    p = manifest_path(audio_path)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)
