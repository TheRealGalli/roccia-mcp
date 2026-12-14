from __future__ import annotations

from ..core.toolkit import tool_result
from . import api


def register(server) -> None:
    @server.tool()
    def synth_recipes(role: str | None = None, genre: str | None = None) -> dict:
        """List synth recipes (Surge XT / Dexed / Odin2 layered patches with fx): id, role, genres, description,
        available (all synths and their factory content installed), missing, optional_fx_missing (skipped with a warning)."""
        return tool_result(lambda: {"recipes": api.list_recipes(role, genre)})

    @server.tool()
    def synth_render(recipe: str, notes: list[list[float]], out_path: str, bpm: float | None = None,
                     time_unit: str = "seconds", tail_s: float = 2.0, normalize: bool = True,
                     loop_bars: float | None = None) -> dict:
        """Render notes with a synth recipe to a WAV part (+ .roccia.json manifest with notes, plugins, sources).
        notes: [[start, midi, duration, velocity 0..1]] in seconds, or in beats with time_unit="beats" and bpm.
        Output about -16 LUFS, peak <= -1 dBFS (normalize=true). loop_bars + bpm: exact-length seamless loop with tails
        wrapped to the start. bpm also resolves note-value delay times ("1/8d") in recipe fx.
        Needs the free synths installed (synth_recipes shows 'available'; plugins_install if missing)."""
        return tool_result(api.synth_render, recipe, notes, out_path, bpm=bpm, time_unit=time_unit, tail_s=tail_s,
                           normalize=normalize, loop_bars=loop_bars)

    @server.tool()
    def synth_recipe_save(recipe: dict, overwrite: bool = False) -> dict:
        """Save a new synth recipe (JSON, see resource roccia://docs/synth-recipes) to the user's recipe folder."""
        return tool_result(lambda: {"path": api.save_recipe(recipe, overwrite)})
