"""Licence vocabulary and policy (one place, used by the pack builder, the index, search, user folders and the audit).

Licence ids are SPDX-like:  CC0-1.0 | PD | PDM-1.0 (Public Domain Mark) | Unlicense | CC-BY-3.0 | CC-BY-4.0
| CC-BY-SA-3.0 | CC-BY-SA-4.0 | CC-BY-NC | CC-BY-ND | CC-Sampling-Plus-1.0 | GPL / GPL-3.0 | KOGL-Type1 (pending)
| personal-only | royalty-free-no-redistribution | unknown | user-declared:<anything the user said>.

Pack rule (rule 1 of the project): only FREE + ATTRIBUTION + SHARE_ALIKE licences go into a redistributed pack.
CC BY-SA sources stay in their own source folder with their licence text (folder-separation rule). PENDING licences
(KOGL Type 1) are refused until someone reads the licence page and moves them into one of the allowed sets.
NC, ND, GPL samples, unknown, personal-only and "royalty-free, no redistribution" are always refused.

music_use says what a musician may do with a sound in a released track:
  free           CC0 / public domain / Unlicense / our own sounds
  attribution    CC BY: allowed, the credit line must be published with the music
  share-alike    CC BY-SA: allowed, credit + note (keep the samples as separate files when redistributing them)
  personal-only  drafts only, never in an export
  unknown        drafts only, never in an export (the licence audit blocks it)
"""
from __future__ import annotations

import re

FREE_LICENCES = {"CC0-1.0", "PD", "PDM-1.0", "Unlicense"}
ATTRIBUTION_LICENCES = {"CC-BY-3.0", "CC-BY-4.0"}
SHARE_ALIKE_LICENCES = {"CC-BY-SA-3.0", "CC-BY-SA-4.0"}
#: what may go into a redistributed sound pack (rule 1 of the project: nothing else, ever)
PACK_ALLOWED = FREE_LICENCES | ATTRIBUTION_LICENCES | SHARE_ALIKE_LICENCES
#: recognised but not yet confirmed: refused from packs (and "unknown" for music use) until verified
PENDING_LICENCES = {"KOGL-Type1"}
#: never in a pack, whatever else a statement says
REFUSED_LICENCES = {"CC-BY-NC", "CC-BY-ND", "CC-Sampling-Plus-1.0", "GPL", "GPL-3.0", "personal-only",
                    "royalty-free-no-redistribution", "unknown"}
MUSIC_USES = ("free", "attribution", "share-alike", "personal-only", "unknown")
VERDICTS = ("ok", "credit", "share-alike", "blocked")

#: words in a licence statement that mean "not verified": the source is refused until someone checks it
DOUBT_MARKERS = ("not verif", "unverif", "pending", "unclear", "to re-read", "to verify", "exclude", "unknown", "?")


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
ORKS = "vocal-chops-local-orks--vox-ork-kit"
ORKS_URL = "https://shop.karoryfer.com/pages/free-272-merry-orks"
SITAR_URL = "https://github.com/sfzinstruments/Discord-SFZ-GM-Bank/blob/HEAD/Discord%20GM/Melodic/105-Sitar.sfz"
SITAR_CREDIT = "Sitar: Dr. Narayan Bhagawan Raikar (CC0), Discord SFZ GM Bank"


def correct_source(row: dict) -> dict:
    """Repair known labels on read. Never grant a licence or change a file."""
    if row.get("source") == ORKS:
        row["source_url"] = ORKS_URL
    elif row.get("source") == "discordgm-sitar-shanai" and (row.get("path") or "").casefold().startswith(
            ("discordgm-sitar-shanai/105-sitar", "discordgm-sitar-shanai/roccia-sitar.sfz")):
        row.update(source_url=SITAR_URL, credit=SITAR_CREDIT)
    return row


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


def normalize_licence(text: str | None) -> str:
    """Free text ("CC0 1.0 Universal", "Creative Commons Attribution 4.0", "public domain (NASA)") -> licence id."""
    if not text:
        return "unknown"
    t = str(text).strip()
    # Local synth renders carry their own provenance. This identifier is
    # deliberately outside PACK_ALLOWED and never matches licence="free".
    if t == "plugin-render" or t.startswith("user-declared:"):
        return t
    s = t.lower().replace("_", "-")
    s1 = re.sub(r"[\s\-]+", "-", s)
    if t in PENDING_LICENCES or "kogl" in s1 or "korea-open-government" in s1:
        return "KOGL-Type1" if re.search(r"type-?(1(?!\d)|i(?![iv]))", s1) else "unknown"
    if "sampling-plus" in s1 or "sampling+" in s1:
        return "CC-Sampling-Plus-1.0"
    if "-nc" in s1 or "noncommercial" in s1 or "non-commercial" in s1:
        return "CC-BY-NC"
    if re.search(r"(^|[-/])nd($|[-/.\d])", s1) or "noderiv" in s1 or "no-deriv" in s1:
        return "CC-BY-ND"
    m = re.search(r"creativecommons\.org/licenses/([a-z+\-]+)/(\d\.\d)", s1)
    if m:
        code, ver = m.group(1), m.group(2)
        if code == "by":
            return f"CC-BY-{ver}"
        if code == "by-sa":
            return f"CC-BY-SA-{ver}"
        return "unknown"
    if "publicdomain/mark" in s1 or "public-domain-mark" in s1 or s1 in ("pdm", "pdm-1.0", "pdm1.0"):
        return "PDM-1.0"
    if "personal" in s1:
        return "personal-only"
    if "cc0" in s1 or "cc-zero" in s1 or "publicdomain/zero" in s1 or s1 in ("creative-commons-0", "cc-0"):
        return "CC0-1.0"
    if "unlicense" in s1:
        return "Unlicense"
    if "gpl" in s1:
        return "GPL-3.0" if "3" in s1 else "GPL"
    sa = "-sa" in s1 or "sharealike" in s1 or "share-alike" in s1
    by = "cc-by" in s1 or "attribution" in s1 or "creative-commons-by" in s1
    if by or sa:
        ver = "4.0" if "4" in s1 else ("3.0" if "3" in s1 else ("2.0" if "2" in s1 else "4.0"))
        return f"CC-BY-SA-{ver}" if sa else f"CC-BY-{ver}"
    if s1 in ("pd", "public-domain") or "public-domain" in s1 or "us-government" in s1:
        return "PD"
    if "royalty" in s1:
        return "royalty-free-no-redistribution"
    return "unknown"


