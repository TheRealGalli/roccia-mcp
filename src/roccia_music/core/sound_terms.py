"""Use Studio's bilingual vocabulary for indexed samples and playable instruments."""
from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

# Standalone Studio embeds .js modules only. Read their JSON data, never execute JS.
_source = Path(__file__).resolve().parents[1] / "studio" / "web" / "js" / "termini-suoni.js"
_language = json.loads(_source.read_text(encoding="utf-8").split("export default ", 1)[1].strip().removesuffix(";"))
_names = {w: group.split()[0] for group in _language["groups"] for w in group.split()}
_families = set(_language["families"].split())
_filler = set(_language["filler"].split())
_shape = _language["shape"]
_opposite = _language["opposites"]


def _tokens(text):
    text = unicodedata.normalize("NFD", text.lower().replace("♯", "#").replace("♭", "b"))
    text = re.sub(r"[\u0300-\u036f]", "", text)
    text = re.sub(r"[^\w#]|_", " ", text)
    text = re.sub(r"\b(hi hat|gran cassa|hip hop|lo fi|boom bap|synth wave|hard style)\b", lambda m: m[0].replace(" ", ""), text)
    return text.split()


# Add SFZ articulations and instrument spellings to the shared Studio vocabulary.
_EXTRA = (
    "cello cellos celli", "violin violins", "guitar eguitar", "bassoon fagotto fagotti",
    "doublebass contrabass", "harmonica armonica", "bagpipe cornamusa", "recorder flautodolce",
    "staccato stac staccati", "tremolo trem tremoli", "spiccato spic", "muted mute sordina",
    "sustain sus sostenuto sostenuta", "prepared preparato preparata", "upright verticale",
    "baritone baritono", "tenor tenore", "soprano soprani", "brush brushes spazzole",
    "harpsichord clavicembalo", "classical classica classico", "pipe canne", "solo solista",
    "grand coda", "vibraphone vibrafono", "xylophone xilofono", "epiano epianos",
    "men male maschile maschili uomini", "piccolo ottavino", "pick picked plettro",
    "women female femminile femminili donne", "marimba marimbe", "sitar", "tuba",
)
_WORDS: dict[str, list[str]] = {}
for _group in [*_language["groups"], *_EXTRA]:
    _key, *_others = _group.split()
    _WORDS.setdefault(_key, []).extend([_key, *_others])
_NAMES = {word: key for key, group in _WORDS.items() for word in group}
_FAMILIES = _families | {"bassoon", "harmonica", "bagpipe", "recorder", "poly", "texture",
                                "harpsichord", "vibraphone", "xylophone", "epiano", "marimba", "sitar", "tuba"}
_ELECTRIC_PIANOS = {"rhodes", "wurlitzer", "pianet", "cp80", "epiano"}
_INSTRUMENTS = set("violin viola cello doublebass piano epiano organ guitar harp flute sax bassoon recorder "
                   "tenor baritone soprano clarinet oboe horn trumpet trombone accordion harmonica bagpipe "
                   "harpsichord vibraphone xylophone marimba sitar tuba".split())
_HATS = {f"{a} {b}": f"hat_{state}" for state in ("closed", "open")
         for a, b in ((state, "hat"), ("hat", state))}


def _words(text):
    text = re.sub(r"\b(?:bass|kick)[ -]drums?\b", "kick", text.casefold().replace("_", " "))
    text = re.sub(r"\bdouble[ _-]bass\b", "doublebass", text)
    text = re.sub(r"\bflauto dolce\b", "recorder", text)
    return [_NAMES.get(w, w) for w in _tokens(text)]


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
        if word in _filler or word == "in":
            continue
        if terms and terms[-1] in ("meno", "less") and word in _opposite:
            terms[-1] = _opposite[word]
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


def _intro(description):
    """Keep the instrument caption. Later clauses often suggest other parts to pair with it."""
    return re.split(r"[.;·]|\bpairs? with\b", description or "", maxsplit=1, flags=re.I)[0]


def sample_rank(words, row):
    """Compare explicit musical fields across banks before their unrelated BM25 scores."""
    families = words & _FAMILIES
    fields = set(_words(" ".join(row[k] or "" for k in ("category", "subcategory", "role"))))
    # A legacy choir recording may have a drums/hat directory and a 'piano' dynamic.
    if "choir" in fields and row["source"] == "epic-choir":
        if families & {"hat", "drums", "drum", "piano"}:
            return None
    direct = fields | set(_words(row["id"].rsplit("/", 1)[-1]))
    if direct & _ELECTRIC_PIANOS:
        direct.update(("electric", "piano", "epiano"))
    # "concert_bass_drum" is a kick, even if a later sentence mentions its dark bass tone.
    if "bass" in families and "kick" in direct and "bass" not in direct:
        return None
    missing = (families & (_INSTRUMENTS | {"lead", "pad", "pluck", "arp"})) - direct
    if missing and not missing.issubset(_words(_intro(row["description"]))):
        return None
    return len(families - fields), len(families - direct)


def instrument_rank(words, iid, entry):
    """Rank actual instrument IDs and families above incidental mentions in prose."""
    direct = set(_words(iid)) | set(_words(entry["family"]))
    if direct & _ELECTRIC_PIANOS and entry["family"] == "keys":
        direct.update(("electric", "piano", "epiano"))
    if "bass" in direct and "upright" in direct:
        direct.add("doublebass")
    remaining = words - direct
    notes = entry.get("notes") or ""
    if "bass" in remaining and "kick" in direct:
        return None
    if remaining & _INSTRUMENTS and not (remaining & _INSTRUMENTS).issubset(_words(_intro(notes))):
        return None
    if remaining and not remaining.issubset(_words(notes)):
        return None
    return len(remaining & _FAMILIES), len(remaining)
