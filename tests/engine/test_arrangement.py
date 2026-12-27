"""Arrangement load / migration / validation / example / project (light: no rendering)."""
import json
import os

import pytest

from roccia_music.core.errors import MissingSound
from roccia_music.engine import arrangement as A
from roccia_music.engine import project

from .synthetic import mock_starter, write_sounds

LEGACY = {
    "bpm": 100, "battute": 8, "titolo": "legacy",
    "suoni": {"kick": {"file": "kick.wav", "midi": 31}, "hat": {"file": "hat.wav", "midi": None}},
    "tracce": [
        {"id": "kick", "bus": "batteria", "suono": "kick", "nota": 33, "taglia": True, "allinea_fine": False,
         "parti": [{"da": 2, "a": 8, "pattern16": "x...x...x...x...", "ultima": "x.x.x.x.x.x.xxxx"}]},
        {"id": "hat", "bus": "batteria", "suono": "hat", "parti": [{"colpi": [[1, 2, 0.5, None, 2]]}],
         "automazione": [{"tipo": "hp", "punti": [[0, 4000], [2, 20]]}]},
        {"id": "pad", "bus": "musica", "stem": "hat.wav", "parti": [{"da": 0, "a": 8, "lunghezza_battute": 2}]},
    ],
    "sidechain": {"da": ["kick"], "su": ["musica"], "db": -6, "rilascio_ms": 150},
    "bus": {"musica": {"satura": 1.5, "largo": {"db": 2, "sopra": 1200}, "mono_sotto": 150, "densita": 0.1,
                       "riverbero": {"stanza": 0.9, "wet": 0.2, "hp": 300, "smorza": 0.3, "largo": 0.8}}},
    "nastro": [{"battuta": 5, "passo": 8, "passi": 8, "forma": 1.4, "bus": ["batteria"]}],
    "master": {"lufs": -9.0, "tetto_db": -1.0, "colla": {"soglia_db": -14, "rapporto": 2, "attacco_ms": 30, "rilascio_ms": 120}},
}


@pytest.fixture
def sounds_dir(tmp_path):
    write_sounds(str(tmp_path))
    return str(tmp_path)


def test_legacy_migration(sounds_dir):
    a = A.load(LEGACY, sounds_dir)
    assert a["bars"] == 8 and a["title"] == "legacy" and a["_loaded"]["legacy"]
    assert a["sounds"]["kick"]["root_midi"] == 31
    k = a["tracks"][0]
    assert k["sound"] == "kick" and k["note"] == 33 and k["choke"] is True and k["align_end"] is False
    assert k["parts"][0] == {"from": 2, "to": 8, "pattern16": "x...x...x...x...", "last": "x.x.x.x.x.x.xxxx"}
    assert a["tracks"][1]["parts"][0]["hits"] == [[1, 2, 0.5, None, 2]]
    assert a["tracks"][1]["automation"] == [{"type": "hp", "points": [[0, 4000], [2, 20]]}]
    assert a["tracks"][2]["parts"][0]["length_bars"] == 2
    assert a["sidechain"] == [{"from": ["kick"], "to": ["musica"], "db": -6, "release_ms": 150}]
    bus = a["buses"]["musica"]
    assert bus["saturate"] == 1.5 and bus["wide"] == {"db": 2, "above": 1200} and bus["mono_below"] == 150
    assert bus["density"] == 0.1 and bus["reverb"] == {"room": 0.9, "wet": 0.2, "hp": 300, "damping": 0.3, "width": 0.8}
    assert a["tape_stops"] == [{"bar": 5, "step": 8, "steps": 8, "shape": 1.4, "buses": ["batteria"]}]
    m = a["master"]
    assert m["ceiling_db"] == -1.0 and m["console"] is True
    assert m["glue"] == {"threshold_db": -14, "ratio": 2, "attack_ms": 30, "release_ms": 120}
    assert a["end"] == {"bar": 8, "tail_s": 1.5}
    v = A.validate(a, sounds_dir)
    assert v["errors"] == [], v["errors"]
    assert v["summary"]["legacy_migrated"]


