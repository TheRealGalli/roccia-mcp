"""The first playable loop from a spoken idea (roccia.voice-idea/1): the user's rhythm and notes, completed from the genre.

    draft(report, title=..., genre=None, bpm=None, key=None, bars=8, choices=None)
      -> {"arrangement": roccia.arrangement/1, "from_voice": [...], "added": [...], "assumptions": [...], "next": [...]}

What the user performed is quantised, put in the right octave and repeated, never rewritten. Everything added is quieter,
simpler and named in "added". One-shots of the installed library only: no render, no plugin, same input same output.

choices (all optional, strings are fine): text (extra words, read like the recording), without ("hat, pad"),
roles ("2=bass, 3=lead", by segment id), or a part name -> an instrument word or a sound ref (bass="808", lead="piano",
kick="pack:core/..."). Parts: kick snare clap tom hat open_hat perc bass chords lead."""
from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from functools import lru_cache
from statistics import median

from ..core.errors import RocciaError
from ..core.notes import midi_to_note, parse_key
from ..method import genres
from ..method.voice_style import fixed_tempo, style_from, styles
from . import library

BAR, HALF = 16, 8
DRUM_LANES = ("kick", "snare", "clap", "tom", "hat", "open_hat", "perc")
PARTS = (*DRUM_LANES, "bass", "chords", "lead")
MIN_HIT, MIN_BPM, MIN_KEY, MIN_LINE = .3, .35, .5, .25

# Loudness one full hit should have (K-weighted) before the master. The user's part is the loud one.
LEVEL = {"kick": -19, "snare": -20, "clap": -21, "tom": -22, "hat": -30, "open_hat": -29, "perc": -31, "crash": -29,
         "bass": -21, "lead": -19.5, "chords": -26.5, "motif": -26}
PEAK = {"kick": -7, "snare": -6.5, "bass": -8}                 # dBFS ceiling of one hit, -9 for the others

_SPOKEN = {"lead": "melody", "open_hat": "open hi-hat", "hat": "hi-hat", "perc": "percussion", "motif": "short motif"}


@dataclass(frozen=True)
class Look:
    """What a style plays when the user did not say. Instruments in order of preference."""
    kit: str
    bass: tuple[str, ...]
    chords: tuple[str, ...]
    lead: tuple[str, ...]
    line: str = "kick"                 # bass rhythm: "kick" follows the drums, else a pattern16
    comp: str = "x..............."     # chord rhythm
    turn: tuple[int, ...] = (0, 5, 2, 6)     # scale degrees when nothing was sung
    turn_major: tuple[int, ...] = (0, 4, 5, 3)
    seventh: bool = False
    swing: float = 0.                  # delay of the odd 16ths, in steps


_BOOM = Look("dusty", ("upright", "bass"), ("rhodes", "piano"), ("piano", "vibraphone"), comp="x.........o.....",
             turn=(0, 3, 6, 2), turn_major=(0, 5, 1, 4), seventh=True, swing=.18)
_CLUB = Look("club", ("synth_bass", "sub"), ("organ", "poly"), ("synth", "pluck"), line="..x...x...x...x.", comp="..x..x....x..o..",
             turn=(0, 5, 3, 4), seventh=True)
_DARK = Look("trap", ("808", "sub"), ("dark_pad", "strings"), ("bells", "piano"), turn=(0, 0, 5, 4))
_HARD = Look("hard", ("synth_bass", "sub"), ("poly", "strings"), ("synth",), line="..x...x...x...x.")
_BAND = Look("band", ("pick_bass", "bass"), ("guitar", "poly"), ("guitar", "synth"), line="x.x.x.x.x.x.x.x.", comp="x.....x.x.......")
_JAZZY = {"seventh": True, "comp": "x.........o....."}
LOOKS = {
    "trap": _DARK, "horror-drill": Look("drill", ("808", "sub"), ("strings", "dark_pad"), ("bells", "piano"), turn=(0, 0, 5, 4)),
    "epic-japanese-trap": Look("trap", ("808", "sub"), ("strings", "dark_pad"), ("pluck", "flute"), turn=(0, 1, 0, 6)),
    "drift-phonk": Look("phonk", ("808", "sub"), ("dark_pad",), ("cowbell", "synth"), turn=(0, 0, 5, 6)),
    "boom-bap": _BOOM, "hip-hop": _BOOM,
    "lofi-hip-hop": Look("soft", ("upright", "bass"), ("rhodes", "piano"), ("piano", "vibraphone"), turn=(3, 6, 2, 5),
                         turn_major=(1, 4, 0, 5), swing=.22, **_JAZZY),
    "neo-soul": Look("soft", ("bass", "upright"), ("rhodes", "organ"), ("guitar", "vibraphone"), turn=(3, 6, 2, 5),
                     turn_major=(3, 2, 1, 0), swing=.25, **_JAZZY),
    "rnb": Look("trap", ("sub", "808"), ("rhodes", "pad"), ("guitar", "pluck"), turn=(5, 6, 0, 0), turn_major=(3, 4, 5, 0), **_JAZZY),
    "g-funk": Look("dusty", ("synth_bass", "bass"), ("rhodes", "organ"), ("synth", "whistle"), turn=(0, 0, 3, 3), seventh=True,
                   swing=.12),
    "orchestral-hip-hop": Look("dusty", ("upright", "sub"), ("strings", "brass"), ("strings", "brass", "piano"), turn=(0, 5, 3, 4)),
    "reggaeton-dembow": Look("latin", ("sub", "808"), ("pluck", "pad"), ("pluck", "flute"), line="x.....x.x.....x.",
                             comp="x.....x.....x..."),
    "baile-funk": Look("latin", ("808", "sub"), ("brass", "poly"), ("brass", "synth"), comp="x.....x.........", turn=(0, 0, 0, 6)),
    "afrobeats": Look("afro", ("bass", "synth_bass"), ("guitar", "rhodes"), ("kalimba", "flute"), comp="..x..x....x.....",
                      turn=(5, 6, 0, 0), turn_major=(0, 3, 4, 3), seventh=True),
    "amapiano": Look("afro", ("log_drum", "sub"), ("rhodes", "organ"), ("flute", "kalimba"), line="x..x..x...x.x...",
                     comp="x.....x.........", turn=(0, 5, 3, 4), seventh=True),
    "afro-house": Look("afro", ("synth_bass", "sub"), ("kalimba", "pluck"), ("flute", "kalimba"), line="..x..x....x..x..",
                       comp="x..x..x...x.....", turn=(0, 0, 5, 6)),
    "house": _CLUB, "acid-house": _CLUB,
    "techno": Look("club", ("synth_bass", "sub"), ("poly", "dark_pad"), ("synth",), line="..x...x...x...x.", comp="...x......x.....",
                   turn=(0, 0, 0, 0), turn_major=(0, 0, 0, 0)),
    "uk-garage": Look("club", ("sub", "synth_bass"), ("organ", "rhodes"), ("vibraphone", "pluck"), line="x.....x...x..x..",
                      comp="x..x......x.....", turn=(0, 5, 3, 4), seventh=True, swing=.24),
    "jersey-club": Look("club", ("808", "sub"), ("pad", "poly"), ("pluck", "bells"), comp="x.....x.........", turn=(5, 6, 0, 2)),
    "hardtekk": _HARD, "hardstyle": _HARD,
    "synthwave-gta": Look("club", ("synth_bass", "sub"), ("strings", "pad"), ("synth", "pluck"), line="x.x.x.x.x.x.x.x."),
    "jungle-dnb": Look("break", ("sub", "synth_bass"), ("pad", "rhodes"), ("pluck", "flute"), line="x.........x.....", turn=(0, 5, 0, 6)),
    "neurofunk": Look("break", ("synth_bass", "sub"), ("dark_pad",), ("synth",), line="x.....x...x.....", turn=(0, 0, 5, 6)),
    "rock-pop-punk": _BAND,
    "industrial-rock": Look("band", ("pick_bass", "synth_bass"), ("guitar", "dark_pad"), ("synth", "guitar"), comp="x.....x...x.....",
                            turn=(0, 0, 1, 0)),
    "pop": Look("club", ("bass", "synth_bass"), ("piano", "poly"), ("pluck", "synth"), line="x.....x.x.......", comp="x.......x......."),
    "city-pop": Look("band", ("bass", "synth_bass"), ("rhodes", "poly"), ("synth", "guitar"), line="x..g..x.og.x.og.",
                     comp="x..x......x.....", turn=(5, 6, 0, 2), turn_major=(3, 4, 2, 5), seventh=True),
    "cinematic-ballad": Look("soft", ("upright", "sub"), ("piano", "strings"), ("strings", "piano"), line="x...............",
                             comp="x.......o......."),
    "film-game-cue": Look("band", ("sub", "upright"), ("strings", "dark_pad"), ("brass", "strings"), line="x...............",
                          turn=(0, 5, 3, 4)),
}

