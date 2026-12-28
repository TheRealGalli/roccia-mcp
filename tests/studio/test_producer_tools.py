"""Run real producer MCP wrappers, Studio's JS planner and the render path on synthetic noise."""
import json
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.engine import arrangement
from roccia_music.engine.mixer import Mixer
from roccia_music.studio import folder, producer_tools

node = shutil.which("node")
pytestmark = pytest.mark.skipif(not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22,
                                reason="Studio planner requires Node.js 22+")


@pytest.fixture()
def tools():
    server = SimpleNamespace(tool=lambda: lambda f: setattr(server, f.__name__, f))
    producer_tools.register(server)
    return server


@pytest.fixture()
def song(tmp_path):
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Original", 120)
    arr["sounds"] = {"kick": {"file": "kick.wav", "role": "kick"}}
    arr["tracks"] = [
        {"id": "kick", "sound": "kick", "bus": "drums", "parts": [{"hits": [[0, 0, 1], [1, 8, .7]]}],
         "eq": [[6200, 2, 1]], "inserts": [{"effect": "gain", "params": {"db": -1}}]},
        {"id": "voice", "stem": "voice.wav", "bus": "voce", "parts": [{"from": 0, "to": 2}],
         "automation": [{"type": "volume", "points": [[0, -6], [4, 2]]}, {"type": "pan", "points": [[0, .1]]}]},
    ]
    arr["meta"].update(roccia_forme={"kick": {"strokes": [{"x": .1}]}},
                       roccia_vertices={"kick": {"filters": [[6200, 2, 1]]}}, production={"print": "old.wav"})
    noise = np.random.default_rng(42).standard_normal(SR) * .1
    sf.write(tmp_path / "kick.wav", noise, SR)
    sf.write(tmp_path / "voice.wav", noise, SR)
    folder.write_new_version(tmp_path, arr)
    return tmp_path


def read(song, name="v1"):
    return json.loads((song / "arrangements" / f"{name}.json").read_text())


def save(tool, *args, **kwargs):
    preview = tool(*args, **kwargs)
    assert preview["ok"] and not preview["saved"], preview
    result = tool(*args, **kwargs, save=True, preview_id=preview["preview_id"])
    assert result["ok"] and result["saved"], result
    assert result["changes"] == preview["changes"]
    return json.loads(Path(result["path"]).read_text())


def reject(tool, *args, **kwargs):
    result = tool(*args, **kwargs)
    assert not result["ok"] and "trace" not in result, result
    return result["error"]


def test_shape_group_and_protected_gesture(song, tools):
    old = read(song)
    shape = tools.studio_shape
    p = shape(song, "v1", ["kick", "voice"], 3, y=.9)
    assert p["ok"], p
    k, v = p["changes"]
    assert (k["family"], v["family"]) == ("kick", "voice")
    assert k["scope"] == "mix" and sum(v["balance"]) == pytest.approx(1)
    assert k["strength"] != v["strength"]
    assert folder.version_names(song) == ["v1"]
    arr = save(shape, song, "v1", ["kick"], 1, y=.8)
    row = arr["tracks"][0]
    assert row["eq"][-1:] == old["tracks"][0]["eq"]
    assert len(row["eq"]) == 2 and row["inserts"][1:] == arr["meta"]["roccia_sculpt"]["kick"]
    assert arr["meta"]["roccia_rack"]["kick"]["order"] == "post_eq"
    assert arr["meta"]["roccia_forme"] == old["meta"]["roccia_forme"]
    assert "studio" not in arr["meta"] and "print" not in arr["meta"]["production"]
    assert read(song) == old and arr["tracks"][1] == old["tracks"][1]
    arr["meta"]["roccia_rack"]["kick"]["locked"] = ["compressor"]
    folder.write_new_version(song, arr)
    new = save(shape, song, "v3", ["kick"], 2, y=-.9)
    steps = new["tracks"][0]["inserts"]
    assert steps[0] == row["inserts"][0] and steps[2] == row["inserts"][2] and steps[1] != row["inserts"][1]
    assert steps[1:] == new["meta"]["roccia_sculpt"]["kick"]
    assert new["meta"]["roccia_rack"]["kick"]["locked"] == ["compressor"]
    assert "Locked" in reject(tools.studio_chain, song, "v3", "kick", [{"action": "remove", "number": 3}])
    bounded = save(shape, song, "v3", ["kick"], 1, y=.9, bars=[0, .5])
    extra = bounded["tracks"][0]["inserts"][len(row["inserts"]):]
    assert not any(step["effect"] == "compressor" for step in extra)
    assert bounded["meta"]["roccia_sculpt"] == arr["meta"]["roccia_sculpt"]