def test_load_from_file_and_defaults(tmp_path, sounds_dir):
    p = tmp_path / "a.json"
    p.write_text(json.dumps({"bpm": 120, "sounds": {}, "tracks": [], "sidechain": {"from": ["k"], "to": ["x"], "db": -3}}))
    a = A.load(str(p))
    assert a["bars"] == 0 and isinstance(a["sidechain"], list) and a["master"]["lufs"] == -9.0
    assert "master.lufs" in a["_loaded"]["defaults"]
    assert a["_loaded"]["project_dir"] == str(tmp_path)


def _base(sounds_dir, **over):
    arr = {"bpm": 120, "bars": 16, "sounds": {"kick": {"file": "kick.wav", "root_midi": 31}},
           "tracks": [{"id": "kick", "bus": "drums", "sound": "kick", "parts": [{"from": 4, "to": 16, "pattern16": "x...x...x...x..."}]}],
           "master": {"lufs": -9}}
    arr.update(over)
    return A.load(arr, sounds_dir)


def test_canvas_sections(sounds_dir):
    arr = _base(sounds_dir, sections={"hook": [8, 16], "verse": [0, 8]},
                meta={"roccia_scene": {"verse": {"title": "Strofa"}, "hook": {"title": "Rit.", "color": "#F6Aa22"}}})
    assert not A.validate(arr, sounds_dir)["warnings"]
    arr["sections"] = {"new": [2, 9], "hook": [8, 14]}
    arr["meta"]["roccia_scene"]["hook"]["color"] = "orange"
    result = A.validate(arr, sounds_dir)
    assert not result["errors"]
    for problem in ("gap", "overlap", "ends at bar", "no matching section", "title", "#RRGGBB"):
        assert any(problem in w for w in result["warnings"])
    del arr["meta"]
    assert not A.validate(arr, sounds_dir)["warnings"]
    arr["sections"] = {"bad": [2, "wrong"]}
    assert A.validate(arr, sounds_dir)["errors"]


def test_validate_catches_errors(sounds_dir):
    assert A.validate(_base(sounds_dir), sounds_dir)["errors"] == []
    bad_char = _base(sounds_dir, tracks=[{"id": "kick", "bus": "drums", "sound": "kick",
                                          "parts": [{"from": 0, "to": 4, "pattern16": "x...X...x..1x..."}]}])
    assert any("bad character" in e for e in A.validate(bad_char, sounds_dir)["errors"])
    beyond = _base(sounds_dir, tracks=[{"id": "kick", "bus": "drums", "sound": "kick",
                                        "parts": [{"from": 20, "to": 24, "pattern16": "x...x...x...x..."}]}])
    assert any("outside the arrangement" in e for e in A.validate(beyond, sounds_dir)["errors"])
    missing = _base(sounds_dir, sounds={"kick": {"file": "nope/kick.wav"}})
    v = A.validate(missing, sounds_dir)
    assert any("file not found" in e for e in v["errors"]) and v["summary"]["sounds_missing"] == ["nope/kick.wav"]
    sc = _base(sounds_dir, sidechain=[{"from": ["kik"], "to": ["drums"], "db": -6}])
    assert any("'kik' does not exist" in e for e in A.validate(sc, sounds_dir)["errors"])
    unknown = _base(sounds_dir, buses={"drums": {"hp": 30, "reverbb": {}}})
    assert any("unknown key" in e for e in A.validate(unknown, sounds_dir)["errors"])
    with pytest.raises(MissingSound):
        A.resolve_ref("missing.wav", sounds_dir)