# Drum one-shots by kit, best first. Names are the end of a library id, so the same sound is found in every pack.
_KITS: dict[str, dict[str, str]] = {
    "dusty": {"kick": "roccia-kick-dusty-d roccia-kick-thump-e", "hat": "roccia-hatclosed-dusty roccia-noisehat-classic",
              "snare": "roccia-snare-lofi roccia-snare-rimshot snare-center-vl36", "open_hat": "roccia-hatopen-dusty"},
    "soft": {"kick": "roccia-kick-dusty-d", "snare": "roccia-snare-lofi snare-center-vl36", "perc": "roccia-noisehat-air",
             "hat": "roccia-hatclosed-dusty roccia-noisehat-dark", "open_hat": "roccia-hatopen-dusty"},
    "trap": {"kick": "roccia-kick-knock-g roccia-kick-hard-gs", "snare": "roccia-snare-hard roccia-snare-snap", "clap": "roccia-clap-stack",
             "hat": "roccia-hatclosed-bright roccia-hatclosed-crisp", "open_hat": "roccia-hatopen-wash"},
    "drill": {"kick": "roccia-kick-drill-fs roccia-kick-hard-gs", "snare": "roccia-snare-drill roccia-snare-tight",
              "hat": "roccia-hatclosed-zip roccia-hatclosed-snap", "open_hat": "roccia-hatopen-wash", "perc": "roccia-rim-wood"},
    "phonk": {"kick": "roccia-kick-hard-gs roccia-kick-knock-g", "snare": "roccia-phonksnare-crushed", "clap": "roccia-phonkclap-memphis",
              "hat": "roccia-noisehat-classic roccia-hatclosed-909"},
    "club": {"kick": "roccia-kick-thump-e roccia-kick-punch-f bd-haus", "snare": "roccia-clap-room roccia-clap-stack",
             "clap": "roccia-clap-room", "hat": "roccia-hatclosed-909 roccia-hatclosed-crisp",
             "open_hat": "roccia-hatopen-909 openhihat02-01 roccia-hatopen-wash"},
    "hard": {"kick": "roccia-hardtekk-kick-hard-g1 roccia-hardtekkkick-g1", "snare": "roccia-clap-gated", "clap": "roccia-clap-gated",
             "hat": "roccia-hatclosed-909", "open_hat": "roccia-hatopen-909 openhihat02-01"},
    "latin": {"kick": "roccia-kick-thump-e roccia-kick-punch-f", "snare": "roccia-snare-rimshot roccia-rim-amp roccia-timbale-hi-rim",
              "clap": "roccia-clap-stack", "hat": "roccia-hatclosed-snap roccia-hatclosed-tick",
              "perc": "roccia-shaker-cabasa roccia-noisehat-air"},
    "afro": {"kick": "roccia-kick-thump-e roccia-kick-punch-f", "snare": "roccia-perc-snap roccia-rim-wood",
             "clap": "roccia-perc-snap roccia-clap-room", "hat": "roccia-hatclosed-snap", "open_hat": "roccia-hatopen-909 openhihat02-01",
             "perc": "roccia-shaker-cabasa roccia-noisehat-air"},
    "break": {"kick": "roccia-kick-dusty-d roccia-kick-punch-f", "snare": "roccia-snare-ash roccia-snare-snap",
              "hat": "roccia-hatclosed-acoustic roccia-hatclosed-real", "open_hat": "roccia-hatopen-dusty"},
    "band": {"kick": "kick-snoff-vl4-rr1 ks-vl3-rr1", "snare": "sc-vl6-rr3 snare-center-vl36",
             "hat": "roccia-hatclosed-acoustic roccia-hatclosed-real", "open_hat": "roccia-hatopen-dusty"},
}
_ANY_KIT = {   # last resorts: the last names of each row ship with the package, so a bare install still has a full kit
    "kick": "roccia-kick-thump-e kick-1-real-layered-g1 roccia-hardtekk-kick-hard-g1",
    "snare": "roccia-snare-hard snare-3-tight-real frankensnare-sn-vl6-rr1", "clap": "roccia-clap-stack clap-1-group-real sample13-clap1",
    "hat": "roccia-hatclosed-909 hat-closed-1-real-tip sample17-clsdhat1", "tom": "midtom02-01 tom-3-linn-synth-c",
    "open_hat": "roccia-hatopen-wash hat-open-4-808-synth hat-open-1-real",
    "perc": "roccia-rim-wood sample09-rim1 roccia-perc-woodblock hat-closed-5-808-synth",
    "crash": "roccia-crash-rusty roccia-crash-909 crash-2-cymbals-a-due", "cowbell": "roccia-cowbell-clean-c5",
    "rim": "roccia-rim-wood snare-crossstick-vl13 sample09-rim1", "shaker": "roccia-shaker-cabasa roccia-noisehat-air",
    "conga": "roccia-perc-conga-pop roccia-perc-bongo-hi",
}
# Instrument word -> families of tuned one-shots ("piano-felt-f4", "piano-felt-g6": one family, several roots).
_FAMILIES = {
    "808": "roccia-808-saturated roccia-808-clean", "sub": "roccia-808-clean sh2-sub modbass-slowsub",
    "upright": "upright-pizz-meat double-bass-pizz bass-flatwound", "bass": "bass-finger-bb bass-flatwound upright-pizz-meat",
    "pick_bass": "bass-pick-bb bass-finger-bb", "synth_bass": "juno-bass jx-bass sh2-bass", "log_drum": "roccia-logdrum-classic",
    "piano": "piano-felt", "rhodes": "jx-keys jupiter-keys", "organ": "organ-drawbar jupiter-organ", "poly": "jx-poly juno-pw-pluck",
    "guitar": "guitar-gretsch guitar-archtop guitar-di", "strings": "jupiter-strings juno-strings", "brass": "jx-brass jupiter-brass",
    "sax": "sax-alto sax-tenor sax-baritone", "flute": "flute-nv flute-stac", "whistle": "beat-oneshots-whistle-final",
    "bells": "jd-bell tubular-bells", "vibraphone": "vibraphone marimba", "kalimba": "kalimba marimba", "pad": "juno-pad jupiter-pad",
    "dark_pad": "jd-dark-pad jupiter-pad", "synth": "jupiter-lead sh2-lead jx-lead", "pluck": "juno-pluck juno-pw-pluck",
    "cowbell": "roccia-cowbell-clean roccia-cowbell-dirty",
}
# Second choice when a named instrument is not installed: the nearest real thing before a synth.
_NEAREST = {"piano": ("rhodes", "vibraphone", "guitar"), "rhodes": ("piano", "organ", "vibraphone"), "guitar": ("pluck", "piano"),
            "strings": ("pad", "organ"), "choir": ("pad", "strings"), "sax": ("brass", "flute"),
            "flute": ("whistle", "sax"), "whistle": ("flute",), "kalimba": ("vibraphone", "pluck"), "bells": ("vibraphone", "pluck")}
_CHARACTER = {("808", "distorted"): "roccia-808-distorted", ("808", "clean"): "roccia-808-clean", ("808", "slide"): "roccia-808-glide",
              ("bass", "slide"): "roccia-808-glide", ("bass", "distorted"): "roccia-808-distorted",
              ("cowbell", "distorted"): "roccia-cowbell-dirty", ("guitar", "short"): "guitar-gretsch-mute",
              ("sax", "distorted"): "sax-alto-dirty", ("sax", "short"): "sax-tenor-staccato"}
_STARTER = {"bass": "roccia-hardtekk-bass-808-g1", "tuned": "synth-lead-1-ob8jump-held-g4"}
_BASSES = {"808", "sub", "bass", "upright", "pick_bass", "synth_bass", "log_drum"}
_RINGS = {"piano", "rhodes", "guitar", "bells", "vibraphone", "kalimba", "pluck", "cowbell"}          # they decay by themselves
_CENTRE = {"piano": 69, "rhodes": 66, "guitar": 64, "sax": 65, "flute": 76, "bells": 76, "cowbell": 70, "kalimba": 74, "brass": 63,
           "vibraphone": 74, "whistle": 81, "pluck": 72, "organ": 67, "strings": 70}
_BRASS = ("trumpet", "horn", "trombone")
_NAMES = {"dark_pad": "dark pad", "poly": "poly synth", "rhodes": "synth electric keys", "strings": "synth strings", "synth": "synth lead",
          "sub": "sub bass", "upright": "upright bass", "bass": "electric bass", "pick_bass": "picked bass", "synth_bass": "synth bass",
          "log_drum": "log drum", "bells": "bell"}
_COLOURS = {"dark": ("#6E63FF", "#B45CFF"), "aggressive": ("#FF5A4F", "#FF9A3D"), "sad": ("#4C8DFF", "#7FD0FF"),
            "happy": ("#FFC233", "#FF7D5C"), "club": ("#FF4FA3", "#9B5CFF"), "chill": ("#35C9A5", "#9BE36B"),
            "romantic": ("#FF6F91", "#FFB36B"), "": ("#3BA7FF", "#8C6BFF")}


@dataclass
class Loop:
    """Events of one part inside its own loop. Event: [step from the loop start, velocity 0..1, midi or None, steps or None]"""
    part: str
    bars: int
    events: list[list]
    mine: bool = False                 # performed by the user
    note: str = ""


@dataclass
class Notes:
    """What the caller tells the user."""
    from_voice: list[str] = field(default_factory=list)
    added: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    next: list[str] = field(default_factory=list)


# ------------------------------------------------------------------------------------------------------ public

def draft(report: dict, *, title: str, genre: str | None = None, bpm: float | None = None, key: str | None = None,
          bars: int = 8, choices: dict | None = None) -> dict:
    """Arrangement plus four lists of short facts: from_voice, added, assumptions, next. Deterministic, no render."""
    if not isinstance(bars, int) or isinstance(bars, bool) or not 2 <= bars <= 64:
        raise RocciaError("bars must be a whole number from 2 to 64", hint="8 is a good first loop")
    report = report if isinstance(report, dict) else {}
    picks = _choices(choices)
    told = Notes()
    read = style_from(report, picks["text"])
    sid = _style(genre, read, told)
    look, style, asked = LOOKS.get(sid, _BOOM), styles()[sid], _asked(read["directives"], picks)
    tempo, factor = _tempo(report, bpm, read["spoken"]["bpm"], style, read["directives"], told)
    style = {**style, "pace": _pace(style, tempo)}
    drums = _user_drums(report, picks["roles"], factor, bars)
    sung = _user_lines(report, picks["roles"], factor, bars, asked, told)
    name, scale, known = _key(report, key, read["spoken"]["key"], sung, style, told)
    _in_key(sung, report, scale, known, told)
    loops, swing = _drums(drums, look, style, asked, told)
    chords = _harmony(sung, scale, look, bars, tempo)
    loops += _band(sung, chords, loops, look, asked, told)
    form = _form(bars, asked)
    arrangement = _write(loops, form, look, style, asked, swing, tempo, told)
    arrangement = {"schema": "roccia.arrangement/1", "title": str(title or "").strip() or "Idea a voce", "bpm": tempo, "key": name,
                   "genre": style["base"], "bars": bars, **arrangement, "end": {"bar": bars, "tail_s": 1.5}, "meta": {
                       "voice_idea": {"file": "references/idea-1.wav", "report": "references/idea-1.json", "style": sid,
                                      "chords": _names_of(chords, scale), "from_voice": sorted({x.part for x in loops if x.mine})},
                       "roccia_scene": {k: {"title": t, "color": c} for k, _, _, t, c in form}}}
    _advise(read, sung, drums, told)
    return {"arrangement": arrangement, "from_voice": told.from_voice, "added": told.added, "assumptions": told.assumptions,
            "next": told.next}


# --------------------------------------------------------------------------------------------------- what was asked

def _word(value) -> str:
    return re.sub(r"[-\s]+", "_", str(value).strip().lower())


def _choices(choices: dict | None) -> dict:
    out = {"text": None, "without": set(), "roles": {}, "sounds": {}}
    for name, value in (choices or {}).items():
        name = _word(name)
        if name == "text":
            out["text"] = str(value)
        elif name == "without":
            words = value if isinstance(value, (list, tuple, set)) else re.split(r"[,;]", str(value))
            out["without"] = {p for w in words if str(w).strip() for p in _part_words(str(w))}
        elif name == "roles":
            rows = value.items() if isinstance(value, dict) else re.findall(r"([^=,;:{}]+)[=:]([^,;{}]+)", re.sub(r"[\"']", "", str(value)))
            out["roles"] = {str(k).strip(): _word(v) for k, v in rows}
        elif name in PARTS:
            out["sounds"][name] = str(value).strip()
        else:
            raise RocciaError(f"Unknown choice {name!r}", hint=f"Use text, without, roles, or a part: {', '.join(PARTS)}")
    wrong = set(out["roles"].values()) - {*PARTS, "drums", "vocal", "none"}
    if wrong:
        raise RocciaError(f"Unknown role {sorted(wrong)[0]!r}", hint=f"Use drums, none or one of {', '.join(PARTS)}")
    return out


