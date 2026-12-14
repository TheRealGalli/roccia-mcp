'''Genre templates. Source of truth: skill/roccia-music/references/genres/<id>.md (prose, for the AI) + <id>.json:

{
  "id": "hardtekk", "name": "Hardtekk", "aliases": ["hard tekk", "tekk"],
  "description": "one paragraph: what it is and what makes it work",
  "bpm": [125, 135], "typical_bpm": 130, "keys": ["G minor", "A minor"], "scale_notes": "optional free text",
  "form": [{"name": "intro", "bars": 16, "notes": "grows from almost nothing", "drop": false}, ...],
  "sounds": {"kick": "...", "bass": "...", "main_sound": "...", "fx": "..."},     # what to look for, by role
  "drums": {"kick": "x...x...x...x...", "clap": "....x.......x...", ...},        # starting patterns (str or list of str)
  "free_sounds": [{"role": "kick", "search": {"category": "drums", "role": "kick", "licence": "free"}}, ...],
  "mix": {"buses": {...arrangement bus defaults...}, "sidechain": [...], "master": {"lufs": -9, "ceiling_db": -1}},
  "targets": {"lufs": [-10, -8], "true_peak_db": -1, "drop_bands": [-7, -5, -7, -10, -11, -10, -13],
              "band_tolerance_db": 2.5, "bounce": [16, 25], "intro_growth_db": 6},
  "slowed": {"factor": 0.89, "notes": "..."},
  "avoid": ["supersaw that sounds cheap", ...]
}

Bands of drop_bands (dB relative to the total, measured on the "drop": true sections): 20-45, 45-70, 70-110, 110-200,
200-500, 500-2k, 2k+ Hz. Bounce: median per beat of (peak - valley) of the 30-110 Hz envelope, 10 ms windows.
The numbers come from tracks made with this method and judged good by ear.
'''
from __future__ import annotations

import json
import re
from difflib import get_close_matches
from pathlib import Path

from ..core.errors import RocciaError
from ..core.notes import parse_key
from ..core.paths import skill_dir

GENRES_DIR = Path("references") / "genres"
PATTERN_RE = re.compile(r"^[xog.]{16}$")
REQUIRED = ("id", "name", "aliases", "description", "bpm", "typical_bpm", "keys", "form", "sounds", "drums",
            "free_sounds", "mix", "targets", "slowed", "avoid")
TARGET_KEYS = ("lufs", "true_peak_db", "drop_bands", "band_tolerance_db", "bounce", "intro_growth_db")
N_BANDS = 7


class UnknownGenre(RocciaError):
    """No template for this genre: use the research method (guide topic 'research') and the nearest template."""


def genres_dir() -> Path:
    return skill_dir() / GENRES_DIR


