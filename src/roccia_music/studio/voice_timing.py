"""Read the same saved lane and alternative take positions as Tela. Bars are zero-based."""
from __future__ import annotations

from ..engine.vocal_layers import vocal_stem
from . import config, folder


def lane_takes(arr, track):
    current = {"stem": track["stem"], "parts": track.get("parts", [])}
    meta = arr.get("meta")
    lanes = meta.get("voice_takes") if isinstance(meta, dict) else None
    saved = lanes.get(track["id"]) if isinstance(lanes, dict) else None
    if isinstance(saved, list) and all(isinstance(t, dict) and t.get("stem") for t in saved):
        for i, t in enumerate(saved):
            if t["stem"] == current["stem"]:
                # An edit can be newer than the last switch between takes.
                return i + 1, [*saved[:i], current, *saved[i + 1:]]
    return 1, [current]


def timeline(arr, takes):
    bar_s = 240.0 / arr["bpm"]
    return [{"number": i, "stem": take["stem"],
             "parts": [{"from": p["from"], "to": p["to"], "start_s": p["from"] * bar_s,
                        "window_end_s": p["to"] * bar_s, "length_bars": p.get("length_bars")}
                       for p in take.get("parts", [])]}
            for i, take in enumerate(takes, 1)]


def studio_takes(root, state):
    if not state.get("progetto") or not state.get("versione"):
        return {}
    project = folder.project_dir(root, state["progetto"])
    version = state["versione"]
    if version not in folder.version_names(project):
        return {}
    path = (project / "arrangements" / f"{version}.json").resolve()
    if not path.is_relative_to(root.resolve()):
        return {}
    arr = config.read_json(path, {})
    lanes = {}
    for track in arr.get("tracks", []):
        if not vocal_stem(track):
            continue
        active, takes = lane_takes(arr, track)
        lanes[track["id"]] = {"active": active, "muted": bool(track.get("mute")), "timeline": timeline(arr, takes)}
        if track.get("role"):
            lanes[track["id"]].update(role=track["role"], bus=track["bus"])
    return lanes
