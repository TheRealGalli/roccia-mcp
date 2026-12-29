"""Conservative bilingual family queries over Studio's playable catalog."""
from __future__ import annotations

import json
import math
import re
import unicodedata
from pathlib import Path

from ..core.notes import note_to_midi

# Standalone Studio embeds .js modules only. Read their JSON data, never execute JS.
_source = Path(__file__).with_name("web") / "js" / "termini-suoni.js"
_language = json.loads(_source.read_text(encoding="utf-8").split("export default ", 1)[1].strip().removesuffix(";"))
_names = {w: group.split()[0] for group in _language["groups"] for w in group.split()}
_families = set(_language["families"].split())
_filler = set(_language["filler"].split())
_shape = _language["shape"]
_opposite = _language["opposites"]
_solfege = dict(zip("do re mi fa sol la si".split(), "CDEFGAB", strict=True))


def _tokens(text):
    text = unicodedata.normalize("NFD", text.lower().replace("♯", "#").replace("♭", "b"))
    text = re.sub(r"[\u0300-\u036f]", "", text)
    text = re.sub(r"[^\w#]|_", " ", text)
    text = re.sub(r"\b(hi hat|gran cassa|hip hop|lo fi|boom bap|synth wave|hard style)\b", lambda m: m[0].replace(" ", ""), text)
    return text.split()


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
