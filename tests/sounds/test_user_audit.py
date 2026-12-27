"""Acceptance 7C.4: user folders with a declared licence and the licence audit (incl. part manifests)."""
from __future__ import annotations

import json

from .conftest import noise_hit, tone


def _arr(path, sounds, stems=()):
    a = {"schema": "roccia.arrangement/1", "bpm": 130, "bars": 8,
         "sounds": {k: {"file": v} for k, v in sounds.items()},
         "tracks": [{"id": k, "bus": "drums", "sound": k, "parts": []} for k in sounds] +
                   [{"id": f"stem{i}", "bus": "music", "stem": s, "parts": []} for i, s in enumerate(stems)]}
    path.write_text(json.dumps(a))
    return str(path)


def _folder(tmp_path, name):
    d = tmp_path / name
    (d / "Kicks").mkdir(parents=True)
    noise_hit(d / "Kicks" / "kick_hard.wav", 0.08)
    tone(d / "bass_808_G1.wav", 49.0, 0.8, decay=0.4)
    return d


def test_unknown_licence_is_blocked(home, tmp_path):
    from roccia_music.sounds import licences, user
    d = _folder(tmp_path, "mykit")
    r = user.add_folder(str(d), licence="unknown", music_use="unknown")
    assert r["count"] == 2 and r["by_category"]["drums"] == 1 and r["warnings"]
    a = licences.audit(_arr(tmp_path / "a.json", {"kick": "user:mykit/Kicks/kick_hard.wav"}))
    assert a["ok"] is False and a["blocked"][0]["verdict"] == "blocked"
    assert a["blocked"][0]["used_by"] == ["kick"]


def test_cc0_is_ok_and_cc_by_needs_credit(home, tmp_path):
    from roccia_music.sounds import licences, user
    d = _folder(tmp_path, "free")
    user.add_folder(str(d), licence="CC0-1.0", music_use="free")
    a = licences.audit(_arr(tmp_path / "a.json", {"kick": "user:free/Kicks/kick_hard.wav"}))
    assert a["ok"] is True and a["sources"][0]["verdict"] == "ok" and not a["credits"]
    d2 = _folder(tmp_path, "byfolder")
    user.add_folder(str(d2), alias="by", licence="CC-BY-4.0", music_use="attribution",
                    credit="Kick by Jane Doe, CC BY 4.0")
    a = licences.audit(_arr(tmp_path / "b.json", {"kick": "user:by/Kicks/kick_hard.wav"}))
    assert a["ok"] is True and a["sources"][0]["verdict"] == "credit"
    assert "Kick by Jane Doe, CC BY 4.0" in a["credits"]
    txt = licences.credits_text(a, "it")
    assert "Kick by Jane Doe" in txt and "Claude" in txt


def test_audit_walks_part_manifests(home, tmp_path):
    from roccia_music.core.manifest import write_manifest
    from roccia_music.sounds import licences, user
    d = _folder(tmp_path, "kit")
    user.add_folder(str(d), licence="unknown", music_use="unknown")
    proj = tmp_path / "proj"
    (proj / "parts").mkdir(parents=True)
    part = proj / "parts" / "hook.wav"
    tone(part, 220, 0.5)
    write_manifest(str(part), "instrument_render", sources=[
        {"id": "pack:core/keys/piano/x", "licence": "CC-BY-3.0", "credit": "Piano by A. Author, CC BY 3.0"},
        {"file": str(d / "bass_808_G1.wav")}])
    a = licences.audit(_arr(proj / "arr.json", {}, stems=["parts/hook.wav"]))
    verdicts = {(s.get("ref") or s.get("file")): s["verdict"] for s in a["sources"]}
    assert verdicts["pack:core/keys/piano/x"] == "credit"
    assert "Piano by A. Author, CC BY 3.0" in a["credits"]
    assert any(v == "blocked" for k, v in verdicts.items() if k.lower().endswith("bass_808_g1.wav"))
    assert a["ok"] is False
    # a plain file with no manifest and no index entry is unknown -> blocked
    tone(proj / "mystery.wav", 300, 0.2)
    a = licences.audit(_arr(proj / "arr2.json", {"x": "mystery.wav"}))
    assert a["blocked"] and a["blocked"][0]["licence"] == "unknown"


