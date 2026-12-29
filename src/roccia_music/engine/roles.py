"""Resolve written roles before hints from track names. Never inspect a recording."""
from __future__ import annotations

import re

from .vocal_layers import VOICE

GM_DRUMS = {"kick": 36, "snare": 38, "rim": 37, "clap": 39, "hat_closed": 42, "hat": 42, "hat_open": 46, "tom": 45,
            "crash": 49, "ride": 51, "cymbal": 49, "perc": 39, "shaker": 70, "cowbell": 56, "tambourine": 54}
_WORDS = [("hat", "hat"), ("hh", "hat"), ("kick", "kick"), ("bd", "kick"), ("snare", "snare"),
          ("sn", "snare"), ("clap", "clap"), ("rim", "rim"), ("tom", "tom"), ("crash", "crash"), ("ride", "ride"),
          ("cymbal", "cymbal"), ("shaker", "shaker"), ("cowbell", "cowbell"), ("tamb", "tambourine")]
_ALIASES = {"rimshot": "rim", "rimshots": "rim", "hihat": "hat", "closedhat": "hat",
            "kickdrum": "kick", "snaredrum": "snare", "tambourine": "tamb", "hats": "hat",
            "cassa": "kick", "grancassa": "kick", "bassdrum": "kick", "rullante": "snare", "charleston": "hat"}
_TONAL = frozenset("""
    piano keys rhodes organ pad lead synth poly pluck arp chord chords melody guitar strings brass winds
    sax flute violin cello choir bell bells vibraphone kalimba marimba
""".split())
_AUDIO = re.compile(r"\.(?:wav|wave|mp[234]|m4[av]|aac|flac|aiff?|aifc|ogg|oga|opus|wma|caf|webm|mov)$")
_VOCAL = VOICE | {"vox", "voci", "cori"}


def role_hint(label, *, explicit=False):
    """Match complete words within one field. An identifier with a path or audio suffix is not a role."""
    text = str(label or "").strip().casefold()
    if not text or "/" in text or "\\" in text or _AUDIO.search(text):
        return None
    if text in GM_DRUMS:
        return text
    tokens = re.findall(r"[^\W\d_]+|[0-9]+", text)
    words = set(tokens)
    words.update(_ALIASES[w] for w in tokens if w in _ALIASES)
    if words & {"openhat", "openhh", "ohh", "openhihat"} or ("open" in words and words & {"hat", "hh"}):
        return "hat_open"
    if re.search(r"\bbass drum\b", " ".join(tokens)):
        return "kick"
    for word, role in _WORDS:
        if word in words:
            return role
    if words & {"perc", "percussion", "drums", "percussioni"}:
        return "perc"
    if words & {"impact", "boom"}:
        return "impact"
    if words & {"bass", "sub", "808", "basso", "subbass"}:
        return "bass"
    if words & _VOCAL:
        return "voice"
    if explicit and words & _TONAL:
        return "tonal"
    return None


def declared_role(track, sound):
    """Specific track role first. A percussion family only accepts a drum refinement."""
    role = role_hint(track.get("role"), explicit=True)
    source = role_hint(sound.get("role"), explicit=True)
    if role == "perc":
        return source if source in GM_DRUMS else role
    # "lead" also denotes the main voice on a vocal lane.
    if str(track.get("role", "")).strip().casefold() == "lead" and (
            source == "voice" or role_hint(track.get("bus")) == "voice"):
        return "voice"
    return role or source


def written_role(track, sound):
    """Name hints for timing and control signals. Do not read the file name here."""
    role = declared_role(track, sound)
    for label in (track.get("id"), track.get("sound"), track.get("bus")):
        if role and role != "perc":
            break
        hint = role_hint(label)
        if not role or hint in GM_DRUMS:
            role = hint
    return role
