"""The SQLite fallback uses the same vocabulary and shape limits as the browser."""
import copy
from unittest.mock import Mock

import pytest

from roccia_music.studio import library, music_terms


def _row(i, role, brightness=None, duration=None, description="", **kwargs):
    category = "drums" if role in {"kick", "hat_closed", "snare"} else "synth"
    sound = dict(ref=f"pack:live/{i}", category=category, role=role, kind="oneshot",
                 duration_s=duration, description=description, **kwargs)
    return dict(sound=sound, b=brightness, l=None, category=category, role=role, subcategory="",
                ix="pack", id=str(i), star=False, h=str(i), bands=[0], file="private")


@pytest.fixture()
def catalog(monkeypatch):
    rows = [_row(1, "kick", .08, .3, genre_tags=["trap"]), _row(2, "kick", .9, .2, "Long kick"),
            _row(3, "bass", .06, 3, root_midi=38), _row(4, "bass", .07, 2, "Bright"),
            _row(5, "snare", .7, .35, "Tight marching"), _row(6, "kick"), _row(7, "hat_closed", .98, .15)]
    cache = {"rows": rows}
    monkeypatch.setattr(library, "_cache", cache)
    monkeypatch.setattr(library, "_load", lambda: cache)
    monkeypatch.setattr(library, "_fts_ids", Mock(side_effect=AssertionError("unexpected broad FTS fallback")))
    return rows


@pytest.mark.parametrize(("q", "expected"), [
    ("cassa corta", [1]), ("cassa più lunga", [2]), ("una gran cassa breve da trap", [1]),
    ("mi fai ascoltare un basso più scuro", [3]), ("basso in Re2", [3]), ("basso in Do4", []),
    ("basso meno brillante", [3]), ("charleston chiuso", [7]), ("un rullante secco", [5]),
    ("archi", []), ("cassa corta sconosciuta", []),
])
def test_localized_words_are_conjunctive_on_map_and_results(catalog, q, expected):
    original = copy.deepcopy(catalog)
    results = library.search(q, None, None, None, None, 50)["risultati"]
    points = library.sound_map(None, None, q, 50)["punti"]
    for rows in (results, points):
        assert [s["ref"] for s in rows] == [f"pack:live/{i}" for i in expected]
        assert all("file" not in s and "bands" not in s for s in rows)
    assert catalog == original


def test_acoustic_pack_labels_and_instrument_boundaries(catalog):
    catalog.extend([
        _row(8, "piano", description="piano-felt-f4"),
        _row(9, "strings", description="violas-pizz-g3"),
        _row(10, "strings", description="violas-trem-g3"),
        _row(11, "bass", description="upright-arco-fs1"),
        _row(12, "bass", description="double-bass/pizz-eb1"),
        _row(13, "piano", description="upright-piano"),
        _row(14, "kick", description="double-bass-drum"),
    ])
    for q, ids in [("piano in feltro", [8]), ("viola pizzicata", [9]), ("contrabbasso", [11, 12]),
                   ("contrabbasso pizzicato", [12]), ("piano in feltro lungo", [])]:
        hits = library.search(q, None, None, None, None, 50)["risultati"]
        assert [s["ref"] for s in hits] == [f"pack:live/{i}" for i in ids], q


def test_filters_star_order_and_legacy_query_path(catalog, monkeypatch):
    catalog[5]["star"] = True
    assert library.search("cassa", "drums", None, None, None, 1)["risultati"][0]["ref"] == "pack:live/6"
    assert library.search("cassa", None, "snare", None, None, 10)["totale"] == 0
    assert library.search("cassa", None, None, None, "trap", 10)["totale"] == 1
    assert library.sound_map("synth", None, "cassa", 2)["totale"] == 0
    legacy = Mock(return_value={("pack", "2")})
    monkeypatch.setattr(library, "_fts_ids", legacy)
    for text in ["kick", "pack:live/1", "synth", "marching"]:
        assert library.search(text, None, None, None, None, 10)["risultati"] == [catalog[1]["sound"]]
        legacy.assert_called_with(text)


def test_one_derived_index_per_bank(catalog, monkeypatch):
    label = Mock(wraps=music_terms.labels)
    monkeypatch.setattr(music_terms, "labels", label)
    for query in ("cassa corta", "basso scuro", "rullante secco"):
        library.sound_map(None, None, query, 10)
    assert label.call_count == len(catalog)
    # A replaced bank cannot retain measurements from the previous revision.
    assert library._query([_row(1, "kick", .5, 5)], "cassa corta") == []
