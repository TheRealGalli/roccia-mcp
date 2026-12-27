"""Source and report checks use only temporary synthetic signals and local test metadata."""
import asyncio
import json
import os

import numpy as np
import pytest
import soundfile as sf

from roccia_music.server import build_server
from roccia_music.studio import diagnosis, folder
from roccia_music.studio.multiverse import _hash

SR = 48000


def tone(hz=220, seconds=2):
    return np.sin(2 * np.pi * hz * np.arange(seconds * SR) / SR)


@pytest.fixture()
def project(tmp_path, monkeypatch):
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Test", 120)
    arr["sounds"] = {"phase": {"file": "phase.wav"}}
    arr["tracks"] = [
        dict(id="lead", bus="voce", stem="take.wav", parts=[{"from": 0, "to": 1, "offset_s": 1}]),
        dict(id="phase", bus="music", sound="phase", parts=[{"hits": [[0, 0, 1]]}]),
        dict(id="missing", bus="music", stem="missing.wav", parts=[{"from": 0, "to": 1}]),
        dict(id="off", bus="voce", stem="take.wav", mute=True, parts=[{"from": 0, "to": 1}]),
        dict(id="empty", bus="voce", stem="take.wav", parts=[]),
    ]
    sf.write(tmp_path / "phase.wav", np.column_stack([tone(), -tone()]), SR, subtype="FLOAT")
    sf.write(tmp_path / "take.wav", np.r_[np.ones(SR), tone() * np.repeat([.03, .4], SR)], SR)
    folder.write_new_version(tmp_path, arr)
    monkeypatch.setattr(diagnosis.voice_plugins, "locate", lambda name: None)
    return tmp_path


def score(project):
    return json.loads((project / "arrangements/v1.json").read_text())


def test_read_only_no_render(project):
    def files():
        return {p: p.read_bytes() for p in project.rglob("*") if p.is_file()}

    before = files()
    data = diagnosis.diagnose(project, "v1")
    assert files() == before
    assert data["render"] == {"status": "missing"}
    lead, phase, missing, muted, empty = data["sources"]
    assert lead["start_s"] == 1 and lead["full_scale_frames"] == 0
    assert lead["active_spread_db"] == pytest.approx(22.5, abs=.1)
    assert lead["audition"]["processor"] == "compressor"
    assert phase["correlation"] == -1 and phase["mono_vs_stereo_db"] <= -100
    assert set(phase["flags"]) == {"possible_clipping", "low_correlation", "mono_loss"}
    assert phase["hold"] == "check_source_first" and "audition" not in phase
    assert [r["status"] for r in (missing, muted, empty)] == ["unavailable", "muted", "empty"]
    json.dumps(data, allow_nan=False)


@pytest.mark.parametrize(("signal", "expected"), [("dynamics", "ZL Compressor"), ("resonance", "ZL Equalizer 2")])
def test_one_native_audition_when_measured(project, monkeypatch, signal, expected):
    if signal == "resonance":
        sf.write(project / "take.wav", .3 * tone(600, 3), SR)
    monkeypatch.setattr(diagnosis.voice_plugins, "locate", lambda name: name == expected)
    row, = diagnosis.diagnose(project, "v1", ["lead"])["sources"]
    assert row["audition"]["processor"] == expected
    assert row["audition"]["native"] is True


@pytest.mark.parametrize(("meta", "track", "hold"), [
    ({"roccia_locks": {"lead": ["inserts"]}}, {}, "locked"),
    ({"roccia_rack": {"lead": {"locked": ["compressor"]}}}, {}, "locked"),
    ({"roccia_monitor": {"auto": True}}, {}, "auto"),
    ({"auto_master": True}, {}, "auto"),
    ({"roccia_forme": {"lead": {"ref": "take.wav"}}}, {}, "printed_or_edited"),
    ({}, {"role": "vocal_double"}, "printed_or_edited"),
    ({}, {"inserts": [{"effect": "compressor", "params": {}}]}, "review_existing_processing"),
])
def test_never_stack(project, monkeypatch, meta, track, hold):
    raw = score(project)
    raw["meta"].update(meta)
    raw["tracks"][0].update(track)
    folder.write_new_version(project, raw)
    monkeypatch.setattr(diagnosis.voice_plugins, "locate", lambda name: pytest.fail("No new processor on a protected track"))
    row, = diagnosis.diagnose(project, "v2", ["lead"])["sources"]
    assert row["hold"] == hold and "audition" not in row


