"""Pack v2 phase 0: scripts/stage.py on a synthetic source (no network), the disk guard, resumability, the Freesound
per-file licence check (mocked), release manifests v1/v2 and installing + searching several named parts."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import shutil
import sqlite3
import zipfile
from collections import namedtuple
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from .conftest import noise_hit, tone

REPO = Path(__file__).resolve().parents[2]


def _load(name):
    spec = importlib.util.spec_from_file_location(name, REPO / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def stage_mod():
    return _load("stage")


def _manifest(sid="synth-keys", part="keys", licence="CC-BY-4.0", **kw):
    m = {"id": sid, "name": "Synthetic Keys", "url": f"https://example.org/{sid}.zip",
         "page_url": f"https://example.org/{sid}", "licence": licence,
         "licence_url": "https://creativecommons.org/licenses/by/4.0/", "author": "Test Author",
         "credit": "Synthetic Keys by Test Author, CC BY 4.0, https://example.org/synth-keys", "part": part,
         "include": ["**/*.wav", "**/*.sfz"], "exclude": ["**/junk/*"], "max_size_gb": 0.05,
         "mapping": [{"match": "drums/*kick*", "category": "drums", "subcategory": "kick", "role": "kick"},
                     {"match": "drums/*", "category": "drums", "subcategory": "snare", "role": "snare"}],
         "instruments": [{"id": "synth-piano", "folder": "piano/*", "from_names": True, "category": "keys",
                          "subcategory": "piano", "role": "chords"},
                         {"id": "synth-ep", "sfz": "ep/ep.sfz", "category": "keys", "subcategory": "ep"}]}
    m.update(kw)
    return m


def _silence_then_tone(path, hz, seconds, sr, lead=0.2):
    t = np.arange(int(seconds * sr)) / sr
    x = 0.4 * np.sin(2 * np.pi * hz * t) * np.exp(-t / 3.0)
    x = np.concatenate([np.zeros(int(lead * sr)), x])
    sf.write(str(path), np.stack([x, x]).T, sr, subtype="PCM_24")


def _raw_source(raw: Path):
    (raw / "piano").mkdir(parents=True)
    for name, hz in (("C3", 130.81), ("E3", 164.81), ("G3", 196.0), ("C4", 261.63)):
        _silence_then_tone(raw / "piano" / f"piano_{name}.wav", hz, 3.0, 96000)      # 96 kHz -> 48 kHz, cut at 1.5 s
    (raw / "drums").mkdir()
    noise_hit(raw / "drums" / "kick_a.wav", 0.08, seconds=0.5)
    noise_hit(raw / "drums" / "snare_b.wav", 0.05, seconds=0.5, seed=2)
    sf.write(str(raw / "drums" / "silent.wav"), np.zeros((4800, 2)), 48000, subtype="PCM_16")
    (raw / "ep").mkdir()
    tone(raw / "ep" / "ep_c4.wav", 261.63, 0.6, decay=0.3, sr=44100)
    (raw / "ep" / "ep.sfz").write_text("<region> sample=ep_c4.wav pitch_keycenter=60\n")
    (raw / "junk").mkdir()
    noise_hit(raw / "junk" / "ignored.wav", 0.05, seconds=0.2)
    (raw / "LICENSE.txt").write_text("Creative Commons Attribution 4.0 (full text here)\n")


def test_stage_synthetic_source(stage_mod, tmp_path):
    work = tmp_path / "work"
    raw = work / "raw" / "synth-keys"
    _raw_source(raw)
    m = _manifest(licence_file="LICENSE.txt")
    plan = stage_mod.stage(m, str(work), dry_run=True)
    assert plan["files"] == 8 and plan["sfz"] == 1 and not (work / "parts").exists() and not (work / "state").exists()

    rep = stage_mod.stage(m, str(work), tails={"piano": 1.5})
    pdir = work / "parts" / "keys"
    files = pdir / "files" / "synth-keys"
    kick = files / "drums" / "kick_a.flac"
    assert kick.exists() and not (files / "junk").exists()
    info = sf.info(str(files / "piano" / "piano_C3.flac"))
    assert info.samplerate == 48000 and info.subtype == "PCM_24"
    assert info.duration <= 1.5 + 1e-3                                # tail limit
    y, _ = sf.read(str(files / "piano" / "piano_C3.flac"))
    assert np.abs(y[:48]).max() < 0.05 and np.abs(y[200:2000]).max() > 0.1   # leading silence trimmed (1 ms pre-roll)
    assert abs(y[-1]).max() < 1e-3                                    # faded out
    assert sf.info(str(files / "ep" / "ep_c4.flac")).samplerate == 44100      # native rate kept
    assert "drums/silent.wav" in rep["rejected"]
    # SFZ: generated from note names, copied one rewritten to .flac
    gen = (files / "piano" / "synth-piano.sfz").read_text()
    assert "piano_C3.flac" in gen and "pitch_keycenter=48" in gen
    ep = (files / "ep" / "ep.sfz").read_text()
    assert "ep_c4.flac" in ep and ".wav" not in ep
    # index rows: licence + source url + credit, root pitch on tonal sounds
    con = sqlite3.connect(pdir / "index.sqlite")
    con.row_factory = sqlite3.Row
    rows = {r["id"]: dict(r) for r in con.execute("SELECT * FROM sounds")}
    assert {"instruments/synth-piano", "instruments/synth-ep"} <= set(rows)
    assert any(r["category"] == "drums" and r["role"] == "kick" for r in rows.values())
    assert not any("piano_" in r["path"] and r["kind"] != "multisample" for r in rows.values())   # zones: no own rows
    from roccia_music.sounds.policy import index_row_problems
    for r in rows.values():
        assert r["licence"] == "CC-BY-4.0" and r["source_url"] == "https://example.org/synth-keys"
        assert r["credit"].startswith("Synthetic Keys by Test Author")
        assert index_row_problems(r) == []
    assert rows["instruments/synth-piano"]["path"] == "synth-keys/piano/synth-piano.sfz"
    assert "CC BY 4.0" in (pdir / "LICENSES" / "synth-keys.txt").read_text() or \
        "Attribution 4.0" in (pdir / "LICENSES" / "synth-keys.txt").read_text()
    src = json.loads((pdir / "sources.json").read_text())["synth-keys"]
    assert src["licence"] == "CC-BY-4.0" and src["count"] == len(rows)
    # raw deleted, state done; a rerun does nothing new
    assert not raw.exists() and rep["raw_deleted"]
    st = json.loads((work / "state" / "synth-keys.json").read_text())
    assert st["step"] == "done" and len(st["done"]) == 7


def test_stage_resumes_from_state(stage_mod, tmp_path, monkeypatch):
    work = tmp_path / "work"
    raw = work / "raw" / "synth-keys"
    _raw_source(raw)
    m = _manifest(instruments=[])
    calls = []
    real = stage_mod.process_audio

    def flaky(src, *a, **k):
        calls.append(os.path.basename(src))
        if len(calls) == 3:
            raise KeyboardInterrupt
        return real(src, *a, **k)
    monkeypatch.setattr(stage_mod, "process_audio", flaky)
    monkeypatch.setattr(stage_mod, "FLUSH_EVERY", 1)
    with pytest.raises(KeyboardInterrupt):
        stage_mod.stage(m, str(work))
    st = json.loads((work / "state" / "synth-keys.json").read_text())
    assert st["done"] == ["drums/kick_a.wav"] and st["step"] == "staging"   # silent.wav was rejected, snare crashed
    calls.clear()
    monkeypatch.setattr(stage_mod, "process_audio", real)
    rep = stage_mod.stage(m, str(work))
    assert rep["rows"] == 7 and not raw.exists()


def test_disk_guard_triggers(stage_mod, tmp_path, monkeypatch):
    work = tmp_path / "work"
    _raw_source(work / "raw" / "synth-keys")
    U = namedtuple("U", "total used free")
    monkeypatch.setattr(shutil, "disk_usage", lambda p: U(10**12, 10**12, int(0.05e9)))   # 50 MB free
    with pytest.raises(stage_mod.StageError, match="disk guard"):
        stage_mod.stage(_manifest(max_size_gb=0.05), str(work))                         # needs 2 x 50 MB
    with pytest.raises(stage_mod.StageError, match="disk guard"):
        stage_mod.disk_guard(str(work), raw_bytes=int(0.04e9), part_bytes=int(0.01e9))  # 40 + 2 x 10 MB > 50 MB
    assert stage_mod.disk_guard(str(work), raw_bytes=int(0.01e9), part_bytes=int(0.01e9))["need_gb"] == 0.03
    assert (work / "raw" / "synth-keys").exists()


def test_licence_and_budget_stops(stage_mod, tmp_path):
    work = tmp_path / "work"
    _raw_source(work / "raw" / "synth-keys")
    for bad in ("CC BY-NC 4.0", "CC BY-ND 4.0", "unknown", "KOGL Type 1", "royalty free no redistribution"):
        with pytest.raises(stage_mod.StageError, match="licence policy"):
            stage_mod.stage(_manifest(licence=bad), str(work))
    with pytest.raises(stage_mod.StageError, match="credit"):
        stage_mod.stage(_manifest(credit=""), str(work))
    with pytest.raises(stage_mod.StageError, match="budget"):
        stage_mod.stage(_manifest(max_size_gb=0.0002), str(work))                       # 200 KB
    assert (work / "raw" / "synth-keys").exists()                                        # raw kept on a stop


def test_fetch_with_mocked_curl_records_sha(stage_mod, tmp_path):
    work = tmp_path / "work"
    src = tmp_path / "zipsrc"
    _raw_source(src)
    blob = tmp_path / "blob.zip"
    with zipfile.ZipFile(blob, "w") as z:
        for p in src.rglob("*"):
            if p.is_file():
                z.write(p, p.relative_to(src).as_posix())
    digest = hashlib.sha256(blob.read_bytes()).hexdigest()
    seen = []

    def fake_curl(cmd):
        seen.append(cmd)
        assert cmd[:2] == ["curl", "-L"] and "-C" in cmd
        shutil.copyfile(blob, cmd[cmd.index("-o") + 1])
        return namedtuple("R", "returncode")(0)
    rep = stage_mod.stage(_manifest(sha256=digest, instruments=[]), str(work), fetch_it=True, runner=fake_curl)
    assert seen and rep["rows"] == 7
    st = json.loads((work / "state" / "synth-keys.json").read_text())
    assert st["sha256"] == digest
    assert not (work / "raw" / "synth-keys").exists()
    # wrong checksum: refused and deleted
    with pytest.raises(stage_mod.StageError, match="sha256"):
        stage_mod.stage(_manifest(sid="other", sha256="0" * 64, instruments=[]), str(work), fetch_it=True,
                        runner=fake_curl)


def test_freesound_per_file_licences(stage_mod, monkeypatch):
    answers = {
        1: {"id": 1, "name": "kick", "username": "a", "license": "http://creativecommons.org/publicdomain/zero/1.0/"},
        2: {"id": 2, "name": "pad", "username": "b", "license": "https://creativecommons.org/licenses/by/4.0/"},
        3: {"id": 3, "name": "loop", "username": "c", "license": "http://creativecommons.org/licenses/by-nc/3.0/"},
        4: {"id": 4, "name": "hit", "username": "d", "license": "http://creativecommons.org/licenses/sampling+/1.0/"},
    }
    asked = []

    def get(url, headers):
        asked.append((url, headers))
        sid = int(url.split("/sounds/")[1].split("/")[0])
        if sid not in answers:
            raise OSError("404")
        return answers[sid]
    monkeypatch.delenv("FREESOUND_API_KEY", raising=False)
    with pytest.raises(stage_mod.StageError, match="FREESOUND_API_KEY"):
        stage_mod.freesound_licences([1], get=get)
    monkeypatch.setenv("FREESOUND_API_KEY", "test-key-123")
    res = stage_mod.freesound_licences([1, 2, 3, 4, 5], get=get)
    assert [r["id"] for r in res["ok"]] == [1, 2]
    assert {r["id"] for r in res["rejected"]} == {3, 4, 5}
    assert res["ok"][0]["licence"] == "CC0-1.0" and res["ok"][0]["credit"] == ""
    assert res["ok"][1]["licence"] == "CC-BY-4.0" and "by b" in res["ok"][1]["credit"]
    assert all("test-key-123" not in u for u, _ in asked)                    # key only in a header
    assert asked[0][1]["Authorization"] == "Token test-key-123"


# ---------------------------------------------------------------------------------------------- manifests + parts

def test_manifest_v1_and_v2_parse():
    from roccia_music.sounds.pack import parse_manifest
    v1 = {"schema": "roccia.release/1", "packs": [{"name": "core", "version": "1", "file": "c.rmpack",
                                                   "parts": [{"url": "c.rmpack.part1", "sha256": "a", "size": 1}],
                                                   "sha256": "x", "size": 1}]}
    p = parse_manifest(v1, "https://h/rel/roccia-sounds.json")
    assert p[0]["kind"] == "core" and p[0]["parts"][0]["url"] == "https://h/rel/c.rmpack.part1" and p[0]["requires"] == []
    v2 = {"schema": "roccia.release/2", "parts": [
        {"name": "keys", "version": "2", "title": "Keys", "requires": ["core"],
         "chunks": [{"file": "k.rmpack", "sha256": "b", "size": 2}], "sha256": "b", "size": 2},
        {"name": "core", "version": "2", "kind": "core", "files": [{"url": "https://cdn/c2", "sha256": "c", "size": 3}]}]}
    p = {e["name"]: e for e in parse_manifest(v2, "https://h/rel/roccia-sounds.json")}
    assert p["keys"]["kind"] == "part" and p["keys"]["requires"] == ["core"] and p["keys"]["title"] == "Keys"
    assert p["keys"]["parts"][0]["url"] == "https://h/rel/k.rmpack"
    assert p["core"]["parts"][0]["url"] == "https://cdn/c2"
    assert parse_manifest([]) == [] and parse_manifest({"packs": [{"no": "name"}]}) == []


def test_two_staged_parts_pack_install_and_search(stage_mod, tmp_path, home):
    from roccia_music.sounds import pack
    from roccia_music.sounds import search as S
    bp = _load("build_pack")
    work = tmp_path / "work"
    _raw_source(work / "raw" / "synth-keys")
    stage_mod.stage(_manifest(), str(work), tails={"piano": 1.0})
    band_raw = work / "raw" / "synth-bass"
    band_raw.mkdir(parents=True)
    tone(band_raw / "bass_A1.wav", 55.0, 0.8, decay=0.4)
    stage_mod.stage(_manifest(sid="synth-bass", part="band", licence="CC0-1.0", credit="",
                              licence_url="https://creativecommons.org/publicdomain/zero/1.0/",
                              mapping=[{"match": "*", "category": "bass", "subcategory": "electric", "role": "bass"}],
                              instruments=[]), str(work))
    out = tmp_path / "release"
    for part, title in (("keys", "Keys"), ("band", "Band")):
        rep = bp.main(["--from-part-dir", str(work / "parts" / part), "--name", part, "--kind", "part", "--title", title,
                       "--requires", "core", "--version", "2", "--out", str(out), "--split", "64K", "--base-url", "",
                       "--min-free-gb", "0", "--description", f"{title} part"])
        assert rep["count"] >= 1
    man = json.loads((out / "roccia-sounds.json").read_text())
    assert man["schema"] == "roccia.release/2" and {p["name"] for p in man["packs"]} == {"keys", "band"}
    assert all(p["kind"] == "part" and p["requires"] == ["core"] for p in man["packs"])
    url = (out / "roccia-sounds.json").as_uri()
    before = {p["name"]: p["status"] for p in pack.list_parts(url)}
    assert before == {"keys": "available", "band": "available"}
    res = pack.install("keys,band", manifest_url=url)
    assert [r["name"] for r in res["installed"]] == ["keys", "band"]
    assert all("core" in r.get("note", "") for r in res["installed"])
    after = {p["name"]: p["status"] for p in pack.list_parts(url)}
    assert after == {"keys": "installed", "band": "installed"}
    st = pack.status()
    assert {p["name"] for p in st["parts"]} == {"keys", "band"}
    found = S.search_ex(limit=50)
    refs = {r["ref"] for r in found["results"]}
    assert "pack:keys/instruments/synth-piano" in refs
    assert any(r.startswith("pack:band/bass/electric/") for r in refs)
    from roccia_music.sounds import index
    assert os.path.exists(index.resolve("pack:keys/instruments/synth-piano"))
    again = pack.install(["keys"], manifest_url=url)
    assert again.get("already_installed")                                  # one name: the v1 result shape