def has_doubt(text: str | None) -> bool:
    """True when a licence statement itself says it is not verified (such sources are refused from packs)."""
    s = (text or "").lower()
    return any(m in s for m in DOUBT_MARKERS)


def music_use_for(licence: str) -> str:
    if licence in {"plugin-render", "user-declared:own-recording", "user-declared:ours"}:
        return "free"
    lic = licence[len("user-declared:"):] if licence.startswith("user-declared:") else licence
    lic = normalize_licence(lic) if lic not in PACK_ALLOWED else lic
    if lic in FREE_LICENCES or lic in ("own-recording", "ours"):
        return "free"
    if lic in ATTRIBUTION_LICENCES:
        return "attribution"
    if lic in SHARE_ALIKE_LICENCES:
        return "share-alike"
    if lic in ("personal-only", "CC-BY-NC"):
        return "personal-only"
    return "unknown"


def is_free(licence: str, music_use: str | None = None) -> bool:
    """CC0 / PD / Unlicense (also when user-declared). Used by search(licence="free")."""
    lic = licence[len("user-declared:"):] if licence.startswith("user-declared:") else licence
    if lic in FREE_LICENCES or lic.lower() in ("own-recording", "ours", "cc0", "pd", "public domain"):
        return True
    return normalize_licence(lic) in FREE_LICENCES and (music_use in (None, "free"))


def verdict(music_use: str | None) -> str:
    return {"free": "ok", "attribution": "credit", "share-alike": "share-alike"}.get(music_use or "unknown", "blocked")


def normalize_music_use(value: str | None) -> str:
    v = (value or "unknown").strip().lower().replace("_", "-").replace(" ", "-")
    aliases = {"cc0": "free", "pd": "free", "public-domain": "free", "credit": "attribution", "cc-by": "attribution",
               "sa": "share-alike", "personal": "personal-only", "private": "personal-only", "non-commercial": "personal-only"}
    v = aliases.get(v, v)
    if v not in MUSIC_USES:
        raise ValueError(f"music_use must be one of {', '.join(MUSIC_USES)} (got {value!r})")
    return v


def pack_licence_problems(licence: str | None, credit: str | None = None, source_url: str | None = None,
                          licence_url: str | None = None, require_licence_url: bool = False) -> list[str]:
    """Why a source (or one sound) may NOT go into a redistributed pack; [] = allowed.
    Checks: the licence statement is not in doubt, its id is in PACK_ALLOWED (NC / ND / GPL / unknown / personal-only /
    royalty-free-no-redistribution / pending ones are refused), a source url exists, an attribution or share-alike
    licence carries a credit line, and (optionally) a licence url."""
    problems = []
    raw = licence or ""
    if has_doubt(raw) and raw.strip() not in PACK_ALLOWED:
        problems.append(f"licence statement not verified: {raw!r}")
    lic = normalize_licence(raw) if raw not in PACK_ALLOWED else raw
    if lic.startswith("user-declared:"):
        problems.append("user-declared licences never go into a pack")
    elif lic in PENDING_LICENCES:
        problems.append(f"licence {lic} is pending: read the licence page and confirm it before packing")
    elif lic not in PACK_ALLOWED:
        problems.append(f"licence {lic} is not allowed in a pack (allowed: {', '.join(sorted(PACK_ALLOWED))})")
    if not (source_url or "").strip():
        problems.append("no source url")
    if require_licence_url and not (licence_url or "").strip():
        problems.append("no licence url")
    if lic in ATTRIBUTION_LICENCES | SHARE_ALIKE_LICENCES and not (credit or "").strip():
        problems.append(f"{lic} needs a credit line")
    return problems


def index_row_problems(row: dict) -> list[str]:
    """Pack index rule: every row has a pack-allowed licence and a source url, plus a credit line when the licence
    asks for attribution (CC BY / CC BY-SA). [] = the row is fine."""
    out = pack_licence_problems(row.get("licence"), row.get("credit"), row.get("source_url"))
    if reason := licence_hold(row.get("id"), row.get("path"), row.get("source")):
        out.append(reason)
    mu = row.get("music_use")
    if mu and normalize_licence(row.get("licence")) in PACK_ALLOWED and mu != music_use_for(normalize_licence(row.get("licence"))):
        out.append(f"music_use {mu!r} does not match licence {row.get('licence')}")
    return [f"{row.get('id', '?')}: {p}" for p in out]