def _part_words(word: str) -> set[str]:
    """ "hat", "open hat", "batteria": the parts or instruments a word stands for."""
    if (known := _word(word)) in {*PARTS, *_FAMILIES, "drums", "motif", "cymbal"}:
        return {known}
    found = {x["instrument"] for x in style_from({}, f"senza {word}")["directives"]["avoid"]}
    if not found:
        raise RocciaError(f"Unknown part {word.strip()!r}", hint=f"Use drums, an instrument or one of {', '.join(PARTS)}")
    return found


def _style(genre: str | None, read: dict, told: Notes) -> str:
    """Id in styles(). An explicit genre wins, but the base template stored in a project keeps the variant the words name."""
    top = read["candidates"][0]
    heard = top["variant"] or top["genre"]
    if not genre:
        if not read["clear"]:
            why = f" ({top['evidence'][0]})" if top["evidence"] else ""
            told.assumptions.append(f"Style is a guess: {top['name']}{why}")
        return heard
    word = _word(genre).replace("_", "-")
    if word in styles():
        return heard if top["variant"] and top["genre"] == word and top["score"] >= .4 else word
    named = style_from({}, str(genre))
    if named["directives"]["genres"]["wanted"]:
        return named["candidates"][0]["variant"] or named["candidates"][0]["genre"]
    try:
        near = genres.resolve(str(genre))[0]["id"]
    except genres.UnknownGenre:
        raise RocciaError(f"Unknown genre {genre!r}", hint="Use one of: " + ", ".join(sorted(styles()))) from None
    told.assumptions.append(f"No template for {str(genre).strip()}: used {styles()[near]['name'].split(' (')[0]}, the closest one")
    return near


def _asked(wants: dict, picks: dict) -> dict:
    """Directives reduced to what changes the draft."""
    said = {x.get("brass_voice", x["instrument"]) for x in wants["avoid"]}
    if said.intersection(_BRASS) and not any(x["instrument"] == "brass" for x in wants["instruments"]):
        said.add("brass")
    if "lead" in said:                                      # words never cancel a tune that was sung, only an added one
        said = said - {"lead"} | {"motif"}
    gone = said | picks["without"]
    for word, lanes in {"hat": ("open_hat",), "drums": DRUM_LANES, "snare": ("clap",), "lead": ("motif",)}.items():
        if word in gone:
            gone.update(lanes)
    return {"avoid": gone, "only": set((wants["only"] or {}).get("instruments", ())), "sounds": picks["sounds"],
            "want": [x for x in wants["instruments"] if x["instrument"] not in gone and x.get("brass_voice") not in gone],
            "density": (wants["density"] or {}).get("value"), "drums": {x["tag"] for x in wants["drums"]},
            "mood": [x["tag"] for x in wants["mood"]], "structure": [x["tag"] for x in wants["structure"]]}


def _allowed(part: str, asked: dict) -> bool:
    """May this part be ADDED? "solo piano" leaves out everything that is not named."""
    if part in asked["avoid"]:
        return False
    named = asked["only"]
    if not named:
        return True
    if part in DRUM_LANES:
        return "drums" in named or part in named
    if part == "bass":
        return bool(named & _BASSES)
    return bool(named - _BASSES - {*DRUM_LANES, "drums", "vocal"})


# ---------------------------------------------------------------------------------------------------- tempo and key

def _number(value) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) else None


def _tempo(report, given, spoken, style, wants, told) -> tuple[float, float]:
    """(bpm, factor for the performed beats). 71 heard for a trap is 142 with every beat counted twice."""
    heard = report.get("tempo") or {}
    value, trust = _number(heard.get("bpm")), _number(heard.get("confidence")) or 0.
    value = value if value and 20 <= value <= 400 else None
    performed = bool(report.get("drums") or report.get("melodies"))
    exact = heard.get("source") in ("click", "provided", "spoken")
    low, high = style["bpm"]
    if given and not 40 <= given <= 240:
        raise RocciaError(f"bpm must be from 40 to 240, not {given:g}", hint="Leave it out to use the tempo of the recording")
    if fixed := given or fixed_tempo(heard) or spoken:
        ratio = fixed / value if value and performed else 1.
        return round(float(fixed), 2), next((f for f in (2., .5) if abs(ratio / f - 1) < .08), 1.)
    if value and (trust >= MIN_BPM or performed):
        factor = 1.
        if not exact and not low * .97 <= value <= high * 1.03:
            factor = next((f for f in (2., .5) if low * .97 <= value * f <= high * 1.03), 2. if value < 40 else .5 if value > 240 else 1.)
        if factor != 1:
            told.assumptions.append(f"Counted the tempo as {round(value * factor)} BPM instead of {round(value)}, as {style['name']} does")
        elif trust < .5 and not exact:
            told.assumptions.append(f"Tempo is a guess: {round(value)} BPM")
        return (round(value * factor, 2) if exact else float(round(value * factor))), factor
    lean = {"slow": low, "fast": high}.get((wants["tempo"] or {}).get("value"))
    bpm = round((style["typical_bpm"] + lean) / 2 if lean else style["typical_bpm"])
    told.assumptions.append(f"No tempo in the recording: {bpm} BPM, usual for {style['name']}")
    return float(bpm), 1.


_MAJOR = (6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88)       # Krumhansl-Kessler key profiles
_MINOR = (6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17)


def _guess_key(lines: list[Loop]) -> str:
    weight = [0.] * 12
    for line in lines:
        for step, _, midi, dur in line.events:
            strong = step == line.events[0][0] or line.part == "bass" and step % BAR == 0
            weight[midi % 12] += (dur or 1) * (1.4 if strong else 1.)

    def fit(tonic: int, profile: tuple) -> float:
        mean, middle = sum(weight) / 12, sum(profile) / 12
        num = sum((weight[(tonic + i) % 12] - mean) * (profile[i] - middle) for i in range(12))
        return num / (math.sqrt(sum((w - mean) ** 2 for w in weight) * sum((p - middle) ** 2 for p in profile)) or 1.)
    _, tonic, mode = max((fit(t, p), -t, mode) for t in range(12) for mode, p in (("major", _MAJOR), ("minor", _MINOR)))
    return f"{_pitch(-tonic, mode == 'minor')} {mode}"


def _pitch(pc: int, minor: bool = False) -> str:
    """The usual name of a key or chord: Bb minor and Eb, but C# minor and G# minor."""
    return ("C C# D Eb E F F# G G# A Bb B" if minor else "C Db D Eb E F F# G Ab A Bb B").split()[pc % 12]


def _key(report, given, spoken, lines, style, told) -> tuple[str, tuple[int, str, list[int]], bool]:
    """(name, scale, True when it was given, said or clearly heard and is not our guess)."""
    heard = report.get("key") or {}
    sure = (_number(heard.get("confidence")) or 0.) >= MIN_KEY
    corrected = heard.get("key") if heard.get("source") == "provided" else None
    for name in (given, corrected, spoken, heard.get("key") if sure else None):
        if name:
            try:
                return name, parse_key(name), True
            except ValueError:
                if name == given:
                    raise RocciaError(f"Unknown key {given!r}", hint="Write it like 'A minor' or 'F# major'") from None
    if lines:
        name = _guess_key(lines)
        told.assumptions.append(f"Key is a guess from the sung notes: {name}")
    else:
        name = style["keys"][0]
        told.assumptions.append(f"No key in the recording: {name}, usual for {style['name']}")
    return name, parse_key(name), False


# ------------------------------------------------------------------------------------------------------ the grid

def _grid(steps: list[float]) -> tuple[float, float]:
    """(grid unit in steps, delay of the odd 16ths). Triplets win only when they explain the timing much better."""
    loose = [s for s in steps if abs(s - 4 * round(s / 4)) > .5]
    if len(loose) >= 3:
        straight = sum(abs(s - round(s)) for s in loose) / len(loose)
        triplet = sum(abs(s - round(s * .75) / .75) for s in loose) / len(loose)
        if straight > .15 and triplet < .55 * straight:
            return 4 / 3, 0.
    odd = [s % 2 - 1 for s in steps if .6 < s % 2 < 1.5]
    if len(odd) >= 3 and .1 <= (mid := median(odd)) <= .45 and sum(abs(o - mid) < .15 for o in odd) >= .6 * len(odd):
        return 1., round(mid, 2)
    return 1., 0.


def _snap(step: float, unit: float, swing: float, lean: float = 0.) -> int | float:
    """Nearest grid point. `lean` pulls weak 16ths towards the 8ths: a hummed onset is never exact."""
    if unit != 1:
        return round(round(step / unit) * unit, 3)
    points = [math.floor(step) + i for i in range(-1, 3)]
    return min(points, key=lambda p: (abs(step - p - (swing if p % 2 else 0)) + (lean if p % 2 else 0), p))


def _even(n: int, limit: int) -> int:
    """Loops of 1, 2, 4, 8 bars repeat evenly."""
    size = 1
    while size < n:
        size *= 2
    while size > limit:
        size //= 2
    return size


# ------------------------------------------------------------------------------------------------------ mouth drums

@dataclass
class Kit:
    bars: int = 0
    lanes: dict[str, dict[float, float]] = field(default_factory=dict)       # lane -> {step in the loop: velocity}
    swing: float = 0.
    triplet: bool = False


def _raw_hits(part: dict, role: str | None, factor: float) -> list[tuple[float, str, float]]:
    out = []
    for hit in part.get("hits") or []:
        beat, kind = _number(hit[0]), str(hit[1])
        vel, sure = (_number(hit[2]) if len(hit) > 2 else None), (_number(hit[3]) if len(hit) > 3 else None)
        if beat is not None and (1. if sure is None else sure) >= MIN_HIT:
            out.append((beat * 4 * factor, kind, vel or .7))
    if not part.get("hits"):
        # A compact grid has no confidence values. Never restore rejected hits from it.
        level = {"x": 1., "o": .78, "g": .45}
        out = [((b * BAR + i) * factor, kind, level[c]) for kind, rows in (part.get("pattern16") or {}).items()
               for b, row in enumerate([rows] if isinstance(rows, str) else rows or []) for i, c in enumerate(row[:BAR]) if c in level]
    if role in DRUM_LANES:
        out = [(s, role, v) for s, _, v in out]
    return [(s, "perc" if k == "other" else k, v) for s, k, v in out if k in DRUM_LANES or k == "other"]


