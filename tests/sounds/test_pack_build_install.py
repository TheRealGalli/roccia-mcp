"""Acceptance 7C.1 + 7C.2: build a tiny pack from a generated staging dir, then install it from a file:// manifest."""
from __future__ import annotations

import importlib.util
import json
import os
import sqlite3
import zipfile
from pathlib import Path

import pytest

from .conftest import noise_hit, tone

REPO = Path(__file__).resolve().parents[2]


def _build_pack_module():
    spec = importlib.util.spec_from_file_location("build_pack", REPO / "scripts" / "build_pack.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _source(root: Path, key: str, licence: str, credit: str = "", author: str = "Someone") -> Path:
    d = root / key
    d.mkdir(parents=True)
    (d / "provenance.json").write_text(json.dumps({"licence": licence, "author": author, "credit_line": credit,
                                                   "official_page": f"https://example.org/{key}"}))
    (d / "LICENSE-SOURCE.txt").write_text(f"licence text of {key}: {licence}\n")
    return d


@pytest.fixture
def staging(tmp_path):
    root = tmp_path / "staging"
    a = _source(root, "free-drums", "CC0-1.0", "Free Drums by Someone (CC0)")
    noise_hit(a / "kick_G1.wav", 0.08)
    tone(a / "kick_sub.wav", 49.0, 0.6, decay=0.15)
    noise_hit(a / "snare_tight.wav", 0.05, seed=3)
    b = _source(root, "nice-keys", "CC-BY-4.0", "Nice Keys by Someone, CC BY 4.0, https://example.org/nice-keys")
    (b / "samples").mkdir()
    for name, hz in (("C3", 130.81), ("E3", 164.81), ("G3", 196.0), ("C4", 261.63)):
        tone(b / "samples" / f"keys_{name}.wav", hz, 0.5, decay=0.3)
    (b / "keys.sfz").write_text("<control> default_path=samples/\n"
                                "<region> sample=keys_C3.wav pitch_keycenter=48 lokey=0 hikey=51\n"
                                "<region> sample=keys_E3.wav pitch_keycenter=52 lokey=52 hikey=54\n"
                                "<region> sample=keys_G3.wav pitch_keycenter=55 lokey=55 hikey=59\n"
                                "<region> sample=keys_C4.wav pitch_keycenter=60 lokey=60 hikey=127\n")
    c = _source(root, "personal-kit", "Free for personal use only, no redistribution")
    noise_hit(c / "clap.wav", 0.05)
    (root / "CATALOG-test.json").write_text(json.dumps({"entries": [
        {"path": "free-drums/kick_G1.wav", "category": "drums", "subcategory": "kick", "role": "kick", "star": True,
         "genre_tags": ["hardtekk"], "quality_notes": "test kick"},
        {"path": "nice-keys/keys.sfz", "category": "keys", "subcategory": "piano", "role": "chords"}]}))
    return root


def _build(staging, out, split="1.9G"):
    bp = _build_pack_module()
    return bp.main(["--staging", str(staging), "--name", "test", "--version", "1", "--out", str(out), "--split", split,
                    "--base-url", "", "--no-repo-credits", "--min-free-gb", "0"])


def test_build_refuses_personal_use_and_writes_index_licences_credits(staging, tmp_path):
    out = tmp_path / "release"
    rep = _build(staging, out)
    refused = {r["source"]: r["refused"] for r in rep["refused"]}
    assert "personal-kit" in refused and "free-drums" not in refused and "nice-keys" not in refused
    pack = out / "roccia-sounds-test-v1.rmpack"
    assert pack.exists()
    with zipfile.ZipFile(pack) as z:
        names = set(z.namelist())
        assert {"index.sqlite", "pack.json", "CREDITS.md", "LICENSES/free-drums.txt", "LICENSES/nice-keys.txt"} <= names
        assert not any("personal-kit" in n for n in names)
        assert "files/free-drums/kick_G1.flac" in names          # WAV -> FLAC
        sfz = z.read("files/nice-keys/keys.sfz").decode()
        assert "keys_C3.flac" in sfz and ".wav" not in sfz        # SFZ rewritten to the converted files
        credits = z.read("CREDITS.md").decode()
        assert "Nice Keys by Someone, CC BY 4.0" in credits
        z.extract("index.sqlite", tmp_path)
    con = sqlite3.connect(tmp_path / "index.sqlite")
    rows = {r[0]: r for r in con.execute("SELECT id, licence, music_use, credit, kind, star FROM sounds")}
    assert any(r[4] == "multisample" and r[1] == "CC-BY-4.0" and "Nice Keys" in r[3] for r in rows.values())
    assert all(r[1] in ("CC0-1.0", "CC-BY-4.0") for r in rows.values())
    man = json.loads((out / "roccia-sounds.json").read_text())
    entry = man["packs"][0]
    import hashlib
    assert entry["sha256"] == hashlib.sha256(pack.read_bytes()).hexdigest()
    assert (out / "SHA256SUMS").read_text().split()[0] == entry["parts"][0]["sha256"]


def test_install_from_file_manifest_verifies_and_resolves(staging, tmp_path, home):
    from roccia_music.core.errors import RocciaError
    from roccia_music.sounds import index, pack
    out = tmp_path / "release"
    _build(staging, out, split="40K")                              # force several parts
    man_path = out / "roccia-sounds.json"
    man = json.loads(man_path.read_text())
    assert len(man["packs"][0]["parts"]) > 1
    url = man_path.as_uri()
    res = pack.install("test", manifest_url=url)
    assert res["version"] == "1" and res["count"] >= 2   # catalogued sources ship only their picks
    kick = index.resolve("pack:test/drums/kick/free-drums-kick-g1")
    assert os.path.exists(kick) and kick.endswith(".flac")
    inst = [r for r in index.installed_indexes() if r["kind"] == "pack"]
    assert inst and inst[0]["name"] == "test"
    info = index.info("pack:test/drums/kick/free-drums-kick-g1")
    assert info["licence"] == "CC0-1.0" and info["star"] is True
    # a corrupted part is refused (and deleted)
    pack.uninstall("test")
    bad = json.loads(man_path.read_text())
    p1 = out / bad["packs"][0]["parts"][0]["file"]
    data = bytearray(p1.read_bytes()); data[100] ^= 0xFF
    corrupt = tmp_path / "corrupt"; corrupt.mkdir()
    (corrupt / p1.name).write_bytes(bytes(data))
    for part in bad["packs"][0]["parts"][1:]:
        (corrupt / part["file"]).write_bytes((out / part["file"]).read_bytes())
    for part in bad["packs"][0]["parts"]:
        part["url"] = part["file"]                                  # relative to the manifest
    (corrupt / "roccia-sounds.json").write_text(json.dumps(bad))
    import shutil
    shutil.rmtree(home / "downloads", ignore_errors=True)
    with pytest.raises(RocciaError, match="checksum"):
        pack.install("test", manifest_url=(corrupt / "roccia-sounds.json").as_uri())
    assert not list((home / "downloads").glob(p1.name + "*"))


def test_zip_slip_entry_rejected(tmp_path, home):
    from roccia_music.core.errors import RocciaError
    from roccia_music.sounds import pack
    z = tmp_path / "evil.rmpack"
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("pack.json", "{}")
        zf.writestr("index.sqlite", "")
        zf.writestr("../evil.txt", "boom")
    with pytest.raises(RocciaError, match="unsafe"):
        pack.extract_pack(z, tmp_path / "packs" / "evil-v1")
    assert not (tmp_path / "evil.txt").exists()
    assert not (tmp_path / "packs" / "evil-v1").exists()


def test_disk_check_refuses(staging, tmp_path, home, monkeypatch):
    from roccia_music.core.errors import NotInstalled
    from roccia_music.sounds import pack
    out = tmp_path / "release"
    _build(staging, out)
    import shutil
    from collections import namedtuple
    U = namedtuple("U", "total used free")
    monkeypatch.setattr(shutil, "disk_usage", lambda p: U(10, 10, 10))
    with pytest.raises(NotInstalled, match="disk space"):
        pack.install("test", manifest_url=(out / "roccia-sounds.json").as_uri())


def test_sfz_rewrite_follows_real_files(tmp_path):
    """Per-file extensions (loop WAVs stay .wav), trimmed velocity layers -> nearest layer, missing -> *silence;
    paths in an included mapping resolve from the top-level SFZ folder."""
    bp = _build_pack_module()
    src = tmp_path / "src"
    (src / "Samples").mkdir(parents=True)
    (src / "Programs" / "mappings").mkdir(parents=True)
    for n in ("kick_vl4_rr1.wav", "pad_c3.wav"):
        (src / "Samples" / n).write_bytes(b"x")
    o2f = {os.path.normcase(str(src / "Samples" / "kick_vl4_rr1.wav")): "s/Samples/kick_vl4_rr1.flac",
           os.path.normcase(str(src / "Samples" / "pad_c3.wav")): "s/Samples/pad_c3.wav"}   # loop WAV kept
    mapping = src / "Programs" / "mappings" / "kit.sfz"
    mapping.write_text("<region> sample=../Samples/kick_vl1_rr1.wav lovel=1\n"
                       "<region> sample=../Samples/pad_c3.wav\n"
                       "<region> sample=../Samples/gone.wav\n")
    stats = {}
    out = bp.rewrite_sfz_paths(mapping.read_text(), str(mapping), o2f, [], {".wav": ".flac"}, stats)
    assert "sample=../Samples/kick_vl4_rr1.flac lovel=1" in out
    assert "sample=../Samples/pad_c3.wav" in out
    assert "sample=*silence" in out
    assert stats == {"substituted": 1, "ok": 1, "silenced": 1}


def test_catalogue_overrides_and_category_normalisation():
    """Per-file licence/credit from a catalogue entry (e.g. CC0 audio with a CC BY drum performance) and genre-named
    or unknown categories mapped onto the index categories."""
    bp = _build_pack_module()
    e = {"category": "breaks", "subcategory": "funk", "role": "break", "licence": "CC0-1.0",
         "pattern_licence": "CC-BY-4.0", "credit_line": "Drum pattern: Groove MIDI Dataset, CC BY 4.0"}
    m = bp.item_from_catalog(e, "ours/breaks/funk/Break_01.wav")
    assert m["licence_override"] == "CC-BY-4.0" and m["credit_override"].startswith("Drum pattern")
    assert m["category"] == "drums" and m["kind_hint"] == "loop"
    m = bp.item_from_catalog({"category": "trap-drill", "subcategory": "hihat", "role": "hihat-closed"}, "x/hh_01.wav")
    assert (m["category"], m["role"]) == ("drums", "hat_closed") and "trap-drill" in m["genre_tags"]
    m = bp.item_from_catalog(None, "some-src/Samples/darbouka/darbouka_vl1_rr1.wav")
    assert m["category"] == "perc"
    assert all(bp.item_from_catalog(None, p)["category"] in bp.CATEGORIES
               for p in ("a/Sitar/Ssld01.flac", "b/Ukulele 2026.sfz", "c/Programs/roccia_unitra_flutes.sfz"))


def test_float_wav_is_not_converted_to_silence(tmp_path):
    """32-bit float WAVs were once read as integers: every sample under 1.0 became 0 (a silent FLAC)."""
    import numpy as np
    import soundfile as sf
    bp = _build_pack_module()
    t = np.arange(4800) / 48000
    for name, amp in (("normal", 0.5), ("hot", 1.2)):
        src = tmp_path / f"{name}.wav"
        sf.write(src, (amp * np.sin(2 * np.pi * 220 * t)).astype("float32"), 48000, subtype="FLOAT")
        out = bp.convert_audio(str(src), str(tmp_path / f"{name}_out"))
        y, _ = sf.read(out)
        assert out.endswith(".flac") and abs(np.abs(y).max() - min(amp, 0.999)) < 0.01


def test_patch_replaces_files_of_an_installed_pack(staging, tmp_path, home):
    from roccia_music.core.errors import RocciaError
    from roccia_music.sounds import index, pack
    out = tmp_path / "release"
    _build(staging, out)
    man_path = out / "roccia-sounds.json"
    url = man_path.as_uri()
    pack.install("test", manifest_url=url)
    kick = Path(index.resolve("pack:test/drums/kick/free-drums-kick-g1"))
    files = next(p for p in kick.parents if p.name == "files")
    rel = kick.relative_to(files).as_posix()
    before = kick.read_bytes()

    def publish(name, members):
        zp = out / name
        with zipfile.ZipFile(zp, "w") as z:
            for k, v in members.items():
                z.writestr(k, v)
        import hashlib
        man = json.loads(man_path.read_text())
        man["packs"][0]["patches"] = [{"id": name, "file": name, "size": zp.stat().st_size,
                                       "sha256": hashlib.sha256(zp.read_bytes()).hexdigest(), "description": "fixed kick"}]
        man_path.write_text(json.dumps(man))

    publish("fix1.zip", {rel: b"new bytes", "free-drums/extra.txt": b"added"})
    part = next(p for p in pack.list_parts(manifest_url=url) if p["name"] == "test")
    assert part["status"] == "update" and part["fixes"] == ["fixed kick"]
    res = pack.install("test", manifest_url=url)
    assert res["already_installed"] and res["patched"] == ["fix1.zip"]
    assert kick.read_bytes() == b"new bytes" != before and (files / "free-drums" / "extra.txt").read_bytes() == b"added"
    assert pack.applied_patches(files.parent) == ["fix1.zip"]
    assert next(p for p in pack.list_parts(manifest_url=url) if p["name"] == "test")["status"] == "installed"
    assert "patched" not in pack.install("test", manifest_url=url)          # applied once
    publish("fix2.zip", {"../outside.txt": b"x"})
    with pytest.raises(RocciaError, match="unsafe"):
        pack.install("test", manifest_url=url)
    assert not (files.parent / "outside.txt").exists()


def _serve(data: bytes, answers):
    """A stream that breaks where the test says. Nothing leaves the process."""
    import io
    from urllib.error import HTTPError

    class Cut(io.BytesIO):
        def read(self, n=-1):
            got = super().read(n)
            if not got:
                raise ConnectionResetError("peer closed")
            return got

    def fake_open(url, offset=0, timeout=60):
        answer = answers.pop(0)
        if answer == 503:
            raise HTTPError(url, 503, "busy", None, None)
        return (Cut if answer == "cut" else io.BytesIO)(data[offset:answer if type(answer) is int else None]), True
    return fake_open


def test_network_errors_say_what_to_do_and_resume(tmp_path, monkeypatch):
    import hashlib

    from roccia_music.core.errors import RocciaError
    from roccia_music.sounds import pack
    data = bytes(range(256)) * 64
    dest = tmp_path / "x.rmpack"
    args = ("https://example.test/x.rmpack", dest, len(data), hashlib.sha256(data).hexdigest())
    asked = _serve(data, [503, "cut", "whole"])
    monkeypatch.setattr(pack, "CHUNK", 5000)
    monkeypatch.setattr(pack, "_open", asked)
    with pytest.raises(RocciaError, match="answered 503") as busy:
        pack._download(*args)
    assert "resumes" in busy.value.hint
    dest.with_name("x.rmpack.partial").write_bytes(data[:7000])
    with pytest.raises(RocciaError, match="connection dropped"):
        pack._download(*args)
    monkeypatch.setattr(pack, "_open", _serve(data, ["whole"]))
    assert pack._download(*args).read_bytes() == data


def test_disk_check_counts_what_was_already_downloaded(staging, tmp_path, home, monkeypatch):
    from types import SimpleNamespace

    from roccia_music.core import paths
    from roccia_music.core.errors import NotInstalled
    from roccia_music.sounds import pack
    out = tmp_path / "release"
    _build(staging, out)
    url = (out / "roccia-sounds.json").as_uri()
    entry = pack.available_packs(url)[0]
    source = Path(entry["parts"][0]["url"].removeprefix("file://"))
    source = out / source.name
    half = source.read_bytes()[:source.stat().st_size // 2]
    room = int(pack.DISK_FACTOR * entry["size"]) - len(half) + 10
    monkeypatch.setattr(pack.shutil, "disk_usage", lambda p: SimpleNamespace(free=room, total=1, used=1))
    with pytest.raises(NotInstalled, match="disk space"):
        pack.install("test", manifest_url=url)
    (paths.downloads_dir() / (source.name + ".partial")).write_bytes(half)
    assert pack.install("test", manifest_url=url)["count"]


def test_missing_files_are_reported_and_repaired_only_on_request(staging, tmp_path, home, monkeypatch):
    from roccia_music.install import complete
    from roccia_music.sounds import index, pack
    out = tmp_path / "release"
    _build(staging, out)
    url = (out / "roccia-sounds.json").as_uri()
    pack.install("test", manifest_url=url)
    ref = "pack:test/drums/kick/free-drums-kick-g1"
    kick = Path(index.resolve(ref))
    assert pack.damaged() == {} and "missing_files" not in pack.status()["installed"][0]
    kick.unlink()
    assert pack.damaged() == {"test": 1} and pack.status()["installed"][0]["missing_files"] == 1
    assert any("repair=true" in n for n in pack.status()["notes"])
    sounds = next(c for c in complete.components()["components"] if c["id"] == "sounds")
    assert sounds["missing_files"] == {"test": 1} and "keys" in sounds["not_installed"]
    plain = pack.install("test", manifest_url=url)
    assert plain["already_installed"] and plain["missing_files"] == 1 and not kick.exists()
    fixed = pack.install("test", manifest_url=url, repair=True)
    assert "already_installed" not in fixed and Path(index.resolve(ref)).exists() and pack.damaged() == {}
    assert pack.install("test", manifest_url=url, repair=True)["already_installed"]      # nothing missing: no download
    monkeypatch.setattr(pack, "_absent", lambda ix: 3)          # a published pack that never had 3 files must not loop
    (Path(fixed["dir"]) / "repaired.json").write_text('{"absent": 3}')
    assert pack.damaged() == {}


def test_a_failed_library_does_not_stop_the_models(monkeypatch):
    from roccia_music.install import complete, plugins
    from roccia_music.research import separate
    from roccia_music.sounds import ear, pack

    def broken(*a, **k):
        raise ConnectionResetError("reset")
    ran = []
    monkeypatch.setattr(plugins, "install_bundled", broken)
    monkeypatch.setattr(pack, "install", broken)
    monkeypatch.setattr(ear, "download_model", lambda: ran.append("ear") or {"ready": True})
    monkeypatch.setattr(separate, "download_model", lambda: ran.append("separation") or {"ready": True})
    r = complete.install_all()
    assert ran == ["ear", "separation"] and "reset" in r["sounds_error"]["error"] and r["sounds_error"]["hint"] and r["plugins"]["error"]
