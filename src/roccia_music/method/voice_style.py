"""From a spoken idea to a style. Reads a roccia.voice-idea/1 report (research.voice_idea) and says which genre template
fits, why, and what the words ask for.

    style_from(report, text=None) -> {"candidates": [...], "directives": {...}, "spoken": {...}, "clear": bool}

Evidence, strongest first: the words, a tempo said aloud, the mouth drums against the templates' own patterns, the
measured tempo, then mode, energy and density as a light tilt. Scores are calibrated by hand: 0.9 = the user named it,
0.5-0.7 = the rhythm says so, under CLEAR = a guess. The assistant in chat understands language better than this
lexicon: the result is a hint there, and the decision maker only when nobody else is in the loop.

An artist or a song is never turned into a genre or a sound. It is returned as said in spoken.references."""
from __future__ import annotations

import math
import re
import unicodedata
from collections import defaultdict
from functools import lru_cache

from ..core.notes import parse_key
from . import genres

CLEAR = 0.45                 # below this score the caller should ask one question before trusting the style
MAX_CANDIDATES = 5

# Styles people name that have no template of their own: the closest template with other patterns and tempo.
VARIANTS: dict[str, dict] = {
    "afro-house": {"name": "Afro house", "base": "house", "bpm": [118, 125], "typical_bpm": 121,
                   "keys": ["F minor", "A minor"],
                   "drums": {"kick": "x...x...x...x...", "clap": "....x.......x...", "shaker": "goxogoxogoxogoxo",
                             "perc": "...o..x....o.x..", "hat_open": "..o...o...o...o."},
                   "note": "house template with afro percussion"},
    "hip-hop": {"name": "Hip hop", "base": "boom-bap", "bpm": [80, 100], "typical_bpm": 90, "note": ""},
    "rnb": {"name": "R&B", "base": "neo-soul", "bpm": [62, 95], "typical_bpm": 78, "note": ""},
    "jersey-club": {"name": "Jersey club", "base": "uk-garage", "bpm": [130, 145], "typical_bpm": 138,
                    "drums": {"kick": "x...x...x..x..x.", "clap": "....x.......x...", "hat": "..o...o...o...o."},
                    "note": "uk-garage template with the five-kick pattern"},
}

# Ties between equal rhythms go to the style people mean more often.
_COMMON = {"trap": 1.06, "house": 1.08, "boom-bap": 1.05, "reggaeton-dembow": 1.04, "lofi-hip-hop": 1.03, "hip-hop": .97, "g-funk": .94,
           "industrial-rock": .85, "hardtekk": .92, "afro-house": .9, "acid-house": .9, "epic-japanese-trap": .6, "film-game-cue": .9,
           "orchestral-hip-hop": .9, "neurofunk": .97, "jersey-club": .95, "cinematic-ballad": .75}

_EVERYDAY = {"trap": 1.6, "lofi-hip-hop": 1.6, "hip-hop": 1.4, "house": 1.4, "pop": 1.5, "jungle-dnb": .6, "neurofunk": .6,
             "film-game-cue": .5, "hardstyle": .6, "hardtekk": .5, "epic-japanese-trap": .5, "jersey-club": .6}     # tempo alone

