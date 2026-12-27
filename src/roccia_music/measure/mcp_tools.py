from __future__ import annotations

from ..core.toolkit import tool_result
from . import report


def register(server) -> None:
    @server.tool()
    def measure_mix(path: str, bpm: float, sections: dict[str, list[float]] | None = None,
                    intro: list[float] | None = None, end_bar: float | None = None, speed_factor: float = 1.0,
                    genre: str | None = None) -> dict:
        """Measure a mix: LUFS, true peak, band balance and bounce per section, volume per bar, intro growth,
        stereo correlation, lows in mono, tail after the end. sections = {"drop1": [12, 28], ...} in bars.
        phone includes mono loss and three generic speaker simulations (160/250/350 Hz high-pass).
        These compare energy and tonal balance, not perceived loudness or any specific phone.
        With `genre`, also checks the genre template targets. Returns numbers + plain-language flags."""
        def run():
            r = report.measure_mix(path, bpm, sections=sections, intro=intro, end_bar=end_bar, speed_factor=speed_factor)
            if genre:
                from ..method import genres
                try:
                    template, note = genres.resolve(genre)
                    r["target_flags"], r["targets_from"] = report.check_targets(r, template["targets"]), template["id"]
                except genres.UnknownGenre as e:
                    r["target_flags"], note = None, f"Measured without genre targets: {e}"
                if note:
                    r["target_note"] = note
            return r
        return tool_result(run)

    @server.tool()
    def measure_compare(mix_path: str, reference_path: str, bpm: float | None = None,
                        mix_section: list[float] | None = None, reference_section_s: list[float] | None = None) -> dict:
        """Compare a mix with a reference track (analysis only, the reference never goes into the music):
        loudness, band balance, bounce, stereo, with deltas and a summary of what to change."""
        return tool_result(report.compare, mix_path, reference_path, bpm=bpm, mix_section=mix_section,
                           reference_section_s=reference_section_s)
