"""The first loop written from a voice idea. Only the starter sounds are installed here, as on a new computer."""
import json
import os

import pytest

from roccia_music.core.errors import RocciaError
from roccia_music.engine.arrangement import validate
from roccia_music.studio.voice_draft import draft

TREBLE = [[0, 57, 1, .8], [1, 60, .5, .7], [1.5, 62, .5, .7], [2, 64, 1.5, .9], [3.5, 62, .5, .6],
          [4, 60, 1, .8], [5, 59, .5, .6], [5.5, 60, .5, .7], [6, 57, 2, .9]]
LOW = [[0, 45, 1.5, .9], [1.5, 45, .5, .7], [2, 48, 1, .8], [4, 41, 1.5, .9], [5.5, 41, .5, .7], [6, 43, 2, .8]]


@pytest.fixture(autouse=True)
def starter_only(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ROCCIA_MUSIC_PACKS", str(tmp_path / "packs"))
    monkeypatch.setenv("ROCCIA_STUDIO_CONFIG_DIR", str(tmp_path / "cfg"))


def report(text="", bpm=None, source="beatbox", key=None, lines=(), drums=None, swing=0.):
    out = {"schema": "roccia.voice-idea/1", "segments": [], "words": {"text": text, "language": "it"},
           "tempo": {"bpm": bpm, "confidence": .8 if bpm else 0, "source": source if bpm else "none"},
           "key": {"key": key, "confidence": .8 if key else 0, "source": "melody" if key else "none"}, "melodies": [], "drums": []}
    for i, (role, notes) in enumerate(lines, 1):
        out["segments"].append({"id": i, "kind": "melody", "role": role})
        out["melodies"].append({"segment": i, "role": role, "start_beat": 0, "notes": notes, "confidence": .8})
    if drums:
        hits = [[b * 4 + i / 4, k, .9, .9] for k, bars in drums.items() for b, bar in enumerate(bars)
                for i, c in enumerate(bar) if c != "."]
        out["segments"].append({"id": 9, "kind": "beatbox", "role": "drums"})
        out["drums"].append({"segment": 9, "start_beat": 0, "bars": len(next(iter(drums.values()))), "hits": sorted(hits),
                             "pattern16": drums, "swing": swing, "confidence": .8})
    return out


BOOM = {"kick": ["x......x..x....."] * 2, "snare": ["....x.......x..."] * 2, "hat": ["x.x.x.x.x.x.x.x."] * 2}
DEMBOW = {"kick": ["x...x...x...x..."] * 2, "snare": ["...x..x....x..x."] * 2}
FLOOR = {"kick": ["x...x...x...x..."] * 2, "snare": ["....x.......x..."] * 2, "hat": ["..x...x...x...x."] * 2}
SLOW_TRAP = {"kick": ["x..x.x..x..x.x.."], "snare": ["....x.......x..."], "hat": ["xxxxxxxxxxxxxxxx"]}
CASES = {
    "boom bap": report(bpm=91, drums=BOOM), "dembow": report(bpm=95, drums=DEMBOW), "house": report(bpm=124, drums=FLOOR),
    "trap": report(bpm=71, drums=SLOW_TRAP), "melody": report(bpm=88, source="melody", key="A minor", lines=[("lead", TREBLE)]),
    "bass": report(bpm=98, source="melody", key="A minor", lines=[("bass", LOW)]), "words": report("una trap cattiva col piano"),
    "all": report("un reggaeton", 94, key="A minor", lines=[("bass", LOW), ("lead", TREBLE)], drums=DEMBOW), "nothing": report(),
}


def write(rep, **kw):
    return draft(rep, **{"title": "Prova", **kw})


def track(arr, tid):
    return next((t for t in arr["tracks"] if t["id"] == tid), None)


def hits(arr, tid, bar=None):
    return [h for p in track(arr, tid)["parts"] for h in p["hits"] if bar is None or h[0] == bar]


def steps(arr, tid, bar=0):
    return [round(h[1]) for h in hits(arr, tid, bar)]


@pytest.mark.parametrize("name", CASES)
def test_every_idea_becomes_a_playable_loop(name):
    out = write(CASES[name])
    arr = out["arrangement"]
    checked = validate(arr, ".")
    assert checked["errors"] == [] and checked["warnings"] == []
    assert all(os.path.isfile(s["file"]) or s["file"].startswith(("pack:", "starter:")) for s in arr["sounds"].values())
    assert json.dumps(arr, allow_nan=False, sort_keys=True) == json.dumps(write(CASES[name])["arrangement"], sort_keys=True)
    assert set(arr["sections"]) == set(arr["meta"]["roccia_scene"]) and arr["bars"] == arr["end"]["bar"] == 8
    assert all(1 <= len(s["title"]) <= 24 for s in arr["meta"]["roccia_scene"].values())
    assert {h[0] for t in arr["tracks"] for h in hits(arr, t["id"])} == set(range(8))          # no silent bar
    assert out["next"] and all(isinstance(x, str) for k in ("from_voice", "added", "assumptions", "next") for x in out[k])


@pytest.mark.parametrize("name", CASES)
def test_descriptions_say_who_made_each_part(name):
    """The interface reads these two prefixes to tell the user which parts are theirs."""
    arr = write(CASES[name])["arrangement"]
    mine = set(arr["meta"]["voice_idea"]["from_voice"])
    for t in arr["tracks"]:
        assert t["description"].startswith("From your voice" if t["id"].replace("-", "_") in mine else "Added"), t


def test_the_performed_drums_stay_as_they_are():
    arr = write(CASES["dembow"])["arrangement"]
    assert arr["genre"] == "reggaeton-dembow"
    assert steps(arr, "kick") == [0, 4, 8, 12] and steps(arr, "snare") == [3, 6, 11, 14]
    house = write(CASES["house"])["arrangement"]
    assert house["genre"] == "house" and steps(house, "hat") == [2, 6, 10, 14] and not track(house, "open-hat")


def test_the_kick_a_mouth_cannot_make_under_the_clap():
    boots_and_cats = report(bpm=124, drums={**FLOOR, "kick": ["x.......x......."] * 2})
    out = write(boots_and_cats)
    assert out["arrangement"]["genre"] == "house" and steps(out["arrangement"], "kick") == [0, 4, 8, 12]
    assert any("one sound at a time" in x for x in out["added"])
    assert steps(write(boots_and_cats, genre="boom bap")["arrangement"], "kick") == [0, 8]


def test_a_pickup_before_beat_1_goes_to_the_end_of_the_loop():
    rep = report(bpm=91, lines=[("lead", [[-.5, 64, .5, .7], *TREBLE])], drums=BOOM)
    rep["drums"][0]["hits"] = [[-.5, "snare", .6, .9], [-.25, "snare", .7, .9], *rep["drums"][0]["hits"]]
    arr = write(rep)["arrangement"]
    assert steps(arr, "snare", 0) == [4, 12] and steps(arr, "snare", 3) == [4, 12, 14, 15]
    assert steps(arr, "lead", 0)[0] == 0 and steps(arr, "lead", 1)[-1] == 14


def test_a_trap_heard_at_71_is_written_at_142_with_the_snare_on_beat_3():
    out = write(CASES["trap"])
    arr = out["arrangement"]
    assert arr["bpm"] == 142 and arr["genre"] == "trap" and steps(arr, "snare") == [8]
    assert any("142 BPM instead of 71" in x for x in out["assumptions"])
    assert any(h[1] % 1 for h in hits(arr, "hat", 7))                      # a 32nd roll closes the loop


def test_a_trap_asked_at_80_keeps_the_number_and_the_feel():
    arr = write(report("una trap"), bpm=80)["arrangement"]
    assert arr["bpm"] == 80 and steps(arr, "snare") == [4, 12]


def test_the_sung_melody_is_repeated_note_for_note_and_leads():
    arr = write(CASES["melody"])["arrangement"]
    got = [h[3] for h in hits(arr, "lead") if h[0] < 2]
    assert {m - n[1] for m, n in zip(got, TREBLE, strict=True)} in ({0}, {12}, {24})
    assert track(arr, "motif") is None and track(arr, "lead")["bus"] == "main"


def test_a_two_octave_low_hum_is_a_bass_and_stays_low():
    arr = write(CASES["bass"])["arrangement"]
    assert all(28 <= h[3] <= 48 for h in hits(arr, "bass"))
    assert [h[3] % 12 for h in hits(arr, "bass") if h[0] < 2] == [n[1] % 12 for n in LOW]


def test_added_chords_never_rub_against_what_was_sung():
    arr = write(CASES["all"])["arrangement"]
    chords = [(h[0] * 16 + h[1], h[4], h[3]) for h in hits(arr, "chords")]
    for part in ("bass", "lead"):
        for bar, step, _, midi, length in hits(arr, part):
            at = bar * 16 + step
            for s, d, m in chords:
                if min(at + length, s + d) - max(at, s) >= 3:
                    assert abs(m - midi) % 12 != 1 or (m < midi) == (part == "bass"), (part, at, midi, m)


@pytest.mark.parametrize("source", ["provided", "click"])
def test_words_do_not_undo_corrections_or_metronome(source):
    from roccia_music.method.voice_style import style_from
    from roccia_music.studio.voice_draft import Notes, _key, _tempo, styles
    rep = report("una trap a 140 bpm in la minore", 96.5, source, "E minor")
    rep["key"]["source"] = "provided"
    read = style_from(rep)
    evidence = " ".join(e for c in read["candidates"] for e in c["evidence"])
    assert "96.5 BPM" in evidence and "140 BPM" not in evidence
    assert read["spoken"]["bpm"] == 140 and read["spoken"]["key"] == "A minor"
    style = styles()["trap"]
    assert _tempo(rep, None, 140, style, {}, Notes()) == (96.5, 1.)
    assert _key(rep, None, "A minor", [], style, Notes())[0] == "E minor"
    assert _tempo(rep, 101, 140, style, {}, Notes()) == (101., 1.)
    assert _key(rep, "F minor", "A minor", [], style, Notes())[0] == "F minor"


def test_wrong_notes_move_into_a_sure_key_only():
    off = [*TREBLE[:-1], [6, 58, 2, .9]]
    sure = write(report(bpm=88, key="A minor", lines=[("lead", off)]))
    assert hits(sure["arrangement"], "lead", 1)[-1][3] % 12 in (9, 11) and any("into the key" in x for x in sure["assumptions"])
    loose = report(bpm=88, lines=[("lead", off)])
    loose["key"] = {"key": "A minor", "confidence": .2, "source": "melody"}
    assert any(h[3] % 12 == 10 for h in hits(write(loose)["arrangement"], "lead"))


def test_a_tune_sung_in_another_key_moves_as_a_whole():
    """People say "in A minor" and hum in B flat minor: same tune, right key. Snapping single notes would spoil it."""
    sung = [[b, m + 1, n, v] for b, m, n, v in TREBLE]
    out = write(report("in la minore", 88, "melody", "A minor", [("lead", sung)]))
    right = write(report("in la minore", 88, "melody", "A minor", [("lead", TREBLE)]))
    assert hits(out["arrangement"], "lead") == hits(right["arrangement"], "lead")
    assert any("1 semitone above the key: moved as a whole" in x for x in out["assumptions"])
    assert not any("moved as a whole" in x for x in right["assumptions"])


def test_words_decide_what_is_left_out():
    arr = write(report("una trap senza hi-hat e senza accordi"))["arrangement"]
    assert not {"hat", "open-hat", "chords"} & {t["id"] for t in arr["tracks"]}
    only = write(report("boom bap, solo batteria e basso"))["arrangement"]
    assert {t["bus"] for t in only["tracks"]} == {"drums", "bass"}
    quiet = write(report("boom bap, parte piano poi esplode"))["arrangement"]
    assert min(h[0] for h in hits(quiet, "kick")) == 4


def test_an_instrument_that_is_not_installed_is_said():
    out = write(report("una trap col giro di piano"))
    assert any("piano" in x for x in out["assumptions"]) and any("piano" in x for x in out["next"])


@pytest.mark.parametrize("bars", [2, 4, 12, 16, 32])
def test_any_length(bars):
    arr = write(CASES["melody"], bars=bars)["arrangement"]
    assert validate(arr, ".")["errors"] == [] and max(h[0] for t in arr["tracks"] for h in hits(arr, t["id"])) == bars - 1


@pytest.mark.parametrize(("genre", "style"), [("trap", "trap"), ("Boom Bap", "boom-bap"), ("reggaeton", "reggaeton-dembow"),
                                              ("hip hop", "hip-hop"), ("rock", "rock-pop-punk"), ("R&B", "rnb"), ("jazz", "neo-soul")])
def test_ids_and_common_names_are_genres(genre, style):
    assert write(report(), genre=genre)["arrangement"]["meta"]["voice_idea"]["style"] == style


def test_a_second_draft_keeps_the_variant_the_words_name():
    first = write(report("un beat hip hop"))["arrangement"]
    again = write(report("un beat hip hop"), genre=first["genre"])["arrangement"]
    assert first["genre"] == "boom-bap" and again["meta"]["voice_idea"]["style"] == "hip-hop"


def test_choices():
    left = write(CASES["melody"], choices={"without": "batteria, basso"})["arrangement"]
    assert {t["id"] for t in left["tracks"]} == {"chords", "lead"}
    moved = write(CASES["melody"], choices={"roles": '{"1": "bass"}'})["arrangement"]
    assert moved["meta"]["voice_idea"]["from_voice"] == ["bass"]


@pytest.mark.parametrize(("kw", "says"), [({"genre": "polka"}, "Unknown genre"), ({"bpm": 400}, "40 to 240"), ({"key": "H"}, "Unknown key"),
                                          ({"bars": 0}, "bars"), ({"choices": {"banana": "x"}}, "Unknown choice"),
                                          ({"choices": {"without": "zzz"}}, "Unknown part"),
                                          ({"choices": {"chords": "pack:no/no"}}, "not installed")])
def test_wrong_requests_say_what_to_do(kw, says):
    with pytest.raises(RocciaError, match=says) as e:
        write(CASES["melody"], **kw)
    assert e.value.hint


@pytest.mark.parametrize("odd", [{}, {"segments": None, "words": None, "tempo": None, "key": None, "melodies": None, "drums": None},
                                 {"melodies": [{"notes": []}], "drums": [{"hits": []}], "tempo": {"bpm": None}, "key": {"key": None}}])
def test_a_poor_report_still_gives_a_loop_and_says_it_is_a_guess(odd):
    out = write(odd)
    assert validate(out["arrangement"], ".")["errors"] == [] and out["from_voice"] == []
    assert any("guess" in x for x in out["assumptions"])


def _brass_pick(monkeypatch, text, bank, *, choice=None):
    """Use the real directive parser and selector without audio or an installed pack."""
    from roccia_music.studio import voice_draft as vd
    families = {name: [(root, {"id": name, "sound": {"category": "brass", "root_midi": root}})]
                for name, root in bank.items()}
    monkeypatch.setattr(vd, "_sounds", lambda: ([], families))
    asked = vd._asked(vd.style_from({}, text)["directives"], vd._choices({"lead": choice} if choice else None))
    told = vd.Notes()
    loop = vd.Loop("lead", 1, [[0, .6, 63, 2]], mine=True)
    _, row = vd._cast("lead", loop, vd._BOOM, asked, {"lead"}, told)
    return row["id"], told


@pytest.mark.parametrize("text, expected", [
    ("trombe epiche", "trumpet"), ("trombe aperte senza corni", "trumpet"), ("corno senza sordina", "horn"),
    ("trombe con sordina", "trumpet-muted"), ("muted French horn", "horn-muted"), ("tromboni", "trombone"),
])
def test_named_brass_preserves_instrument_and_articulation(monkeypatch, text, expected):
    bank = {"trumpet": 60, "horn": 63, "trombone": 56, "trumpet-muted": 63, "horn-muted": 60, "jx-brass": 63}
    picked, told = _brass_pick(monkeypatch, text, bank)
    assert picked == expected
    assert not told.assumptions


def test_brass_draft_discloses_nearest_synth_and_respects_override(monkeypatch):
    bank = {"trumpet-muted": 60, "horn-muted": 63, "jx-brass": 72, "jupiter-brass": 60}
    picked, told = _brass_pick(monkeypatch, "trombe epiche", bank)
    assert picked == "jupiter-brass"
    assert "open trumpet" in told.assumptions[0] and "synth brass" in told.assumptions[0]
    assert _brass_pick(monkeypatch, "trombe epiche", bank, choice="corno con sordina")[0] == "horn-muted"


@pytest.mark.parametrize("text", ["trombe acustiche", "tromba senza synth", "tromba con sordina", "muted trombone"])
def test_missing_brass_does_not_substitute_other_instrument_or_unwanted_synth(monkeypatch, text):
    with pytest.raises(RocciaError, match="one-shot in range") as exc:
        _brass_pick(monkeypatch, text, {"horn-muted": 63, "jx-brass": 63, "trombone-fall": 63, "trumpet-muted": 89})
    assert "installed_only=true" in exc.value.hint