# kind value = phrase | phrase*   (a leading ~ marks a weak hint, * any ending). Plain ASCII, no accents or hyphens.
_LEXICON = """
genre trap = trap | trapp | trappa | trappett* | trappon* | trappettin* | trep | trappy
genre horror-drill = drill | dril | drille | drillett* | uk drill | ~grime
genre boom-bap = boom bap | boombap | bum bap | bumbap | boom bep | boom pap | vecchia scuola | old school | oldschool | golden age
    | golden era | east coast | ~anni novanta | ~anni 90 | ~90s | ~nineties
genre hip-hop = ~hip hop | ~hiphop | ~rap | ~base rap | ~base da rap
genre lofi-hip-hop = lofi | lo fi | low fi | lo fai | lofai | chillhop | per studiare | da studiare | study beat* | ~jazzy
genre reggaeton-dembow = reggaeton | reggaetton | regaeton | reggeton | regueton | reggheton | ragaton | raggaeton | reggaetone | dembow
    | dem bow | perreo | ~latin* | ~latineggiant*
genre drift-phonk = phonk | fonk | ponk | drift phonk | brazilian phonk | ~drift* | ~memphis
genre hardtekk = hardtekk | hard tekk | hardtek | hard tek | tekk | ~hard techno
genre hardstyle = hardstyle | hard style | rawstyle | raw style | ~gabber
genre amapiano = amapiano | ama piano | amapian*
genre afrobeats = afrobeat | afrobeats | afro beat | afro beats | afrobit | afropop | afro pop | ~afro
genre afro-house = afro house | afrohouse
genre baile-funk = baile funk | funk brasilian* | brazilian funk | funk carioca | funk mandelao | mandelao | montagem | ~favela
genre uk-garage = uk garage | ukg | garage | two step | 2 step | speed garage
genre jersey-club = jersey club | jersey
genre jungle-dnb = jungle | giungla | breakbeat | break beat | amen break | ~drum and bass | ~drum n bass | ~dnb | ~drum e bass
genre neurofunk = neurofunk | neuro funk | neuro | drum and bass | drum n bass | drum en bass | dram and bass | drum e bass | dnb
    | d n b
genre acid-house = acid house | acid | acida | 303
genre house = house | haus | deep house | tech house | piano house
genre techno = techno | tecno
genre synthwave-gta = synthwave | synth wave | sint wave | retrowave | outrun | ~gta | ~anni ottanta | ~anni 80 | ~80s | ~eighties
genre city-pop = city pop | citypop | siti pop | ~anni ottanta giappones*
genre neo-soul = neo soul | neosoul | ~soul
genre rnb = rnb | r b | r n b | r and b | r e b | rhythm and blues | arenbi | ar en bi
genre g-funk = g funk | gfunk | ji funk | west coast
genre cinematic-ballad = ballad | ballads | ballata | ballatona | ~lentone
genre orchestral-hip-hop = hip hop orchestral* | orchestral hip hop | rap orchestral* | ~orchestral*
genre epic-japanese-trap = trap giappones* | japanese trap | trap epica | epic trap | ~giappones* | ~japanese | ~samurai | ~taiko
genre film-game-cue = colonna sonora | soundtrack | da film | per un film | film score | ~cinematografic* | ~cinematic* | ~videogioc*
    | ~trailer
genre rock-pop-punk = pop punk | punk rock | punk | pop rock | ~rock | ~emo
genre industrial-rock = industrial | industrial* | ~metal | ~metallar*
genre pop = ~pop
other jazz = jazz | swing jazz
other funk = funk
other disco = disco | disco music | nu disco | italo disco
other reggae = reggae | reggea | dub
other blues = blues
other gospel = gospel
other salsa = salsa | bachata | merengue | cumbia | samba | bossa nova
other country = country | folk
other classical = musica classica | classical
other tarantella = tarantella | pizzica
mood dark = scur* | oscur* | cup* | dark | nottur* | di notte | tenebr* | horror | inquietant* | spettral* | sinistr* | spooky | eerie
    | creepy | dungeon | ~night
mood aggressive = cattiv* | aggressiv* | incazzat* | arrabbiat* | violent* | rabbios* | pesant* | heavy | mean | nasty | grezz*
    | da pogo | brutal* | feroc* | hard | dura | duro | angry
mood sad = malinconi* | melanconi* | melancoli* | trist* | nostalgi* | sad | melancholi* | emotiv* | emozional* | emotional | struggent*
    | depress*
mood romantic = romantic* | d amore | love | sensual* | sexy | dolc* | sweet | tener*
mood happy = allegr* | felic* | happy | solar* | spensierat* | gioios* | estiv* | summer* | sunny | uplifting
mood dreamy = sognant* | spazial* | cosmic* | eteri* | eteree | atmosferic* | atmospheric | dreamy | spacey | spacy | galattic*
    | oniric* | sospes* | ambient | da spazio
mood epic = epic* | maestos* | trionfal* | grandios* | da battaglia | guerr* | epico
mood chill = chill | chillin* | rilassat* | rilassant* | tranquill* | calm* | relax* | relaxed | easy
mood club = da club | in discoteca | da discoteca | discotec* | da ballare | ballabil* | danzerecc* | dance | da festa | festaiol*
    | party | in pista | club
mood vintage = vintage | retro | polveros* | dusty | anni settanta | anni 70 | anni sessanta | vecchio stile
mood tense = tensione | ansios* | ansia | suspense | tese | tense
mood mysterious = misterios* | mister* | mysterious | magic*
mood oriental = arab* | oriental* | mediorientale | indian* | egizian* | turc*
energy high = spacc* | che spinge | spinge | spinga | energi* | energetic | energy | potent* | esplosiv* | a palla | a bomba | banger
    | gasat* | carica | carico | powerful | hype
energy low = delicat* | soffus* | sommess* | gentle | mellow
density sparse = vuot* | minimal* | essenzial* | scarn* | spogli* | pochi elementi | poche cose | poca roba | semplic* | empty | sparse
    | stripped | simple
density full = pien* | ricc* | muro di suono | full | layered | dens* | tanti strati
tempo slow = lent* | piu lent* | slow | slowed | rallentat*
tempo fast = veloc* | rapid* | fast | tirat* | accelerat*
tempo medium = mid tempo | midtempo | tempo medio
instrument piano = pianoforte | pianofort* | pianino | pianin* | grand piano | piano a coda
instrument rhodes = rhodes | rods | roads | piano elettrico | electric piano | wurlitzer | wurli
instrument organ = organo | organ | organetto | hammond
instrument guitar = chitarr* | guitar | guitars | ghitarr*
instrument strings = archi | violin* | viola | violoncell* | cello | strings | string section | orchestra
instrument brass = fiati | ottoni | tromba | trombe | trombone | tromboni | trombones | trumpet* | brass | horn | horns
    | french horn | french horns | corni | corno
instrument sax = sax | sassofon* | saxofon* | saxophone
instrument flute = flaut* | flute
instrument whistle = fischi* | whistle*
instrument bells = campan* | campanell* | bell | bells | carillon | music box | glockenspiel | xilofon* | vibrafon*
instrument kalimba = kalimba | marimba | balafon
instrument choir = coro | cori | choir | corale
instrument pad = pad | pads | tappet*
instrument synth = synth | synths | sintetizzator* | sinth | sint | lead synth
instrument pluck = pluck | plucks | arpa | harp | arpeggiator*
instrument vocal = voce | voci | vocal | vocals | vocal chop*
instrument 808 = 808 | ottocentotto | ottocento otto | otto zero otto | eight oh eight | eight o eight
instrument bass = basso | bassi | bassone | bassoni | bassline | bass line | linea di basso | bass | sub | subwoofer | sub bass
instrument log_drum = log drum | logdrum | log drums
instrument cowbell = campanacc* | cowbell | cow bell | cowbells
instrument kick = cassa | casse | kick | kicks | kik | grancassa | gran cassa | bass drum
instrument snare = rullant* | snare | snares
instrument clap = clap | claps | battiman* | battito di mani
instrument hat = hi hat | hi hats | hihat | hihats | hat | hats | high hat | high hats | charleston | hi at | haihat | ai hat
instrument open_hat = open hat | open hats | hat aperto | hi hat aperto | charleston aperto
instrument rim = rim | rimshot | rim shot | cross stick
instrument perc = percussion* | bong* | cong* | shaker | maracas | tamburell* | tambour* | djembe | timbal*
instrument tom = tom | toms | tom tom
instrument cymbal = piatti | piatto | crash | cymbal*
instrument drums = batteria | drums | drum kit | drumkit | la ritmica
instrument vinyl = vinile | vinyl | fruscio | crackle
instrument fx = riser | sirena | sirene | effetti | impact
drum four_on_floor = cassa dritta | cassa in quattro | cassa in 4 | quattroquarti | four on the floor | cassa continua | tunz* | unz
    | untz
drum offbeat = in levare | offbeat | off beat | controtempo | contro tempo | upbeat | up beat
drum half_time = half time | halftime | mezzo tempo | meta tempo | dimezzat*
drum double_time = double time | doppio tempo | raddoppiat*
drum triplets = terzin* | triplet* | triplette
drum swing = swing | swing* | sghemb* | laid back | ubriac* | dietro il tempo | storto | storta
drum rolls = rullat* | roll | rolls | raffic*
structure quiet_start = parte piano | inizia piano | comincia piano | parti piano | parta piano | partire piano | iniziare piano
    | parte tranquill* | inizia tranquill* | parte calm* | inizia calm* | parte vuot* | inizia vuot* | parte soft | starts soft*
    | start soft* | starts quiet* | start quiet* | starts slow* | start slow*
    | poi entra la batteria | poi arriva la batteria | poi parte la batteria | dopo entra la batteria | then the drums
    | drums come in later
structure build = cresce | crescere | crescendo | sale | si carica | builds up | build up | in crescita
structure drop = esplode | esplodere | esplosione | scoppia | drop | entra tutto | parte tutto | spacca tutto | explodes | kicks in
    | drops
structure break = si ferma | stacco | pausa | break | breakdown | si svuota | stop
structure chorus = ritornello | ritornelli | chorus | hook
structure verse = strofa | strofe | verse | verses
structure intro = intro | introduzione
structure outro = outro | finale
role lead = melodia | melodie | melodi* | melody | riff | motivo | motivetto | giro | tema | topline | lead | assolo | solista
    | arpeggi*
role chords = accordi | accordo | chords | chord | sottofondo | sotto fondo | di sfondo | tappeto di
"""