def test_validate_warnings(sounds_dir):
    spam = _base(sounds_dir, tracks=[{"id": "kick", "bus": "drums", "sound": "kick", "main": True,
                                      "parts": [{"from": 0, "to": 16, "pattern16": "x...x...x...x..."}]}])
    w = A.validate(spam, sounds_dir)["warnings"]
    assert any("spammed" in x for x in w)
    assert any("intro does not grow" in x for x in w)
    after = _base(sounds_dir, tracks=[{"id": "kick", "bus": "drums", "sound": "kick",
                                       "parts": [{"from": 4, "to": 12, "pattern16": "x...x...x...x..."}, {"hits": [[14, 0, 1.0]]}]}],
                  end={"bar": 12, "tail_s": 1.5})
    assert any("after the end" in x for x in A.validate(after, sounds_dir)["warnings"])
    no_target = A.load({"bpm": 120, "bars": 4, "sounds": {}, "tracks": []})
    assert any("no loudness target" in x for x in A.validate(no_target)["warnings"])


def test_example_is_valid(tmp_path, monkeypatch):
    mock_starter(monkeypatch, str(tmp_path / "snd"))
    for g in ("hardtekk", "trap"):
        v = A.validate(A.load(A.example(g)))
        assert v["errors"] == [], v["errors"]
        assert not any("spammed" in w or "intro" in w for w in v["warnings"])


def test_events_expansion(sounds_dir):
    a = _base(sounds_dir, tracks=[{"id": "kick", "bus": "drums", "sound": "kick", "parts": [
        {"from": 0, "to": 2, "pattern16": ["x...............", "....o..........."], "last": "........g.......", "gain_db": -6}]}])
    ev = A.track_events(a, a["tracks"][0])
    assert [round(e["t"], 4) for e in ev] == [0.0, 2.0 + 8 * 0.125]   # bar 1 uses "last" (fill), not the 2nd pattern
    assert ev[1]["vel"] == pytest.approx(0.45 * 10 ** (-6 / 20))


def test_a_different_title_never_opens_another_song(tmp_path):
    titles = ["夜の雨", "桜", "Ночь", "Notte?", "Notte!"]
    made = [project.new_project(t, str(tmp_path)) for t in titles]
    assert all(r["created"] for r in made) and len({r["project_dir"] for r in made}) == len(titles)
    for title, first in zip(titles, made, strict=True):
        again = project.new_project(f" {title.upper()} ", str(tmp_path))
        assert not again["created"] and again["project_dir"] == first["project_dir"] and again["project"]["title"] == title
    old = tmp_path / "vecchio"                  # a folder made by hand or by an older release, with no title
    old.mkdir()
    (old / "project.json").write_text("{}")
    assert project.new_project("Vecchio", str(tmp_path))["project_dir"] == str(old)


def test_new_songs_go_into_the_studio_folder(tmp_path, monkeypatch):
    from roccia_music.server import build_server
    root = tmp_path / "Roccia MCP"
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(root))
    monkeypatch.chdir(tmp_path)
    new = build_server().roccia_functions["project_new"]
    default, relative, named = new("Uno"), new("Due", "progetti"), new("Tre", "album")
    assert default["project_dir"] == str(root / "progetti/uno") and (root / "suoni-miei").is_dir()
    assert relative["project_dir"] == str(root / "progetti/due") and named["project_dir"] == str(root / "progetti/album/tre")
    assert default["in_studio"] and relative["in_studio"] and named["in_studio"] and "done" in default["next"]
    outside = new("Quattro", str(tmp_path / "altrove"))
    assert outside["ok"] and not outside["in_studio"] and "will not see it" in outside["next"]


def test_project(tmp_path):
    r = project.new_project("My Beat 1", str(tmp_path), bpm=130, key="G minor", genre="hardtekk", language="it")
    d = r["project_dir"]
    assert os.path.basename(d) == "my-beat-1" and r["created"]
    for k in ("arrangements", "parts", "compose", "renders", "references", "export"):
        assert os.path.isdir(os.path.join(d, k))
    assert json.load(open(os.path.join(d, "project.json")))["language"] == "it"
    again = project.new_project("My Beat 1", str(tmp_path))
    assert again["created"] is False and again["project"]["bpm"] == 130
    arr_path = os.path.join(d, "arrangements", "v1.json")
    json.dump({"bpm": 130, "bars": 4}, open(arr_path, "w"))
    assert project.open_project(d)["arrangements"] == ["v1.json"]
    assert A.load(arr_path)["_loaded"]["project_dir"] == d
