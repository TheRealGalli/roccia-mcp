"""Vocal lane identity is independent of audio routing. See vista-geo.js."""
import re

VOICE = {"voce", "vocals", "vocal", "voice"}


def printed_layer(track):
    return str(track.get("role", "")).lower() in {"vocal_double", "vocal_fx"}


def vocal_stem(track):
    return bool(track.get("stem")) and (track.get("bus", "").lower() in VOICE or printed_layer(track))


def vocal_role(track):
    if printed_layer(track):
        return "double"
    for text in (track.get("role"), track["id"]):
        label = str(text or "").lower()
        if label in ("lead", "main", "principale", "lead vocal", "lead_vocal"):
            return "lead"
        if re.match(r"^voce-2(?:$|[-_])", label) or re.search(
                r"(?:^|[^a-z])(?:doppi[aeo]?|double[sd]?|ad[ _-]?libs?|back(?:ing)?|bgv|harmon(?:y|ies)|armoni[ae]|cori)(?:$|[^a-z])",
                label):
            return "double"
    return "lead"


def sculpt_indices(arr, track):
    """Match the exact saved block even after the agent prepends or appends inserts."""
    meta = arr.get("meta")
    saved = meta.get("roccia_sculpt") if isinstance(meta, dict) else None
    block = saved.get(track["id"]) if isinstance(saved, dict) else None
    chain = track.get("inserts") or []
    if not isinstance(block, list) or not block or len(block) > len(chain):
        return range(0)
    hits = [i for i in range(len(chain) - len(block) + 1) if chain[i:i+len(block)] == block]
    return range(hits[0], hits[0]+len(block)) if len(hits) == 1 else range(0)


def vocal_layers(arr):
    """Report source layers and ordered insert numbers, without claiming an audible level."""
    result = {}
    for track in arr["tracks"]:
        if not vocal_stem(track):
            continue
        tid = track["id"]
        steps = track.get("inserts") or []
        fixed = sculpt_indices(arr, track)
        result[tid] = {
            "role": vocal_role(track), "bus": track["bus"], "stem": track["stem"],
            "muted": bool(track.get("mute")), "gain_db": track.get("gain_db", 0),
            "printed": track.get("role") if printed_layer(track) else None,
            "description": track.get("description", ""),
            "inserts": [{"number": i, "step": step, "studio_macro": i - 1 in fixed,
                         "enabled": not step.get("bypass") and bool(step.get("mix", 1))}
                        for i, step in enumerate(steps, 1)],
        }
    return result