# Adjectives next to an instrument ("basso distorto", "a soft piano").
_CHARACTER = {
    "distorted": "distort* sporc* saturat* dirty gritty distorted", "clean": "pulit* clean",
    "loud": "gross* grand* enorm* potent* fort* pesant* big fat huge heavy bassone bassoni spacca",
    "soft": "legger* morbid* delicat* soft gentle dolc*", "short": "cort* secc* short tight dry stoppat*",
    "long": "lung* long sustained", "deep": "profond* deep bass*issim*", "filtered": "filtrat* ovattat* filtered muffled",
    "slide": "slide* glide* scivol* glissat* gliding",
}

_TILT = {   # mood -> how much it favours a style. Only a tilt: words that name a genre decide first
    "dark": {"trap": .3, "horror-drill": .3, "drift-phonk": .2, "industrial-rock": .1, "neurofunk": .1, "techno": .08},
    "aggressive": {"trap": .25, "horror-drill": .25, "drift-phonk": .25, "hardtekk": .15, "industrial-rock": .15,
                   "hardstyle": .1, "baile-funk": .08},
    "sad": {"cinematic-ballad": .25, "lofi-hip-hop": .25, "trap": .12, "rnb": .1, "neo-soul": .1},
    "romantic": {"rnb": .3, "neo-soul": .25, "city-pop": .12, "afrobeats": .12, "cinematic-ballad": .12},
    "happy": {"afrobeats": .22, "city-pop": .22, "pop": .2, "house": .12, "amapiano": .1},
    "dreamy": {"synthwave-gta": .18, "lofi-hip-hop": .16, "film-game-cue": .14, "trap": .1, "rnb": .08},
    "epic": {"orchestral-hip-hop": .3, "epic-japanese-trap": .22, "film-game-cue": .22, "cinematic-ballad": .08},
    "chill": {"lofi-hip-hop": .32, "neo-soul": .18, "rnb": .15, "amapiano": .08, "boom-bap": .06},
    "club": {"house": .32, "reggaeton-dembow": .2, "amapiano": .16, "uk-garage": .14, "techno": .14, "baile-funk": .1},
    "vintage": {"boom-bap": .28, "lofi-hip-hop": .2, "neo-soul": .14, "city-pop": .1},
    "tense": {"horror-drill": .2, "film-game-cue": .18, "neurofunk": .1},
    "mysterious": {"horror-drill": .14, "film-game-cue": .14, "lofi-hip-hop": .06},
    "oriental": {"reggaeton-dembow": .06, "trap": .08, "horror-drill": .06},
}
_FEEL_TILT = {
    "four_on_floor": {"house": .4, "techno": .3, "acid-house": .12, "hardtekk": .12, "synthwave-gta": .1, "amapiano": .1},
    "triplets": {"trap": .2, "horror-drill": .2}, "rolls": {"trap": .25, "horror-drill": .15},
    "swing": {"boom-bap": .2, "lofi-hip-hop": .15, "neo-soul": .2, "uk-garage": .12},
    "half_time": {"trap": .15, "horror-drill": .15}, "offbeat": {"house": .12},
}
_OTHER_TILT = {   # styles with no template at all: the nearest feel, and the caller is told
    "jazz": {"neo-soul": .3, "lofi-hip-hop": .3}, "funk": {"city-pop": .35, "g-funk": .25}, "disco": {"house": .35, "city-pop": .35},
    "reggae": {"reggaeton-dembow": .15, "boom-bap": .15}, "blues": {"neo-soul": .25, "boom-bap": .15}, "gospel": {"neo-soul": .35},
    "salsa": {"reggaeton-dembow": .25, "afrobeats": .25}, "country": {"rock-pop-punk": .12, "pop": .2},
    "classical": {"cinematic-ballad": .3, "film-game-cue": .3}, "tarantella": {"film-game-cue": .15, "afrobeats": .1},
}
_SOUND_TILT = {
    "808": {"trap": .3, "horror-drill": .2, "drift-phonk": .15}, "cowbell": {"drift-phonk": .5}, "log_drum": {"amapiano": .8},
    "rhodes": {"neo-soul": .25, "lofi-hip-hop": .2}, "guitar": {"rock-pop-punk": .08, "afrobeats": .06},
    "strings": {"orchestral-hip-hop": .12, "cinematic-ballad": .12}, "brass": {"orchestral-hip-hop": .1},
    "choir": {"orchestral-hip-hop": .12, "horror-drill": .08}, "piano": {"cinematic-ballad": .06, "lofi-hip-hop": .06},
    "vinyl": {"boom-bap": .2, "lofi-hip-hop": .25}, "sax": {"neo-soul": .08, "city-pop": .08}, "whistle": {"g-funk": .2},
}
_ENERGY = {"lofi-hip-hop": .2, "neo-soul": .3, "rnb": .3, "cinematic-ballad": .35, "film-game-cue": .4, "boom-bap": .5, "hip-hop": .5,
           "g-funk": .45, "city-pop": .5, "pop": .55, "afrobeats": .55, "amapiano": .55, "synthwave-gta": .6, "trap": .65,
           "horror-drill": .7, "reggaeton-dembow": .65, "house": .7, "afro-house": .65, "acid-house": .7, "uk-garage": .7,
           "orchestral-hip-hop": .7, "epic-japanese-trap": .7, "drift-phonk": .85, "techno": .85, "jersey-club": .8,
           "baile-funk": .85, "rock-pop-punk": .85, "industrial-rock": .85, "jungle-dnb": .85, "neurofunk": .9,
           "hardtekk": .95, "hardstyle": .95}

