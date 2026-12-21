"""Plan a coordinated vocal/backing edit, then save an approved plan as a fresh Studio proposal."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from ..core.errors import RocciaError
from ..method import genres
from ..studio import folder
from . import arrangement as A
from .vocal_finish import VOICE, vocal_finish
from .voice_plugins import catalog

# Voice family, backing envelope, HP Hz, compressor ratio/attack/release, reverb room/wet, delay beats/mix.
FAMILIES = {
    "clear": ("pop", 75, 2.4, 16, 105, .42, .075, .5, .04),
    "rhythmic": ("reggaeton", 80, 2.8, 12, 85, .36, .055, .75, .065),
    "close": ("rap", 72, 3.2, 10, 78, .23, .035, .5, 0),
    "dark": ("rap", 74, 3.4, 9, 80, .36, .05, .75, .04),
    "intimate": ("intimate", 65, 1.8, 24, 155, .58, .085, .75, 0),
    "chopped": ("rap", 90, 3, 8, 65, .25, .035, .5, .055),
    "club": ("pop", 95, 3.3, 10, 70, .4, .06, .75, .075),
    "breaks": ("rap", 85, 3, 12, 65, .3, .04, 1, .05),
    "rock": ("pop", 75, 3.5, 17, 100, .32, .055, .5, .025),
    "wide": ("intimate", 70, 2, 22, 145, .68, .105, .75, .045),
}
STYLES = {
    family: ids.split() for family, ids in {
        "rhythmic": "reggaeton-dembow afrobeats amapiano",
        "close": "boom-bap g-funk lofi-hip-hop",
        "dark": "horror-drill epic-japanese-trap orchestral-hip-hop",
        "intimate": "neo-soul city-pop cinematic-ballad",
        "chopped": "baile-funk drift-phonk uk-garage",
        "club": "acid-house hardstyle hardtekk",
        "breaks": "jungle-dnb neurofunk",
        "rock": "industrial-rock rock-pop-punk",
        "wide": "synthwave-gta film-game-cue",
    }.items()
}
BY_GENRE = {gid: family for family, ids in STYLES.items() for gid in ids}
ALIASES = {"pop": "clear", "rap": "close", "intimate": "intimate"}


def _profile(requested, genre):
    auto = requested.strip().lower() == "auto"
    value = str((genre or "pop") if auto else requested).strip().lower()
    if value in ALIASES:
        return ALIASES[value], None, None
    try:
        g = genres.get(value)
    except genres.UnknownGenre:
        if not auto:
            raise
        return "clear", None, f"No template for {value!r}. Previewing a neutral pop chain."
    return BY_GENRE.get(g["id"], "clear"), g, None


def _preset(family):
    _, hp, ratio, attack, release, room, wet, beats, echo = FAMILIES[family]
    steps = [
        {"effect": "highpass", "params": {"hz": hp}},
        {"effect": "vocal_level", "params": {"target_db": -21, "max_gain_db": 4}},
        {"effect": "compressor", "params": {"threshold_db": -17, "ratio": ratio, "attack_ms": attack, "release_ms": release}},
        {"effect": "deess", "params": {"max_db": 4}},
    ]
    if echo:
        steps.append({"effect": "delay", "params": {"beats": beats, "feedback": .22, "mix": echo}})
    steps.append({"effect": "reverb", "params": {"room": room, "wet": wet}})
    return steps


def _revision(path, root, raw, tracks, plan):
    # Include source file identity and the version frontier. Another session may be recording.
    stamps = []
    for track in tracks.values():
        if "stem" not in track or track.get("mute"):
            continue
        p = (root / track["stem"]).resolve()
        if p.is_relative_to(root) and p.is_file():
            st = p.stat()
            stamps.append((track["stem"], st.st_size, st.st_mtime_ns, st.st_ino))
    state = [path.name, folder.next_version_name(root), stamps, plan]
    return hashlib.sha256(raw + json.dumps(state, sort_keys=True, allow_nan=False).encode()).hexdigest()[:24]


def _takes(arr, tracks, selected, numbers, changes):
    """Match Studio's voiceTakes/setVoiceTake semantics including manual timing and per-lane EQ."""
    meta = arr.get("meta") or {}
    inventory = {}
    if not isinstance(numbers, dict) or set(numbers) - set(selected):
        raise RocciaError("take_numbers must map selected vocal track IDs to one-based take numbers")
    for tid in selected:
        t = tracks.get(tid)
        if not t or t["bus"].lower() not in VOICE or "stem" not in t or t.get("mute"):
            raise RocciaError(f"Select an active vocal recording, got {tid!r}")
        current = {"stem": t["stem"], "parts": t.get("parts", [])}
        takes = (meta.get("voice_takes") or {}).get(tid)
        if not isinstance(takes, list) or not any(a.get("stem") == t["stem"] for a in takes):
            takes = [current]
        active = next(i for i, a in enumerate(takes, 1) if a["stem"] == t["stem"])
        number = numbers.get(tid, active)
        if type(number) is not int or not 1 <= number <= len(takes):
            raise RocciaError(f"{tid} has takes 1..{len(takes)}")
        inventory[tid] = {"active": active, "selected": number, "files": [a["stem"] for a in takes]}
        if number == active:
            continue
        take = takes[number - 1]
        if not take.get("parts") or any(not 0 <= p["from"] < p["to"] <= arr["bars"] for p in take["parts"]):
            raise RocciaError(f"{tid}: take {number} does not fit the arrangement")
        takes[active - 1] = current
        shape = (meta.get("roccia_vertices") or {}).get(tid)
        if shape and shape.get("ref") == t["stem"]:
            shape["ref"] = take["stem"]
        t.update(stem=take["stem"], parts=take["parts"])
        changes[tid] = {"take_number": number, "stem": take["stem"], "parts": take["parts"]}
    return inventory


