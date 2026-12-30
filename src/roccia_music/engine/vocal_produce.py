"""Plan a coordinated vocal/backing edit, then save an approved plan as a fresh Studio proposal."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from ..core.errors import RocciaError
from ..method import genres
from ..studio import folder
from ..studio.voice_timing import lane_takes, timeline
from . import arrangement as A
from .vocal_finish import vocal_finish
from .vocal_layers import printed_layer, vocal_layers, vocal_stem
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
        "dark": "trap horror-drill epic-japanese-trap orchestral-hip-hop",
        "intimate": "neo-soul city-pop cinematic-ballad",
        "chopped": "baile-funk drift-phonk uk-garage",
        "club": "house techno acid-house hardstyle hardtekk",
        "breaks": "jungle-dnb neurofunk",
        "rock": "industrial-rock rock-pop-punk",
        "wide": "synthwave-gta film-game-cue",
        "clear": "pop",
    }.items()
}
BY_GENRE = {gid: family for family, ids in STYLES.items() for gid in ids}
ALIASES = {"rap": "close", "intimate": "intimate"}


def _profile(requested, genre):
    auto = requested.strip().lower() == "auto"
    if auto and not genre:
        return "clear", None, None
    value = str(genre if auto else requested).strip().lower()
    if value in ALIASES:
        return ALIASES[value], None, None
    try:
        g = genres.get(value)
    except genres.UnknownGenre:
        if not auto:
            raise
        return "clear", None, f"No template for {value!r}. Previewing a neutral pop chain."
    return BY_GENRE.get(g["id"], "clear"), g, None


# Broad presence and air bells in dB. Bright or noisy recordings get less lift.
TONE = {
    "clear": (1.1, 1.1), "rhythmic": (1.4, 1.3), "close": (1.5, .5), "dark": (1.1, .3),
    "intimate": (.6, .8), "chopped": (1.5, .7), "club": (1.2, 1.5), "breaks": (1.4, 1.),
    "rock": (1.6, .6), "wide": (.8, 1.2),
}


def _tuning(options, selected, tracks, arr):
    """Only target explicitly named, dry performances. Follow Studio edits back through prior takes."""
    from .protections import changes_pitch

    if options is None:
        return {}
    if not isinstance(options, dict) or not options:
        raise RocciaError("tuning must map selected vocal track IDs to mode, key and scale")
    meta = arr.get("meta") or {}
    edits = meta.get("voice_edits") or {}
    if not isinstance(edits, dict):
        raise RocciaError("Check take history before tuning")
    steps = {}
    for tid, spec in options.items():
        if tid not in selected or not isinstance(spec, dict) or set(spec) != {"mode", "key", "scale"}:
            raise RocciaError("Use tuning={track_id: {mode, key, scale}} on a selected solo vocal")
        mode = spec["mode"]
        if mode not in ("natural", "hard"):
            raise RocciaError("Tuning mode must be natural or hard")
        track = tracks[tid]
        if printed_layer(track) or any(changes_pitch(s) for s in track.get("inserts", [])):
            raise RocciaError(f"{tid} already has pitch processing or a printed layer. Select the dry vocal.")
        stem = track["stem"]
        form = (meta.get("roccia_forme") or {}).get(tid)
        if isinstance(form, dict) and form.get("ref") == stem:
            raise RocciaError(f"{tid} has a baked Forma edit. Select the original recording.")
        seen = set()
        while stem in edits:
            edit = edits[stem]
            if stem in seen or not isinstance(edit, dict) or not isinstance(edit.get("steps"), list):
                raise RocciaError(f"{tid} has unclear take history. Select the original recording.")
            seen.add(stem)
            if any(not isinstance(s, dict) or s.get("action") == "pitch_correct" for s in edit["steps"]):
                raise RocciaError(f"{tid} has a processed take. Select the original before retuning.")
            base = edit.get("base")
            if not isinstance(base, dict) or not isinstance(base.get("stem"), str):
                raise RocciaError(f"{tid} has unclear take history. Select the original recording.")
            stem = base["stem"]
        amount, speed, limit = (.45, 85, 45) if mode == "natural" else (1., 5, 100)
        steps[tid] = {"effect": "pitch_correct", "params": {
            "key": spec["key"], "scale": spec["scale"], "amount": amount, "retune_ms": speed, "max_cents": limit}}
    return steps


def _preset(family, voice, cleanup="auto", treatment="balanced", pitch=None):
    _, hp, ratio, attack, release, room, wet, beats, echo = FAMILIES[family]
    info = voice["analysis"]
    phone = cleanup == "phone"
    double = voice["role"] == "double"
    noisy, tails = info["noise_detected"], info["tail_detected"]
    presence, air = TONE[family]
    comp_threshold, deess = -17, 4
    if treatment == "light":
        comp_threshold, ratio, deess = -14, min(ratio, 2.), 2
        presence *= .65
        air *= .65
        wet = echo = 0
    elif treatment == "heavy":
        comp_threshold, ratio, deess = -20, max(ratio, 4.), 6
        room = min(.8, room + .12)
        wet, echo = min(.16, wet * 1.35), min(.12, echo * 1.45)
    if double:
        hp += 30
        presence *= .35
        air *= .5
        echo = 0
    steps = [{"effect": "highpass", "params": {"hz": max(80, hp) if phone else hp}}]
    if phone and noisy:
        from . import voice_plugins
        # Treat measured room noise in parallel. Keep most of the original
        # performance, especially when the floor is far below the voice.
        contrast = info["active_dbfs"] - info["noise_floor_dbfs"]
        if contrast < 38 and voice_plugins.locate("RNNoise"):
            amount = round(min(.48, .18 + (38 - contrast) * .014), 2)
            steps.append({"effect": "plugin", "params": {"name": "RNNoise"}, "mix": amount})
    if noisy or tails:
        threshold = info["noise_floor_dbfs"] + 6 if noisy else -90
        if tails:
            threshold = max(threshold, info["active_dbfs"] - 19)
        if phone and noisy:
            # Noise floor is RMS, while the gate follows peaks. Keep the
            # threshold clear of quiet syllables even on low-contrast takes.
            threshold = min(info["active_dbfs"] - 10, max(threshold, info["noise_floor_dbfs"] + 14))
        threshold = min(-30 if phone else -32, max(-80, threshold))
        # Parallel expansion limits maximum attenuation even during a breath.
        gate_release = 35 if phone and noisy else 85 if tails else 150
        steps.append({"effect": "gate", "mix": .6 if phone and noisy else .45 if noisy else .3,
                      "params": {"threshold_db": threshold, "ratio": 2.5 if phone and noisy else 1.8,
                                 "attack_ms": 2, "release_ms": gate_release}})
    if info["resonance_hz"]:
        cut = min(1.8, .12 * info["resonance_db"])
        steps.append({"effect": "eq", "params": {"hz": info["resonance_hz"], "db": -round(cut, 2), "q": 3.2}})
    if pitch:
        steps.append(pitch)
    leveler = {"target_db": -25 if double else -21, "max_gain_db": 2 if noisy else 4}
    if phone and noisy:
        leveler["floor_db"] = threshold
    steps.extend([
        {"effect": "vocal_level", "params": leveler},
        {"effect": "compressor", "params": {"threshold_db": comp_threshold, "ratio": ratio, "attack_ms": attack, "release_ms": release}},
    ])
    if not (phone and noisy) and info["presence_db"] is not None and info["presence_db"] < -6:
        steps.append({"effect": "eq", "params": {"hz": 3200, "db": round(presence, 2), "q": .85}})
    if not phone and not noisy and info["air_db"] is not None and info["air_db"] < -15:
        steps.append({"effect": "eq", "params": {"hz": 11000, "db": round(air, 2), "q": .7}})
    steps.append({"effect": "deess", "params": {"max_db": deess}})
    if echo and not tails and not phone:
        steps.append({"effect": "delay", "params": {"beats": beats, "feedback": .22, "mix": echo}})
    if wet and not tails and not phone:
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
        if not t or not vocal_stem(t) or t.get("mute"):
            raise RocciaError(f"Select an active vocal recording, got {tid!r}")
        active, takes = lane_takes(arr, t)
        number = numbers.get(tid, active)
        if type(number) is not int or not 1 <= number <= len(takes):
            raise RocciaError(f"{tid} has takes 1..{len(takes)}")
        inventory[tid] = {"active": active, "selected": number, "files": [a["stem"] for a in takes],
                          "timeline": timeline(arr, takes)}
        if number == active:
            continue
        take = takes[number - 1]
        if not take.get("parts") or any(not 0 <= p["from"] < p["to"] <= arr["bars"] for p in take["parts"]):
            raise RocciaError(f"{tid}: take {number} does not fit the arrangement")
        meta["voice_takes"][tid] = takes
        shape = (meta.get("roccia_vertices") or {}).get(tid)
        if shape and shape.get("ref") == t["stem"]:
            shape["ref"] = take["stem"]
        t.update(stem=take["stem"], parts=take["parts"])
        changes[tid] = {"take_number": number, "stem": take["stem"], "parts": take["parts"]}
    return inventory


def _edit_inserts(arr, edits, changes):
    """Address the original inserts by one-based position, including bypassed steps."""
    if not isinstance(edits, dict):
        raise RocciaError("insert_edits must map vocal track IDs to lists of changes")
    layers = vocal_layers(arr)
    tracks = {t["id"]: t for t in arr["tracks"]}
    for tid, actions in edits.items():
        if tid not in layers or layers[tid]["muted"] or not isinstance(actions, list) or not actions:
            raise RocciaError(f"Expected insert edits for an active vocal stem, got {tid!r}")
        original = layers[tid]["inserts"]
        replacements = {}
        for change in actions:
            if not isinstance(change, dict) or set(change) != {"number", "step"}:
                raise RocciaError("Each insert edit needs number and step (null removes the insert)")
            n, step = change["number"], change["step"]
            if type(n) is not int or not 1 <= n <= len(original) or n in replacements:
                raise RocciaError(f"Unknown or repeated insert number on {tid}")
            if original[n-1]["studio_macro"]:
                raise RocciaError("Edit the Studio macro in Suono so the saved shape stays in sync")
            if step is not None and not isinstance(step, dict):
                raise RocciaError("Expected a complete insert object or null")
            replacements[n] = step
        updated = [replacements.get(r["number"], r["step"]) for r in original]
        steps = [s for s in updated if s is not None]
        if steps != tracks[tid]["inserts"]:
            tracks[tid]["inserts"] = steps
            changes.setdefault(tid, {})["insert_edits"] = actions


def vocal_produce(arrangement_path, style="auto", voice_ids=None, backing_ids=None, chains=None,
                  duck=True, master="project", save=False, preview_id=None, take_numbers=None, master_inserts=None,
                  insert_edits=None, cleanup="auto", treatment="balanced", tuning=None, compact=False):
    if treatment not in ("light", "balanced", "heavy"):
        raise RocciaError("treatment must be light, balanced or heavy")
    if cleanup not in ("auto", "phone"):
        raise RocciaError("cleanup must be auto or phone")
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
        k for k, t in tracks.items() if vocal_stem(t) and not printed_layer(t) and not t.get("mute")]
    inventory = _takes(arr, tracks, selected, take_numbers if take_numbers is not None else {}, changes)
    pitch = _tuning(tuning, selected, tracks, arr)
    if insert_edits is not None:
        _edit_inserts(arr, insert_edits, changes)
    pending = []
    # The studio can have an editable macro at the end of a chain. Keep it
    # last so that subsequent wave edits can still identify and replace it.
    sculpt = ((arr.get("meta") or {}).get("roccia_sculpt") or {})
    for tid, t in tracks.items():
        # A targeted revision must not silently add a preset to another line.
        if tid not in chains and (insert_edits or printed_layer(t) or tid not in selected):
            continue
        old = t.get("inserts", [])
        if tid not in chains and old and old != sculpt.get(tid):
            warnings.append(f"{tid} already has inserts. Kept them without stacking another preset.")
            continue
        if tid not in chains:
            pending.append(tid)
            continue
        steps = chains[tid]
        if not steps:
            continue
        if old and old[-len(steps):] == steps:
            warnings.append(f"{tid} already ends with this chain.")
            continue
        tail = sculpt.get(tid)
        if tail and old[-len(tail):] == tail:
            prefix = old[:-len(tail)]
            if prefix[-len(steps):] == steps:
                continue
            t["inserts"] = prefix + steps + tail
            changes.setdefault(tid, {})["before_sculpt"] = steps
        else:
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
    eligible = {v["track"] for v in analysis["voices"] if v["phrases"] and v["track"] in pending}
    if pitch.keys() - eligible:
        raise RocciaError("Tuning requires an active dry vocal with a new automatic chain.",
                          hint="For existing or explicit chains, edit pitch_correct directly.")
    for voice in analysis["voices"]:
        tid = voice["track"]
        if tid not in pending or not voice["phrases"]:
            continue
        steps = _preset(family, voice, cleanup, treatment, pitch.get(tid))
        if cleanup == "phone":
            info = voice["analysis"]
            denoise = next((s["mix"] for s in steps if s["effect"] == "plugin"), 0)
            voice["cleanup"] = {"mode": "phone", "rnnoise_mix": denoise,
                                "noise_floor_dbfs": info["noise_floor_dbfs"]}
            if denoise:
                warnings.append(f"{tid}: compare the processed phrase with the dry take. "
                                "Reduce RNNoise mix if consonants or sustained notes fade.")
            elif info["noise_detected"] and info["active_dbfs"] - info["noise_floor_dbfs"] < 38:
                warnings.append(f"{tid}: RNNoise unavailable. Using the built-in expander for gaps.")
        tail = tracks[tid].get("inserts", [])
        tracks[tid]["inserts"] = steps + tail
        changes.setdefault(tid, {})["prepend_inserts" if tail else "append_inserts"] = steps
        if voice["analysis"]["tail_detected"]:
            warnings.append(f"{tid}: repeated low-level decays. Check the phrase endings. Expansion cannot remove overlapping echoes.")
    for row in analysis["proposals"]:
        tid = row["track"]
        curve = row["append_automation"]
        tracks[tid].setdefault("automation", []).append(curve)
        changes.setdefault(tid, {})["append_automation"] = curve
        if tid not in chains and row.get("append_inserts"):
            cuts = [step for step in row["append_inserts"] if step not in tracks[tid].get("inserts", [])]
            if cuts:
                inserts = tracks[tid].setdefault("inserts", [])
                tail = sculpt.get(tid)
                if tail and inserts[-len(tail):] == tail:
                    inserts[-len(tail):-len(tail)] = cuts
                    changes[tid]["before_sculpt"] = cuts
                else:
                    inserts.extend(cuts)
                    changes[tid]["append_inserts"] = cuts
        if tid not in chains and row.get("skipped_eq_windows"):
            warnings.append(f"{tid}: kept the longest windows that fit the 32-insert limit.")
    if isinstance(arr.get("meta"), dict):
        arr["meta"].pop("studio", None)
    if analysis["proposals"] or pending:
        validation = A.validate(A.load(arr, str(root)), str(root))
        if validation["errors"]:
            raise RocciaError("; ".join(validation["errors"][:8]))
    from .protections import assert_locks
    assert_locks(json.loads(raw), arr)
    plan = {"tracks": changes, "master": arr.get("master", {}), "family": family,
            "genre": template["id"] if template else None, "treatment": treatment}
    token = _revision(path, root, raw, tracks, plan)
    result = {"source": str(path), "preview_id": token, "saved": False, "plan": plan, "takes": inventory,
              "available_plugins": [n for n, row in catalog()["processors"].items() if row["available"]],
              "vocal_layers": vocal_layers(arr),
              "voices": analysis["voices"], "phrases": analysis["phrases"], "backing": analysis["backing"],
              "warnings": warnings + analysis["warnings"] + validation["warnings"],
              "next": "After review repeat the same arguments with save=true and this preview_id. "
                      "Audition the editable tracks live in Studio."}
    if not changes and arr.get("master") == json.loads(raw).get("master"):
        result["next"] = "No new changes. Choose a different chain or listen in Studio."
        if save:
            raise RocciaError(result["next"])
    if save:
        if not preview_id or preview_id != token or raw != path.read_bytes():
            raise RocciaError("Missing or stale preview_id. Preview again and check the version and takes.")
        version, dest = folder.write_new_version(root, arr, base=path.stem)
        result["variant"] = arr["meta"]["roccia_variant"]
        result.update(saved=True, version=version, arrangement_path=str(dest),
                      render_args={"arrangement_path": str(dest), "project_dir": str(root),
                                   "out_dir": str(root / "renders" / version), "stems": True},
                      next="Open the new editable version in Studio. Use render_args only when the user requests final files.")
    if compact:
        # The complete plan signs the same revision in both views. Keep edits, warnings and measurements.
        result["phrase_count"] = len(result.pop("phrases"))
        result.pop("vocal_layers")
        result.pop("available_plugins")
        result["takes"] = {tid: {"active": t["active"], "selected": t["selected"],
                                 "file": t["files"][t["selected"] - 1]} for tid, t in inventory.items()}
        result["detail"] = "Use compact=false on preview for all phrases, take timelines, existing inserts and plugins."
    return result