_NOT = {"senza", "niente", "no", "non", "nessun", "nessuna", "nessuno", "mai", "togli", "togliamo", "togliere", "leva", "levare",
        "ne", "without", "not", "dont", "never", "none"}
_TURN = {"ma", "pero", "invece", "anzi", "solo", "soltanto", "con", "but", "instead", "only", "with", "poi", "then", "tranne"}
_ASK = {"voglio", "vorrei", "mettici", "metti", "mettiamo", "facciamo", "fammi", "want", "need", "give", "make", "put"}
_ARTICLE = {"il", "lo", "la", "i", "gli", "le", "un", "uno", "una", "the", "a", "an", "del", "della", "dei"}
_SOFTEN = {"troppo", "troppa", "troppi", "troppe", "molto", "molta", "too", "very", "much"}
_LESS = {"poco", "poca", "pochi", "poche", "meno", "less", "little", "few"}
_UNSURE = {"so", "saprei", "know", "sure", "importa", "solo", "only"}
_NOT_A_BASS = {"piu", "tono", "volume", "in", "registro", "nota", "molto", "lower"}
_PIANO_VERBS = {"parte", "parti", "parta", "partire", "inizia", "iniziare", "comincia", "vai", "va", "pian", "piu", "molto", "piano",
                "canta", "fai", "fa", "entra", "sempre", "cosi"}
_TITLE_STOP = {"se", "quando", "un", "una", "il", "la", "lo", "quella", "quello", "questa", "questo", "io", "tu", "i", "a", "the",
               "that", "this", "it", "cosa", "dire", "si", "non", "ma", "e", "o", "anni", "di", "del", "della", "in", "con", "per"}


# ------------------------------------------------------------------------------------------------------- reading words

def _plain(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.lower().replace("’", "'"))
    text = "".join(c for c in text if not unicodedata.combining(c)).replace("don't", "dont").replace("4/4", " quattroquarti ")
    text = re.sub(r"(\d)[.,](\d)", r"\1\2", text)
    text = re.sub(r"[.,;:!?()\"\n…]+", " , ", text)
    return " ".join(re.sub(r"[^a-z0-9#, ]+", " ", text).split())


def _entries() -> list[tuple[str, str, list[str]]]:
    out = []
    for line in _LEXICON.replace("\n    |", " |").strip().splitlines():
        head, phrases = line.split(" = ", 1)
        kind, value = head.split(" ", 1)
        out.append((kind, value, [p.strip() for p in phrases.split("|")]))
    return out


@lru_cache(maxsize=1)
def _lexicon() -> tuple[re.Pattern, list[list[tuple[str, str, float]]]]:
    effects: dict[str, list] = defaultdict(list)
    for kind, value, phrases in _entries():
        for phrase in phrases:
            effects[phrase.lstrip("~")].append((kind, value, .55 if phrase.startswith("~") else 1.))
    # longest phrase first: "drum and bass" is never read as "bass"
    order = sorted(effects, key=lambda p: (-len(p.split()), "*" in p, -len(p)))
    groups = "|".join("(" + re.escape(p).replace(r"\*", r"\w*").replace(r"\ ", " ") + ")" for p in order)
    return re.compile(rf"(?<!\S)(?:{groups})(?!\S)"), [effects[p] for p in order]


@lru_cache(maxsize=1)
def _genre_words() -> list[str]:
    return sorted({p for kind, _, phrases in _entries() if kind == "genre" for p in phrases if p.isalpha() and len(p) > 4})


def _misspelt(word: str) -> str | None:
    """A long single word close to a genre name ("reggaetonn", "synthwawe"). Short words are too easy to mistake."""
    from difflib import get_close_matches
    if len(word) < 6 or not word.isalpha():
        return None
    near = get_close_matches(word, _genre_words(), n=1, cutoff=.86)
    return near[0] if near else None


def _polarity(tokens: list[str], i: int) -> tuple[float, int]:
    """(1 wanted, -1 refused, 0.4 "not too much", 0.6 "a little"; where those words start), for the phrase at token i."""
    soft = False
    for back in range(1, 7):
        j = i - back
        if j < 0 or tokens[j] == ",":
            break
        word = tokens[j]
        if back <= 2 and word in _LESS:
            return .6, j
        soft |= word in _SOFTEN
        if word == "no" and back > 2 or word == "ne" and back > 2:
            break
        if word in _NOT and not (word == "levare" and j and tokens[j - 1] == "in"):
            if j + 1 < len(tokens) and tokens[j + 1] in _UNSURE:
                break
            return (.4 if soft else -1.), j
        if word in _TURN or (word in _ASK and (j == 0 or tokens[j - 1] not in _NOT)):
            break
        if word in ("e", "and") and tokens[j + 1] in _ARTICLE:
            break
    return 1., i


def _is_softly(tokens: list[str], i: int) -> bool:
    """"parte piano" and "piano piano" are a dynamic, "il piano" and "giro di piano" are the instrument."""
    before = tokens[i - 1] if i else ","
    return before in _PIANO_VERBS or (i + 1 < len(tokens) and tokens[i + 1] == "piano")


def _matches(plain: str) -> list[dict]:
    """[{"kind", "value", "weight", "polarity", "at", "end", "words"}] in reading order."""
    pattern, effects = _lexicon()
    tokens = plain.split()
    starts, n = {}, 0
    for i, word in enumerate(tokens):
        starts[n] = i
        n += len(word) + 1
    out, used = [], set()

    def add(at, end, rows):
        used.update(range(at, end))
        polarity, start = _polarity(tokens, at)
        words = " ".join(tokens[start:end])
        out.extend({"kind": k, "value": v, "weight": w, "polarity": polarity, "at": at, "end": end, "words": words}
                   for k, v, w in rows)

    for m in pattern.finditer(plain):
        at = starts[m.start()]
        end = at + len(m[0].split())
        if m[0] in ("basso", "bassi") and at and tokens[at - 1] in _NOT_A_BASS:
            continue
        add(at, end, effects[m.lastindex - 1])
    for i, word in enumerate(tokens):
        if i in used:
            continue
        if word == "piano" and not _is_softly(tokens, i):
            add(i, i + 1, [("instrument", "piano", 1.)])
        elif (guess := _misspelt(word)) is not None:
            m = pattern.fullmatch(guess)
            add(i, i + 1, [(k, v, w * .85) for k, v, w in effects[m.lastindex - 1]])
    return sorted(out, key=lambda r: r["at"])


