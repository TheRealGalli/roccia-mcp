"""MCP tools of package A (engine). Thin wrappers: argument docs here are what the AI sees."""
from __future__ import annotations

from ..core.toolkit import tool_result
from . import arrangement, project
from . import render as _render


def register(server) -> None:
    @server.tool()
    def project_new(name: str, parent_dir: str, bpm: float | None = None, key: str | None = None,
                    genre: str | None = None, language: str | None = None) -> dict:
        """Create a music project folder (arrangements/, parts/, compose/, renders/, references/, export/, NOTES.md).
        Call this first for every new piece. `language` = the user's language for notes (e.g. "it", "en")."""
        return tool_result(project.new_project, name, parent_dir, bpm=bpm, key=key, genre=genre, language=language)

    @server.tool()
    def arrangement_validate(arrangement_path: str, project_dir: str | None = None) -> dict:
        """Check an arrangement JSON (schema roccia.arrangement/1) without rendering: errors, warnings
        (spammed main sound, intro that does not grow, audio after the end), missing sounds. Read the
        resource roccia://docs/arrangement-format for the format."""
        return tool_result(lambda: arrangement.validate(arrangement.load(arrangement_path, project_dir), project_dir))

    @server.tool()
    def render(arrangement_path: str, out_dir: str, variant: str = "normal", project_dir: str | None = None,
               stems: bool = True) -> dict:
        """Render an arrangement to mix.wav/mix.mp3 + stems + report.json, mastered to the arrangement's LUFS target.
        variant: "normal" or "slowed" (separate render with longer tails, then slowed by slowed.factor).
        Heavy: waits for the machine-wide heavy-job lock. Returns paths, bus levels and measurements."""
        return tool_result(_render.render, arrangement_path, out_dir, variant=variant, project_dir=project_dir, stems=stems)

    @server.tool()
    def vocal_finish(arrangement_path: str, style: str = "auto", lyrics: str | None = None,
                     voice_ids: list[str] | None = None, backing_ids: list[str] | None = None,
                     bars: list[float] | None = None) -> dict:
        """Read only. Analyse recorded vocal phrases in a saved V5 project (arrangements/vN.json), in seconds
        and bars. Optional style auto/pop/rap/reggaeton/intimate, bars [start, end), voice_ids and backing_ids.
        The default targets at most three overlapping musical tracks. Pass backing_ids=[] for analysis only.
        Activity is estimated from audio energy or written backing rhythms. Lyrics are supplied data only,
        never transcribed or aligned. Audition suggestions with the user. Only after approval, append each
        append_automation object once to the target track's automation in a fresh copy of the exact source.
        Keep existing automation and recordings. Validate with arrangement_validate, save as a NEW version
        with loops.py versione, and use render for A/B listening. Never overwrite the original."""
        from .vocal_finish import vocal_finish as analyze
        return tool_result(analyze, arrangement_path, style, lyrics, voice_ids, backing_ids, bars)
