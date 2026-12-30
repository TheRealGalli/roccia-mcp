"""Verify SFZ map discovery and bounded, explicit audio checks."""
from __future__ import annotations

import json

import numpy as np
import soundfile as sf

from roccia_music.instruments import catalog
from roccia_music.instruments.mcp_tools import _listing


def _register(tmp_path, text, **fields):
    p = tmp_path / "quiet.sfz"
    p.write_text(text, encoding="utf-8")
    catalog.register_user("quiet", str(p), **fields)


def _checked():
    result = _listing(None, None, True, False, "quiet", verify=True)
    return result["instruments"][0]["sample_check"]


def test_missing_attacks_and_repair_are_reflected_without_decoding(tmp_path, monkeypatch):
    from roccia_music.instruments import sampler

    def reject_audio(*args, **kwargs):
        raise AssertionError("decoded a sample")

    monkeypatch.setattr(sampler, "load", reject_audio)
    _register(tmp_path, "<control> default_path=samples/\n"
              "<region> key=60 sample=one.flac\n<region> key=61 sample=one.flac\n"
              "<region> key=65 sample=two.flac\n", tune_st=1)
    folder = tmp_path / "samples"
    folder.mkdir()
    (folder / "two.flac").touch()
    assert "sample_check" not in _listing(None, None, True, False, "quiet")["instruments"][0]
    assert _checked() == {"status": "empty", "attack_files": 0, "missing_attack_files": 2}
    (folder / "one.flac").write_bytes(b"fixture")
    assert _checked() == {"status": "partial", "attack_files": 1, "missing_attack_files": 1,
                          "remaining_roots": ["C#4", "D4"], "max_shift_st": 2}
    (folder / "two.flac").write_bytes(b"fixture")
    assert _checked() == {"status": "complete", "attack_files": 2}


def test_map_includes_releases_filters_and_keyswitches(tmp_path):
    _register(tmp_path, '#include "parts.sfz"\n#include "missing.sfz"\n'
              '<region> trigger=release sample=tail.wav\n'
              '<region> sw_last=10 sample=key.wav\n'
              '<region> sample=unused.wav\n', region_filter={"path_excludes": "unused.wav"})
    (tmp_path / "parts.sfz").write_text("<region> sample=main.wav\n", encoding="utf-8")
    (tmp_path / "main.wav").write_bytes(b"fixture")
    assert _checked() == {"status": "partial", "attack_files": 1, "missing_includes": 1, "missing_release_files": 1}
    (tmp_path / "missing.sfz").write_text("// optional section", encoding="utf-8")
    (tmp_path / "tail.wav").write_bytes(b"fixture")
    assert _checked() == {"status": "complete", "attack_files": 1}


def test_unchecked_map_does_not_break_other_results(tmp_path):
    _register(tmp_path, '#include "audio.wav"')
    (tmp_path / "audio.wav").write_bytes(b"unexpected binary")
    second = tmp_path / "other.sfz"
    second.write_text("<region> sample=audio.wav\n", encoding="utf-8")
    catalog.register_user("other", str(second))
    result = _listing("user", None, True, True, verify=True)
    checks = {r["id"]: r["sample_check"]["status"] for r in result["instruments"] if r["installed"]}
    assert checks == {"quiet": "unchecked", "other": "complete"}
    assert str(tmp_path) not in json.dumps(result)


def test_verify_reaches_mcp_and_default_stays_lazy(tmp_path, monkeypatch):
    from roccia_music.instruments import sample_check
    from roccia_music.server import build_server
    _register(tmp_path, "<region> sample=absent.wav")
    ask = build_server().roccia_functions["instruments_list"]
    result = ask(query="quiet", verify=True)
    assert result["ok"] and result["instruments"][0]["sample_check"]["status"] == "empty"
    assert not ask(verify_audio="*")["ok"]
    one = ask(verify_audio="quiet")
    assert [r["id"] for r in one["instruments"]] == ["quiet"]
    assert one["instruments"][0]["sample_check"]["audio"] == {"decoded": 0, "failed": 0, "unchecked": 0}
    calls = []
    monkeypatch.setattr(sample_check, "check_samples", lambda entry: calls.append(entry["id"]))
    ask(query="quiet")
    ask(query="other_unknown", verify=True)
    assert not calls


def _audio():
    rows = catalog.list_instruments(verify_audio="quiet")
    assert [row["id"] for row in rows] == ["quiet"]
    return rows[0]["sample_check"]["audio"]


def test_decode_catches_incomplete_flac_and_silent_release(tmp_path):
    _register(tmp_path, "<region> key=60 sample=ok.flac\n<region> key=61 sample=cut.flac\n"
              "<region> key=62 sample=absent.flac\n<region> trigger=release sample=tail.wav\n")
    data = np.random.default_rng(42).uniform(-.5, .5, size=48_000)
    sf.write(tmp_path / "ok.flac", data, 48_000)
    sf.write(tmp_path / "tail.wav", np.zeros(48_000), 48_000)
    source = (tmp_path / "ok.flac").read_bytes()
    (tmp_path / "cut.flac").write_bytes(source[:len(source) // 2])
    assert _checked()["missing_attack_files"] == 1
    result = _audio()
    assert result["decoded"] == 1 and result["failed"] == 2 and result["unchecked"] == 0
    assert result["decoded_attack_roots"] == ["C4"]
    broken, tail = result["examples"]
    assert broken["issue"] in {"short_read", "decode_error"} and broken["file"] == "cut.flac"
    assert broken["frames_read"] < broken["declared_frames"] == len(data)
    assert tail["issue"] == "silent"
    assert str(tmp_path) not in json.dumps(result)


def test_decode_counts_unique_files_and_bounds_work(tmp_path, monkeypatch):
    from roccia_music.instruments import sample_check
    _register(tmp_path, "<region> key=60 sample=a.wav\n<region> key=61 sample=a.wav\n"
              "<region> key=62 sample=b.wav\n<region> key=63 sample=c.wav\n")
    for name in "abc":
        sf.write(tmp_path / f"{name}.wav", np.full((300, 2), .2), 48_000)
    monkeypatch.setattr(sample_check, "_VALUE_LIMIT", 1100)
    budget = _audio()
    assert budget["decoded"] == 1 and budget["unchecked"] == 2 and budget["failed"] == 0
    monkeypatch.setattr(sample_check, "_VALUE_LIMIT", 12_000_000)
    monkeypatch.setattr(sample_check, "_FILE_LIMIT", 2)
    cap = _audio()
    assert cap["decoded"] == 2 and cap["unchecked"] == 1 and cap["failed"] == 0
