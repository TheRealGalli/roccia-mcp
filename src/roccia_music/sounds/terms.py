"""Use Studio's bilingual vocabulary for indexed samples and playable instruments."""
from __future__ import annotations

import re

from ..studio import music_terms as studio

# Add SFZ articulations and instrument spellings to the shared Studio vocabulary.
_EXTRA = (
    "cello cellos", "violin violins", "viola violas viole", "guitar eguitar", "bassoon fagotto fagotti",
    "doublebass contrabass", "harmonica armonica", "bagpipe cornamusa", "recorder flautodolce",
    "staccato stac staccati", "tremolo trem tremoli", "spiccato spic", "muted mute sordina",
    "sustain sus sostenuto sostenuta", "prepared preparato preparata", "upright verticale",
    "baritone baritono", "tenor tenore", "soprano soprani", "brush brushes spazzole",
    "harpsichord clavicembalo", "classical classica classico", "pipe canne", "solo solista",
    "grand coda", "vibraphone vibrafono", "xylophone xilofono", "epiano epianos",
    "men male maschile maschili uomini", "piccolo ottavino", "pick picked plettro",
)
_WORDS: dict[str, list[str]] = {}
for _group in [*studio._language["groups"], *_EXTRA]:
    _key, *_others = _group.split()
    _WORDS.setdefault(_key, []).extend([_key, *_others])
_NAMES = {word: key for key, group in _WORDS.items() for word in group}
_FAMILIES = studio._families | {"bassoon", "harmonica", "bagpipe", "recorder", "poly", "texture",
                                "harpsichord", "vibraphone", "xylophone", "epiano"}
_ELECTRIC_PIANOS = {"rhodes", "wurlitzer", "pianet", "cp80", "epiano"}
_INSTRUMENTS = set("violin viola cello doublebass piano epiano organ guitar harp flute sax bassoon recorder "
                   "clarinet oboe horn trumpet trombone accordion harmonica bagpipe harpsichord vibraphone xylophone".split())
_HATS = {f"{a} {b}": f"hat_{state}" for state in ("closed", "open")
         for a, b in ((state, "hat"), ("hat", state))}


def _words(text):
    text = re.sub(r"\b(?:bass|kick)[ -]drums?\b", "kick", text.casefold())
    text = re.sub(r"\bdouble[ _-]bass\b", "doublebass", text)
    text = re.sub(r"\bflauto dolce\b", "recorder", text)
    return [_NAMES.get(w, w) for w in studio._tokens(text)]


def filter_name(value, *, family=False, preset=False):
    """Translate a whole filter value. Leave arbitrary composite IDs intact."""
    if not value:
        return value
    words = _words(value)
    key = _HATS.get(" ".join(words))
    if key:
        return key
    if len(words) != 1 or words[0] not in _FAMILIES:
        return value.strip().casefold()
    word = words[0]
    if family:
        return {"winds": "woodwind", "perc": "percussion"}.get(word, word)
    if preset and word == "chord":
        return "chords"
    return word


def query_words(text):
    words = _words(text)
    if not _FAMILIES.intersection(words):
        return words
    terms = []
    for word in words:
        if word in studio._filler or word == "in":
            continue
        if terms and terms[-1] in ("meno", "less") and word in studio._opposite:
            terms[-1] = studio._opposite[word]
        else:
            terms.append(word)
    return terms


def fts(text):
    """Build full and family-only matches. Never relax to an adjective on its own."""
    if not text or any(c in text for c in ":/\\") or re.fullmatch(r"\S+[._]\S+", text.strip()):
        return None
    words = query_words(text)
    if not _FAMILIES.intersection(words):
        return None
    full, families = [], []
    for word in dict.fromkeys(words):
        if not word.strip("#"):
            continue
        # Exact aliases prevent 'bass' matching 'bassoon', or 'bd' matching 'bday'.
        if word in _WORDS:
            options = [f'"{w}"' for w in dict.fromkeys(_WORDS[word])]
            if word == "hat":
                options.append('"hi hat"')
            elif word == "kick":
                options.append('"bass drum"')
            elif word == "doublebass":
                options.extend(['"double bass"', '"upright bass"'])
            elif word == "epiano" or (word in {"piano", "electric"} and {"piano", "electric"} <= set(words)):
                options.extend(f'"{name}"' for name in sorted(_ELECTRIC_PIANOS))
            clause = "(" + " OR ".join(options) + ")"
        else:
            clause = f'"{word}"*'
        if word in _FAMILIES:
            # Descriptions often list competing CLAP guesses. For kit pieces,
            # only trust the indexed instrument fields and sample identifier.
            if word in {"kick", "hat", "snare", "clap", "tom", "808", "crash", "ride", "rim", "cymbal", "bass"}:
                clause = "{category subcategory role id} : " + clause
            families.append(clause)
        full.append(clause)
    result = {"AND": " AND ".join(full)}
    if families != full:
        result["FAMILY"] = " AND ".join(families)
    return result


def instrument_rank(words, iid, entry):
    """Rank actual instrument IDs and families above incidental mentions in prose."""
    direct = set(_words(iid)) | set(_words(entry["family"]))
    if direct & _ELECTRIC_PIANOS and entry["family"] == "keys":
        direct.update(("electric", "piano", "epiano"))
    if "bass" in direct and "upright" in direct:
        direct.add("doublebass")
    remaining = words - direct
    notes = entry.get("notes") or ""
    # Later sentences often recommend accompanying instruments (e.g. pair violas with cellos).
    if remaining & _INSTRUMENTS and not (remaining & _INSTRUMENTS).issubset(_words(notes.partition(".")[0])):
        return None
    if remaining and not remaining.issubset(_words(notes)):
        return None
    return len(remaining & _FAMILIES), len(remaining)
