from __future__ import annotations

from ..core.toolkit import tool_result
from . import analyze


def register(server) -> None:
    @server.tool()
    def reference_analyze(path: str, separate: bool = False, out_dir: str | None = None) -> dict:
        """Study a reference track the user provided (local file, analysis only): tempo, key, form with bars,
        loudness and band balance per section, drum patterns; separate=True also splits it into stems with Demucs
        (optional extra, heavy) to study bass/drums/melody separately."""
        return tool_result(analyze.reference_report, path, separate=separate, out_dir=out_dir)
