"""Pack v2 licence policy: new ids (PDM, Unlicense, KOGL pending), refusals (NC, ND, GPL, unknown, no redistribution),
the index-row rule (licence + source url + credit when attribution is needed) and the audit verdict for pending ids."""
from __future__ import annotations

import json

import pytest

from roccia_music.sounds.policy import (
    PACK_ALLOWED,
    PENDING_LICENCES,
    index_row_problems,
    music_use_for,
    normalize_licence,
    pack_licence_problems,
)


@pytest.mark.parametrize("text, lic, use", [
    ("Unlicense", "Unlicense", "free"),
    ("The Unlicense", "Unlicense", "free"),
    ("Public Domain Mark 1.0", "PDM-1.0", "free"),
    ("https://creativecommons.org/publicdomain/mark/1.0/", "PDM-1.0", "free"),
    ("http://creativecommons.org/publicdomain/zero/1.0/", "CC0-1.0", "free"),
    ("Creative Commons 0", "CC0-1.0", "free"),
    ("CC BY 3.0", "CC-BY-3.0", "attribution"),
    ("https://creativecommons.org/licenses/by/4.0/", "CC-BY-4.0", "attribution"),
    ("CC BY-SA 3.0", "CC-BY-SA-3.0", "share-alike"),
    ("http://creativecommons.org/licenses/by-sa/4.0/", "CC-BY-SA-4.0", "share-alike"),
    ("KOGL Type 1", "KOGL-Type1", "unknown"),
    ("KOGL-Type1", "KOGL-Type1", "unknown"),
])
def test_new_licence_ids(text, lic, use):
    assert normalize_licence(text) == lic
    assert music_use_for(lic) == use


@pytest.mark.parametrize("text", [
    "CC BY-NC 4.0", "http://creativecommons.org/licenses/by-nc/3.0/", "Attribution NonCommercial",
    "CC BY-ND 4.0", "https://creativecommons.org/licenses/by-nd/4.0/", "CC BY-NC-ND 4.0",
    "GPL-3.0 samples", "unknown", "", None, "royalty free, no redistribution", "Free for personal use only",
    "KOGL Type 1", "kogl type 4", "https://creativecommons.org/licenses/sampling+/1.0/",
])
def test_policy_rejects(text):
    probs = pack_licence_problems(text, credit="Someone", source_url="https://example.org/x")
    assert probs, text
    assert normalize_licence(text) not in PACK_ALLOWED


def test_doubtful_statement_rejected():
    assert pack_licence_problems("CC0 (not verified)", "", "https://example.org/x")


def test_pending_is_named_and_not_allowed():
    assert "KOGL-Type1" in PENDING_LICENCES and "KOGL-Type1" not in PACK_ALLOWED
    assert any("pending" in p for p in pack_licence_problems("KOGL-Type1", "x", "https://example.org"))


@pytest.mark.parametrize("lic", sorted(PACK_ALLOWED))
def test_allowed_licences_pass_with_url_and_credit(lic):
    assert pack_licence_problems(lic, credit="A by B, licence", source_url="https://example.org/a") == []


def test_index_row_rule():
    ok = {"id": "a", "licence": "CC-BY-4.0", "music_use": "attribution", "credit": "A by B, CC BY 4.0",
          "source_url": "https://example.org/a"}
    assert index_row_problems(ok) == []
    assert any("credit" in p for p in index_row_problems({**ok, "credit": ""}))
    assert any("source url" in p for p in index_row_problems({**ok, "source_url": ""}))
    assert index_row_problems({**ok, "licence": "CC0-1.0", "music_use": "free", "credit": ""}) == []   # CC0: no credit
    assert any("music_use" in p for p in index_row_problems({**ok, "music_use": "free"}))
    assert index_row_problems({**ok, "licence": "CC-BY-NC"})
    assert index_row_problems({**ok, "licence": "unknown"})
    assert index_row_problems({**ok, "licence": None})


def test_audit_blocks_pending_licence(tmp_path, home):
    from roccia_music.core.manifest import write_manifest
    from roccia_music.sounds import licences
    part = tmp_path / "gugak.wav"
    part.write_bytes(b"")
    write_manifest(str(part), "test", sources=[{"id": "instrument:gayageum", "licence": "KOGL Type 1"}])
    arr = tmp_path / "arr.json"
    arr.write_text(json.dumps({"tracks": [{"id": "t1", "stem": str(part)}]}))
    res = licences.audit(str(arr))
    assert not res["ok"]
    b = res["blocked"][0]
    assert b["licence"] == "KOGL-Type1" and "pending" in b.get("reason", "")
