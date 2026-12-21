"""Studio actions shared with Claude Code."""
from __future__ import annotations

from ..core.toolkit import tool_result
from . import multiverse


def register(server):
    @server.tool()
    def studio_constellation(project_dir: str, base: str, mode: str = "search", query: str = "",
                             tracks: list[str] | None = None, seed: str = "", variation: int = 0,
                             overrides: dict[str, str] | None = None, ranges: list[list[float]] | None = None,
                             title: str = "", save: bool = False, limit: int = 12, trims_db: dict[str, float] | None = None) -> dict:
        """Studio library and editable versions. Use an absolute project folder and numbered base like v21.
        search returns compatible refs and rows. Narrow by query and/or tracks. Pass a returned ref as seed in
        single (one track) or ensemble (all playable rows or just tracks). Vary variation for another cast.
        overrides maps track IDs to exact refs, with or without a seed. Optional ranges [[14,22],[44,48]]
        select attacks in zero-based half-open bars. Omit for a full donor. Protect voice and unscored stems.
        trims_db adds up to ±12 dB per changed track after automatic balancing.
        Preview first. Repeat with title and save=true to append a numbered version. Requires Node.js 22.12+."""
        return tool_result(multiverse.constellation, project_dir, base, mode, query, tracks, seed, variation,
                           overrides, ranges, title, save, limit, trims_db)

    @server.tool()
    def studio_montage(project_dir: str, base: str, regions: list[dict], title: str = "",
                       save: bool = False, render: bool = False) -> dict:
        """Multiverse. Borrow only sounds from full studio_constellation versions saved from this exact base.
        regions e.g. [{"version":"v22","from":14,"to":22,"tracks":["kick"]},{"version":"v23","from":22,"to":32}].
        Omit tracks for all changed rows. Bars are 0-based, end exclusive, fractions allowed. No overlaps on a row.
        Gaps stay on base. Preview, then save=true with title. Only for explicit export also set render=true via
        job_start and poll job_status. Produces a new editable version and its own WAV, MP3 and report."""
        return tool_result(multiverse.montage, project_dir, base, regions, title, save, render)
