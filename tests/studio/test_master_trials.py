"""End-to-end mastering auditions with local synthetic noise, no user recordings or plugins."""
import asyncio
import hashlib
import json
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement
from roccia_music.engine.render import render
from roccia_music.measure.loudness import integrated_lufs
from roccia_music.server import build_server
from roccia_music.studio import folder
from roccia_music.studio import master_trials as trials
from roccia_music.studio.master_files import read_trial


@pytest.fixture()
def project(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_LOCK", str(tmp_path / "test.lock"))
    (tmp_path / "project.json").write_text("{}")
    signal = np.random.default_rng(42).standard_normal(2 * SR) * .03
    signal[SR:] *= .4
    sf.write(tmp_path / "signal.wav", signal, SR, subtype="FLOAT")
    arr = dict(schema="roccia.arrangement/1", title="Diagnostic", bpm=120, bars=3, end=dict(bar=3, tail_s=.25),
               sections={"A": [0, 1], "B": [1, 3]},
               tracks=[dict(id="probe", bus="music", stem="signal.wav", parts=[{"from": 0, "to": 3}])],
               buses={"music": {"lp": 6000}},
               master=dict(lufs=-12, ceiling_db=-1, console=False,
                           inserts=[dict(effect="gain", params={"db": -3}, bars=[1, 2])]),
               meta={"roccia_locks": {"probe": ["gain"]}})
    folder.write_new_version(tmp_path, arr)
    return tmp_path


def _preview(root):
    return trials.masters(root, "v1", from_bar=1, to_bar=1.5)


def _save(root, result, choice="definito"):
    return trials.masters(root, "v1", preview_id=result["preview_id"], choice=choice, save=True)


def test_one_native_mix_three_matched_wavs_and_one_editable_branch(project, monkeypatch):
    source = project / "arrangements/v1.json"
    initial = source.read_bytes()
    calls = []
    real = trials._premaster

    def capture(arr):
        mix, warnings = real(arr)
        calls.append(mix)
        return mix, warnings

    monkeypatch.setattr(trials, "_premaster", capture)
    r = _preview(project)
    assert len(calls) == 1 and not r["saved"] and not (project / "arrangements/v2.json").exists()
    assert r["window"] == dict(from_bar=1, to_bar=1.5, start_s=2, end_s=3, context_before_s=2, context_after_s=2)
    assert r["source_bytes_sha256"] == hashlib.sha256(initial).hexdigest()
    assert set(r["before"]["sections"]) == {"B"}
    assert r["profile_metrics"]["lufs"] == pytest.approx(r["before"]["lufs"], abs=.01)
    assert r["before"]["lufs"] == pytest.approx(integrated_lufs(calls[0][:, 2 * SR:3 * SR]) - 3, abs=.05)
    path = Path(r["manifest"])
    assert path == project / "auditions/masters" / r["preview_id"] / "manifest.json"
    report = json.loads(path.read_text())
    assert read_trial(project, "v1") == report
    assert len(report["preview_id"]) == 24 and len(report["source_hash"]) == 64
    assert [row["id"] for row in report["candidates"]] == ["naturale", "definito", "potente"]
    for row in report["candidates"]:
        wav = path.parent / row["file"]
        assert read_trial(project, "v1", r["preview_id"], row["id"]) == wav
        assert row["wav_sha256"] == hashlib.sha256(wav.read_bytes()).hexdigest()
        assert row["reasons"] and row["metrics"]["trim_db"] <= 0
        audio, rate = sf.read(wav)
        assert audio.shape == (SR, 2) and rate == SR and sf.info(wav).subtype == "PCM_24"
        assert integrated_lufs(audio.T) == pytest.approx(report["target_lufs"], abs=.05)
    # Native pre-master agrees sample-for-sample with render before the master insert chain.
    normal = render(str(source), str(project / "reference"), mp3=False, measure=False)
    stem, _ = sf.read(normal["stems"]["music"])
    np.testing.assert_allclose(stem.T, calls[0], atol=1e-7)
    result = _save(project, r)
    assert result["saved"] and result["version"] == "v2" and source.read_bytes() == initial
    saved = json.loads(Path(result["path"]).read_text())
    chosen = report["candidates"][1]["master"]
    assert saved["master"] == chosen == result["master"] and "trim_db" not in chosen
    assert saved["tracks"] == json.loads(initial)["tracks"]
    assert saved["meta"]["roccia_locks"] == {"probe": ["gain"]}
    assert saved["meta"]["roccia_master_profile"]["applied"] == chosen
    assert not arrangement.validate(arrangement.load(saved, str(project)))["errors"]
    repeated = trials.masters(project, "v2", 1, 1.5)
    assert [c["master"] for c in repeated["candidates"]] == [c["master"] for c in report["candidates"]]


def test_stale_wav_configuration_source_and_version(project):
    r = _preview(project)
    path = Path(r["manifest"])
    for item in (path.parent / "definito.wav", path, project / "signal.wav", project / "arrangements/v1.json"):
        original = item.read_bytes()
        item.write_bytes(original.replace(b'"Definito"', b'"Extra"') if item == path else original + b" ")
        with pytest.raises(RocciaError, match="changed"):
            _save(project, r)
        item.write_bytes(original)
    assert not (project / "arrangements/v2.json").exists()


def test_never_select_blocked_profile(project, monkeypatch):
    from roccia_music.measure import master_audit

    original = master_audit.audit_masters

    def blocked(*args, **kwargs):
        result = original(*args, **kwargs)
        result["candidates"]["potente"]["blocked"] = ["mono_cancellation"]
        return result

    monkeypatch.setattr(master_audit, "audit_masters", blocked)
    r = _preview(project)
    with pytest.raises(RocciaError, match="blocked"):
        _save(project, r, "potente")
    assert _save(project, r, "naturale")["version"] == "v2"


def test_invalid_requests_never_write(project):
    for request in [dict(from_bar=-1, to_bar=1), dict(from_bar=0), dict(to_bar=6), dict(from_bar=0, to_bar=.3),
                    dict(preview_id="../../outside", choice="naturale", save=True), dict(save=True),
                    dict(choice="potente"), dict(preview_id="f" * 24), dict(save=True, from_bar=1, to_bar=2)]:
        with pytest.raises(RocciaError):
            trials.masters(project, "v1", **request)
    with pytest.raises(RocciaError, match="30 second"):
        trials._window({"bpm": 120, "end": {"bar": 24}}, 0, 16)
    assert not (project / "auditions").exists()


def test_bounded_auto_and_refuse_silence(project):
    mix = np.zeros((2, 20 * SR))
    mix[:, -16 * SR:] = 1
    assert trials._active_window(mix, 20 * SR) == (4 * SR, 20 * SR)
    sf.write(project / "signal.wav", np.zeros(SR), SR)
    with pytest.raises(RocciaError, match="silent"):
        trials.masters(project, "v1")
    assert not (project / "auditions").exists()


def test_cleanup_after_writer_failure_and_no_linked_outputs(project, monkeypatch, tmp_path_factory):
    def fail(*args, **kwargs):
        raise OSError("no space")

    monkeypatch.setattr(trials, "save_audio", fail)
    with pytest.raises(OSError, match="no space"):
        _preview(project)
    assert not list((project / "auditions/masters").iterdir())
    external = tmp_path_factory.mktemp("outside")
    directory = project / "auditions/masters"
    directory.rmdir()
    directory.symlink_to(external, target_is_directory=True)
    with pytest.raises(RocciaError, match="local audition"):
        _preview(project)
    assert not list(external.iterdir())


def test_mcp_registration_and_error_shape(project):
    server = build_server()
    args = {"project_dir": str(project), "version": "v1", "from_bar": 2}
    result = asyncio.run(server.call_tool("studio_masters", args)).structured_content
    assert result["ok"] is False and "from" in result["error"] and "trace" not in result


def test_reader_rejects_stale_linked_missing_changed_and_malformed_files(project, tmp_path_factory):
    r = _preview(project)
    manifest = Path(r["manifest"])
    wave = manifest.parent / "naturale.wav"
    score = project / "arrangements/v1.json"
    external = tmp_path_factory.mktemp("external")

    def read_audio():
        return read_trial(project, "v1", r["preview_id"], "naturale")

    assert read_audio() == wave
    for args in (("live",), ("v1", "../" + r["preview_id"], "naturale"), ("v1", r["preview_id"], "../naturale")):
        with pytest.raises(ValueError):
            read_trial(project, *args)
    assert read_trial(project, "v2") is None
    for file in (manifest, wave, score):
        data = file.read_bytes()
        outside = external / file.name
        file.rename(outside)
        assert not read_audio() and not read_trial(project, "v1")
        file.symlink_to(outside)
        assert not read_audio() and not read_trial(project, "v1")
        file.unlink()
        file.write_bytes(data + (b"!" if file == manifest else b" "))
        assert not read_audio()
        if file != wave:
            assert not read_trial(project, "v1")
        file.write_bytes(data)
        assert read_audio() == wave
    original = manifest.read_bytes()
    altered = json.loads(original)
    altered["candidates"][0]["master"]["ceiling_db"] = -6
    manifest.write_text(json.dumps(altered))
    assert not read_audio() and not read_trial(project, "v1")
    manifest.write_bytes(original)
    outside = external / "trial"
    manifest.parent.rename(outside)
    manifest.parent.symlink_to(outside, target_is_directory=True)
    assert not read_audio() and not read_trial(project, "v1")
    with pytest.raises(RocciaError, match="changed"):
        _save(project, r)