def _references(text: str) -> tuple[list[str], str]:
    """Artists and songs as the user said them, and the text without them ("Daft Punk" must not mean punk)."""
    name = r"[A-Z0-9][\w.$&'-]*(?:\s+(?:(?:of|the|di|e|&)\s+)?[A-Z0-9][\w.$&'-]*){0,4}"
    lead = (r"(?:tipo|alla|stile|come|like|ispirat[ao] a|sound (?:di|of)|style of|type beat (?:di|of)?|"
            r"(?:canzone|pezzo|brano|disco|song|track|album) (?:di|by|of|dei|degli))")
    found, masked = [], text

    def keep(value: str) -> None:
        nonlocal masked
        words = _plain(value).split()
        if not words or words[0] in _TITLE_STOP or words[0].isdigit() and len(words) == 1:
            return
        rest = _lexicon()[0].sub("", " ".join(words)).strip()
        if not rest:                       # "tipo Trap", "stile Boom Bap": a genre, not a name
            return
        value = value.strip(" .,'")
        if value not in found:
            found.append(value)
        masked = masked.replace(value, " , ")

    for m in re.finditer(rf"\b(?i:{lead})\s+(?:(?i:a|di|il|la|i|gli|un|una|the)\s+)?({name})", text):
        keep(m[1])
    for m in re.finditer(r"((?:[^\s,.;!?]+\s+){1,3})(?i:type beat)", text):
        words = [w for w in m[1].split() if _plain(w) not in _TITLE_STOP | _ASK]
        keep(" ".join(words))
    for m in re.finditer(r"[\"“«]([^\"”»]{2,60})[\"”»]", text):
        keep(m[1])
    return found, masked


def _number_words() -> dict[str, int]:
    tens_it = {20: "venti", 30: "trenta", 40: "quaranta", 50: "cinquanta", 60: "sessanta", 70: "settanta", 80: "ottanta", 90: "novanta"}
    tens_en = {20: "twenty", 30: "thirty", 40: "forty", 50: "fifty", 60: "sixty", 70: "seventy", 80: "eighty", 90: "ninety"}
    ones_it = ["", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove"]
    ones_en = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]
    out = {"cento": 100, "dieci": 10, "a hundred": 100, "one hundred": 100}
    for t, word in tens_it.items():
        for o, unit in enumerate(ones_it):
            stem = word[:-1] if o in (1, 8) else word
            out[stem + unit] = t + o
    for t, word in tens_en.items():
        for o, unit in enumerate(ones_en):
            out[(word + " " + unit).strip()] = t + o
    for word, value in list(out.items()):
        if value < 100:
            joiner = "a hundred " if " " in word or word.endswith("ty") else "cento"
            out[joiner + word] = 100 + value
            out["cento " + word] = 100 + value
            out["one " + word] = 100 + value
    return out


def _spoken_bpm(plain: str) -> float | None:
    """A tempo said in words or digits: "a 140 bpm", "centoquaranta battiti", "at ninety two bpm"."""
    names = _number_words()
    words = "|".join(sorted(map(re.escape, names), key=len, reverse=True))
    number = rf"(\d{{2,3}}|{words})"
    for pattern in (rf"\b{number} (?:bpm|battiti|b p m|beats per minute|di bpm)\b",
                    rf"\b(?:bpm|velocita|tempo) (?:a |di |at |of )?{number}\b",
                    rf"\b(?:a|sui|sugli|at|around|verso|circa) {number}\b(?! battut| bar| anni| second| volt| misur)"):
        for m in re.finditer(pattern, plain):
            value = names.get(m[1]) or int(m[1])
            if 50 <= value <= 200:
                return float(value)
    return None


def _spoken_key(plain: str) -> str | None:
    sol = dict(do="C", re="D", mi="E", fa="F", sol="G", la="A", si="B")
    m = re.search(r"\b(do|re|mi|fa|sol|la|si) ?(diesis|#|bemolle)? (minore|maggiore|min|magg)\b", plain)
    if m:
        note, sign, mode = sol[m[1]], m[2], m[3]
    else:
        m = re.search(r"\b([a-g]) ?(sharp|#|flat)? (minor|major|min|maj)\b", plain)
        if not m:
            return None
        note, sign, mode = m[1].upper(), m[2], m[3]
    sign = {"diesis": "#", "#": "#", "sharp": "#", "bemolle": "b", "flat": "b"}.get(sign, "")
    return f"{note}{sign} {'minor' if mode.startswith('min') else 'major'}"


# --------------------------------------------------------------------------------------------------------- directives

def _characters(tokens: list[str], at: int, end: int) -> list[str]:
    near = tokens[max(0, at - 1):end + 3]
    if "," in near[1:]:
        near = near[:near.index(",", 1)]
    return [name for name, words in _CHARACTER.items()
            if any(re.fullmatch(w.replace("*", r"\w*"), t) for w in words.split() for t in near)]


def _brass_voice(word: str) -> str | None:
    if word in ("tromba", "trombe") or word.startswith("trumpet"):
        return "trumpet"
    if word in ("corno", "corni", "horn", "horns"):
        return "horn"
    if word.startswith("trombon"):
        return "trombone"
    return None


def _brass_character(tokens: list[str], at: int, end: int) -> list[str]:
    """Keep articulation local to the instrument, including 'senza sordina'."""
    tags = []
    after = tokens[end:end + 3]
    stop = {",", "and", "e", "ma", "but", "poi", "then"}
    near = tokens[max(0, at - 1):at] + after[:next((i for i, t in enumerate(after) if t in stop or _brass_voice(t)), len(after))]
    text = " ".join(near)
    if re.search(r"\b(?:senza|without|no|non|not) (?:la )?(?:sordin\w*|muted?)\b", text):
        tags.append("open")
    elif any(t.startswith("sordin") or t in {"mute", "muted", "harmon"} for t in near):
        tags.append("muted")
    elif any(t.startswith("apert") or t in {"open", "unmuted"} for t in near):
        tags.append("open")
    if any(re.fullmatch("acustic(?:[ao]|h[ei])|acoustic|ver[aoei]|real", t) for t in near):
        tags.append("acoustic")
    return tags


