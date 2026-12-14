from __future__ import annotations

import numpy as np

from ..core.audio import SR
from ..core.errors import RocciaError
from ..fx import _io
from ..instruments.sampler import fold_loop
from ..lock import heavy_job
from . import recipes
from .recipes import list_recipes  # noqa: F401
from .recipes import save as save_recipe  # noqa: F401


def synth_render(recipe: str, notes: list, out_path: str, bpm: float | None = None, time_unit: str = "seconds",
                 tail_s: float = 2.0, normalize: bool = True, loop_bars: float | None = None) -> dict:
    """Returns {"path", "manifest", "duration_s", "lufs", "peak_db", "plugins": [...], "warnings": [...]}.
    loop_bars (needs bpm): exactly that many bars, tails wrapped to the start (seamless loop)."""
    ns = _io.to_notes(notes or [], time_unit, bpm)
    if loop_bars and not bpm:
        raise RocciaError("loop_bars needs bpm")
    r = recipes.get(recipe) if isinstance(recipe, str) else recipes.validate(recipe)
    with heavy_job(f"synth_render:{r['id']}"):
        x, info = recipes.render_info(r, ns, tail_s, normalize, bpm)
        if loop_bars:
            n = int(round(loop_bars * 4 * 60.0 / bpm * SR))
            x = fold_loop(x, 0, n)
            pk = float(np.max(np.abs(x)))
            if normalize and pk > 10 ** (-1 / 20):
                x = x * (10 ** (-1 / 20) / pk)
    sources = [_io.OURS | {"note": "rendered with free synths from a Roccia Music recipe; plugins' factory content "
                                   "is used in place, not redistributed"}]
    out = _io.write_part(x, out_path, "synth_render", {"recipe": r["id"], "bpm": bpm, "time_unit": time_unit,
                                                       "tail_s": tail_s, "normalize": normalize, "loop_bars": loop_bars},
                         sources, notes=ns, bpm=bpm, recipe=recipes.validate(r), plugins=info["plugins"])
    out.update({"plugins": info["plugins"], "warnings": info["warnings"]})
    return out