def test_user_folder_search_and_remove(home, tmp_path):
    from roccia_music.sounds import index, user
    from roccia_music.sounds.search import search
    d = _folder(tmp_path, "mine")
    user.add_folder(str(d), licence="own-recording", music_use="free")
    res = search(role="kick")
    assert res and res[0]["ref"] == "user:mine/Kicks/kick_hard.wav"
    assert index.resolve(res[0]["ref"]) == str(d / "Kicks" / "kick_hard.wav")
    assert [f["alias"] for f in user.list_folders()] == ["mine"]
    user.remove_folder("mine")
    assert user.list_folders() == [] and (d / "Kicks" / "kick_hard.wav").exists()


def test_audit_blocks_stem_from_unknown_instrument_source(home, tmp_path):
    """A stem rendered from an SFZ of unknown licence records an `instrument:<id>` source (no pack ref, no file):
    the audit must still read it from the stem's manifest and block the export."""
    from roccia_music.core.manifest import write_manifest
    from roccia_music.sounds import licences
    proj = tmp_path / "proj"
    (proj / "parts").mkdir(parents=True)
    part = proj / "parts" / "lead.wav"
    tone(part, 330, 0.5)
    write_manifest(str(part), "instrument_render", sources=[
        {"id": "instrument:mystery", "licence": "user-declared:unknown", "credit": "", "redistributable": False}])
    ok_part = proj / "parts" / "pad.wav"
    tone(ok_part, 220, 0.5)
    write_manifest(str(ok_part), "instrument_render", sources=[
        {"id": "instrument:cellos", "licence": "CC0-1.0", "credit": "", "redistributable": True},
        {"id": "roccia:synthesis", "licence": "CC0-1.0", "credit": ""}])
    a = licences.audit(_arr(proj / "ok.json", {}, stems=["parts/pad.wav"]))
    assert a["ok"] is True and {s["ref"] for s in a["sources"]} == {"instrument:cellos", "roccia:synthesis"}
    a = licences.audit(_arr(proj / "arr.json", {}, stems=["parts/pad.wav", "parts/lead.wav"]))
    assert a["ok"] is False
    assert [b["ref"] for b in a["blocked"]] == ["instrument:mystery"]
    assert a["blocked"][0]["used_by"] == ["stem1"] and a["blocked"][0]["via"] == ["lead.wav"]
    # an unknown licence stays blocked even if a manifest claims music_use "free"
    write_manifest(str(part), "instrument_render", sources=[
        {"id": "instrument:mystery", "licence": "user-declared:unknown", "music_use": "free"}])
    assert licences.audit(_arr(proj / "arr3.json", {}, stems=["parts/lead.wav"]))["ok"] is False


def test_single_file_never_extends_licence_to_siblings(home, tmp_path, monkeypatch):
    import pytest

    from roccia_music.core.errors import MissingSound, RocciaError
    from roccia_music.sounds import index, licences, user

    folder = _folder(tmp_path, "downloads")
    clip = folder / "bass_808_G1.wav"
    monkeypatch.setattr(user.os, "walk", lambda *_: pytest.fail("must not scan downloads"))
    result = user.add_folder(str(clip), alias="sample", licence="kit", music_use="personal-only")
    ref = result["ref_example"]
    assert result["count"] == 1 and index.resolve(ref) == str(clip)
    assert not licences.audit(_arr(tmp_path / "a.json", {"s": ref}))["ok"]
    assert user.rescan("sample")["count"] == 1
    assert not index.user_folder("sample")["redistributable"]
    with pytest.raises(MissingSound):
        index.resolve("user:sample/Kicks/kick_hard.wav")
    with pytest.raises(RocciaError):
        user.add_folder(str(folder / "Kicks/kick_hard.wav"), alias="sample")
    clip.rename(folder / "renamed.wav")
    with pytest.raises(RocciaError):
        user.rescan("sample")
    assert index.user_folder("sample")["single_file"] == clip.name
