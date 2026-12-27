"""The style of a beat described by voice: what the words, the tempo and the mouth drums say, and when they say nothing."""
import json

import pytest

from roccia_music.method import genres
from roccia_music.method.voice_style import CLEAR, VARIANTS, style_from, styles


def said(text, **report):
    return style_from({"schema": "roccia.voice-idea/1", "words": {"text": text}, **report})


def played(bpm, **pattern):
    hits = [[b * 4 + i / 4, kind, .9, .9] for kind, bars in pattern.items() for b, bar in enumerate(bars)
            for i, c in enumerate(bar) if c != "."]
    return {"schema": "roccia.voice-idea/1", "tempo": {"bpm": bpm, "confidence": .8, "source": "beatbox"},
            "drums": [{"segment": 1, "start_beat": 0, "bars": len(next(iter(pattern.values()))), "hits": sorted(hits),
                       "pattern16": pattern, "swing": 0., "confidence": .8}]}


def best(style):
    top = style["candidates"][0]
    return top["variant"] or top["genre"]


def tags(style, name):
    return {x.get("tag") or x.get("instrument") for x in style["directives"][name]}


@pytest.mark.parametrize(("text", "style"), [
    ("una trappetta cattiva", "trap"), ("voglio un reggheton da club", "reggaeton-dembow"), ("fammi un drill", "horror-drill"),
    ("vecchia scuola, boom bap", "boom-bap"), ("un pezzo house da ballare", "house"), ("roba lofi per studiare", "lofi-hip-hop"),
    ("tipo anni ottanta", "synthwave-gta"), ("a techno track", "techno"), ("una canzone pop allegra", "pop"),
    ("a slow r&b beat", "rnb"), ("non voglio la trap voglio il boom bap", "boom-bap"),
])
def test_named_styles_are_understood(text, style):
    read = said(text)
    assert best(read) == style and read["clear"]
    assert read["candidates"][0]["evidence"]


def test_negation_and_directives():
    read = said("una trappetta cattiva col giro di piano, senza hi-hat")
    assert tags(read, "avoid") == {"hat"} and "aggressive" in tags(read, "mood")
    assert [(x["instrument"], x["role"]) for x in read["directives"]["instruments"]] == [("piano", "lead")]
    assert tags(said("house senza accordi"), "avoid") == {"chords"}
    assert tags(said("senza giro di piano"), "avoid") == {"piano"}
    assert tags(said("house senza chitarra solista"), "avoid") == {"guitar"}
    assert said("non voglio la trap")["directives"]["genres"] == {"wanted": [], "refused": ["trap"]}
    assert best(said("non voglio la trap")) != "trap"
    assert best(said("un beat hip hop, non boom bap")) == "hip-hop"


@pytest.mark.parametrize("text", ["parte piano poi esplode", "all'inizio solo piano poi entra la batteria"])
def test_a_quiet_start(text):
    read = said(text)
    assert "quiet_start" in tags(read, "structure") and read["directives"]["only"] is None


def test_an_artist_is_a_direction_and_never_a_genre():
    read = said("una base tipo Travis Scott")
    assert read["spoken"]["references"] == ["Travis Scott"]
    assert not read["clear"] and read["directives"]["genres"]["wanted"] == []


def test_spoken_tempo_and_key():
    read = said("un drill in la minore a 142 bpm")
    assert read["spoken"]["bpm"] == 142 and read["spoken"]["key"] == "A minor"


@pytest.mark.parametrize(("bpm", "pattern", "style"), [
    (95, {"kick": ["x...x...x...x..."], "snare": ["...x..x....x..x."]}, "reggaeton-dembow"),
    (124, {"kick": ["x...x...x...x..."], "snare": ["....x.......x..."], "hat": ["..x...x...x...x."]}, "house"),
    (91, {"kick": ["x......x..x....."], "snare": ["....x.......x..."], "hat": ["x.x.x.x.x.x.x.x."]}, "boom-bap"),
    (142, {"kick": ["x.....x...x....."], "snare": ["........x......."], "hat": ["x.x.x.x.x.x.x.x."]}, "trap"),
    (71, {"kick": ["x..x.x..x..x.x.."], "snare": ["....x.......x..."], "hat": ["xxxxxxxxxxxxxxxx"]}, "trap"),
])
def test_mouth_drums_point_to_a_style(bpm, pattern, style):
    assert best(style_from(played(bpm, **pattern))) == style


def test_words_beat_the_rhythm():
    report = played(124, kick=["x...x...x...x..."], snare=["....x.......x..."])
    assert best(style_from(report, "voglio una trap")) == "trap"


@pytest.mark.parametrize("report", [{}, {"words": None, "tempo": None, "key": None, "drums": None, "melodies": None, "feel": None},
                                    {"words": {"text": ""}, "tempo": {"bpm": None}, "drums": [{"hits": []}], "melodies": []}])
def test_nothing_known_says_so(report):
    read = style_from(report)
    assert not read["clear"] and read["candidates"][0]["score"] < .1
    assert "ask the user" in read["candidates"][0]["evidence"][0]


def test_output_is_json_ordered_and_uses_real_templates():
    read = said("qualcosa di scuro col pianoforte", tempo={"bpm": 90, "confidence": .6, "source": "melody"})
    assert json.loads(json.dumps(read, allow_nan=False)) == read and read == said(
        "qualcosa di scuro col pianoforte", tempo={"bpm": 90, "confidence": .6, "source": "melody"})
    scores = [c["score"] for c in read["candidates"]]
    ids = {g["id"] for g in genres.list_genres()}
    assert scores == sorted(scores, reverse=True) and all(0 <= s <= 1 for s in scores)
    assert {c["genre"] for c in read["candidates"]} <= ids and read["clear"] == (scores[0] >= CLEAR)
    assert {s["base"] for s in styles().values()} <= ids and not set(VARIANTS) & ids


@pytest.mark.parametrize("gid", ["trap", "house", "techno", "pop"])
def test_new_templates_are_valid_and_say_their_targets_are_derived(gid):
    assert genres.validate(genres.get(gid), gid) == []
    assert "Derived, not measured" in genres.markdown(gid)
    assert not styles()[gid]["variant"]