def _role_near(rows: list[dict], row: dict) -> str | None:
    """"giro di piano", "la melodia con il flauto": the role word within four tokens, before the instrument first."""
    best = None
    for r in rows:
        if r["kind"] != "role":
            continue
        gap = row["at"] - r["end"] if r["end"] <= row["at"] else r["at"] - row["end"] + 2
        if 0 <= gap <= 4 and (best is None or gap < best[0]):
            best = gap, r["value"]
    return best[1] if best else None


def _directives(plain: str, rows: list[dict]) -> dict:
    """What the words ask for, each with the words that say it."""
    tokens = plain.split()
    wanted, avoided, seen = [], [], set()
    refused = [r["at"] for r in rows if r["kind"] == "instrument" and r["polarity"] < 0]
    for r in rows:
        # "senza accordi" refuses a part; in "senza giro di piano" it is the piano that goes
        part = r["kind"] == "role" and r["polarity"] < 0 and not any(abs(at - r["at"]) < 4 for at in refused)
        voice = _brass_voice(tokens[r["end"] - 1]) if r["value"] == "brass" else None
        key = (r["value"], voice, r["polarity"] > 0)
        if not (part or r["kind"] == "instrument") or key in seen:
            continue
        seen.add(key)
        entry = {"instrument": r["value"], "words": r["words"]}
        if voice:
            entry["brass_voice"] = voice
        if r["polarity"] < 0:
            avoided.append(entry)
            continue
        entry["role"] = _role_near(rows, r)
        if r["polarity"] < 1:
            entry["amount"] = "little"
        character = _characters(tokens, r["at"], r["end"])
        if r["value"] == "brass":
            character.extend(_brass_character(tokens, r["at"], r["end"]))
        if character:
            entry["character"] = character
        wanted.append(entry)

    def tags(kind: str, positive: bool = True) -> list[dict]:
        out = {}
        for r in rows:
            if r["kind"] == kind and (r["polarity"] > 0) == positive:
                out.setdefault(r["value"], {"tag": r["value"], "words": r["words"],
                                            **({"amount": "little"} if 0 < r["polarity"] < 1 else {})})
        return list(out.values())

    def one(kind: str) -> dict | None:
        got = [r for r in rows if r["kind"] == kind]
        if not got:
            return None
        r = got[0]
        opposite = {"slow": "medium", "fast": "medium", "sparse": "full", "full": "sparse", "high": "low", "low": "high"}
        value = r["value"] if r["polarity"] == 1 else opposite.get(r["value"], r["value"])
        return {"value": value, "words": r["words"]}

    only = re.search(r"(?:^|, )(?:(?!all|poi|prima|intro|inizio)\w+ ){0,3}(?:solo|soltanto|only|just) (.+?)(?: ,|$)", plain)
    only_rows = _matches(only[1]) if only else []
    exclusive = list(dict.fromkeys(r["value"] for r in only_rows if r["kind"] == "instrument" and r["polarity"] > 0))
    return {
        "mood": tags("mood"), "avoid_mood": tags("mood", False), "energy": one("energy"), "density": one("density"),
        "tempo": one("tempo"), "instruments": wanted, "avoid": avoided,
        "only": {"instruments": exclusive, "words": only[0].strip(" ,")} if exclusive else None,
        "drums": tags("drum"), "structure": tags("structure"), "other_styles": tags("other"),
        "genres": {"wanted": _genre_votes(rows, 1), "refused": _genre_votes(rows, -1)},
    }


def _genre_votes(rows: list[dict], sign: int) -> list[str]:
    return list(dict.fromkeys(r["value"] for r in rows if r["kind"] == "genre" and (r["polarity"] > 0) == (sign > 0)))


# -------------------------------------------------------------------------------------------------- rhythm similarity

_LEVEL = {"x": 1., "o": .8, "g": .3}
_KIT = {"kick": "kick", "snare": "snare", "clap": "snare", "rim": "snare", "hat": "hat", "open_hat": "hat"}


def _bar_sets(patterns: dict, limit: int = 4) -> list[dict[str, dict[int, float]]]:
    """pattern16 lists -> one {"kick": {step: level}, "snare": ..., "hat": ...} per bar."""
    bars: list[dict] = []
    for kind, value in (patterns or {}).items():
        lane = _KIT.get(kind)
        if lane is None:
            continue
        for b, text in enumerate(([value] if isinstance(value, str) else list(value or []))[:limit]):
            while len(bars) <= b:
                bars.append({"kick": {}, "snare": {}, "hat": {}})
            for step, c in enumerate(str(text)[:16]):
                if c in _LEVEL:
                    bars[b][lane][step] = max(_LEVEL[c], bars[b][lane].get(step, 0))
    return [b for b in bars if b["kick"] or b["snare"] or b["hat"]]


@lru_cache(maxsize=1)
def _style_table() -> dict[str, dict]:
    """Every template and variant with its tempo and the kick / snare / hat pattern combinations to compare."""
    out = {}
    for row in genres.list_genres():
        g = genres.get(row["id"])
        out[row["id"]] = {"id": row["id"], "name": g["name"], "base": row["id"], "variant": None, "bpm": g["bpm"],
                          "typical_bpm": g["typical_bpm"], "keys": g["keys"], "drums": g["drums"], "note": ""}
    for vid, v in VARIANTS.items():
        base = out.get(v["base"])
        if base and vid not in out:                    # a real template with this name wins over the borrowed one
            out[vid] = {**base, **v, "id": vid, "variant": vid}
    for style in out.values():
        style["grids"] = _grids(style["drums"])
    return out


def styles() -> dict[str, dict]:
    """{style id: {"name", "base" (template id), "variant", "bpm", "typical_bpm", "keys", "drums", "note"}}"""
    return _style_table()