def mix(arr, song, index):
    m = Mixer(arrangement.load(arr, str(song)), str(song))
    row = m.arr["tracks"][index]
    m.add_track(row)
    return m.buffer(row["bus"])


def test_native_bounded_shape_in_real_mixer(song, tools):
    old = read(song)
    new = save(tools.studio_shape, song, "v1", ["voice"], 2, y=.8, bars=[.125, .25])
    row = new["tracks"][1]
    assert all(step["bars"] == [.125, .25] for step in row["inserts"])
    assert "eq" not in row and "roccia_sculpt" not in new["meta"]
    dry, wet = mix(old, song, 1), mix(new, song, 1)
    start, stop = SR//4, SR//2
    assert np.array_equal(dry[:, :start], wet[:, :start])
    assert np.array_equal(dry[:, stop:], wet[:, stop:])
    assert np.max(abs(wet[:, start:stop] - dry[:, start:stop])) > .01


def test_auto_splice_and_replay(song, tools):
    old = read(song)
    new = save(tools.studio_automate, song, "v1", ["voice"], "volume", [[.1, -8], [.3, -14]], bars=[.1, .3])
    lane, pan = new["tracks"][1]["automation"]
    assert pan == old["tracks"][1]["automation"][1]
    assert lane["points"][1] == [.1, -5.8] and lane["points"][-2] == [.3, -5.4]
    dry, wet = mix(old, song, 1), mix(new, song, 1)
    assert np.allclose(dry[:, :SR//5], wet[:, :SR//5])
    assert np.allclose(dry[:, 3*SR//5:], wet[:, 3*SR//5:])
    assert not np.allclose(dry, wet)
    whole = save(tools.studio_automate, song, "v2", ["kick", "voice"], "pan", [[0, -.25], [2, .5]])
    assert all(row["automation"][-1]["points"] == [[0, -.25], [2, .5]] for row in whole["tracks"])


def test_preview_is_bound_to_inputs_source_and_next_version(song, tools):
    args = (song, "v1", ["kick"], 1)
    fn = tools.studio_shape
    assert "Preview" in reject(fn, *args, y=.7, save=True)
    token = fn(*args, y=.7)["preview_id"]
    assert "Preview" in reject(fn, *args, y=.6, save=True, preview_id=token)
    assert "Preview" in reject(fn, *args, y=.7, title="Different", save=True, preview_id=token)
    p = song / "arrangements" / "v1.json"
    arr = read(song)
    arr["title"] = "Source changed"
    p.write_text(json.dumps(arr))
    assert "Preview" in reject(fn, *args, y=.7, save=True, preview_id=token)
    token = fn(*args, y=.7)["preview_id"]
    assert fn(*args, y=.7, save=True, preview_id=token)["version"] == "v2"
    assert "Preview" in reject(fn, *args, y=.7, save=True, preview_id=token)
    assert folder.version_names(song) == ["v1", "v2"]


def test_chain_operations_and_forma_integrity(song, tools):
    shape = save(tools.studio_shape, song, "v1", ["kick"], 1, y=.8)
    fn = tools.studio_chain
    step = {"effect": "highpass", "params": {"hz": 54}, "bars": [.125, 1]}
    move = {"action": "move", "number": 2, "to": 3}
    result = save(fn, song, "v2", "kick", [
        {"action": "replace", "number": 2, "step": {"effect": "saturate", "params": {"drive": 2}}},
        move, {"action": "bypass", "number": 3, "value": True}, {"action": "remove", "number": 1},
        {"action": "insert", "number": 1, "step": step}, {"action": "append", "step": {"effect": "delay"}},
    ])
    stages = result["tracks"][0]["inserts"]
    assert stages[0] == step and stages[1] == shape["tracks"][0]["inserts"][2]
    assert stages[2]["bypass"] and stages[2]["params"]["drive"] == 2
    assert stages[1:-1] == result["meta"]["roccia_sculpt"]["kick"]
    assert result["meta"]["roccia_rack"]["kick"]["ids"][0] == "forma/compressor"
    updated = save(fn, song, "v3", "kick", [
        {"action": "replace", "number": 3, "step": {"effect": "saturate", "params": {"drive": 3}}}])
    adjusted = updated["tracks"][0]["inserts"]
    assert adjusted[:2] == stages[:2] and adjusted[3:] == stages[3:]
    assert adjusted[1:-1] == updated["meta"]["roccia_sculpt"]["kick"]
    assert adjusted[2] == {"effect": "saturate", "params": {"drive": 3}}
    assert "original bars" in reject(fn, song, "v3", "kick", [
        {"action": "replace", "number": 1, "step": {"effect": "highpass"}}])
    assert "split" in reject(fn, song, "v2", "kick", [{"action": "insert", "number": 3, "step": step}])
    assert "Forma range" in reject(fn, song, "v2", "kick", [
        {"action": "replace", "number": 2, "step": {"effect": "saturate", "params": {"drive": .7}}}])
    assert "ambiguous" in reject(fn, song, "v2", "kick", [
        {"action": "append", "step": s} for s in shape["meta"]["roccia_sculpt"]["kick"]])


def test_locks_are_atomic(song, tools):
    arr = read(song)
    arr["meta"]["roccia_locks"] = {"voice": ["automation", "inserts"], "kick": ["gain"]}
    folder.write_new_version(song, arr)
    assert "protette" in reject(tools.studio_automate, song, "v2", ["kick", "voice"], "pan", [[0, 0]])
    assert "protette" in reject(tools.studio_automate, song, "v2", ["kick"], "volume", [[0, 0]])
    assert "locked" in reject(tools.studio_shape, song, "v2", ["voice"], 0, y=.8)
    assert "locked" in reject(tools.studio_chain, song, "v2", "kick", [{"action": "remove", "number": 1}])
    assert folder.version_names(song) == ["v1", "v2"]
    assert tools.studio_shape(song, "v2", ["voice"], 0, y=.8, eq_only=True)["ok"]


def test_invalid_selections_and_hidden_stages(song, tools):
    for ids in [[], ["kick", "kick"], ["absent"]]:
        reject(tools.studio_shape, song, "v1", ids, 3, y=.6)
    for bars in ([0], [1, 1], [1, 9], [-1, 2], [True, 2], [0, 1e-10]):
        reject(tools.studio_shape, song, "v1", ["kick"], 3, y=.6, bars=bars)
    for points in ([[0, -1]], [[2, 0], [2, .4]], [[1, .3], [2, 3]], [[1, .5], [2.1, .3]]):
        reject(tools.studio_automate, song, "v1", ["kick"], "reverb", points, bars=[1, 2])
    for step in ({"effect": "fake", "bypass": True}, {"effect": "gain", "params": {"db": 90}, "mix": 0},
                 {"effect": "gain", "bars": [7, 9]}, {"effect": "edit_audio", "bars": [0, 1]}):
        reject(tools.studio_chain, song, "v1", "kick", [{"action": "append", "step": step}])
    assert folder.version_names(song) == ["v1"]


def test_filter_splice_and_legacy_guard(song, tools):
    fn = tools.studio_automate
    arr = read(song)
    arr["tracks"][0]["automation"] = [{"type": "lp", "q": .7, "points": [[0, 100], [2, 10000]]}]
    folder.write_new_version(song, arr)
    points = [[1, 1200], [1.5, 4000]]
    preview = fn(song, "v2", ["kick"], "lp", points, bars=[1, 1.5])
    assert any("Filter" in warning for warning in preview["warnings"])
    lane = preview["changes"][0]["after"]["automation"][0]
    assert lane["q"] == .7 and lane["points"][1] == [1, 1000]
    assert lane["points"][-2][1] == pytest.approx(100 * 100**.75)
    arr["tracks"][0]["automation"][0]["v5_window"] = True
    folder.write_new_version(song, arr)
    assert "V5" in reject(fn, song, "v3", ["kick"], "lp", points, bars=[1, 3])


def test_manual_metadata_and_locks_survive_all_three_edits(song, tools):
    arr = read(song)
    arr["meta"]["roccia_locks"] = {"kick": ["timing", "notes", "source"]}
    folder.write_new_version(song, arr)
    save(tools.studio_shape, song, "v2", ["kick"], 0, y=.1)
    save(tools.studio_chain, song, "v3", "kick", [{"action": "append", "step": {"effect": "highpass"}}])
    final = save(tools.studio_automate, song, "v4", ["kick"], "reverb", [[0, .1]])
    assert final["tracks"][0]["parts"] == arr["tracks"][0]["parts"]
    assert final["sounds"] == arr["sounds"]
    for key in ("roccia_locks", "roccia_vertices", "roccia_forme"):
        assert final["meta"][key] == arr["meta"][key]


def test_last_rack_stage_preserves_signal_order_and_editor_defaults(song, tools):
    arr = read(song)
    chain = arr["tracks"][0]["inserts"]
    arr["meta"]["roccia_sculpt"] = {"kick": chain[:]}
    arr["meta"]["roccia_rack"] = {"kick": {"order": "post_eq", "ids": ["forma/gain"], "locked": []}}
    chain.append({"effect": "delay"})
    folder.write_new_version(song, arr)
    fn = tools.studio_chain
    assert "after EQ" in reject(fn, song, "v2", "kick", [{"action": "remove", "number": 1}])
    result = save(fn, song, "v2", "kick", [{"action": "replace", "number": 1, "step": {"effect": "gain"}}])
    assert result["meta"]["roccia_sculpt"]["kick"][0]["params"] == {"db": 0}
    assert result["tracks"][0]["inserts"][-1] == chain[-1]


def test_shape_adaptive_single_analysis_and_opt_out(song, tools):
    shape = tools.studio_shape
    args = (song, "v1", ["kick"], 0)
    adjusted = shape(*args, y=.9)
    original = shape(*args, y=.9, adaptive=False)
    assert adjusted["ok"] and original["ok"]
    row = adjusted["changes"][0]
    assert row["adaptive"]["source_seconds"] == 1
    assert row["adaptive"]["crestDb"] > 9
    assert row["adaptive"]["trimDb"] < 0
    assert "adaptive" not in original["changes"][0]
    assert row["after"]["inserts"] != original["changes"][0]["after"]["inserts"]
    assert "Preview again" in reject(shape, *args, y=.9, adaptive=False, save=True, preview_id=adjusted["preview_id"])
    assert "boolean" in reject(shape, *args, y=.9, adaptive=1)
    assert folder.version_names(song) == ["v1"]


def test_shape_samples_the_requested_song_window_including_late_impulses(song, tools):
    shape = tools.studio_shape
    x = np.zeros((4 * SR, 2))
    peak = 3 * SR + 8127
    x[peak] = [.875, -.875]
    sf.write(song / "voice.wav", x, SR)
    args = (song, "v1", ["voice"], 2)
    quiet = shape(*args, y=.8, bars=[0, .75])
    assert quiet["ok"], quiet
    q = quiet["changes"][0]
    assert q["measurement"] == {"status": "silent", "source_seconds": 1.5, "source_windows": 1}
    assert "adaptive" not in q and q["balance"] is None
    selected = shape(*args, y=.8, bars=[1.5, 1.9])
    assert selected["ok"], selected
    change = selected["changes"][0]
    assert change["measurement"]["peak_at_s"] == pytest.approx(peak / SR)
    assert change["adaptive"]["source_seconds"] == pytest.approx(.8)
    assert change["adaptive"]["peakDb"] == pytest.approx(20 * np.log10(.875), abs=.001)
    assert change["adaptive"]["crestDb"] > 40
    assert change["adaptive"]["sampled"] is False
    assert sum(change["balance"]) == pytest.approx(1)
    whole = shape(*args, y=.8)
    assert whole["changes"][0]["adaptive"]["source_seconds"] == 4
    absent = shape(*args, y=.8, bars=[3, 3.5])
    assert absent["ok"], absent
    assert absent["changes"][0]["measurement"]["status"] == "no_events"


def test_shape_source_windows_follow_offsets_loops_and_pitch(song):
    arr = read(song)
    kick, voice = arr["tracks"]
    voice["parts"] = [dict(offset_s=4, length_bars=1, **{"from": 1, "to": 3})]
    windows = producer_tools._source_windows
    # The same 4–6 s passage plays twice. Analyse each source frame once.
    assert windows(arr, voice, [1, 3], 1000, 6000) == ((4000, 6000),)
    assert windows(arr, voice, [1.75, 2.25], 1000, 6000) == ((4000, 4500), (5500, 6000))
    arr["sounds"]["kick"]["root_midi"] = 60
    kick["parts"] = [{"hits": [[0, 0, 1, 72], [0, 4, 1, 60]], "choke": True}]
    assert windows(arr, kick, [.125, .25], 1000, 4000) == ((500, 1000),)
    kick["parts"] = [{"hits": [[1, 0, 1, 72]], "align_end": True, "max_s": .75}]
    assert windows(arr, kick, [.25, 1], 1000, 4000) == ((1000, 1500),)
    assert not windows(arr, kick, [.5, 1], 1000, 4000)


def test_shape_silent_measurement_cannot_save_after_audio_changes(song, tools):
    # A pure cut can leave identical EQ values even if the source changed.
    sf.write(song / "voice.wav", np.zeros(SR), SR)
    shape = tools.studio_shape
    args = (song, "v1", ["voice"], 1)
    first = shape(*args, y=-.2, eq_only=True)
    assert first["ok"]
    sf.write(song / "voice.wav", np.full(SR, .15), SR)
    assert "Preview again" in reject(shape, *args, y=-.2, eq_only=True, save=True, preview_id=first["preview_id"])


def test_group_overlap_follows_score_energy_and_gain(song, tools):
    arr = read(song)
    kick, voice = arr["tracks"]
    kick["parts"] = [{"hits": [[0, 0, 1]]}]
    voice.pop("automation")
    def preview(start, gain=0):
        voice.update(parts=[{"from": start, "to": start + 1}], gain_db=gain)
        folder.write_new_version(song, arr)
        version = folder.version_names(song)[-1]
        result = tools.studio_shape(song, version, ["kick", "voice"], 1, y=.8, eq_only=True)
        assert result["ok"], result
        assert '"activity"' not in json.dumps(result)
        return result["changes"][0]

    together = preview(0)
    apart = preview(1)
    quiet = preview(0, -30)
    half = preview(.25)
    for row in (together, apart, quiet, half):
        assert row["adaptive"]["overlapMode"] == "dry_10ms"
    assert together["adaptive"]["overlap"] == pytest.approx(.45)
    assert apart["adaptive"]["overlap"] == quiet["adaptive"]["overlap"] == 0
    assert .45 < half["adaptive"]["sharedEnergy"] < .55
    assert 0 < half["adaptive"]["overlap"] < together["adaptive"]["overlap"]
    def boost(row):
        return row["after"]["eq"][0][1]
    assert boost(together) < boost(half) < boost(apart) == boost(quiet)


def test_group_overlap_hears_silence_inside_stems(song, tools):
    arr = read(song)
    arr["tracks"] = [dict(id=name, bus="music", stem=name + ".wav", parts=[{"from": 0, "to": 1}])
                     for name in ("left", "right")]
    for i, tid in enumerate(("left", "right")):
        x = np.zeros(2 * SR)
        x[i*SR:(i+1)*SR] = .25
        sf.write(song / (tid + ".wav"), x, SR)
    folder.write_new_version(song, arr)
    result = tools.studio_shape(song, "v2", ["left", "right"], 0, y=.8)
    assert result["ok"], result
    assert all(c["adaptive"]["sharedEnergy"] == 0 for c in result["changes"])
