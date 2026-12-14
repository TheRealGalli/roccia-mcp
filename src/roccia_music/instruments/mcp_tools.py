from __future__ import annotations

from ..core.toolkit import tool_result
from . import api


def register(server) -> None:
    @server.tool()
    def instruments_list(family: str | None = None) -> dict:
        """List the real sampled instruments (piano, strings, brass, Rhodes, guitar, choir, percussion...) with range,
        character notes, licence/credit and whether they are installed. family: keys|strings|brass|guitar|choir|perc|..."""
        return tool_result(lambda: {"instruments": api.list_instruments(family)})

    @server.tool()
    def instrument_render(instrument: str, notes: list[list[float]], out_path: str, bpm: float | None = None,
                          time_unit: str = "seconds", style: str = "auto", section_voices: int = 0,
                          pedal: list[list[float]] | None = None, curves: list[dict] | None = None,
                          loop_bars: float | None = None, tail_s: float = 1.0) -> dict:
        """Render notes with a real sampled instrument to a WAV part (+ .roccia.json manifest with notes and credits).
        notes: [[start, midi, duration, velocity 0..1], ...]; time_unit "seconds" or "beats" (needs bpm).
        style: produced chain (auto = instrument default, none = dry). section_voices > 1 makes a section (choir/strings).
        pedal: [[start, end], ...] sustain pedal (piano). curves: slides/bends [{"start", "points": [[dt, midi], ...],
        "duration", "velocity", "vibrato_cents", "vibrato_hz"}]. loop_bars: fold tails into a seamless loop of that length."""
        return tool_result(api.instrument_render, instrument, notes, out_path, bpm=bpm, time_unit=time_unit, style=style,
                           section_voices=section_voices, pedal=pedal, curves=curves, loop_bars=loop_bars, tail_s=tail_s)
