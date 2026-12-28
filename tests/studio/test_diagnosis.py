"""Source and report checks use only temporary synthetic signals and local test metadata."""
import asyncio
import json
import os

import numpy as np
import pytest
import soundfile as sf

from roccia_music.engine import voice_plugins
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
    monkeypatch.setattr(voice_plugins, "locate", lambda name: None)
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
    monkeypatch.setattr(voice_plugins, "locate", lambda name: name == expected)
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
    monkeypatch.setattr(voice_plugins, "locate", lambda name: pytest.fail("No new processor on a protected track"))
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


@pytest.fixture()
def competition(project):
    arr = score(project)
    arr.update(bars=4, end={"bar": 4}, sections={"intro": [0, 1], "verse": [1, 2], "chorus": [2, 3], "end": [3, 4]})
    arr["sounds"] = {"bd": {"file": "kick.wav", "role": "kick"}, "sub": {"file": "bass.wav", "root_midi": 48}}
    arr["tracks"] = [
        dict(id="bd", bus="drums", sound="bd", parts=[{"hits": [[0, 0, 1], [1, 4, 1], [2, 0, 1]]}]),
        dict(id="sub", bus="bass", sound="sub", parts=[{"hits": [[0, 8, 1, 36], [1, 4, 1, 36], [2, 0, 1, 48]]}]),
        dict(id="voce", bus="voce", stem="voice.wav", parts=[{"from": 1, "to": 4, "offset_s": 1}]),
        dict(id="pad", bus="music", stem="pad.wav", parts=[{"from": 1, "to": 4}]),
    ]
    sf.write(project / "kick.wav", tone(60, 1)[:SR//4] * .2, SR)
    sf.write(project / "bass.wav", tone(120, 1)[:SR//4] * .3, SR)
    sf.write(project / "voice.wav", np.r_[tone(1500, 1), tone(1800, 6)] * .2, SR)
    sf.write(project / "pad.wav", np.r_[tone(1680), tone(1800), tone(1680)] * .2, SR)
    folder.write_new_version(project, arr)
    return project, arr


def test_section_pairs_require_simultaneous_matching_frequencies(competition):
    project, _ = competition
    result = diagnosis.diagnose(project, "v2")["context"]
    assert len(result["findings"]) == 2
    lows, voice = sorted(result["findings"], key=lambda item: item["goal"])
    assert lows["section"] == "verse" and lows["seconds"][0] == 2.5
    assert lows["band_hz"] == [35, 75] and lows["audition"]["target"] == "sub"
    assert lows["overlap_ms"] >= 190 and lows["competing_dbfs"] > lows["focus_dbfs"]
    assert voice["section"] == "chorus" and voice["bars"] == [2, 3]
    assert voice["band_hz"] == [1500, 2200] and voice["audition"]["target"] == "pad"
    assert voice["audition"]["processor"] == "eq" and "pitfall" in voice["audition"]
    assert voice["spectral_overlap"] > .99 and voice["focus_dbfs"] == pytest.approx(-17, abs=.2)
    assert all(pair["windows"] <= 8 for pair in result["pairs"])
    assert not result["limited"] and not result["partial_tracks"]
    json.dumps(result, allow_nan=False)


def test_scoped_pair_honours_protection_and_sidechain(competition, monkeypatch):
    project, arr = competition
    arr["meta"]["roccia_locks"] = {"voce": ["source"]}
    arr["sidechain"] = [{"from": ["bd"], "to": ["bass"], "db": -3}]
    folder.write_new_version(project, arr)
    monkeypatch.setattr(diagnosis, "_audition", lambda *args: pytest.fail("Protected pair"))
    lows, voice = sorted(diagnosis.diagnose(project, "v3")["context"]["findings"], key=lambda item: item["goal"])
    assert lows["holds"] == {"sub": "review_existing_sidechain"}
    assert voice["holds"] == {"voce": "locked"}
    assert not diagnosis.diagnose(project, "v3", ["voce"])["context"]["pairs"]


def test_context_level_pan_and_time_exclusions(competition):
    project, arr = competition
    bd, sub, voice, pad = arr["tracks"]
    sub["gain_db"] = -30
    voice["pan"], pad["pan"] = -1, 1
    folder.write_new_version(project, arr)
    assert not diagnosis.diagnose(project, "v3")["context"]["findings"]
    pad.update(pan=-1, mute=True)
    sub["mute"] = True
    folder.write_new_version(project, arr)
    assert not diagnosis.diagnose(project, "v4")["context"]["pairs"]


def test_repeated_context_capped_and_one_audition_per_target(competition):
    project, arr = competition
    arr["sections"] = {f"part-{i}": [i / 4, (i + 1) / 4] for i in range(16)}
    sf.write(project / "pad.wav", tone(1800, 6) * .2, SR)
    voice, pad = arr["tracks"][2:]
    arr["tracks"] = [voice, pad, *[dict(pad, id=f"pad-{i}", gain_db=-30) for i in range(5)]]
    folder.write_new_version(project, arr)
    result = diagnosis.diagnose(project, "v3")["context"]
    assert result["limited"] and len(result["sections"]) == 6 and len(result["pairs"]) == 4
    assert result["sections"][0]["name"] == "part-0" and result["sections"][-1]["name"] == "part-15"
    # Parallel copies block all auditions, even when only some pairs fit.
    assert result["findings"] and all("audition" not in item for item in result["findings"])
    folder.write_new_version(project, dict(arr, tracks=[voice, pad]))
    findings = diagnosis.diagnose(project, "v4")["context"]["findings"]
    assert len(findings) > 1 and sum("audition" in item for item in findings) == 1


def test_long_section_centred_excerpt_and_pathological_placements(competition):
    project, arr = competition
    arr["sections"] = {"all": [0, 4]}
    arr["tracks"] = arr["tracks"][2:]
    arr["tracks"][1]["parts"][0].update({"from": 1, "to": 4})
    # Co-written from 2 to 8 s, but the shared tone is confined to the middle.
    sf.write(project / "pad.wav", np.r_[tone(1680), tone(1800, 1), tone(1680, 3)] * .2, SR)
    folder.write_new_version(project, arr)
    result = diagnosis.diagnose(project, "v3")["context"]
    assert result["pairs"][0]["windows"] == 3
    assert result["findings"][0]["seconds"] == [4., 5.]
    arr["tracks"][1]["parts"][0].update(length_bars=1e-8)
    folder.write_new_version(project, arr)
    result = diagnosis.diagnose(project, "v4")["context"]
    assert result["partial_tracks"] and result["pairs"][0]["partial"] and not result["findings"]


def test_time_gating_within_frame(competition):
    project, arr = competition
    a = np.arange(SR) % (SR // 10) < SR // 20
    sf.write(project / "kick.wav", tone(60, 1) * a * .2, SR)
    sf.write(project / "bass.wav", tone(60, 1) * ~a * .2, SR)
    arr["tracks"] = arr["tracks"][:2]
    for track in arr["tracks"]:
        track["parts"] = [{"hits": [[0, 0, 1]]}]
    folder.write_new_version(project, arr)
    result = diagnosis.diagnose(project, "v3")["context"]
    assert result["pairs"][0]["windows"] == 1
    assert not result["findings"]


def test_bus_compression_suspends_more_vocal_processing(project, monkeypatch):
    arr = score(project)
    arr.update(buses={"voce": {"compressor": {"ratio": 2}}})
    folder.write_new_version(project, arr)
    monkeypatch.setattr(diagnosis, "_audition", lambda *args: pytest.fail("Check bus first"))
    row, = diagnosis.diagnose(project, "v2", ["lead"])["sources"]
    assert row["hold"] == "review_existing_processing"


def test_unplayed_tail_and_muted_notes_do_not_trigger_source_warnings(project):
    arr = score(project)
    phase = arr["tracks"][1]
    phase.update(max_s=.125)
    # Large antiphase tail, never played. The onset itself is clean.
    head = tone() * .2
    tail = tone()
    tail[:SR // 8] = head[:SR // 8]
    right = -tail
    right[:SR // 8] = head[:SR // 8]
    sf.write(project / "phase.wav", np.column_stack([tail, right]), SR, subtype="FLOAT")
    folder.write_new_version(project, arr)
    row, = diagnosis.diagnose(project, "v2", ["phase"])["sources"]
    assert row["duration_s"] == .125
    assert row["correlation"] == pytest.approx(1) and not row["flags"]
    phase["parts"][0]["hits"][0][2] = 0
    folder.write_new_version(project, arr)
    row, = diagnosis.diagnose(project, "v3", ["phase"])["sources"]
    assert row["status"] == "unavailable" and not row.get("flags")


def test_diagnose_respects_pitch_choke_and_song_end(project):
    arr = score(project)
    arr["sounds"]["phase"]["root_midi"] = 48
    arr["tracks"][1].update(choke=True, parts=[{"hits": [[0, 0, 1, 60], [0, 1, 1, 48]]}])
    arr["end"] = {"bar": .125, "tail_s": 0}
    folder.write_new_version(project, arr)
    row, = diagnosis.diagnose(project, "v2", ["phase"])["sources"]
    assert row["duration_s"] == .25  # a 125 ms hit one octave up reads 250 ms
    assert row["location"]["seconds"] == [0, .125]