def _segments(report: dict) -> dict[str, dict]:
    return {str(s.get("id")): s for s in report.get("segments") or [] if isinstance(s, dict)}


def _trust(part: dict) -> float:
    value = _number(part.get("confidence"))
    return 1. if value is None else value


def has_performance(report: dict) -> bool:
    """Use the writer's thresholds before proposing a draft. No casting or quantisation."""
    return (any(_trust(p) >= MIN_LINE and p.get("notes") for p in report.get("melodies") or [])
            or any(_trust(p) >= MIN_HIT and _raw_hits(p, None, 1.) for p in report.get("drums") or []))


def _user_drums(report: dict, roles: dict, factor: float, limit: int) -> Kit:
    """One kit from every mouth-drum segment: the fullest one first, the others fill the lanes it lacks."""
    segments, takes = _segments(report), []
    for part in report.get("drums") or []:
        sid = str(part.get("segment"))
        role = roles.get(sid) or segments.get(sid, {}).get("role")
        trust = _number(part.get("confidence"))
        if role == "none" or (1. if trust is None else trust) < MIN_HIT:
            continue
        if hits := _raw_hits(part, role, factor):
            takes.append((len({k for _, k, _ in hits}), trust or 0., len(hits), hits))
    kit = Kit()
    for _, _, _, hits in sorted(takes, key=lambda t: t[:3], reverse=True):
        got = _one_take(hits, limit)
        new = {k: v for k, v in got.lanes.items() if k not in kit.lanes}
        if not kit.lanes:
            kit = got
        elif new:
            size = max(kit.bars, got.bars)
            kit.lanes = {**_repeat(kit.lanes, kit.bars, size), **_repeat(new, got.bars, size)}
            kit.bars = size
    return kit


