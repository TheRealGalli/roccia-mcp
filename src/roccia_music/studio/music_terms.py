"""Conservative bilingual family queries over Studio's playable catalog."""
from __future__ import annotations

import math
import re

from ..core.notes import note_to_midi
from ..core.sound_terms import _families, _filler, _names, _opposite, _shape, _tokens

_solfege = dict(zip("do re mi fa sol la si".split(), "CDEFGAB", strict=True))


def _pitch(word):
    m = re.fullmatch(r"(do|re|mi|fa|sol|la|si|[a-g])([#b]?[0-9])", word)
    return note_to_midi(_solfege.get(m[1], m[1]) + m[2]) if m else None


def query(text):
    """Leave literal refs, ordinary single English tags and unrelated searches to FTS."""
    if any(c in text for c in ":/\\") or re.fullmatch(r"\S+[._-]\S+", text.strip()):
        return None
    raw = _tokens(text)
    keys = [_names.get(w, w) for w in raw]
    if not _families.intersection(keys) or (raw == keys and not any(
            w in _filler or w in _shape or w in {"short", "long", "warm"} or _pitch(w) is not None for w in raw)):
        return None
    terms = []
    for i, key in enumerate(keys):
        if key in _filler or (key == "in" and i + 1 < len(keys) and (
                keys[i + 1] == "felt" or _pitch(keys[i + 1]) is not None)):
            continue
        if terms and terms[-1] in ("meno", "less") and key in _opposite:
            terms[-1] = _opposite[key]
        else:
            pitch = _pitch(key)
            terms.append(pitch if pitch is not None else key)
    return frozenset(terms)


def labels(s, x):
    """Include explicit words first. Only duration and map brightness infer descriptors."""
    ref = s["ref"]
    if s.get("category") == "choir" and "/epic-choir-s-oh-" in ref:
        ref = ref.rsplit("/", 1)[-1]
    description = str(s.get("description") or "").split(" · ")
    if ref.startswith("pack:") and len(description) > 2:
        description.pop()  # attribution
    fields = ("category", "role", "subcategory", "genre_tags", "kind", "preset", "name", "aliases")
    text = " ".join([ref, *description, *(str(s.get(k) or "") for k in fields)])
    tokens = _tokens(text)
    tags = {_names.get(w, w) for w in tokens}
    if s.get("category") != "drums" and "bass" in tags and (
            "upright" in tags or " double bass " in f" {' '.join(tokens)} "):
        tags.add("doublebass")
    if isinstance(s.get("root_midi"), (float, int)) and math.isfinite(s["root_midi"]):
        tags.add(int(s["root_midi"] + .5))
    if x <= _shape["dark"] and "bright" not in tags:
        tags.update(("dark", "warm"))
    if x >= _shape["bright"] and "dark" not in tags:
        tags.add("bright")
        if x >= _shape["air"]:
            tags.add("air")
    duration = s.get("duration_s")
    if isinstance(duration, (int, float)) and duration > 0:
        if duration <= _shape["shortSeconds"] and "long" not in tags:
            tags.add("short")
        if duration >= _shape["longSeconds"] and "short" not in tags:
            tags.add("long")
    return tags
