"""Protect saved decisions in Studio transactions, including edits to shared sounds."""
from ..core.errors import RocciaError
from .arrangement import track_events
from .vocal_layers import sculpt_indices


def _map(obj):
    return obj if isinstance(obj, dict) else {}


def changes_pitch(step):
    """Note locks also protect pitched vocal inserts on recorded stems."""
    return step.get("effect") in ("pitch_correct", "harmony", "vocoder") or (
        step.get("effect") == "plugin" and _map(step.get("params")).get("name") in ("Quackapella", "Signalsmith Stretch")
    )


def _value(arr, t, key):
    sound = _map(_map(arr.get("sounds")).get(t.get("sound")))
    if key == "source":
        return t.get("stem"), t.get("sound"), {k: v for k, v in sound.items() if k != "gain_db"}
    def curves(*types):
        return [a for a in t.get("automation") or [] if a["type"] in types]

    def stages(*types):
        return [s for s in t.get("inserts") or [] if s["effect"] in types]

    if key == "gain":
        return t.get("gain_db", 0), sound.get("gain_db", 0), curves("volume"), stages("gain")
    if key == "eq":
        return t.get("eq") or [], curves("hp", "lp"), stages("eq", "highpass", "lowpass")
    if key == "inserts":
        return t.get("inserts") or [], _map(_map(arr.get("buses")).get(t.get("bus"))).get("compressor")
    if key in ("notes", "timing"):
        pitched = [s for s in t.get("inserts") or [] if changes_pitch(s)]
        if t.get("stem"):
            return (t.get("parts"), arr.get("bpm")) if key == "timing" else pitched
        events = track_events({**arr, "tuning": None}, {**t, "tuning": None})
        if key == "notes":
            return (t.get("tuning", arr.get("tuning")), t.get("tuning_root", arr.get("tuning_root")),
                    [(e["note"], e["vel"]) for e in events], pitched)
        return t.get("release_ms", 4), [(e["t"], e["max_s"], e["choke"], e["align_end"]) for e in events]
    return t.get(key) or []


def _stage(arr, t, effect):
    return [t["inserts"][i] for i in sculpt_indices(arr, t) if t["inserts"][i].get("effect") == effect]


def assert_locks(before, after):
    """Only Studio's explicit unlock action may release locks, never a remote patch."""
    old, new = [_map(a.get("meta")) for a in (before, after)]
    rows = {t["id"]: t for t in after["tracks"]}
    for t in before["tracks"]:
        tid = t["id"]
        target = rows.get(tid)
        for group in ("roccia_locks", "roccia_rack"):
            def controls(meta, group=group, tid=tid):
                obj = _map(meta.get(group)).get(tid)
                values = obj if group == "roccia_locks" else _map(obj).get("locked")
                return values if isinstance(values, list) else []

            for key in controls(old):
                if not isinstance(key, str):
                    continue
                read = _value if group == "roccia_locks" else _stage
                if target is None or key not in controls(new) or read(before, t, key) != read(after, target, key):
                    raise RocciaError(f"{tid}: {key} locked. Preserve this setting or unlock it in Studio first.")
