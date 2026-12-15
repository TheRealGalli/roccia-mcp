from __future__ import annotations

from ..core.toolkit import tool_result
from . import analyze


def register(server) -> None:
    @server.tool()
    def reference_analyze(path: str, separate: bool = False, out_dir: str | None = None) -> dict:
        """Study a reference track the user provided (local file, analysis only): tempo, key, form with bars,
        loudness and band balance per section, drum patterns; separate=True also splits it into stems with Demucs
        (heavy: several minutes, one at a time) to study bass, drums and melody separately."""
        return tool_result(analyze.reference_report, path, separate=separate, out_dir=out_dir)
