"""Measure trials with synthetic test noise only. No user project, sound library or external host."""
import json
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.measure.loudness import integrated_lufs, true_peak_db
from roccia_music.studio import folder, producer_tools
from roccia_music.studio import processor_trials as trials

node = shutil.which("node")
pytestmark = pytest.mark.skipif(not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
                                reason="The Studio chain planner requires Node.js 22+")
LOW = {"label": "Lowpass", "steps": [{"effect": "lowpass", "params": {"hz": 3000}}]}
DYN = {"label": "Dynamics", "steps": [{"effect": "compressor", "params": {"threshold_db": -25, "ratio": 3}}]}


@pytest.fixture()
def song(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_NO_LOCK", "1")
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Signals", 120)
    arr["sounds"] = {"click": {"file": "click.wav"}}
    arr["tracks"] = [
        {"id": "lead", "stem": "test.wav", "bus": "voce", "parts": [{"from": 0, "to": 1, "offset_s": 1}]},
        {"id": "click", "sound": "click", "bus": "drums", "parts": [{"hits": [[0, 0, 1]]}]},
    ]
    noise = np.random.default_rng(42).standard_normal(SR)
    sf.write(tmp_path / "test.wav", np.r_[np.ones(SR), noise * .12, noise * .025, np.zeros(SR)], SR)
    sf.write(tmp_path / "click.wav", noise[:2205] * .06, 44100)
    folder.write_new_version(tmp_path, arr)
    return tmp_path


def snapshot(song):
    return {p: p.read_bytes() for p in song.rglob("*") if p.is_file()}


def raw(song):
    return json.loads((song / "arrangements/v1.json").read_text())


def test_read_only_and_applicable_chain(song):
    before = snapshot(song)
    api = SimpleNamespace(tool=lambda: lambda f: setattr(api, f.__name__, f))
    trials.register(api)
    producer_tools.register(api)
    report = api.studio_audition(str(song), "v1", "lead", [LOW, DYN])
    assert report["ok"] and not report["published"], report
    assert report["source_seconds"] == [1, 3] and report["matching"] == "lufs"
    assert report["comparable"] == 2, report
    low, dyn = report["candidates"]
    assert low["delta"]["band_share_db"]["6000-20000"] < -3
    assert dyn["delta"]["active_spread_db"] < 0
    assert low["studio_chain"]["edits"] == [{"action": "append", "step": LOW["steps"][0]}]
    plan = api.studio_chain(**low["studio_chain"])
    assert plan["ok"] and not plan["saved"]
    assert before == snapshot(song)
    json.dumps(report, allow_nan=False)


def test_published_audio_matches_levels_and_never_overwrites(song):
    report = trials.audition(song, "v1", "lead", [LOW, DYN], [1.1, 2.8], True)
    assert report["published"] and report["comparable"] == 2
    directory = Path(report["directory"])
    assert directory.parent == song / "auditions"
    assert json.loads((directory / "audition.json").read_text()) == report
    for item in [report["reference"], *report["candidates"]]:
        x, sample_rate = sf.read(item["wav"], always_2d=True)
        assert sample_rate == SR and x.shape == (round(SR * 1.7), 2)
        assert true_peak_db(x.T) <= -1
        assert integrated_lufs(x.T) == pytest.approx(report["target"], abs=.1)
    first = snapshot(directory)
    short = trials.audition(song, "v1", "click", [{**LOW, "label": "../../bad-label"}], publish=True)
    assert short["matching"] == "rms_db" and short["directory"] != str(directory)
    x, y = [sf.read(item["wav"])[0] for item in [short["reference"], *short["candidates"]]]
    assert x.shape == y.shape == (2400, 2)
    assert np.mean(x*x) == pytest.approx(np.mean(y*y), rel=.001)
    assert first == snapshot(directory) and folder.version_names(song) == ["v1"]
    assert not (song / "renders").exists()


@pytest.mark.parametrize("seconds", [[2, 1], [1, 1.001], [-1, 2], [0, 1], [1, 3.1], [2, 5], [1, 14], [1, float("nan")]])
def test_file_seconds_and_placement_boundaries(song, seconds):
    with pytest.raises(RocciaError):
        trials.audition(song, "v1", "lead", [LOW], seconds, True)
    assert not (song / "auditions").exists()


@pytest.mark.parametrize("meta", [
    {"roccia_monitor": {"auto": True}}, {"roccia_monitor": {"incorporato": True}}, {"auto_master": {"preset": "test"}},
    {"roccia_locks": {"lead": ["inserts"]}}, {"roccia_forme": {"lead": {"ref": "test.wav"}}},
    {"voice_edits": {"test.wav": {"steps": []}}},
])
def test_auto_baked_and_locked_are_held_before_dsp(song, meta, monkeypatch):
    arr = raw(song)
    arr["meta"].update(meta)
    folder.write_new_version(song, arr)
    monkeypatch.setattr(trials, "_trial", lambda *args: pytest.fail("Protected signal reached the processor"))
    with pytest.raises(RocciaError):
        trials.audition(song, "v2", "lead", [DYN], publish=True)
    assert not (song / "auditions").exists()


def test_rejected_trials_never_published(song):
    gain = {"label": "Hot", "steps": [{"effect": "gain", "params": {"db": 20}}]}
    noop = {"label": "Trim", "steps": [{"effect": "gain", "params": {"db": -3}}]}
    unsupported = {"label": "Unavailable", "steps": [{"effect": "plugin", "params": {"name": "unknown"}}]}
    report = trials.audition(song, "v1", "lead", [gain, noop, unsupported], publish=True)
    assert not report["published"] and not report["comparable"]
    hot, equal, missing = report["candidates"]
    assert hot["measured"]["true_peak_db"] > 0
    assert "Equivalent" in equal["reason"] and "unavailable" in missing["reason"]
    assert all("studio_chain" not in item and "wav" not in item for item in report["candidates"])
    assert not (song / "auditions").exists()


def test_only_valid_compatible_candidates_reach_dsp(song):
    arr = raw(song)
    arr["meta"]["roccia_locks"] = {"lead": ["eq"]}
    folder.write_new_version(song, arr)
    bad = {"label": "Bad", "steps": [{"effect": "compressor", "params": {"ratio": 300}}]}
    report = trials.audition(song, "v2", "lead", [LOW, bad, DYN], publish=True)
    assert report["comparable"] == 1, report
    blocked, invalid, valid = report["candidates"]
    assert "locked" in blocked["reason"] and "ratio" in invalid["reason"]
    assert valid["status"] == "comparable" and Path(valid["wav"]).is_file()
    assert len(list(Path(report["directory"]).glob("*.wav"))) == 2


def test_reject_outside_source_and_linked_destination(song, tmp_path_factory):
    other = tmp_path_factory.mktemp("unrelated")
    (song / "auditions").symlink_to(other, target_is_directory=True)
    with pytest.raises(RocciaError, match="auditions"):
        trials.audition(song, "v1", "lead", [LOW], publish=True)
    assert not list(other.iterdir())
    (song / "test.wav").rename(other / "take.wav")
    (song / "test.wav").symlink_to(other / "take.wav")
    with pytest.raises(RocciaError, match="source"):
        trials.audition(song, "v1", "lead", [LOW])


def test_advisor_to_native_signalsmith_when_installed(song):
    from roccia_music.studio.processor_advisor import available, recommend

    if not available("Signalsmith Stretch"):
        pytest.skip("Optional Signalsmith backend not installed")
    suggestions = recommend("transpose", role="track", evidence={"semitones": 2}, limit=1)
    report = trials.audition(song, "v1", "lead", suggestions["candidates"])
    trial, = report["candidates"]
    assert trial["label"] == "Signalsmith Stretch" and trial["status"] == "comparable", trial
    assert trial["studio_chain"]["edits"][0]["step"]["effect"] == "plugin"


def test_reject_ambiguous_stacked_or_protected_rack(song):
    arr = raw(song)
    row = arr["tracks"][0]
    row["inserts"] = DYN["steps"]
    arr["meta"]["roccia_sculpt"] = {"lead": row["inserts"]}
    arr["meta"]["roccia_rack"] = {"lead": {"locked": ["compressor"], "order": "post_eq"}}
    folder.write_new_version(song, arr)
    already = trials.audition(song, "v2", "lead", [DYN], publish=True)
    assert not already["published"] and "already active" in already["candidates"][0]["reason"]
    row["inserts"] = row["inserts"] * 2
    folder.write_new_version(song, arr)
    ambiguous = trials.audition(song, "v3", "lead", [LOW], publish=True)
    assert not ambiguous["published"] and "ambiguous" in ambiguous["candidates"][0]["reason"]


def test_reject_unbounded_or_ambiguous_stepping(song):
    for step in ({"effect": "gain", "bars": [1, 2]}, {"effect": "edit_audio", "params": {"edits": []}},
                 {"effect": "gain", "mix": 0}, {"effect": "eq", "bypass": True}):
        report = trials.audition(song, "v1", "lead", [{"label": "Skip", "steps": [step]}])
        assert report["comparable"] == 0
    with pytest.raises(RocciaError):
        trials.audition(song, "v1", "lead", [LOW, LOW])
    with pytest.raises(RocciaError):
        trials.audition(song, "v1", "lead", [LOW] * 4)


def test_source_changed_during_trial_leaves_no_audition(song, monkeypatch):
    process = trials._trial

    def stale(*args):
        result = process(*args)
        arr = raw(song)
        arr["title"] = "Updated elsewhere"
        (song / "arrangements/v1.json").write_text(json.dumps(arr))
        return result

    monkeypatch.setattr(trials, "_trial", stale)
    with pytest.raises(RocciaError, match="changed"):
        trials.audition(song, "v1", "lead", [DYN], publish=True)
    assert not (song / "auditions").exists()


def test_local_plan_is_distinct_from_file_seconds(song):
    report = trials.audition(song, "v1", "lead", [LOW], [1.1, 1.5], apply_bars=[.05, .25])
    plan = report["candidates"][0]["studio_chain"]
    assert report["source_seconds"] == [1.1, 1.5]
    assert plan["edits"][0]["step"]["bars"] == [.05, .25]
    assert "bars" not in LOW["steps"][0]
    with pytest.raises(RocciaError):
        trials.audition(song, "v1", "lead", [LOW], apply_bars=[7, 9])
