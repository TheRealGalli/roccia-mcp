"""Acceptance 7C.3: search filters and pitch ranking."""
from __future__ import annotations

import json

from roccia_music.core.notes import note_to_midi


def _fake_pack(home, rows):
    from roccia_music.sounds import index
    d = home / "packs" / "core-v1"
    (d / "files").mkdir(parents=True)
    (d / "pack.json").write_text(json.dumps({"name": "core", "version": 1}))
    index.create(str(d / "index.sqlite"), {"name": "core", "version": "1"})
    for r in rows:
        (d / "files" / r["path"]).write_bytes(b"x")
    index.add(str(d / "index.sqlite"), rows)
    return d


def _row(i, licence, root=None, role="kick", cat="drums", desc="punchy kick"):
    return {"id": f"{cat}/{role}/s{i}", "path": f"s{i}.flac", "kind": "oneshot", "category": cat, "subcategory": role,
            "role": role, "licence": licence, "redistributable": 1, "root_midi": root, "description": desc,
            "genre_tags": ["hardtekk"] if i % 2 else ["phonk"]}


def test_open_pack_and_bilingual_query(home):
    from roccia_music.sounds.search import search_ex
    rows = [dict(_row(i, "CC0-1.0", desc="short"), source="demo", source_url="https://example.org/kit")
            for i in range(1, 5)]
    rows[1]["source_url"] = ""
    rows[2].update(licence="CC-BY-4.0", music_use="attribution", credit="")
    rows[3]["id"] = "instruments/discordgm-sitar-shanai-roccia-shehnai"
    _fake_pack(home, rows)
    found = search_ex(query="cassa corta", category="batteria", licence="open")
    assert [r["ref"] for r in found["results"]] == ["pack:core/drums/kick/s1"]
    assert not found["warnings"]
    assert search_ex(query="cassa introvabile", licence="open")["warnings"]


def test_instrument_family_ignores_accompaniment_suggestions(home):
    from roccia_music.instruments.catalog import list_instruments
    ids = {e["id"] for e in list_instruments(query="violoncello pizzicato", family="archi")}
    assert "cellos_pizz" in ids and "violas_pizz" not in ids


def test_sample_search_distinguishes_accompaniment_and_dynamics(home):
    from roccia_music.sounds.search import search_ex
    _fake_pack(home, [
        _row(1, "CC0-1.0", role="strings", cat="strings", desc="Cello section pizzicato."),
        _row(2, "CC0-1.0", role="strings", cat="strings", desc="Viola pizzicato. Pairs with cellos_pizz."),
        dict(_row(3, "CC0-1.0", role="choir", cat="choir", desc="Coro O piano E5"),
             source="epic-choir", id="drums/hat-open/epic-choir-s-oh-p-e5"),
    ])
    for query in ("violoncello pizzicato", "cello pizz"):
        assert [x["ref"] for x in search_ex(query)["results"]] == ["pack:core/strings/strings/s1"]
    for query in ("charleston", "hi hat", "pianoforte"):
        assert not search_ex(query, available_only=True)["results"]


def test_role_is_not_a_patch_named_after_another_part(home):
    from roccia_music.sounds.search import search_ex
    _fake_pack(home, [
        dict(_row(1, "CC0-1.0", role="perc", cat="perc", desc="Dark concert bass drum."),
             id="instruments/concert_bass_drum"),
        _row(2, "CC0-1.0", role="bass", cat="synth", desc="Dark bass."),
        _row(3, "CC0-1.0", role="sax", cat="woodwind", desc="Hard sax stabs. Answers to a lead."),
        _row(4, "CC0-1.0", role="lead", cat="synth", desc="Hard lead."),
    ])
    for query, role in [("basso scuro", "bass"), ("dark bass", "bass"), ("bass drum", "perc"),
                        ("lead aggressivo", "lead"), ("hard lead", "lead")]:
        assert [x["role"] for x in search_ex(query)["results"]] == [role]


def test_family_before_patch_name_and_different_timbres_before_other_notes(home):
    from roccia_music.sounds.search import search_ex
    rows = [dict(_row(i, "CC0-1.0", root, role="808", cat="bass"), id=f"bass/808/{name}")
            for i, (name, root) in enumerate([("clean-a1", 33), ("clean-g1", 31), ("fuzzy-g1", 31)])]
    rows.append(dict(_row(7, "CC0-1.0", 40, role="lead", cat="synth"), id="synth/lead/808"))
    _fake_pack(home, rows)
    hits = search_ex("808")["results"]
    assert [r["role"] for r in hits] == ["808", "808", "808", "lead"]
    assert {r["ref"].split("/")[-1].split("-")[0] for r in hits[:2]} == {"clean", "fuzzy"}
    assert "fuzzy" in search_ex(role="808", limit=2)["results"][1]["ref"]
    assert [r["root_midi"] for r in search_ex("808", root_midi_near=31)["results"]] == [31, 31, 33, 40]


def test_fallback_uses_measured_shape_and_reports_its_limits(home):
    from roccia_music.sounds.search import search_ex
    _fake_pack(home, [
        dict(_row(1, "CC0-1.0"), duration_s=.2, bands=[-2, -10, -25, -30, -40, -40, -45]),
        dict(_row(2, "CC0-1.0"), duration_s=1, bands=[-40, -40, -40, -30, -25, -10, -2]),
        dict(_row(3, "CC0-1.0"), duration_s=None, bands=[None] * 7),
    ])
    for query, first in [("cassa brillante", "s2"), ("dark kick", "s1"), ("kick lungo", "s2"), ("short kick", "s1")]:
        r = search_ex(query=query)
        assert r["results"][0]["ref"].endswith(first)
        assert "No complete text match" in r["warnings"][0]