def _repeat(lanes: dict, bars: int, size: int) -> dict:
    return {k: {s + r * bars * BAR: v for r in range(size // bars) for s, v in hits.items()} for k, hits in lanes.items()}


def _one_take(hits: list, limit: int) -> Kit:
    unit, swing = _grid([s for s, _, _ in hits])
    late = median([s - _snap(s, unit, swing) - (swing if _snap(s, unit, swing) % 2 == 1 else 0) for s, _, _ in hits])
    placed: dict[str, dict[float, float]] = defaultdict(dict)
    pickup: list[tuple[str, float, float]] = []
    for step, kind, vel in hits:
        at = _snap(step - late, unit, swing)
        if at < 0:
            pickup.append((kind, at, vel))
        else:
            placed[kind][at] = max(vel, placed[kind].get(at, 0))
    if not placed:
        return Kit()
    size = max(int(s // BAR) for lane in placed.values() for s in lane) + 1
    if size > 1 and all(s <= (size - 1) * BAR for lane in placed.values() for s in lane):     # the closing hit is the next beat 1
        size -= 1
        placed = {k: {s: v for s, v in lane.items() if s < size * BAR} for k, lane in placed.items()}
    lanes = _agree({k: v for k, v in placed.items() if v}, size)
    loop = _even(size, limit)
    order = [b if b < size else (b % 2 if size > 2 else 0) for b in range(loop)]              # 3 bars sung: 1 2 3 2
    lanes = {k: {n * BAR + s - b * BAR: v for n, b in enumerate(order) for s, v in lane.items() if s // BAR == b}
             for k, lane in lanes.items()}
    if all(_steady(lane, loop) for lane in lanes.values()):
        loop, lanes = 1, {k: {s: v for s, v in lane.items() if s < BAR} for k, lane in lanes.items()}
    if pickup and loop == 1:                                              # heard once, so not in every bar
        loop, lanes = min(4, limit), _repeat(lanes, 1, min(4, limit))
    for kind, at, vel in pickup:                                          # before beat 1 is the end of the loop
        if at >= -HALF:
            lanes.setdefault(kind, {})[loop * BAR + at] = vel
    return Kit(loop, {k: _dynamics(v) for k, v in lanes.items() if v}, swing, unit != 1)


def _steady(lane: dict, bars: int) -> bool:
    return all({s % BAR for s in lane if s // BAR == b} == {s for s in lane if s < BAR} for b in range(1, bars))


def _agree(lanes: dict, bars: int) -> dict:
    """Three bars or more of nearly the same groove: a hit missing or extra in one bar only is a slip of the ear."""
    if bars < 3:
        return lanes
    out = {}
    for name, lane in lanes.items():
        count: dict[float, list[float]] = defaultdict(list)
        for step, vel in lane.items():
            count[step % BAR].append(vel)
        steady = {s for s, v in count.items() if len(v) >= .7 * bars}
        if steady and sum(len(count[s]) for s in steady) >= .75 * len(lane):
            lane = {**{b * BAR + s: median(count[s]) for b in range(bars) for s in steady}, **lane}
            lane = {s: v for s, v in lane.items() if s % BAR in steady or len(count[s % BAR]) > 1 or s // BAR == bars - 1}
        out[name] = lane
    return out


def _dynamics(lane: dict) -> dict:
    """Keep accents and ghost notes, lift the whole lane to a playing level."""
    top = sorted(lane.values())[int(.8 * (len(lane) - 1))] or 1.
    return {s: round(min(1., max(.3, v / top)), 2) for s, v in sorted(lane.items())}


# ---------------------------------------------------------------------------------------------------- the drum part

_LANE_KEYS = {"kick": ("kick", "kick_running", "tamborzao_low", "taiko"), "snare": ("snare", "clap", "snap", "snare_running"),
              "hat": ("hat", "hat_closed", "hat_8_swung", "hat_16", "hat_running", "pulse"),
              "open_hat": ("hat_open", "hat_open_offbeat", "hat_offbeat"),
              "perc": ("shaker", "cabasa", "shaker_16", "rim_332", "rim", "conga")}
_WITH_PERC = {"afrobeats", "amapiano", "afro-house", "reggaeton-dembow", "baile-funk", "uk-garage"}


def _template(style: dict, lane: str) -> dict[float, float]:
    """The style's own pattern for a lane: one bar, two for hats that have two. {} when it has none."""
    text = next((style["drums"][k] for k in _LANE_KEYS[lane] if k in style["drums"]), "")
    texts = [text] if isinstance(text, str) else text[:2 if lane == "hat" else 1]
    soft = .85 if lane == "hat" else 1.                                    # eighths between the beats, as a hand plays them
    steps = {b * BAR + s: round(v * (1 if s % 4 == 0 else soft), 2) for b, t in enumerate(texts) for s, v in _steps(t)}
    if style.get("pace") == 2:                                             # two bars of the pattern in one slow bar
        steps = {(s + shift) / 2: v for shift in ((0, BAR) if len(texts) == 1 else (0,)) for s, v in steps.items()}
    return dict(sorted(steps.items()))


def _pace(style: dict, bpm: float) -> int:
    """2 when a half-time style (snare on beat 3) is played at half its count: a trap at 80 has its snare on 2 and 4."""
    low, high = style["bpm"]

    def far(x: float) -> float:
        return max(math.log2(low / x), math.log2(x / high), 0.)
    return 2 if list(_template(style, "snare")) == [8] and far(bpm) - far(bpm * 2) > .15 else 1


def _steps(pattern: str) -> list[tuple[int, float]]:
    return [(i, {"x": 1., "o": .78, "g": .45}[c]) for i, c in enumerate(pattern[:BAR]) if c in "xog"]


def _missing_lanes(kit: Kit, style: dict, asked: dict) -> dict[str, dict[float, float]]:
    """What the user did not perform, from the template, out of the way of what they did."""
    tags, mine = asked["drums"], kit.lanes
    add = {lane: _template(style, lane) for lane in _LANE_KEYS}
    if "four_on_floor" in tags:
        add["kick"] = {s: 1. for s in (0, 4, 8, 12)}
    if "half_time" in tags:
        add["snare"] = {8: 1.}
    if "offbeat" in tags:
        add["hat"], add["open_hat"] = {}, {s: .8 for s in (2, 6, 10, 14)}
    if "triplets" in tags or kit.triplet:
        add["hat"] = {round(i * 4 / 3, 3): .6 if i % 3 else 1. for i in range(12)}
    if style["id"] not in _WITH_PERC and asked["density"] != "full":
        add["perc"] = {}
    if asked["density"] == "sparse":
        add["perc"], add["open_hat"] = {}, {}
        if len([s for s in add["hat"] if s < BAR]) > 8:
            add["hat"] = {s: v for s, v in add["hat"].items() if s % 4 == 0}
    if any(k in mine for k in ("snare", "clap")) and "kick" not in mine and "four_on_floor" not in tags:
        taken = {s % BAR for k in ("snare", "clap") for s in mine.get(k, {})}
        add["kick"] = {s: v for s, v in add["kick"].items() if s not in taken}
    if "hat" in mine and add["open_hat"].keys() <= {s % BAR for s in mine["hat"]}:
        add["open_hat"] = {}                                              # the same offbeat twice
    for lane in ("kick", "hat", "open_hat", "perc", "snare"):
        if lane in mine or lane == "snare" and "clap" in mine:
            add[lane] = {}
    return {k: v for k, v in add.items() if v and _allowed(k, asked)}


def _under_the_clap(kit: Kit, style: dict, asked: dict) -> list[float]:
    """Beats where a four-on-the-floor kick could not be heard: a mouth makes one sound at a time, "boom tss cla tss"."""
    floor, kick = [0, 4, 8, 12], kit.lanes.get("kick", {})
    if not kick or any(s % BAR not in floor for s in kick):
        return []
    if "four_on_floor" not in asked["drums"] and sorted(_template(style, "kick")) != floor:
        return []
    other = {s for lane, steps in kit.lanes.items() if lane != "kick" for s in steps}
    missing = [b * BAR + s for b in range(kit.bars) for s in floor if b * BAR + s not in kick]
    return missing if other.issuperset(missing) else []


def _drums(kit: Kit, look: Look, style: dict, asked: dict, told: Notes) -> tuple[list[Loop], float]:
    dropped = [k for k in kit.lanes if k in asked["avoid"] and "drums" not in asked["avoid"]]
    if dropped:
        told.assumptions.append(f"Left out the {_and([_SPOKEN.get(k, k) for k in dropped])} heard in the mouth drums: the words say so")
    kit.lanes = {k: v for k, v in kit.lanes.items() if k not in dropped}
    loops = [Loop(k, kit.bars, [[s, v, None, None] for s, v in lane.items()], True) for k, lane in kit.lanes.items()]
    if loops:
        told.from_voice.append(f"Drums: {_and([_SPOKEN.get(x.part, x.part) for x in loops])}, {_bars(kit.bars)}, "
                               f"{sum(len(x.events) for x in loops)} hits from the mouth drums")
    if hidden := _under_the_clap(kit, style, asked):
        kick = next(x for x in loops if x.part == "kick")
        kick.events = sorted([*kick.events, *([s, .9, None, None] for s in hidden)])
        told.added.append("Kick under the snare: a mouth makes one sound at a time, this style has it on every beat")
    swing = kit.swing if kit.lanes else look.swing
    if "swing" in asked["drums"]:
        swing = max(swing, .25)
    for lane, steps in _missing_lanes(kit, style, asked).items():
        loops.append(Loop(lane, int(max(steps) // BAR) + 1, [[s, v, None, None] for s, v in steps.items()]))
    return loops, 0. if kit.triplet else swing


def _and(words: list[str]) -> str:
    return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]


def _bars(n: int) -> str:
    return f"{n} bar" + ("s" if n > 1 else "")


# ---------------------------------------------------------------------------------------------------- sung lines

def _role_of(part: dict, segment: dict, roles: dict) -> str:
    said = roles.get(str(part.get("segment"))) or part.get("role") or segment.get("role")
    if said in ("bass", "lead", "chords", "none"):
        return said
    # Nobody said what it is. Only a line that stays really low is a bass: hummed melodies sit low too.
    pitches = [n[1] for n in part.get("notes") or []]
    return "bass" if pitches and median(pitches) < 43 else "lead"


def _user_lines(report: dict, roles: dict, factor: float, limit: int, asked: dict, told: Notes) -> list[Loop]:
    segments = _segments(report)
    found: dict[str, list[tuple[float, Loop]]] = defaultdict(list)
    for part in report.get("melodies") or []:
        trust = _trust(part)
        role = _role_of(part, segments.get(str(part.get("segment")), {}), roles)
        if role == "none" or role in asked["avoid"] or trust < MIN_LINE:
            continue
        if line := _line(part.get("notes") or [], role, factor, limit, told):
            found[role].append((trust, line))
    out = []
    for role, takes in found.items():
        best = max(takes, key=lambda t: (round(t[0], 2), len(t[1].events)))[1]
        other = next((x for _, x in takes if x is not best and not _retake(best, x)), None)
        if role == "lead" and other and 2 * max(best.bars, other.bars) <= limit:
            size = max(best.bars, other.bars)                             # two different phrases: one answers the other
            first, second = (_stretch(x, size) for _, x in takes if x is best or x is other)
            best = Loop(role, 2 * size, first.events + [[s + size * BAR, v, m, d] for s, v, m, d in second.events], True)
        out.append(best)
    return sorted(out, key=lambda x: x.part)


def _retake(a: Loop, b: Loop) -> bool:
    """The same phrase sung twice, maybe in another octave."""
    mine, theirs = ([(e[0], e[2] % 12) for e in x.events] for x in (a, b))
    near = sum(any(abs(s - t) <= 1 and p == q for t, q in theirs) for s, p in mine)
    return near >= .6 * min(len(mine), len(theirs))


def _stretch(line: Loop, bars: int) -> Loop:
    return Loop(line.part, bars, [[s + r * line.bars * BAR, v, m, d] for r in range(bars // line.bars) for s, v, m, d in line.events], True)


def _line(notes: list, role: str, factor: float, limit: int, told: Notes) -> Loop | None:
    rows = sorted([n[0] * 4 * factor, int(round(n[1])), n[2] * 4 * factor, (_number(n[3]) if len(n) > 3 else None) or .8]
                  for n in notes if len(n) > 2 and _number(n[0]) is not None and _number(n[1]) and _number(n[2]))
    rows = [r for r in rows if r[2] >= .4 or not any(q is not r and abs(r[0] - q[0]) < 1.2 and abs(r[1] - q[1]) <= 2 for q in rows)]
    if not rows:
        return None
    unit, swing = _grid([r[0] for r in rows])
    placed: dict[float, tuple] = {}
    for step, midi, length, vel in rows:
        at = _snap(step, unit, swing, lean=.15)
        if at in placed and at + 1 not in placed and length > .8:
            at += 1
        if at not in placed or length > placed[at][2]:
            placed[at] = (midi, vel, length)
    if max(placed) < 0:
        placed = {s + BAR: v for s, v in placed.items()}
    body = sorted(s for s in placed if s >= 0)
    size = int(body[-1] // BAR) + 1
    home = (size - 1) * BAR
    if size > 1 and size % 2 and [s for s in body if s >= home] == [home] and placed[home][0] % 12 == placed[body[0]][0] % 12:
        size -= 1                                                         # the last note is the first of the next round
    loop = _even(size, limit)
    if size > loop:
        told.assumptions.append(f"Kept the first {_bars(loop)} of the {_SPOKEN.get(role, role)} ({size} sung)")
    return Loop(role, loop, _round(placed, loop * BAR), True)


def _round(placed: dict[float, tuple], end: int) -> list[list]:
    """Notes in loop order, one at a time. A pickup before beat 1 moves to the end of the loop."""
    starts = sorted(s for s in placed if s < end)
    top = sorted(placed[s][1] for s in starts)[int(.8 * (len(starts) - 1))]
    events = []
    for i, s in enumerate(starts):
        midi, vel, length = placed[s]
        room = (starts[i + 1] if i + 1 < len(starts) else end + min(0, starts[0])) - s
        length = room if room - length < 1 else length                    # a breath shorter than a 16th is legato
        events.append([s % end, round(min(1., max(.45, vel / top)), 2), midi, round(max(.75, min(length, room)), 2)])
    return _unjump(sorted(events))


def _unjump(events: list) -> list:
    """One note an octave away from both neighbours is the pitch tracker, not the singer."""
    for i in range(1, len(events) - 1):
        here, near = events[i][2], (events[i - 1][2], events[i + 1][2])
        for move in (12, -12):
            if all(abs(here - n) >= 10 and abs(here + move - n) <= 4 for n in near):
                events[i][2] = here + move
                break
    return events


def _in_key(lines: list[Loop], report: dict, scale: tuple, known: bool, told: Notes) -> None:
    """A line sung in another key moves as a whole: nobody hums "in A minor" without hearing an A first. Wrong notes go to
    the nearest note of the key, only when the ear is sure and few notes disagree. Then the octave."""
    tonic, mode, pcs = scale
    allowed = set(pcs) | ({(tonic - 1) % 12} if mode == "minor" else set())         # the leading note belongs to minor
    trust = [_number(m.get("confidence")) for m in report.get("melodies") or []]
    sure = known and max([v for v in trust if v is not None], default=.7) >= .5
    for line in lines:
        what = _SPOKEN.get(line.part, line.part)
        if known and (move := _shift_to(line, pcs)):
            for e in line.events:
                e[2] += move
            told.assumptions.append(f"The {what} was sung {abs(move)} semitone{'s' * (abs(move) > 1)} "
                                    f"{'below' if move > 0 else 'above'} the key: moved as a whole, same tune")
        wrong = [e for e in line.events if e[2] % 12 not in allowed]
        if wrong and sure and sum(e[3] for e in wrong) <= .25 * sum(e[3] for e in line.events):
            for e in wrong:
                e[2] += min((-1, 1), key=lambda d: ((e[2] + d) % 12 not in allowed, d))
            told.assumptions.append(f"Moved {len(wrong)} {what} note{'s' if len(wrong) > 1 else ''} into the key")
        elif wrong:
            told.assumptions.append(f"The {what} leaves the key in places: kept as sung")
        _octave(line, {"bass": 36.5, "chords": 57}.get(line.part, 69))
        pitches = [e[2] for e in line.events]
        told.from_voice.append(f"{what.capitalize()}: {len(pitches)} note{'s' * (len(pitches) != 1)}, {_bars(line.bars)}, "
                               f"{midi_to_note(min(pitches))} to {midi_to_note(max(pitches))}")


def _shift_to(line: Loop, pcs) -> int:
    """Semitones that bring the whole line into the key, 0 unless it clearly sits in another one."""
    total = sum(e[3] for e in line.events)
    if len(line.events) < 4 or not total:
        return 0
    inside = {t: sum(e[3] for e in line.events if (e[2] + t) % 12 in pcs) / total for t in range(-5, 7)}
    best = max(inside, key=lambda t: (inside[t], -abs(t)))
    return best if inside[0] < .75 and inside[best] > .93 else 0


def _octave(line: Loop, centre: float) -> None:
    """Whole octaves only: a hummed bass goes down to a bass, a melody up where it is heard over the drums."""
    pitches = [e[2] for e in line.events]
    move = 12 * round((centre - median(pitches)) / 12)
    while line.part == "bass" and min(pitches) + move < 28:
        move += 12
    for e in line.events:
        e[2] += move


# --------------------------------------------------------------------------------------------------------- harmony

@dataclass(frozen=True)
class Chord:
    root: int
    tones: tuple[int, ...]             # pitch classes, root first


def _chord(scale: tuple, degree: int, seventh: bool = False) -> Chord:
    pcs = scale[2]
    tones = tuple(pcs[(degree + i) % 7] for i in ((0, 2, 4, 6) if seventh else (0, 2, 4)))
    return Chord(tones[0], tones)


def _chord_name(chord: Chord, scale: tuple) -> str:
    gaps = tuple((t - chord.root) % 12 for t in chord.tones)
    kind = {(0, 4, 7): "", (0, 3, 7): "m", (0, 3, 6): "dim", (0, 4, 8): "aug"}.get(gaps[:3], "sus")
    around = (scale[0] * 7 + (-3 if scale[1] in ("minor", "phrygian", "dorian", "aeolian") else 0)) % 12    # sharps in the key
    root = "C C# D D# E F F# G G# A A# B".split()[chord.root % 12] if 1 <= around <= 6 else _pitch(chord.root, kind in ("m", "dim"))
    return root + kind + ({10: "7", 11: "maj7", 9: "dim7"}.get(gaps[3], "") if len(gaps) > 3 else "")


def _fit(chord: Chord, notes: list[tuple[float, float, int]], lowest: list[tuple[float, float, int]]) -> float:
    """How well one bar of melody (and bass) sits on a chord. A long note a semitone above a chord tone is the clash."""
    value = 0.
    for step, dur, midi in notes:
        weight = min(dur, 8) * (1.4 if step % 8 == 0 else 1.15 if step % 4 == 0 else 1.)
        if midi % 12 in chord.tones[:3]:
            value += weight
        else:
            value += weight * (-1. if any((midi - t) % 12 == 1 for t in chord.tones[:3]) else .1)
    for step, dur, midi in lowest:
        weight = min(dur, 8) * (2.5 if step % BAR == 0 else 1.3 if step % 8 == 0 else .7)
        place = chord.tones.index(midi % 12) if midi % 12 in chord.tones[:3] else 3
        value += weight * (1., .15, .3, -.8)[place]
    return value


def _in_half(line: Loop | None, half: int) -> list[tuple[float, float, int]]:
    """[(step in the bar, length inside it, midi)] of what sounds in one half bar of the song."""
    if not line:
        return []
    start, out = half * HALF % (line.bars * BAR), []
    for s, _, m, d in line.events:
        a, b = max(s, start), min(s + d, start + HALF)
        if b - a > .5:
            out.append((a % BAR, b - a, m))
    return out


def _harmony(lines: list[Loop], scale: tuple, look: Look, bars: int, bpm: float) -> list[Chord]:
    """Two entries a bar, usually the same chord: a loop of 4 bars, or as long as the sung line. Sung notes decide, the
    style only fills silence."""
    by = {x.part: x for x in lines}
    lead, low = by.get("lead"), by.get("bass") or by.get("chords")
    size = min(bars, max([4] + [x.bars for x in lines]))
    turn = look.turn_major if scale[1] in ("major", "lydian", "mixolydian") else look.turn
    degrees = [turn[(i // 4 if bpm > 150 else i // 2) % len(turn)] for i in range(2 * size)]
    if lines:
        options = [_chord(scale, d) for d in range(7)]
        fits = [[_fit(c, _in_half(lead, h), _in_half(low, h)) / 8 for c in options] for h in range(2 * size)]
        degrees = _path(fits, options, degrees, low is not None)
    chords = []
    for h, d in enumerate(degrees):
        chord = _chord(scale, d, look.seventh)
        rubs = look.seventh and any((m - chord.tones[3]) % 12 in (1, 11) for near in (h, h ^ 1) if degrees[near] == d
                                    for _, dur, m in _in_half(lead, near) + _in_half(low, near) if dur >= 1.5)
        chords.append(_chord(scale, d) if rubs else chord)
    return chords


def _path(fits: list[list[float]], options: list[Chord], usual: list[int], bass: bool) -> list[int]:
    """Best chord sequence: fit first, then a move from bar to bar, home on bar 1. Inside a bar it changes only for a
    good reason, and a sung bass is a better reason than a melody."""
    def taste(half: int, d: int) -> float:
        dim = (options[d].tones[2] - options[d].root) % 12 == 6
        return (-.6 if dim else 0.) + (.35 if d == half == 0 else 0.) + (.1 if d == usual[half] else 0.)

    def step(half: int, before: int, d: int) -> float:
        if half % 2:
            return 0. if before == d else -.45 if bass else -.8
        return -.25 if before == d and not bass else 0.
    best = [(fits[0][d] + taste(0, d), [d]) for d in range(7)]
    for h in range(1, len(fits)):
        came = [max(((v + step(h, path[-1], d), path) for v, path in best), key=lambda t: t[0]) for d in range(7)]
        best = [(v + fits[h][d] + taste(h, d), [*path, d]) for d, (v, path) in enumerate(came)]
    return max(best, key=lambda t: t[0])[1]


def _names_of(chords: list[Chord], scale: tuple) -> list[str]:
    """One text a bar: "Am7", or "F G" when it changes on beat 3."""
    names = [_chord_name(c, scale) for c in chords]
    return [names[i] if names[i] == names[i + 1] else f"{names[i]} {names[i + 1]}" for i in range(0, len(names), 2)]


def _voicing(chords: list[Chord], ceiling: float) -> list[list[int]]:
    """Close positions around middle C, each as near as possible to the one before, under the melody."""
    middle, out = min(60., ceiling - 5), []

    def cost(notes: list[int]) -> float:
        move = sum(min(abs(n - p) for p in out[-1]) for n in notes) if out else 0
        tight = sum(b - a == 1 for a, b in zip(notes, notes[1:], strict=False))
        return move + .6 * abs(sum(notes) / len(notes) - middle) + 3 * max(0, notes[-1] - ceiling) + 2 * tight
    for chord in chords:
        out.append(min((sorted(low + (t - low) % 12 for t in chord.tones) for low in range(50, 63)), key=cost))
    return out


# ------------------------------------------------------------------------------------------------- added notes

def _bass_steps(kick: Loop | None, bar: int, line: str) -> list[tuple[float, float]]:
    if line != "kick":
        return _steps(line)
    hits = sorted((e[0] % BAR, e[1]) for e in kick.events if e[0] // BAR == bar % kick.bars) if kick else []
    out: list = []
    for step, vel in hits:
        if vel >= .5 and (not out or step - out[-1][0] >= 2):
            out.append((step, vel))
    if not out:
        return [(0, 1.), (8, .8)]
    return out[:4] if out[0][0] < 4 else [(0, 1.), *out[:3]]


def _bass_line(chords: list[Chord], drums: list[Loop], look: Look) -> Loop:
    """Roots, with the kick where the style wants it, a fifth now and then on the way to the next chord."""
    kick = next((x for x in drums if x.part == "kick"), None)
    size = max(len(chords) // 2, kick.bars if kick and look.line == "kick" else 1)
    events = []
    for bar in range(size):
        steps = _bass_steps(kick, bar, look.line)
        for i, (s, v) in enumerate(steps):
            half = 2 * bar + (s >= HALF)
            chord, after = chords[half % len(chords)], chords[(2 * bar + 2) % len(chords)]
            root = 28 + (chord.root - 28) % 12
            root += 12 if root < 30 else 0                                # under 45 Hz small speakers play nothing
            room = (steps[i + 1][0] if i + 1 < len(steps) else BAR + (steps[0][0] if bar + 1 < size else 0)) - s
            leaves = look.line == "kick" and i and i == len(steps) - 1 and s >= 10 and bar % 2 and chord.root != after.root
            fifth = root + 7 if root + 7 <= 43 else root - 5
            midi = fifth if leaves and (chord.tones[2] - chord.root) % 12 == 7 and fifth >= 30 else root
            events.append([bar * BAR + s, round(.8 + .2 * v, 2), midi, min(room, 12)])
    return Loop("bass", size, events)


def _agreeing(events: list, sung: list[Loop]) -> list:
    """The chord without the notes a semitone (and octaves) over a long sung bass note, or under a long sung melody note."""
    def rubs(e: list, part: str, note: list, span: int) -> bool:
        low, high = (note[2], e[2]) if part == "bass" else (e[2], note[2])
        start = e[0] % span
        return high > low and (high - low) % 12 == 1 and min(start + e[3], note[0] + note[3]) - max(start, note[0]) >= 1.5
    held = [(x.part, n, x.bars * BAR) for x in sung for n in x.events if n[3] >= 2]
    fine = [not any(rubs(e, *h) for h in held) for e in events]
    size = Counter(e[0] for e, ok in zip(events, fine, strict=True) if ok)
    return [e for e, ok in zip(events, fine, strict=True) if ok or size[e[0]] < 2]    # two notes still say the chord, one does not


def _chord_part(chords: list[Chord], look: Look, sung: list[Loop], riff: bool) -> Loop:
    lead = next((x for x in sung if x.part == "lead"), None)
    ceiling = min(e[2] for e in lead.events) if lead else 69
    events = []
    voices = _voicing(chords, max(58., min(69., ceiling)))
    for bar in range(len(voices) // 2):
        halves = voices[2 * bar:2 * bar + 2]
        if riff:                                  # "col giro di piano" and no melody sung: the chords played as a figure
            for s, v, i, d in ((0, 1., 0, 3), (3, .7, 1, 3), (6, .8, 2, 2), (8, .9, 3, 3), (11, .7, 2, 3), (14, .75, 1, 2)):
                notes = halves[s >= HALF]
                events.append([bar * BAR + s, v, (*notes[:3], notes[0] + 12)[i] + (12 if voices[0][0] < 55 else 0), d])
            continue
        steps = _steps(look.comp)
        if halves[0] != halves[1] and not any(s in (HALF, HALF + 1, HALF + 2) for s, _ in steps):
            steps = sorted([*steps, (HALF, .9)])
        for i, (s, v) in enumerate(steps):
            notes = halves[s >= HALF]
            room = (steps[i + 1][0] if i + 1 < len(steps) else BAR) - s
            length = min(room, 2.) if look.comp.startswith(".") else room - .25
            events += [[bar * BAR + s, round(v * (1. if n == notes[-1] else .88), 2), n, length] for n in notes]
    return Loop("chords", len(voices) // 2, events if riff else _agreeing(events, sung), note="riff" if riff else "")


def _motif(chords: list[Chord]) -> Loop:
    """A few chord tones with a lot of space: a placeholder that asks for a melody, not one that fills the song."""
    events, last = [], 72
    for bar in range(len(chords) // 2):
        for i, (s, d) in enumerate(((0, 3), (3, 3), (6, 6)) if bar % 2 == 0 else ((4, 4), (10, 6))):
            chord, aim = chords[2 * bar + (s >= HALF)], last + (3 if (bar + i) % 3 == 0 else -2)
            last = min((m for m in range(66, 80) if m % 12 in chord.tones[:3] and m != last), key=lambda m: (abs(m - aim), m))
            events.append([bar * BAR + s, .75 if i else .95, last, d])
    return Loop("motif", len(chords) // 2, events)


def _band(sung: list[Loop], chords: list[Chord], drums: list[Loop], look: Look, asked: dict, told: Notes) -> list[Loop]:
    """The tuned parts: what was sung, then bass, chords and a short motif where nothing was."""
    by = {x.part: x for x in sung}
    lead, bass = by.get("lead"), by.get("bass")
    sparse = asked["density"] == "sparse"
    figure = not lead and any(x["role"] == "lead" and x["instrument"] in _FAMILIES.keys() - _BASSES for x in asked["want"])
    out = [x for x in (lead, bass) if x]
    if not bass and _allowed("bass", asked):
        out.append(_bass_line(chords, drums, look))
    if _allowed("chords", asked) and ("chords" in by or not (sparse and lead) or any(x["role"] == "chords" for x in asked["want"])):
        out.append(_chord_part(chords, look, [x for x in sung if x.part in ("lead", "bass")], figure))
    if not (lead or figure or sparse or asked["only"]) and _allowed("lead", asked) and _allowed("motif", asked):
        out.append(_motif(chords))
    if "chords" in by:
        told.assumptions.append("Read the sung chord line as the roots of the chords")
    return out


# ------------------------------------------------------------------------------------------------------ sounds

@lru_cache(maxsize=2)
def _shelf(key: tuple) -> tuple[list[tuple[str, dict]], dict[str, list[tuple[float, dict]]]]:
    """Free one-shots that are really on disk: (every one by name, the tuned ones by family)."""
    from ..sounds.policy import is_free
    rows, families = [], defaultdict(list)
    for row in library._load()["rows"]:
        s = row["sound"]
        if row["ix"] not in ("pack", "starter") or row["pack"] == "presets" or s["kind"] != "oneshot" \
                or not is_free(s.get("licence"), s.get("music_use")):
            continue
        name = re.sub(r"[/_ ]+", "-", row["id"].lower())
        rows.append((name, row))
        if s.get("root_midi") is not None and (stem := re.fullmatch(r"(.+)-[a-g][sb#]?-?\d", name)):
            families[stem[1]].append((float(s["root_midi"]), row))
    rows.sort(key=lambda r: (r[1]["ix"] == "starter", r[0]))
    return rows, dict(families)


def _sounds():
    cache = library._load()
    return _shelf((cache["key"], len(cache["rows"])))


def _one(names: str) -> dict | None:
    for want in names.split():
        for name, row in _sounds()[0]:
            if name == want or name.endswith("-" + want):
                return row
    return None


def _family(names: str, centre: float) -> dict | None:
    """The member whose own pitch is nearest to the part: a sample moved over an octave stops sounding like itself."""
    for want in names.split():
        rows = [t for stem, group in _sounds()[1].items() if stem == want or stem.endswith("-" + want) for t in group]
        if not rows and (row := _one(want)) and row["sound"].get("root_midi") is not None:
            rows = [(float(row["sound"]["root_midi"]), row)]
        near = min(rows, key=lambda t: (abs(t[0] - centre), t[1]["id"]), default=None)
        if near and abs(near[0] - centre) <= 13:
            return near[1]
    return None


def _chosen(value: str) -> dict:
    """A sound ref picked by the assistant or the user."""
    row = library._load()["by_ref"].get(value)
    if row is None:
        raise RocciaError(f"Sound not installed: {value}", hint="Pass a ref from sounds_search, or an instrument word such as piano")
    return row


def _cast_drum(lane: str, look: Look, asked: dict) -> dict | None:
    pick = asked["sounds"].get(lane)
    if pick and ":" in pick:
        return _chosen(pick)
    names = [_ANY_KIT.get(_word(pick), _word(pick).replace("_", "-"))] if pick else []
    wanted = {x["instrument"] for x in asked["want"]}
    if lane == "snare" and "clap" in wanted and "snare" not in wanted:
        names.append(_ANY_KIT["clap"])
    if lane == "perc":
        names += [_ANY_KIT[w] for w in ("rim", "cowbell") if w in wanted]
    return _one(" ".join([*names, _KITS[look.kit].get(lane, ""), _ANY_KIT[lane]]))


def _wishes(part: str, asked: dict, parts: set[str]) -> list[dict]:
    """Instruments named in the words for this part. Without a role the melody gets the first one, the chords the next."""
    named = [x for x in asked["want"] if x["instrument"] in _FAMILIES or x["instrument"] == "choir"]
    if part == "bass":
        return [x for x in named if x["instrument"] in _BASSES]
    named = [x for x in named if x["instrument"] not in _BASSES]
    front = "lead" if "lead" in parts else "motif" if "motif" in parts else None
    free = [x for x in named if x["role"] is None]
    backing = [x for x in free if x["instrument"] in ("pad", "strings", "choir", "organ")] if front else free
    solo = [x for x in free if x not in backing]
    if not solo and front == "lead" and "chords" not in parts:
        solo = backing
    if part == "chords":
        figure = [x for x in named if x["role"] == "lead"] if not front else []
        return [x for x in named if x["role"] == "chords"] + figure + (backing or solo[1:] or (solo if front == "motif" else []))
    return [x for x in named if x["role"] == "lead"] + solo


def _named_brass(wish: dict, centre: float, asked: dict, told: Notes) -> dict:
    """Only playable one-shots. An SFZ catalog entry or a trombone fall is not an open sustain."""
    voice, character = wish.get("brass_voice"), wish.get("character", ())
    muted = "muted" in character
    requested = ("muted " if muted else "open ") + (voice or "brass")
    families = [voice] if voice else [name for name in _BRASS if name not in asked["avoid"]]
    for family in families:
        names = f"{family}-muted" if muted else f"{family}-open {family}-sustain {family}"
        if (row := _family(names, centre)) and row["sound"].get("category") == "brass":
            return row
    hint = f"Check instruments_list(family='brass', installed_only=true) or select a suitable {requested} sample."
    # A specific mute, an acoustic performance or a ban on synths is a real constraint.
    if not muted and "acoustic" not in character and "synth" not in asked["avoid"]:
        options = [_family(name, centre) for name in _FAMILIES["brass"].split()]
        if row := min(filter(None, options), key=lambda r: abs(r["sound"]["root_midi"] - centre), default=None):
            told.assumptions.append(f"No matching {requested} one-shot in range. The draft uses synth brass.")
            told.next.append(hint)
            return row
    raise RocciaError(f"No matching {requested} one-shot in range for the voice draft.", hint=hint)


def _cast(part: str, loop: Loop, look: Look, asked: dict, parts: set[str], told: Notes) -> tuple[str, dict]:
    """(instrument word, library row) for a tuned part, always something that exists on this computer."""
    pick = asked["sounds"].get("lead" if part == "motif" else part)
    if pick and ":" in pick:
        return "chosen sound", _chosen(pick)
    wishes = _wishes(part, asked, parts)
    if pick:
        spoken = style_from({}, pick)["directives"]["instruments"]
        explicit = [x if x["instrument"] == "brass" else {"instrument": x["instrument"]} for x in spoken]
        wishes = (explicit or [{"instrument": _word(pick)}]) + wishes
    centre = median(e[2] for e in loop.events)
    usual = {"bass": look.bass, "chords": look.chords}.get(part, look.lead)

    def find(word: str, character=(), named: bool = False) -> dict | None:
        special = " ".join(v for (w, c), v in _CHARACTER.items() if w == word and c in character)
        if named and word == "bass" and look.bass[0] not in ("bass", "pick_bass"):
            special = special or _FAMILIES[look.bass[0]]    # "il basso" in a trap is the 808, not a bass guitar
        want = _CENTRE[word] if loop.mine and part == "lead" and word in _CENTRE else centre
        return _family(f"{special} {_FAMILIES.get(word, word.replace('_', '-'))}", want)
    for wish in wishes:
        word = wish["instrument"]
        if word == "brass":
            target = _CENTRE[word] if loop.mine and part == "lead" else centre
            return word, _named_brass(wish, target, asked, told)
        if row := find(word, wish.get("character", ()), True):
            return (look.bass[0] if word == "bass" else word), row
        near = next(((w, r) for w in _NEAREST.get(word, ()) if (r := find(w))), None)
        said = _NAMES.get(word, word).replace("_", " ")
        other = _NAMES.get(near[0], near[0]) if near else "another sound"
        told.assumptions.append(f"No playable {said} is installed: used {other} for the {_SPOKEN.get(part, part)}")
        told.next.append(f"Render a real {said} with instrument_render, or install the sound packs")
        if near:
            return near
    for word in usual:
        if word not in asked["avoid"] and not (part == "motif" and word == "cowbell") and (row := find(word)):
            return word, row
    row = _one(_STARTER["bass" if part == "bass" else "tuned"])
    if row is None:
        raise RocciaError("No sounds are installed", hint="The starter set is missing: reinstall the package")
    return ("808" if part == "bass" else "synth"), row


@lru_cache(maxsize=256)
def _loudness(file: str, stamp: int, seconds: float, window: float) -> tuple[float, float]:
    """(loudness of the loudest `window` seconds, peak) in dB of a one-shot cut after `seconds`, as one note plays it."""
    import numpy as np

    from ..core.audio import SR, load
    from ..measure.loudness import _k_power
    size = int(window * SR)
    audio = np.atleast_2d(load(file, cache=False))[:, :int(seconds * SR)]
    total = np.cumsum(np.concatenate([[0.], _k_power(audio, SR), np.zeros(size)]))
    loud = float((total[size:] - total[:-size]).max()) / size
    return -.691 + 10 * math.log10(loud + 1e-12), 20 * math.log10(float(np.abs(audio).max()) + 1e-9)


def _gain(row: dict, target: float, ceiling: float, seconds: float | None = None, voices: int = 1) -> float:
    """dB for a track. A drum is one moment of 0.4 s; a note is judged over its own length, or short notes come out loud."""
    from pathlib import Path
    held = round(max(.15, seconds), 2) if seconds else 2.
    loud, peak = _loudness(row["file"], Path(row["file"]).stat().st_mtime_ns, held, min(1., held) if seconds else .4)
    many = 10 * math.log10(voices)
    return round(max(-36., min(12., target - loud - many, ceiling - peak - many)), 1)


# --------------------------------------------------------------------------------------------------- form and file

def _form(bars: int, asked: dict) -> list[tuple[str, int, int, str, str]]:
    """[(section id, from, to, Italian title, colour)]: the idea first, then the full loop."""
    first, second = _COLOURS[next((m for m in asked["mood"] if m in _COLOURS), "")]
    if bars < 4:
        return [("idea", 0, bars, "La tua idea", first)]
    half = bars // 2 if bars < 12 else 4
    quiet = "quiet_start" in asked["structure"]
    out = [("quieto", 0, half, "Inizio quieto", first) if quiet else ("idea", 0, half, "La tua idea", first)]
    if bars < 16:
        return [*out, ("pieno", half, bars, "Esplode" if quiet else "Tutto dentro", second)]
    rest = bars - 8 - bars % 4
    return [*out, ("pieno", half, rest, "Esplode" if quiet else "Tutto dentro", second), ("respiro", rest, rest + 4, "Respiro", first),
            ("finale", rest + 4, bars, "Di nuovo tutto", second)]


_LATER = ("open_hat", "perc", "motif", "chords", "hat", "bass", "snare")           # who waits for the second section, in order


def _entrances(loops: list[Loop], form: list) -> dict[str, set[str]]:
    """{section id: parts that play}. The user's part is always there; added parts make the loop grow."""
    parts = {x.part for x in loops}
    mine = {x.part for x in loops if x.mine}
    first = (parts - {"open_hat", "motif", "perc"} - ({"chords"} if "lead" in mine else set())) | mine
    waiting = [p for p in _LATER if p != "chords" or parts & {"lead", "motif"}]       # chords alone are the tune
    for part in waiting:
        if len(first) < .8 * len(parts):
            break
        if part in first and part not in mine:
            first.discard(part)
    quiet = parts & {"lead", "chords", "hat"} if parts & {"lead", "chords"} else parts - {"kick"}
    calm = parts - {"kick", "snare", "clap", "tom", "open_hat"}
    return {name: {"idea": first, "quieto": quiet or parts, "respiro": calm or parts}.get(name, parts) for name, *_ in form}


def _events(loop: Loop, form: list, plan: dict, swing: float) -> list[list]:
    """The loop laid over the song: [[bar, step, velocity, midi, steps], ...] with the odd 16ths in time with the user."""
    hits = []
    for name, start, stop, *_ in form:
        for bar in range(start, stop) if loop.part in plan[name] else ():
            into = (bar % loop.bars) * BAR
            for s, v, midi, dur in loop.events:
                if into <= s < into + BAR:
                    at = s - into
                    if dur is not None:
                        dur = round(min(dur, (stop - bar) * BAR - at), 2)         # nothing rings over a new section
                    hits.append([bar, round(at + swing, 3) if at % 2 == 1 else at, v, midi, dur])
    return _breathe(hits, form[-1][2] - 1) if loop.part in ("lead", "bass") and loop.bars <= 2 else hits


def _breathe(hits: list, last: int) -> list:
    """A one or two bar phrase repeated all the way: the last round holds its last long note instead of running on."""
    tail = [h for h in hits if h[0] == last and h[1] >= 12]
    held = [h for h in hits if h[0] == last and h[1] < 12]
    if last < 7 or len(tail) < 2 or not held:
        return hits
    held[-1][4] = round(BAR - held[-1][1], 2)
    return [h for h in hits if h not in tail]


def _fills(loops: list[Loop], bars: int, look: Look, asked: dict) -> dict[str, list[list]]:
    """Small answers at the end of every fourth bar, on steps nobody uses. The user's own longer pattern has its own."""
    by = {x.part: x for x in loops}
    out: dict[str, list[list]] = defaultdict(list)
    if asked["density"] == "sparse":
        return out
    hat, snare = by.get("hat"), by.get("snare") or by.get("clap")
    busy = {s % BAR for x in loops if x.part in ("kick", "snare", "clap") for s, *_ in x.events if s // BAR == x.bars - 1}
    for bar in range(3, bars, 4):
        big = (bar + 1) % 8 == 0 or bar == bars - 1
        if hat and (look.kit in ("trap", "drill") or "rolls" in asked["drums"]):
            taken = {e[0] % BAR for e in hat.events}
            roll = [12 + i * .5 for i in range(8)] if big else [14, 14.5, 15, 15.5]
            out["hat"] += [[bar, s, round(.45 + .06 * i, 2), None, None] for i, s in enumerate(roll) if s not in taken]
        elif snare and (not snare.mine or snare.bars < 4):
            strong = look.kit in ("club", "hard", "afro")
            answer = ({13: .5, 15: .7} if strong else {10: .35, 13: .4, 15: .5}) if big else {15: .5 if strong else .38}
            out[snare.part] += [[bar, s, v, None, None] for s, v in answer.items() if s not in busy]
    return out


_BUS = {**{k: "drums" for k in (*DRUM_LANES, "crash")}, "bass": "bass", "chords": "music", "motif": "music", "lead": "main"}
_HP = {"chords": 200, "motif": 250, "lead": 150, "hat": 300, "open_hat": 300, "perc": 200, "crash": 300}
_PAN = {"hat": .12, "open_hat": -.12, "perc": -.25, "motif": .2, "crash": .1}


def _space(part: str, mix: dict) -> list[dict]:
    """High-pass and reverb as steady automation, not on the bus: the browser player and the render then match."""
    out = [{"type": "hp", "points": [[0, _HP[part]]]}] if part in _HP else []
    if part in ("lead", "chords", "motif"):
        bus = (mix.get("buses") or {}).get(_BUS[part], {}).get("reverb") or {}
        send = min(.3, _number(bus.get("wet")) or .15) * (1.25 if part == "motif" else 1.)
        out.append({"type": "reverb", "points": [[0, round(send, 3)]],
                    "reverb": {"room": _number(bus.get("room")) or .6, "hp": _number(bus.get("hp")) or 300, "damping": .5}})
    return out


def _buses(used: set[str], mix: dict) -> dict:
    out = {}
    for name in sorted(used):
        settings = (mix.get("buses") or {}).get(name) or {}
        out[name] = {k: v for k, v in settings.items() if k in ("mono_below", "saturate", "eq", "lp", "wide")}
        if name != "fx":
            out[name]["mono_below"] = max(250 if name in ("music", "main") else 150, out[name].get("mono_below", 0))
    if "drums" in out:
        out["drums"].setdefault("hp", 30)
    return out


def _sidechain(ids: set[str], used: set[str], mix: dict) -> list[dict]:
    rows = [{**row, "from": [k for k in row["from"] if k in ids], "to": [b for b in row["to"] if b in used]}
            for row in mix.get("sidechain") or []]
    return [{k: row[k] for k in ("from", "to", "db", "release_ms")} for row in rows if row["from"] and row["to"]]


def _write(loops: list[Loop], form: list, look: Look, style: dict, asked: dict, swing: float, tempo: float, told: Notes) -> dict:
    """Sounds, tracks and mix settings of the arrangement."""
    parts, mix = {x.part for x in loops}, genres.get(style["base"])["mix"]
    plan, fills = _entrances(loops, form), _fills(loops, form[-1][2], look, asked)
    order = [*DRUM_LANES, "bass", "chords", "motif", "lead"]
    sounds, tracks = {}, []
    for loop in sorted(loops, key=lambda x: order.index(x.part)):
        part = loop.part
        tuned = part not in DRUM_LANES
        word, row = _cast(part, loop, look, asked, parts, told) if tuned else (part, _cast_drum(part, look, asked))
        if row is None:
            continue
        if part == "lead" and word in _CENTRE:
            _octave(loop, _CENTRE[word])
        gain = _part_gain(loop, row, asked, parts, 15 / tempo)
        if word in _RINGS:
            for e in loop.events:
                e[3] = round(max(e[3] * 1.25, e[3] + 1), 2)                 # let the string or the key finish
        hits = sorted(_events(loop, form, plan, swing) + fills.get(part, []), key=lambda h: (h[0], h[1], h[3] or 0))
        if not hits:
            continue
        tid, called = part.replace("_", "-"), _SPOKEN.get(part, part) + (f", {_NAMES.get(word, word)}" if tuned else "")
        sounds[tid] = {"file": row["sound"]["ref"], "role": part}
        if row["sound"].get("root_midi") is not None:
            sounds[tid]["root_midi"] = row["sound"]["root_midi"]
        track = {"id": tid, "bus": _BUS[part], "sound": tid, "gain_db": gain, "parts": [{"hits": hits}],
                 "description": f"{'From your voice' if loop.mine else 'Added'}: {called}"}
        if part in _PAN:
            track["pan"] = _PAN[part]
        if part in ("bass", "open_hat"):
            track["choke"] = True
        if space := _space(part, mix):
            track["automation"] = space
        tracks.append(track)
        if not loop.mine:
            told.added.append(called.capitalize() + (" (chords played as a figure)" if loop.note == "riff" else ""))
    _crash(tracks, sounds, form, look, asked, told)
    ids, used = {t["id"] for t in tracks}, {t["bus"] for t in tracks}
    return {"sounds": sounds, "tracks": tracks, "buses": _buses(used, mix), "sidechain": _sidechain(ids, used, mix),
            "master": {k: mix["master"][k] for k in ("lufs", "ceiling_db")}, "sections": {name: [a, b] for name, a, b, *_ in form}}


def _part_gain(loop: Loop, row: dict, asked: dict, parts: set[str], step_s: float) -> float:
    lengths = [e[3] for e in loop.events if e[3]]
    seconds = median(lengths) * step_s if lengths else None
    starts = {e[0] for e in loop.events}
    target = LEVEL[loop.part]
    if loop.note == "riff" or loop.part == "chords" and "lead" not in parts and "motif" not in parts:
        target += 6                                                        # nothing else carries the music
    elif loop.part == "chords" and "lead" not in parts:
        target += 3
    elif not loop.mine and loop.part in ("kick", "snare", "bass"):
        target -= 1.5
    said = {c for x in asked["want"] for c in x.get("character", ()) if (x["instrument"] in _BASSES) == (loop.part == "bass")
            and loop.part in ("bass", "lead", "chords")}
    target += 2 * ("loud" in said) - 2 * ("soft" in said)                  # "bassone", "un piano leggero"
    return _gain(row, target, PEAK.get(loop.part, -9), seconds, max(1, round(len(loop.events) / len(starts))))


def _crash(tracks: list, sounds: dict, form: list, look: Look, asked: dict, told: Notes) -> None:
    """One soft cymbal where the full loop starts."""
    if len(form) < 2 or not {"kick", "snare", "clap"} & {t["id"] for t in tracks} or asked["density"] == "sparse" \
            or "cymbal" in asked["avoid"] or not _allowed("hat", asked) or look.kit in ("soft", "latin"):
        return
    if row := _one(_ANY_KIT["crash"]):
        sounds["crash"] = {"file": row["sound"]["ref"], "role": "crash"}
        tracks.append({"id": "crash", "bus": "drums", "sound": "crash", "gain_db": _gain(row, LEVEL["crash"], -12), "pan": _PAN["crash"],
                       "parts": [{"hits": [[start, 0, .8, None, None] for name, start, *_ in form if name in ("pieno", "finale")]}],
                       "automation": _space("crash", {}), "description": "Added: soft cymbal where everything comes in"})
        told.added.append("Soft cymbal where everything comes in")


def _advise(read: dict, sung: list[Loop], drums: Kit, told: Notes) -> None:
    """What is worth doing next, most useful first."""
    wants, steps = read["directives"], []
    if not told.from_voice:
        told.assumptions.append("Nothing sung or drummed was used: the whole loop comes from the style")
    if not read["clear"]:
        names = list(dict.fromkeys(c["name"] for c in read["candidates"][:3]))
        steps.append(f"Ask one question about the style ({', '.join(names)})" if len(names) > 1 else "Ask which style they have in mind")
    if wants["other_styles"]:
        steps.append(f"{wants['other_styles'][0]['tag'].capitalize()} has no template: adapt rhythm and sounds by hand")
    if not any(x.part == "lead" for x in sung):
        steps.append("Record 5-10 seconds of melody (humming is enough) to make the tune theirs")
    if not drums.lanes and "drums" not in {x["instrument"] for x in wants["avoid"]}:
        steps.append("Do the drums with the mouth for a bar or two to make the rhythm theirs")
    if read["spoken"]["references"]:
        steps.append("Artists or songs were named: use them only as a direction (mood, tempo, sounds), never copy a recording")
    if any(x["instrument"] == "vocal" for x in wants["instruments"]):
        steps.append("They want a voice: leave space and record it in the voice lanes")
    if {x["tag"] for x in wants["structure"]} & {"chorus", "verse", "intro", "outro", "break"}:
        steps.append("The words describe a song structure: this is one loop, write the sections with studio_live")
    steps.append("Listen in Studio, then change notes, sounds and levels with studio_live")
    told.next[:] = list(dict.fromkeys(steps + told.next))
    told.assumptions[:] = list(dict.fromkeys(told.assumptions))
