"""Measure trials with synthetic test noise only. No user project, sound library or external host."""
import hashlib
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


@pytest.fixture()
def pair(song):
    """The bass only competes after its source is pitched down an octave and placed with the kick."""
    from roccia_music.studio.diagnosis import diagnose

    arr = raw(song)
    arr.update(bars=3, end={"bar": 3}, sections={"before": [0, 1], "collision": [1, 2], "after": [2, 3]})
    arr["sounds"] = {"bd": {"file": "kick.wav", "role": "kick"}, "sub": {"file": "bass.wav", "root_midi": 48}}
    arr["tracks"] = [
        dict(id="bd", bus="drums", sound="bd", parts=[{"hits": [[0, 0, 1], [1, 4, 1], [2, 0, 1]]}]),
        dict(id="sub", bus="bass", sound="sub", parts=[{"hits": [[0, 8, 1, 36], [1, 4, 1, 36], [2, 0, 1, 48]]}]),
    ]
    t = np.arange(SR // 2) / SR
    sf.write(song / "kick.wav", np.sin(2*np.pi*60*t) * .18, SR)
    sf.write(song / "bass.wav", np.sin(2*np.pi*120*t) * .2 + np.sin(2*np.pi*260*t) * .04, SR)
    folder.write_new_version(song, arr)
    finding, = diagnose(song, "v2")["context"]["findings"]
    return song, arr, finding


def test_masking_handoff_measures_both_parts_and_limits_the_preview(pair):
    from roccia_music.studio.processor_advisor import advise

    project, _, finding = pair
    proposal = advise(evidence=finding, limit=1)
    assert proposal["track"] == "sub" and proposal["apply_bars"] == finding["bars"]
    assert proposal["masking"] == finding
    hot = {"label": "Boost", "steps": [{"effect": "eq", "params": {"hz": 60, "db": 3, "q": .8}}]}
    report = trials.audition(project, "v2", proposal["track"], [*proposal["candidates"], hot],
                             publish=True, masking=proposal["masking"])
    assert report["source_seconds"] is None and report["published"], report
    pointer = json.loads((project / "auditions/latest-v2.json").read_text())
    assert pointer["scope"] == "pair" and pointer["track"] == "sub"
    assert [clip["id"] for clip in pointer["clips"]] == ["A", "B1"]
    assert report["masking"]["section"] == "collision"
    assert report["apply_bars"] == finding["bars"] and report["comparable"] == 1
    a = report["reference"]
    cut, boost = report["candidates"]
    assert cut["margin_delta_db"] > .5 and boost["margin_delta_db"] < -1
    assert a["band"]["focus_dbfs"] == cut["band"]["focus_dbfs"] == boost["band"]["focus_dbfs"]
    assert abs(a["band"]["competing_dbfs"] - finding["competing_dbfs"]) <= .2
    assert cut["preview"]["checked"] and not cut["preview"]["saved"]
    assert cut["studio_chain"]["track"] == "sub" and not cut["studio_chain"]["save"]
    assert cut["studio_chain"]["edits"][0]["step"]["bars"] == finding["bars"]
    assert "wav" not in boost and "studio_chain" not in boost
    assert sf.info(a["wav"]).duration == pytest.approx(finding["seconds"][1] - finding["seconds"][0], abs=.001)
    assert folder.version_names(project) == ["v1", "v2"]


def test_masking_holds_and_scope_cannot_be_bypassed(pair, monkeypatch):
    project, arr, finding = pair
    monkeypatch.setattr(trials, "_trial", lambda *args: pytest.fail("No processing for an unconfirmed pair"))
    for entry, tid, options in [
        (finding, "bd", {}), (finding, "sub", {"source_seconds": [0, .1]}), (finding, "sub", {"apply_bars": [0, 1]}),
        ({**finding, "hold": "prior review"}, "sub", {}), ({**finding, "competing_dbfs": -50}, "sub", {}),
        ({**finding, "band_hz": [75, 125]}, "sub", {}), ({**finding, "section": "before"}, "sub", {}),
    ]:
        with pytest.raises(RocciaError):
            trials.audition(project, "v2", tid, [LOW], masking=entry, publish=True, **options)
    arr["meta"]["roccia_locks"] = {"bd": ["gain"]}
    folder.write_new_version(project, arr)
    with pytest.raises(RocciaError, match="hold"):
        trials.audition(project, "v3", "sub", [LOW], masking=finding)
    arr["meta"].pop("roccia_locks")
    arr["sidechain"] = [{"from": ["bd"], "to": ["bass"], "db": -3}]
    folder.write_new_version(project, arr)
    with pytest.raises(RocciaError, match="hold"):
        trials.audition(project, "v4", "sub", [LOW], masking=finding)
    assert not (project / "auditions").exists()


def test_checked_preview_must_match_tested_stages(song, monkeypatch):
    monkeypatch.setattr(producer_tools, "_edit", lambda *args: dict(saved=False, changes=[{"id": "lead", "after": {"inserts": []}}]))
    report = trials.audition(song, "v1", "lead", [LOW], publish=True)
    assert report["comparable"] == 0 and not report["published"]
    assert "Preview differs" in report["candidates"][0]["reason"]


def test_suspect_source_and_candidate_mono_loss_are_held(song, monkeypatch):
    x = np.random.default_rng(42).standard_normal(SR) * .1
    sf.write(song / "click.wav", np.column_stack([x, -x]), SR)
    with pytest.raises(RocciaError, match="mono"):
        trials.audition(song, "v1", "click", [LOW])

    def phase_flip(*args):
        changed = args[4].copy()
        changed[1] *= -1
        return changed, {}, {}

    monkeypatch.setattr(trials, "_trial", phase_flip)
    report = trials.audition(song, "v1", "lead", [LOW], publish=True)
    item, = report["candidates"]
    assert item["delta"]["mono_vs_stereo_db"] < -80 and "mono" in item["reason"]
    assert not report["published"] and "studio_chain" not in item


def test_latest_pointer_hashes_exact_files_and_only_lists_accepted_clips(song):
    score = song / "arrangements/v1.json"
    score.write_bytes(score.read_bytes() + b"  ")
    noop = {"label": "Trim", "steps": [{"effect": "gain", "params": {"db": -3}}]}
    report = trials.audition(song, "v1", "lead", [noop, LOW], publish=True)
    pointer = song / "auditions/latest-v1.json"
    directory = Path(report["directory"])
    assert json.loads(pointer.read_text()) == dict(
        schema="roccia.audition/1", base="v1", source_bytes_sha256=hashlib.sha256(score.read_bytes()).hexdigest(),
        track="lead", folder=directory.name, scope="source",
        clips=[dict(id=k, label=label, sha256=hashlib.sha256((directory / f"{k}.wav").read_bytes()).hexdigest())
               for k, label in [("A", "Originale"), ("B2", LOW["label"])]])
    before = pointer.read_bytes()
    trials.audition(song, "v1", "lead", [noop], publish=True)
    trials.audition(song, "v1", "lead", [DYN])
    assert pointer.read_bytes() == before
    latest = trials.audition(song, "v1", "click", [{**LOW, "label": "/private/recording.wav"}], publish=True)
    assert "/private" not in pointer.read_text()
    assert json.loads(pointer.read_text())["folder"] == Path(latest["directory"]).name
    assert directory.exists() and directory != Path(latest["directory"])


@pytest.mark.parametrize("linked", [True, False])
def test_foreign_latest_pointer_is_never_replaced(song, linked):
    directory = song / "auditions"
    directory.mkdir()
    target = directory / "latest-v1.json"
    if linked:
        target.symlink_to(song / "project.json")
    else:
        target.write_text('{"schema":"other","base":"v1"}')
    before = snapshot(song)
    with pytest.raises(RocciaError, match="pointer"):
        trials.audition(song, "v1", "lead", [LOW], publish=True)
    assert target.is_symlink() == linked and snapshot(song) == before
    assert list(directory.iterdir()) == [target]


def test_score_whitespace_change_during_export_keeps_previous_index(song, monkeypatch):
    trials.audition(song, "v1", "lead", [LOW], publish=True)
    directory = song / "auditions"
    before = snapshot(directory)
    source = song / "arrangements/v1.json"
    write = trials.publish_json

    def change_file(path, data):
        write(path, data)
        if path.name == "audition.json":
            source.write_bytes(source.read_bytes() + b"  ")

    monkeypatch.setattr(trials, "publish_json", change_file)
    with pytest.raises(RocciaError, match="changed"):
        trials.audition(song, "v1", "lead", [DYN], publish=True)
    assert snapshot(directory) == before
