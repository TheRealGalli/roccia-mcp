"""Per-strip bounce uses the real mixer and a pair of diagnostic impulses."""
import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR, save
from roccia_music.core.errors import LicenceError, RocciaError
from roccia_music.core.manifest import write_manifest
from roccia_music.engine.render import render
from roccia_music.export import deliver, mcp_tools


def _render(root, variant="normal", stems=True):
    impulse = np.zeros((2, 3 * SR))
    impulse[:, [SR // 4, 2 * SR + SR // 4]] = 0.75
    write_manifest(save(impulse, str(root / "impulse.wav")), "fixture")
    common = {"bus": "music", "stem": "impulse.wav"}
    arr = {"bpm": 120, "bars": 1, "end": {"bar": 1, "tail_s": 0.5}, "sections": {"A": [0, 1]},
           "slowed": {"factor": 0.8, "tail_s": 0.3}, "buses": {"music": {"lp": 1000}},
           "tracks": [
               {**common, "id": "a/b", "inserts": [{"effect": "gain", "params": {"db": 6}}],
                "parts": [{"from": 0, "to": 1, "length_bars": 1}]},
               {**common, "id": "muted", "mute": True, "parts": [{"from": 0, "to": 1}]},
               {**common, "id": "a:b", "automation": [{"type": "volume", "points": [[0, -6]]}],
                "parts": [{"from": 0.5, "to": 1, "offset_s": 0.1}]}]}
    path = root / "score.json"
    path.write_text(json.dumps(arr))
    render(str(path), str(root / "render"), variant=variant, stems=stems, mp3=False, measure=False)
    return path


def _export(root, **kwargs):
    return deliver.export_track(str(root / "render"), str(root / "out"), "Probe", "Test", 120,
                                formats=("wav",), individual_tracks=True, **kwargs)


def test_separate_same_bus_tracks_are_aligned_and_do_not_clip(tmp_path):
    _render(tmp_path)
    (tmp_path / "out").mkdir()
    (tmp_path / "render/stems/obsolete.wav").write_bytes(b"old stem")
    r = _export(tmp_path, daw_pack=True, stems=True)
    package = tmp_path / "out"
    folder = package / "DAW/Tracks"
    assert set(r["files"]) == {str(f) for f in package.rglob("*") if f.is_file()}
    assert set(r["tracks"]) == {"a/b", "a:b"}
    assert sorted(p.name for p in folder.glob("*.wav")) == ["001 a b.wav", "003 a b.wav"]
    manifest = json.loads(Path(r["track_manifest"]).read_text())
    assert manifest["muted"] == ["muted"]
    assert manifest["frames"] == sf.info(tmp_path / "render/mix.wav").frames == int(2.5 * SR)
    assert manifest["stage"] == "post_strip_pre_bus" and manifest["start_sample"] == 0
    assert [row["bus"] for row in manifest["tracks"]] == ["music", "music"]
    assert str(tmp_path) not in Path(r["track_manifest"]).read_text()
    for path in r["tracks"].values():
        info = sf.info(path)
        assert info.subtype == "FLOAT" and info.channels == 2 and info.samplerate == SR and info.frames == manifest["frames"]
    a, _ = sf.read(r["tracks"]["a/b"])
    b, _ = sf.read(r["tracks"]["a:b"])
    assert np.flatnonzero(a[:, 0]).tolist() == [SR // 4, 2 * SR + SR // 4]
    assert a[SR // 4, 0] == pytest.approx(0.75 * 10 ** 0.3)
    assert a[2 * SR + SR // 4, 0] == pytest.approx(a[SR // 4, 0] / 4, abs=1e-4)
    assert np.flatnonzero(b[:, 0]).tolist() == [SR + SR // 4 - round(0.1 * SR)]
    assert b.max() == pytest.approx(0.75 * 10 ** -0.3)
    assert (package / "stems/music.wav").is_file() and not (package / "stems/obsolete.wav").exists()
    session = Path(r["track_project"]).read_text()
    assert session.count("POSITION 0") == 2 and 'FILE "003 a b.wav"' in session
    assert 'MARKER 1 0 "A"' in session and "music.wav" not in session and str(tmp_path) not in session
    buses = (package / "DAW/Probe.rpp").read_text()
    assert 'FILE "01 music.wav"' in buses and "003 a b.wav" not in buses


def test_slowed_render_without_bus_stems(tmp_path):
    _render(tmp_path, variant="slowed", stems=False)
    r = _export(tmp_path)
    manifest = json.loads(Path(r["track_manifest"]).read_text())
    assert manifest["variant"] == "slowed" and manifest["bpm"] == 96
    assert manifest["frames"] == sf.info(tmp_path / "render/mix-slowed.wav").frames
    assert "TEMPO 96 " in Path(r["track_project"]).read_text()
    a, _ = sf.read(r["tracks"]["a/b"])
    assert np.argmax(a[:, 0]) == pytest.approx(SR / 4 / 0.8, abs=1)


def test_stale_arrangement_and_existing_delivery_are_safe(tmp_path):
    path = _render(tmp_path)
    path.write_text(json.dumps({**json.loads(path.read_text()), "title": "Changed"}))
    with pytest.raises(RocciaError, match="matching render"):
        _export(tmp_path)
    assert not (tmp_path / "out").exists()
    (tmp_path / "out").mkdir()
    old = tmp_path / "out/Probe - Test (120).wav"
    old.write_bytes(b"original")
    with pytest.raises(RocciaError, match="empty destination"):
        _export(tmp_path)
    assert old.read_bytes() == b"original"


def test_mid_export_failure_and_licence_block_do_not_publish(tmp_path, monkeypatch):
    from roccia_music.export import tracks
    from roccia_music.sounds import licences
    _render(tmp_path)
    original = tracks._write_track

    def fail_second(path, *args):
        if path.name.startswith("003"):
            raise OSError("disk full")
        original(path, *args)

    monkeypatch.setattr(tracks, "_write_track", fail_second)
    with pytest.raises(OSError, match="disk full"):
        _export(tmp_path)
    assert not (tmp_path / "out").exists() and not list(tmp_path.rglob("001*.wav"))
    monkeypatch.setattr(licences, "audit", lambda *_: {"ok": False, "blocked": ["fixture"]})
    with pytest.raises(LicenceError):
        _export(tmp_path, credits=False)
    assert not (tmp_path / "out").exists()


def test_mcp_option_is_explicit(monkeypatch):
    captured = {}

    class Server:
        def tool(self):
            return lambda fn: captured.update({fn.__name__: fn})

    mcp_tools.register(Server())
    monkeypatch.setattr(deliver, "export_track", lambda *args, **kwargs: kwargs)
    args = ("render", "dest", "Probe", "Test", 120)
    assert captured["export_track"](*args)["individual_tracks"] is False
    assert captured["export_track"](*args, individual_tracks=True)["individual_tracks"] is True


def test_reject_concurrent_score_edit(tmp_path, monkeypatch):
    from roccia_music.export import midi
    path = _render(tmp_path)
    original = midi.arrangement_to_midi

    def change_score(*args, **kwargs):
        path.write_text(json.dumps({**json.loads(path.read_text()), "bpm": 110}))
        return original(*args, **kwargs)

    monkeypatch.setattr(midi, "arrangement_to_midi", change_score)
    with pytest.raises(RocciaError, match="matching render"):
        _export(tmp_path)
    assert not (tmp_path / "out").exists()


def test_reject_shortened_mix_and_legacy_report(tmp_path):
    _render(tmp_path)
    save(np.zeros((2, SR)), str(tmp_path / "render/mix.wav"))
    with pytest.raises(RocciaError, match="mix length"):
        _export(tmp_path)
    report = tmp_path / "render/report.json"
    old = json.loads(report.read_text())
    del old["arrangement_fingerprint"]
    report.write_text(json.dumps(old))
    with pytest.raises(RocciaError, match="matching render"):
        _export(tmp_path)
    assert not (tmp_path / "out").exists()