def test_free_filter_and_near_note(home):
    from roccia_music.sounds.search import search
    _fake_pack(home, [_row(1, "CC0-1.0", 31.2), _row(2, "CC-BY-4.0", 31.0), _row(3, "PD", 36.0), _row(4, "CC0-1.0", 28.0),
                      _row(5, "CC-BY-SA-4.0", 31.0), _row(6, "CC0-1.0", None, role="snare", desc="snare crack"),
                      _row(7, "Unlicense", 43.0)])
    res = search(role="kick", licence="free")
    assert res and {r["licence"] for r in res} <= {"CC0-1.0", "PD", "Unlicense"}
    assert all(r["role"] == "kick" for r in res)
    near = search(role="kick", root_midi_near=note_to_midi("G1"))
    assert [r["ref"] for r in near][:3] == ["pack:core/drums/kick/s2", "pack:core/drums/kick/s5", "pack:core/drums/kick/s1"] \
        or abs(near[0]["root_midi"] - 31) <= 0.21
    dists = [abs(r["root_midi"] - 31) for r in near]
    assert dists == sorted(dists)
    assert near[0]["root_note"] == "G1"
    assert {r["ref"] for r in search("snare")} == {"pack:core/drums/snare/s6"}
    assert all("hardtekk" in r["genre_tags"] for r in search(genre="hardtekk"))
    assert search(licence="CC-BY-4.0")[0]["licence"] == "CC-BY-4.0"


def test_resolve_and_starter_fallback(home, tmp_path):
    from roccia_music.core import paths
    from roccia_music.core.errors import MissingSound
    from roccia_music.sounds import index
    st = paths.starter_dir()
    (st / "files").mkdir()
    (st / "files" / "k.flac").write_bytes(b"x")
    index.create(str(st / "index.sqlite"), {"name": "starter"})
    index.add(str(st / "index.sqlite"), [{"id": "drums/kick/k", "path": "k.flac", "kind": "oneshot", "category": "drums",
                                          "licence": "CC0-1.0", "redistributable": 1}])
    assert index.resolve("starter:drums/kick/k").endswith("k.flac")
    assert index.resolve("pack:core/drums/kick/k").endswith("k.flac")       # same id, pack missing -> starter
    import pytest
    with pytest.raises(MissingSound) as e:
        index.resolve("pack:core/drums/kick/nope")
    assert "sounds_install" in e.value.hint


def test_clap_ranking_degrades_gracefully(home, monkeypatch):
    from roccia_music.sounds import ear
    from roccia_music.sounds.search import search_ex
    monkeypatch.setattr(ear, "available", lambda: False)
    _fake_pack(home, [_row(1, "CC0-1.0", 31.0)])
    r = search_ex(role="kick", text_clap="a punchy kick")
    assert r["results"] and any("CLAP" in w for w in r["warnings"])


def test_tools_return_ok(home):
    from roccia_music.core.toolkit import tool_result
    from roccia_music.sounds import pack, user
    _fake_pack(home, [_row(1, "CC0-1.0", 31.0)])
    st = tool_result(lambda: {**pack.status(), "user_folders": user.list_folders()})
    assert st["ok"] and st["installed"][0]["name"] == "core" and st["disk_free_gb"] > 0


def test_component_search_covers_late_entries_without_loading_audio(home):
    import pytest

    from roccia_music.core.errors import RocciaError
    from roccia_music.sounds.search import search_ex
    rows = [dict(_row(i, "CC0-1.0", 48), bands=[-26, -25, -10, -5, -12, -6, -6]) for i in range(160)]
    rows += [dict(_row(999, "CC0-1.0", 47.8), bands=[-2, -5, -24, -45, -44, -33, -42]),
             dict(_row(998, "CC0-1.0", 48), bands=[None] * 7),
             dict(_row(997, "CC0-1.0", 48), bands=[-100] * 7)]
    _fake_pack(home, rows)
    hit = search_ex(query="kick", root_midi_near=48, component="sub", limit=1, available_only=True)["results"][0]
    assert hit["ref"].endswith("/s999") and hit["pitch"] == .2
    assert -1 < hit["component_db"] <= 0
    assert not search_ex(query="kick", component="highs", limit=1)["results"][0]["ref"].endswith("/s999")
    with pytest.raises(RocciaError):
        search_ex(component="bad")
    with pytest.raises(RocciaError):
        search_ex(component="body", text_clap="bass")


def test_sky_names_are_unique_and_searchable_without_renaming_files(home):
    from roccia_music.sounds import index, search, sky
    names = sky._registry()
    assert len(names) == len({n.casefold() for n in names.values()})
    assert all(n.isascii() and n.isalpha() for n in names.values())
    assert not sky.fields("user:mine/sample.wav")
    ref = next(r for r in names if r.startswith("pack:core/"))
    hit = _row(1, "CC0-1.0")
    hit["id"] = ref.removeprefix("pack:core/")
    other = _row(2, "CC0-1.0", desc=names[ref])
    _fake_pack(home, [hit, other])
    results = search.search(names[ref].upper())
    assert search.search("@" + names[ref])[0]["ref"] == ref
    assert [r["ref"] for r in results] == [ref, "pack:core/" + other["id"]]
    assert index.info(ref)["name"] == search.search("punchy")[0]["name"] == names[ref]
    assert not search.search(names[ref], category="pad")
