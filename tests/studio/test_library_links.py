"""One point per shared Live/Core sample, with both project references intact."""
from roccia_music.sounds import index
from roccia_music.studio import library


def test_repaired_pack_keeps_old_refs_and_distinct_tunings(tmp_path, monkeypatch):
    indexes = []
    for pack in ("core", "live"):
        root = tmp_path / pack
        db = str(root / "index.sqlite")
        index.create(db, {})
        indexes.append(dict(db=db, kind="pack", name=pack, files_dir=str(root)))
        sample = root / "clap.flac"
        if pack == "core":
            sample.write_bytes(b"fixture")
        else:
            sample.hardlink_to(tmp_path / "core/clap.flac")
        row = dict(id=pack + "/clap", path=sample.name, category="drums", role="clap",
                   kind="oneshot", source="fixture", licence="CC0-1.0", root_midi=60)
        index.add(db, [row])
        if pack == "core":
            index.add(db, [dict(row, id="tuned", root_midi=64), dict(row, id="absent", path="absent.flac")])
    monkeypatch.setattr(library, "_indexes", lambda: indexes)
    monkeypatch.setattr(library, "_cache", {"key": None})
    old, live = "pack:core/core/clap", "pack:live/live/clap"
    cache = library._load()
    assert cache["by_ref"][old] is cache["by_ref"][live]
    points = library.sound_map(None, None, None, 10)["punti"]
    assert {p["ref"] for p in points} == {live, "pack:core/tuned"}
    assert next(p for p in points if p["ref"] == live)["aliases"] == [old]
    assert library.categories()["categorie"][0]["n"] == 2
    assert [s["ref"] for s in library.similar(old, 10)["simili"]] == ["pack:core/tuned"]