def _grids(drums: dict) -> list[dict[str, dict[int, float]]]:
    def lane(*prefixes, skip=("build", "roll", "fill", "end", "pre", "break", "ghost", "intro", "climb", "phrase", "turn", "pickup",
                              "chorus")):
        rows = [p for k, p in drums.items() if k.split("_")[0] in prefixes and not any(s in k for s in skip)]
        return [q for p in rows for q in ([p] if isinstance(p, str) else p)][:4]
    kicks = lane("kick", "tamborzao") or [""]
    snares = lane("snare", "clap", "snap") or [""]
    every = [p for p in lane("hat") or lane("ride", "shaker") if len(p) >= 16]
    hats = ["".join("x" if any(p[i] in "xo" for p in every) else "g" if any(p[i] == "g" for p in every) else "." for i in range(16))]
    out = []
    for i, k in enumerate(kicks):
        bars = _bar_sets({"kick": k, "snare": snares[min(i, len(snares) - 1)] if i < 2 else snares[0], "hat": hats[0]})
        out.extend(bars)
    return out


def _overlap(a: dict[int, float], b: dict[int, float], steps: int, busy: set[int]) -> float:
    """Soft F-measure of two hit lists: same step counts in full, one step off counts a third. A mouth makes one sound at a
    time: what b has where a was busy with another sound proves nothing."""
    b = {s: w for s, w in b.items() if s in a or s not in busy}
    if not a and not b:
        return 1.
    if not a or not b:
        return 0.

    def covered(p, q):
        got = sum(w * max(1. if s in q else 0., .33 if (s - 1) % steps in q or (s + 1) % steps in q else 0.) for s, w in p.items())
        return got / sum(p.values())
    r, p = covered(a, b), covered(b, a)
    return 2 * r * p / (r + p) if r + p else 0.


def _bar_similarity(mine: dict, theirs: dict, steps: int) -> float:
    lanes = [(k, w) for k, w in (("kick", 1.), ("snare", 1.), ("hat", .3)) if mine[k]]
    if not lanes:
        return 0.
    total = sum(w * _overlap(mine[k], theirs[k], steps, {s for o in mine if o != k for s in mine[o]}) for k, w in lanes)
    missing = sum(.25 for k in ("kick", "snare") if not mine[k])       # half a pattern is weaker proof
    return total / (sum(w for _, w in lanes) + missing)