def _num(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def _range(x, lo=None, hi=None) -> bool:
    return (isinstance(x, list) and len(x) == 2 and all(_num(v) for v in x) and x[0] <= x[1]
            and (lo is None or x[0] >= lo) and (hi is None or x[1] <= hi))


def _check_targets(t, errs: list[str]) -> None:
    if not isinstance(t, dict):
        errs.append("targets must be an object")
        return
    for k in TARGET_KEYS:
        if k not in t:
            errs.append(f"targets.{k} missing")
    if "lufs" in t and not _range(t["lufs"], -30, -3):
        errs.append("targets.lufs must be [low, high] LUFS")
    if "true_peak_db" in t and not (_num(t["true_peak_db"]) and t["true_peak_db"] <= 0):
        errs.append("targets.true_peak_db must be a number <= 0")
    db = t.get("drop_bands")
    if "drop_bands" in t and not (isinstance(db, list) and len(db) == N_BANDS and all(_num(v) and v < 0 for v in db)):
        errs.append(f"targets.drop_bands must be {N_BANDS} negative numbers")
    if "band_tolerance_db" in t and not (_num(t["band_tolerance_db"]) and 0 < t["band_tolerance_db"] <= 6):
        errs.append("targets.band_tolerance_db must be in (0, 6]")
    if "bounce" in t and not _range(t["bounce"], 0, 60):
        errs.append("targets.bounce must be [low, high] dB")
    if "intro_growth_db" in t and not (_num(t["intro_growth_db"]) and t["intro_growth_db"] >= 0):
        errs.append("targets.intro_growth_db must be a number >= 0")


def validate(g: dict, file_id: str | None = None) -> list[str]:
    """Check a genre template against the schema above. Returns a list of problems (empty = valid)."""
    if not isinstance(g, dict):
        return ["template is not a JSON object"]
    errs = [f"missing key {k!r}" for k in REQUIRED if k not in g]
    if errs:
        return errs
    if not isinstance(g["id"], str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]*", g["id"]):
        errs.append("id must be a lowercase slug")
    if file_id is not None and g["id"] != file_id:
        errs.append(f"id {g['id']!r} does not match file name {file_id!r}")
    if not isinstance(g["aliases"], list) or not all(isinstance(a, str) for a in g["aliases"]):
        errs.append("aliases must be a list of strings")
    if not _range(g["bpm"], 40, 220):
        errs.append("bpm must be [low, high] between 40 and 220")
    elif not (_num(g["typical_bpm"]) and g["bpm"][0] <= g["typical_bpm"] <= g["bpm"][1]):
        errs.append("typical_bpm must lie inside bpm")
    if not isinstance(g["keys"], list) or not g["keys"]:
        errs.append("keys must be a non-empty list")
    else:
        for k in g["keys"]:
            try:
                parse_key(k)
            except (ValueError, KeyError, TypeError, AttributeError):
                errs.append(f"key {k!r} is not parseable by core.notes.parse_key")
    form = g["form"]
    if not isinstance(form, list) or not form:
        errs.append("form must be a non-empty list")
    else:
        for i, s in enumerate(form):
            if not (isinstance(s, dict) and isinstance(s.get("name"), str) and isinstance(s.get("bars"), int)
                    and not isinstance(s.get("bars"), bool) and s["bars"] > 0 and isinstance(s.get("notes", ""), str)):
                errs.append(f"form[{i}] needs name (str), bars (int > 0), notes (str)")
        if not any(isinstance(s, dict) and s.get("drop") for s in form):
            errs.append('form needs at least one section with "drop": true (where the targets are measured)')
    if not isinstance(g["sounds"], dict) or "main_sound" not in g["sounds"]:
        errs.append("sounds must be an object with at least main_sound")
    if not isinstance(g["drums"], dict):
        errs.append("drums must be an object role -> pattern16")
    else:
        for role, p in g["drums"].items():
            for q in (p if isinstance(p, list) else [p]):
                if not (isinstance(q, str) and PATTERN_RE.match(q)):
                    errs.append(f"drums.{role}: {q!r} is not a 16-step pattern of x o g .")
    if not isinstance(g["free_sounds"], list):
        errs.append("free_sounds must be a list")
    else:
        for i, f in enumerate(g["free_sounds"]):
            if not (isinstance(f, dict) and isinstance(f.get("role"), str) and isinstance(f.get("search"), dict)):
                errs.append(f"free_sounds[{i}] needs role (str) and search (sounds_search arguments)")
            elif f["search"].get("licence", "free") != "free":
                errs.append(f"free_sounds[{i}] must search with licence 'free'")
    mix = g["mix"]
    if not isinstance(mix, dict) or not isinstance(mix.get("buses", {}), dict):
        errs.append("mix must be an object with buses")
    elif "master" in mix and not (isinstance(mix["master"], dict) and _num(mix["master"].get("lufs"))):
        errs.append("mix.master.lufs must be a number")
    _check_targets(g["targets"], errs)
    s = g["slowed"]
    if not (isinstance(s, dict) and _num(s.get("factor")) and 0.5 <= s["factor"] < 1):
        errs.append("slowed.factor must be in [0.5, 1)")
    if not isinstance(g["avoid"], list) or not all(isinstance(a, str) for a in g["avoid"]):
        errs.append("avoid must be a list of strings")
    return errs


def _load_all() -> dict[str, dict]:
    out: dict[str, dict] = {}
    d = genres_dir()
    if d.exists():
        for p in sorted(d.glob("*.json")):
            out[p.stem] = json.loads(p.read_text(encoding="utf-8"))
    return out


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def list_genres() -> list[dict]:
    """[{id, name, bpm, typical_bpm, aliases}]"""
    return [{"id": g["id"], "name": g["name"], "bpm": g["bpm"], "typical_bpm": g.get("typical_bpm"),
             "aliases": g.get("aliases", [])} for g in _load_all().values()]


def get(genre: str) -> dict:
    """Genre JSON by id or alias (case-insensitive). Unknown genre -> nearest by alias + a hint to use the research method.
    Precedence: a template id beats a template name, which beats another template's alias ("boom-bap" is the boom-bap
    template even if some other template lists "boom bap" as an alias)."""
    allg = _load_all()
    q = _norm(genre)
    names: dict[str, str] = {}
    for gid, g in allg.items():                      # weakest first: later passes overwrite
        for n in g.get("aliases", []):
            if _norm(n):
                names[_norm(n)] = gid
    for gid, g in allg.items():
        if _norm(g.get("name", "")):
            names[_norm(g["name"])] = gid
    for gid in allg:
        if _norm(gid):
            names[_norm(gid)] = gid
    if q in names:
        return json.loads(json.dumps(allg[names[q]]))
    # containment ("hardtekk slowed" -> hardtekk, "west coast g funk" -> g-funk)
    hits = {gid for n, gid in names.items() if q and (f" {n} " in f" {q} " or (len(q) >= 4 and q in n))}
    if len(hits) == 1:
        return json.loads(json.dumps(allg[hits.pop()]))
    near = get_close_matches(q, list(names), n=3, cutoff=0.5)
    sugg = sorted({names[n] for n in near} | hits)
    raise UnknownGenre(
        f"no genre template for {genre!r}" + (f"; nearest: {', '.join(sugg)}" if sugg else ""),
        hint="Start from the closest template and run the research method (guide topic 'research'): analyse 1-3 "
             "references with reference_analyze, then write your own form, sounds and targets. Available: "
             + ", ".join(sorted(allg)))


def markdown(genre: str) -> str:
    """The prose template (<id>.md) for a genre id or alias."""
    g = get(genre)
    return (genres_dir() / f"{g['id']}.md").read_text(encoding="utf-8")


def validate_all() -> dict[str, list[str]]:
    """{id: problems} for every shipped template (used by tests)."""
    return {gid: validate(g, gid) for gid, g in _load_all().items()}