def test_silence_short_invalid_and_outside(project):
    for x, status in [(np.zeros(2 * SR), "quiet_excerpt"), (.1 * tone(), "measured"), (np.full(2 * SR, np.nan), "unavailable")]:
        sf.write(project / "phase.wav", x[:4000], SR, subtype="FLOAT")
        row, = diagnosis.diagnose(project, "v1", ["phase"])["sources"]
        assert row["status"] == status and row.get("lufs") is None
        assert "audition" not in row
    external = project / "other"
    external.mkdir()
    (external / "project.json").write_text("{}")
    raw = score(project)
    raw["tracks"][0]["stem"] = "../take.wav"
    folder.write_new_version(external, raw)
    row, = diagnosis.diagnose(external, "v1", ["lead"])["sources"]
    assert row["status"] == "unavailable"


def test_report_matches_score_only(project):
    report = project / "renders/v1/report.json"
    report.parent.mkdir(parents=True)
    data = dict(schema="roccia.render/1", variant="normal", master=dict(lufs=-12, true_peak_db=-.2),
                measurements=dict(phone=dict(mono_vs_stereo_db=-6), correlation=.1, side_below_150_db=-15))

    def check():
        report.write_text(json.dumps(data))
        return diagnosis.diagnose(project, "v1", ["lead"])["render"]

    assert check() == {"status": "unverified"}
    data.update(arrangement_fingerprint="different")
    assert check() == {"status": "stale_score"}
    data.update(arrangement_fingerprint=_hash(score(project)))
    mix = check()
    assert mix["status"] == "matched_score" and mix["target_lufs"] == -9 and mix["ceiling_db"] == -1
    assert set(mix["flags"]) == {"off_target_lufs", "above_ceiling", "low_correlation", "mono_loss", "wide_lows"}
    data.update(master=dict(lufs=-9, true_peak_db=-1), measurements=None)
    assert check()["flags"] == []
    data["master"]["lufs"] = float("nan")
    assert check() == {"status": "invalid"}
    data["master"]["lufs"] = -9
    data["variant"] = "slowed"
    assert check() == {"status": "invalid"}
    data["variant"] = "normal"
    os.utime(project / "take.wav", (2_500_000_000, 2_500_000_000))
    assert check() == {"status": "newer_audio"}


def test_mcp_scope_validation(project):
    server = build_server()

    def call(version, tracks):
        args = {"project_dir": str(project), "version": version, "tracks": tracks}
        return asyncio.run(server.call_tool("studio_diagnose", args)).structured_content

    assert call("v1", ["lead"])["ok"]
    for version, tracks in [("live", None), ("v1", []), ("v1", ["missing_id"]), ("v1", ["lead", "lead"])]:
        assert not call(version, tracks)["ok"]


def test_identical_source_parts_reviewed_even_if_scoped(project):
    raw = score(project)
    raw["tracks"].append(dict(raw["tracks"][0], id="parallel", gain_db=-12))
    folder.write_new_version(project, raw)
    row, = diagnosis.diagnose(project, "v2", ["lead"])["sources"]
    assert row["same_source_and_parts"] == ["parallel"]
    assert row["hold"] == "check_parallel_layers" and "audition" not in row


def test_broken_report_or_symlink_never_replaces_source_results(project):
    path = project / "renders/v1/report.json"
    path.parent.mkdir(parents=True)
    path.write_text("{")
    assert diagnosis.diagnose(project, "v1", ["lead"])["render"] == {"status": "invalid"}
    path.unlink()
    path.symlink_to(project / "project.json")
    data = diagnosis.diagnose(project, "v1", ["lead"])
    assert data["render"] == {"status": "unverified"}
    assert data["sources"][0]["status"] == "measured"
