"""Source holds shared by the library, instrument catalogue, pack builder and export audit."""
from __future__ import annotations

import re

# These legacy banks need evidence for the actual recordings or render recipes.
# A pending review says nothing about whether the original author grants rights.
_REVIEW = frozenset({
    "field-pd-basel", "field-pd-natalie", "field-awi", "field-pd-nasa-jpl-caltech",
    "field-pd-nasa-jpl-caltech-swri-univ-o", "field-pd-noaa-fisheries", "field-pd-noaa-pmel-acoustics-program",
    "field-pd-nps", "field-pd-nps-neal-herbert", "openair-york", "ir-plates-selfrender",
})
_LEGACY_ID = re.compile(
    r"^(?:starter:|pack:[^/]+/)(?:fx/foley/(?:nps-|peitschen$|water-vaporizing-on-hot-stones$)"
    r"|fx/texture/(?:awi|nasa|noaa|pmel)-|ir/[^/]+/(?:openair-york|ir-plates-selfrender)-)"
)


def licence_hold(*ids: str | None) -> str | None:
    """Overrides for legacy indexes and part manifests. The sibling 105-Sitar has a separate grant."""
    for raw in ids:
        if not raw:
            continue
        path = str(raw).replace("\\", "/").casefold()
        if _REVIEW.intersection(path.split("/")) or _LEGACY_ID.match(path):
            return "Source pending verification for this recording or impulse response. Replace it before export."
        if (path in {"instrument:shehnai", "instrument:roccia-shehnai", "instrument:112-shanai"}
                or "instruments/discordgm-sitar-shanai-roccia-shehnai" in path
                or "discordgm-sitar-shanai/112-shanai" in path
                or "discordgm-sitar-shanai/roccia-shehnai.sfz" in path
                or "instruments/shehnai/" in path or path.endswith("instruments/shehnai")):
            return "Discord GM 112-Shanai licence is unclear in the upstream SFZ. Replace this source."
    return None