def vocal_produce(arrangement_path, style="auto", voice_ids=None, backing_ids=None, chains=None,
                  duck=True, master="project", save=False, preview_id=None, take_numbers=None, master_inserts=None):
    path = Path(arrangement_path).expanduser().resolve()
    root = path.parent.parent
    project = root / "project.json"
    if path.parent.name != "arrangements" or path.suffix != ".json" or not project.is_file() or project.is_symlink():
        raise RocciaError("Choose a saved Studio arrangement in <project>/arrangements/vN.json")
    raw = path.read_bytes()
    arr = json.loads(raw)
    tracks = {t["id"]: t for t in arr["tracks"]}
    genre = arr.get("genre") or json.loads(project.read_text(encoding="utf-8")).get("genre")
    family, template, warning = _profile(style, genre)
    if chains is None:
        chains = {}
    if not isinstance(chains, dict):
        raise RocciaError("chains must map track IDs to ordered insert lists")
    for tid, steps in chains.items():
        if tid not in tracks or tracks[tid].get("mute"):
            raise RocciaError(f"Unknown or muted track {tid!r}")
        if not isinstance(steps, list):
            raise RocciaError(f"chains.{tid} must be a list")
    if master not in ("project", "genre", "streaming"):
        raise RocciaError("master must be project, genre or streaming")
    if master == "genre" and not template:
        raise RocciaError("Choose a genre template for master='genre'")
    changes = {}
    warnings = [warning] if warning else []
    selected = voice_ids if voice_ids is not None else [
        k for k, t in tracks.items() if t["bus"].lower() in VOICE and "stem" in t and not t.get("mute")]
    inventory = _takes(arr, tracks, selected, take_numbers if take_numbers is not None else {}, changes)
    for tid, t in tracks.items():
        if tid not in selected and tid not in chains:
            continue
        old = t.get("inserts", [])
        if tid not in chains and old:
            warnings.append(f"{tid} already has inserts. Kept them without stacking another preset.")
            continue
        steps = chains[tid] if tid in chains else _preset(family)
        if not steps:
            continue
        if old and old[-len(steps):] == steps:
            warnings.append(f"{tid} already ends with this chain.")
            continue
        t["inserts"] = old + steps
        changes.setdefault(tid, {})["append_inserts"] = steps
    if master == "streaming":
        arr["master"] = {**(arr.get("master") or {}), "lufs": -14, "ceiling_db": -1.2}
    elif master == "genre":
        target = template["mix"]["master"]
        arr["master"] = {**(arr.get("master") or {}), "lufs": target["lufs"], "ceiling_db": target.get("ceiling_db", -1)}
    if master_inserts is not None:
        if not isinstance(master_inserts, list):
            raise RocciaError("master_inserts must be a list")
        if master_inserts:
            config = arr.get("master") or {}
            old = config.get("inserts", [])
            if old[-len(master_inserts):] != master_inserts:
                arr["master"] = {**config, "inserts": old + master_inserts}
            else:
                warnings.append("Master already ends with this chain.")
    # Validate custom steps before interpreting their edit windows in the phrase detector.
    validation = A.validate(A.load(arr, str(root)), str(root))
    if validation["errors"]:
        raise RocciaError("; ".join(validation["errors"][:8]))
    analysis = vocal_finish(str(path), FAMILIES[family][0], voice_ids=voice_ids,
                            backing_ids=backing_ids if duck else [], _planned=arr)
    if not analysis["phrases"]:
        raise RocciaError("No sustained voice activity. Check the take, selected tracks and cuts.")
    for row in analysis["proposals"]:
        tid = row["track"]
        curve = row["append_automation"]
        tracks[tid].setdefault("automation", []).append(curve)
        changes.setdefault(tid, {})["append_automation"] = curve
    if isinstance(arr.get("meta"), dict):
        arr["meta"].pop("studio", None)
    if analysis["proposals"]:
        validation = A.validate(A.load(arr, str(root)), str(root))
        if validation["errors"]:
            raise RocciaError("; ".join(validation["errors"][:8]))
    plan = {"tracks": changes, "master": arr.get("master", {}), "family": family,
            "genre": template["id"] if template else None}
    token = _revision(path, root, raw, tracks, plan)
    result = {"source": str(path), "preview_id": token, "saved": False, "plan": plan, "takes": inventory,
              "available_plugins": [n for n, row in catalog()["processors"].items() if row["available"]],
              "voices": analysis["voices"], "phrases": analysis["phrases"], "backing": analysis["backing"],
              "warnings": warnings + analysis["warnings"] + validation["warnings"],
              "next": "After review repeat the same arguments with save=true and this preview_id. Audition the render."}
    if not changes and arr.get("master") == json.loads(raw).get("master"):
        result["next"] = "No new changes. Choose a different chain or compare the current render."
        if save:
            raise RocciaError(result["next"])
    if save:
        if not preview_id or preview_id != token or raw != path.read_bytes():
            raise RocciaError("Missing or stale preview_id. Preview again and check the version and takes.")
        version, dest = folder.write_new_version(root, arr)
        result.update(saved=True, version=version, arrangement_path=str(dest),
                      render_args={"arrangement_path": str(dest), "project_dir": str(root),
                                   "out_dir": str(root / "renders" / version), "stems": True},
                      next="Call render with render_args. Compare the new mix and stems with the original at matched levels.")
    return result