def _rescaled(bars: list[dict], factor: float) -> list[dict]:
    """The same hits counted twice as fast (factor 2: one bar becomes two) or twice as slow (0.5: two become one)."""
    if factor == 1:
        return bars
    if factor == 2:
        return [{k: {(s * 2) % 16: v for s, v in b[k].items() if s // 8 == half} for k in b} for b in bars for half in (0, 1)]
    pairs = [bars[i:i + 2] if i + 1 < len(bars) else [bars[i], bars[i]] for i in range(0, len(bars), 2)]
    return [{k: {s // 2 + 8 * j: v for j, b in enumerate(pair) for s, v in b[k].items() if s % 2 == 0} for k in pair[0]} for pair in pairs]


def _tempo_fit(bpm: float | None, low: float, high: float) -> float:
    if not bpm:
        return 1.
    if low <= bpm <= high:
        return 1.
    away = math.log2(low / bpm if bpm < low else bpm / high)
    return math.exp(-(away / .09) ** 2)


def _drum_bars(report: dict) -> tuple[list[dict], float]:
    best, weight = [], 0.
    for part in report.get("drums") or []:
        bars = _bar_sets(part.get("pattern16") or {})
        value = float(part.get("confidence") or 0) * min(1., .5 + .25 * len(bars))
        if bars and value > weight:
            best, weight = bars, value
    return best, min(1., weight)


def _rhythm_scores(report: dict, bpm: float | None, sure: bool) -> dict[str, tuple[float, float, float]]:
    """{style: (similarity 0..1, tempo factor used, share of the evidence that points here)}"""
    bars, _ = _drum_bars(report)
    if not bars:
        return {}
    raw = {}
    shifts = (0,) if sure else (0, 8, 4, 12)
    for sid, style in _style_table().items():
        best = (0., 1.)
        for factor in ((1, 2, .5) if bpm else (1,)):
            fit = _tempo_fit(bpm and bpm * factor, *style["bpm"])
            if fit < .15:
                continue
            mine = _rescaled(bars, factor)
            for shift in shifts:
                moved = [{k: {(s + shift) % 16: v for s, v in b[k].items()} for k in b} for b in mine] if shift else mine
                score = sum(max((_bar_similarity(b, g, 16) for g in style["grids"]), default=0.) for b in moved) / len(moved)
                score *= (.55 + .45 * fit) * (1. if not shift else .92) * (1. if factor == 1 else .97)
                best = max(best, (score, factor))
        raw[sid] = best
    total = sum(s ** 10 for s, _ in raw.values()) or 1.
    return {sid: (s, f, s ** 10 / total) for sid, (s, f) in raw.items()}


# --------------------------------------------------------------------------------------------------------------- fusion

def _text_of(report: dict, extra: str | None) -> str:
    words = report.get("words") or {}
    phrases = [p for p in words.get("phrases") or [] if p.get("text") and (p.get("min_probability") is None or p["min_probability"] >= .2)]
    said = words.get("text") or ""
    if phrases:
        said, last = "", None
        for p in phrases:
            gap = p.get("start_s", 0) - last if last is not None else 0
            said += (" " if gap < .35 else "\n") + p["text"].strip()
            last = p.get("end_s", 0)
    elif not said:
        said = "\n".join(s["text"] for s in report.get("segments") or [] if s.get("kind") == "speech" and s.get("text"))
    return "\n".join(t for t in (said.strip(), (extra or "").strip()) if t)


def _join(a: float, b: float) -> float:
    return 1 - (1 - a) * (1 - b)


def _word_evidence(rows: list[dict], bpm: float | None, score: dict, why: dict) -> None:
    named = [r for r in rows if r["kind"] == "genre"]
    for rank, r in enumerate(x for x in named if x["polarity"] > 0):
        value = (.92 if r["weight"] >= 1 else .9 * r["weight"]) * (1 if r["polarity"] == 1 else .5) * .94 ** min(rank, 4)
        score[r["value"]] = _join(score[r["value"]], value)
        why[r["value"]].append(f'the words say "{r["words"]}"')
    tables = (("other", _OTHER_TILT, "asked for"), ("mood", _TILT, "mood"), ("drum", _FEEL_TILT, "rhythm"),
              ("instrument", _SOUND_TILT, "sound"))
    for kind, table, label in tables:
        for value in dict.fromkeys(r["value"] for r in rows if r["kind"] == kind and r["polarity"] > 0):
            r = next(x for x in rows if x["value"] == value and x["kind"] == kind and x["polarity"] > 0)
            for sid, tilt in table.get(value, {}).items():
                in_time = max(_tempo_fit(bpm, *_style_table()[sid]["bpm"]), .7 * _tempo_fit(bpm and bpm * 2, *_style_table()[sid]["bpm"]))
                score[sid] = _join(score[sid], tilt * (.35 + .65 * in_time) * (1 if not any(n["polarity"] > 0 for n in named) else .35))
                if tilt >= .06:
                    why[sid].append(f'{label} "{r["words"]}"')


def fixed_tempo(tempo: dict) -> float | None:
    """A user correction or metronome overrides any number in the transcript."""
    if tempo.get("source") in ("provided", "click") and tempo.get("bpm"):
        return float(tempo["bpm"])
    return None


def _style_bpm(report: dict, said: float | None) -> tuple[float | None, str, float]:
    tempo = report.get("tempo") or {}
    if fixed := fixed_tempo(tempo):
        return fixed, tempo["source"], 1.
    if said:
        return said, "spoken", 1.
    bpm, confidence = tempo.get("bpm"), float(tempo.get("confidence") or 0)
    if not bpm or confidence < .3:
        return None, "none", 0.
    return float(bpm), tempo.get("source") or "none", confidence


def _tempo_evidence(bpm, source, confidence, score, why) -> None:
    if not bpm:
        return
    for sid, style in _style_table().items():
        fits = [f for f in (1, 2, .5) if style["bpm"][0] <= bpm * f <= style["bpm"][1]]
        if not fits:
            continue
        narrow = min(1., .12 / max(.02, math.log2(style["bpm"][1] / style["bpm"][0])))
        value = (.2 if source in ("spoken", "provided") else .12) * confidence * (.5 + .5 * narrow) * _EVERYDAY.get(sid, 1.)
        value *= 1 if fits[0] == 1 else .35 if source == "spoken" else .7
        score[sid] = _join(score[sid], value)
        shown = f"{bpm:g} BPM" + ("" if fits[0] == 1 else f" (counted as {bpm * fits[0]:g})")
        why[sid].append(f"{shown}, {'said aloud' if source == 'spoken' else source}: inside {style['bpm'][0]}-{style['bpm'][1]}")


def _rhythm_evidence(report, bpm, confidence, score, why) -> None:
    _, trust = _drum_bars(report)
    sure = (report.get("tempo") or {}).get("source") in ("click", "provided") or trust >= .6
    for sid, (similar, factor, share) in _rhythm_scores(report, bpm if confidence >= .3 else None, sure).items():
        if similar < .6:
            continue
        # A groove shared by six templates proves little, one that matches a single template proves a lot.
        value = trust * ((similar - .6) / .4) ** 1.2 * (.22 + .6 * min(1., share * 2.2))
        score[sid] = _join(score[sid], value)
        counted = {1: "", 2: ", counted twice as fast", .5: ", counted twice as slow"}[factor]
        why[sid].append(f"mouth drums {similar:.0%} like its pattern{counted}")


def _light_tilt(report, directives, score, why) -> None:
    feel = report.get("feel") or {}
    energy = {"high": .9, "low": .15}.get((directives["energy"] or {}).get("value"), feel.get("energy"))
    key = (report.get("key") or {})
    mode = None
    if key.get("key") and float(key.get("confidence") or 0) >= .5:
        try:
            mode = parse_key(key["key"])[1]
        except ValueError:
            pass
    for sid, style in _style_table().items():
        if isinstance(energy, (int, float)) and sid in _ENERGY:
            score[sid] *= 1.06 - .16 * abs(_ENERGY[sid] - energy)
        if mode in ("major", "minor") and score[sid]:
            same = sum(mode in k for k in style["keys"]) / len(style["keys"])
            score[sid] *= .97 + .06 * same
        if sid not in directives["genres"]["wanted"]:
            score[sid] *= _COMMON.get(sid, 1.)


def _candidates(rows, report, directives, said_bpm) -> list[dict]:
    score: dict[str, float] = {sid: 0. for sid in _style_table()}
    why: dict[str, list[str]] = defaultdict(list)
    bpm, source, confidence = _style_bpm(report, said_bpm)
    _word_evidence(rows, bpm, score, why)
    _tempo_evidence(bpm, source, confidence, score, why)
    _rhythm_evidence(report, bpm, confidence, score, why)
    _light_tilt(report, directives, score, why)
    wanted = directives["genres"]["wanted"]
    for sid, style in _style_table().items():
        if sid not in wanted and {sid, style["base"]} & {*directives["genres"]["refused"]} - {*wanted}:
            score[sid] *= .03
    order = sorted((s for s in score if score[s] >= .04), key=lambda s: (-round(score[s], 4), s))[:MAX_CANDIDATES]
    out = []
    for sid in order:
        style = _style_table()[sid]
        out.append({"genre": style["base"], "variant": style["variant"], "name": style["name"],
                    "score": round(min(.97, score[sid]), 3), "evidence": why[sid][:6] + ([style["note"]] if style["note"] else []),
                    "bpm": list(style["bpm"])})
    return out


NOTHING = {"genre": "lofi-hip-hop", "variant": None, "name": "Lo-fi hip hop", "score": .05, "bpm": [70, 90],
           "evidence": ["nothing in the recording points to a style: a neutral starting point, ask the user"]}


def style_from(report: dict, text: str | None = None) -> dict:
    """Style candidates (best first, score 0..1), directives and the words behind them. `text`: what the user wrote in
    chat, read together with the recording. "clear" is false when the caller should ask one question about the style."""
    report = report or {}
    said = _text_of(report, text)
    references, masked = _references(said)
    plain = _plain(masked)
    rows = _matches(plain)
    directives = _directives(plain, rows)
    bpm = _spoken_bpm(plain)
    key = _spoken_key(plain)
    candidates = _candidates(rows, report, directives, bpm) or [dict(NOTHING)]
    best = candidates[0]["score"]
    clear = best >= CLEAR and (len(candidates) < 2 or best - candidates[1]["score"] >= .06 or best >= .8)
    return {"candidates": candidates, "directives": directives, "clear": clear,
            "spoken": {"text": said, "language": (report.get("words") or {}).get("language"), "references": references,
                       "bpm": bpm, "key": key}}
