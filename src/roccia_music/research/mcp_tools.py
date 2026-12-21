from __future__ import annotations

from ..core.toolkit import tool_result
from . import analyze


def register(server) -> None:
    @server.tool()
    def reference_analyze(path: str, separate: bool = False, out_dir: str | None = None, melody: bool = False,
                          bpm: float | None = None, key: str | None = None, grid: int = 16) -> dict:
        """Study a local reference (analysis only): tempo, key, form, loudness, band balance, drums.
        separate=True also splits it into stems with Demucs (heavy, several minutes).
        For the user's own unaccompanied singing, use melody=True instead. Returns notes as
        [start beat, MIDI pitch, length in beats, velocity 0..1]. Pass the project bpm (else estimated or 120),
        key like 'A minor' to snap to scale (else chromatic), grid 4/8/16/32/64 or 0 for free timing.
        With out_dir, writes a new MIDI there for instrument_render or synth_render. No source audio is copied."""
        if melody:
            from .melody import transcribe
            if separate:
                return {"ok": False, "error": "Use melody on a single voice. Run separation as a separate call."}
            return tool_result(transcribe, path, bpm=bpm, key=key, grid=grid, out_dir=out_dir)
        return tool_result(analyze.reference_report, path, separate=separate, out_dir=out_dir)
