"""Signal-level regression tests. No downloads, renders, plugins or user projects."""
import asyncio
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement
from roccia_music.engine.mixer import Mixer
from roccia_music.method.mcp_tools import guide_text
from roccia_music.server import build_server
from roccia_music.studio import folder, passage
from roccia_music.studio.diagnosis import diagnose
from roccia_music.studio.live import studio_live


def tone(path, rate=SR):
    t = np.arange(rate*3) / rate
    sf.write(path, np.sin(2*np.pi*330*t)*.1, rate, subtype="FLOAT")


@pytest.fixture()
def project(tmp_path):
    p = tmp_path / "progetti" / "test"
    p.mkdir(parents=True)
    (p / "project.json").write_text("{}")
    tone(p / "a.wav")
    arr = folder.empty_arrangement("A", 120)
    arr.update(sounds={"a": {"file": "a.wav", "root_midi": 60}},
               tracks=[dict(id=k, bus="music", sound="a", parts=[dict(hits=[[0, 0, v, 60]])])
                       for k, v in (("focus", 1), ("pad", .5), ("layer", .5))])
    folder.write_new_version(p, arr)
    return p


def files(p):
    return {f: f.read_bytes() for f in p.rglob("*") if f.is_file()}


@pytest.mark.parametrize("kind", ["hit", "reverse", "stem48", "stem44"])
def test_same_phrase_as_native_mixer(project, kind):
    a = arrangement.load(project / "arrangements/v1.json", str(project))
    a["bpm"] = 137
    t = a["tracks"][0]
    t.update(gain_db=-4, pan=.42, eq=[[800, -2, .75]],
             automation=[dict(type="lp", points=[[0, 500], [4, 8000]]), dict(type="volume", points=[[0, 0], [4, -7]])])
    if kind.startswith("stem"):
        t.pop("sound")
        tone(project / "a.wav", 44100 if kind == "stem44" else SR)
        t.update(stem="a.wav", parts=[{"from": 0, "to": 2.25, "length_bars": 1.5, "offset_s": .375}])
    else:
        t.update(choke=True, release_ms=90, align_end=kind == "reverse",
                 parts=[dict(hits=[[0, 0, .6, 62], [1, 0, .9, 65, 14], [2, 0, .75, 58], [3, 0, .2, 60]])])
    m = Mixer(a)
    m.add_track(t)
    for left, right in [(.65, 1.5), (1.42, 2.4)]:
        i, j = round(left*m.bar*SR), round(right*m.bar*SR)
        x = passage._Window(a, i, j).track(t, project / "a.wav")
        reference = m.buses[t["bus"]][:, i:j]
        assert np.any(reference)
        # Float32 EQ filter tails differ between ARM and x86. Keep the unfiltered
        # stem comparison tighter and check both peak and RMS on the wet path.
        np.testing.assert_allclose(x, reference, rtol=0, atol=2e-8 if kind.startswith("stem") else 1e-8)
        if kind.startswith("stem"):
            assert np.sqrt(np.mean((x-reference)**2)) < 1e-9
            dry = dict(t, eq=[], automation=[], pan=0, gain_db=0)
            native = Mixer(a)
            native.add_track(dry)
            clip = passage._Window(a, i, j).track(dry, project / "a.wav")
            expected = native.buses[t["bus"]][:, i:j]
            if kind == "stem48":
                np.testing.assert_array_equal(clip, expected)
            else:
                np.testing.assert_allclose(clip, expected, rtol=0, atol=1e-8)


@pytest.mark.parametrize("post_bus", [False, True])
def test_mute_trials_locate_overlap_in_one_pass(project, post_bus, monkeypatch):
    before = files(project)
    reads = []
    original = passage._Window.track

    def track(reader, row, path):
        reads.append(row["id"])
        return original(reader, row, path)

    monkeypatch.setattr(passage._Window, "track", track)
    result = diagnose(project, "v1", ["focus"], bars=[.25, 1], post_bus=post_bus)
    assert sorted(reads) == ["focus", "layer", "pad"]
    assert [t["track"] for t in result["mute_trials"]] == ["layer", "pad"]
    trial = result["mute_trials"][0]
    assert trial["band_hz"] == [240, 500] and .25 <= trial["listen_bar"] < 1
    assert trial["relative_db"] == pytest.approx(-6.02, abs=.05)
    assert files(project) == before


def test_overlap_needs_coincident_band_and_time():
    x = np.zeros((2, SR))
    t = np.arange(SR//2) / SR
    x[:, :SR//2] = np.sin(2*np.pi*100*t)
    others = {"later": passage._frames(x[:, ::-1]), "unison": passage._frames(x),
              "treble": passage._frames(np.tile(np.sin(2*np.pi*4000*t), (2, 2)))}
    assert [r["track"] for r in passage._overlap_candidates(x, others, 2, 2)] == ["unison"]


def test_same_signal_level_match_and_silent_focus(project):
    old = files(project)
    a = diagnose(project, "v1", ["focus"], bars=[0, 1], without=["layer"])
    assert a["competition"]["backing_change_db"] == -6.02
    assert a["competition"]["focus_over_backing_db"] == 0
    assert a["matched"]["gain_db"] == [-2.5, 0]
    assert a["matched"]["residual_vs_full_db"] < -60
    silent = diagnose(project, "v1", ["focus"], bars=[4, 5], without=["layer"])
    assert silent["competition"] == {"status": "focus_silent"}
    assert silent["matched"]["status"] == "silent_or_gated"
    assert files(project) == old
    json.dumps([a, silent], allow_nan=False)


def test_live_mcp_reads_exact_draft_without_writes(project):
    live = studio_live(project, base="v1", tracks=[dict(id="layer", gain_db=-6)])
    before = files(project)
    result = asyncio.run(build_server().call_tool("studio_diagnose", dict(
        project_dir=str(project), version="live", tracks=["focus"], bars=[0, 1], without=["layer"]))).structured_content
    assert result["ok"] and result["revision"] == live["revision"]
    assert result["competition"]["focus_over_backing_db"] == pytest.approx(2.49, abs=.01)
    assert files(project) == before


@pytest.mark.parametrize("args", [dict(publish=True), dict(tracks=["layer"], without=["layer"]),
                                  dict(without=["bad"]), dict(bars=[0, 5]), dict(bars=None, without=["pad"]),
                                  dict(tracks=[]), dict(bars=[0, .1]), dict(bars=[2, 1])])
def test_bad_probes_fail_closed(project, args):
    with pytest.raises(RocciaError):
        diagnose(project, "v1", **{"bars": [0, 1], **args})


@pytest.mark.parametrize("kind", ["audio", "score", "missing", "outside", "mute"])
def test_no_partial_or_stale_result(project, monkeypatch, kind):
    path = project / "arrangements/v1.json"
    arr = json.loads(path.read_text())
    fn = passage._Window.track
    if kind in ("missing", "outside"):
        arr["sounds"]["a"]["file"] = "missing.wav" if kind == "missing" else "../outside.wav"
        tone(project.parent / "outside.wav")
    elif kind == "mute":
        arr["tracks"][0]["mute"] = True
    else:
        def edit(*args):
            x = fn(*args)
            if kind == "audio":
                tone(project / "a.wav", 44100)
            else:
                path.write_text(json.dumps({**arr, "bpm": 110}))
            return x
        monkeypatch.setattr(passage._Window, "track", edit)
    path.write_text(json.dumps(arr))
    with pytest.raises(RocciaError):
        diagnose(project, "v1", ["focus"], bars=[0, 1])


def test_session_keeps_selected_without_launching_or_copying_log_text(project, monkeypatch):
    root = project.parent.parent
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(root))
    monkeypatch.setattr("roccia_music.studio.guide.ensure_running", lambda *a: pytest.fail("launched Studio"))
    state = dict(progetto="progetti/test", versione="v1", selezione={"tracce": ["pad"]})
    selected = project / "arrangements/v1.json"
    score = json.loads(selected.read_text())
    score["meta"]["roccia_variant"] = dict(id=5, revision=2, title="Selected")
    selected.write_text(json.dumps(score))
    folder.write_state(root, state)
    folder.append_log(root, dict(progetto=state["progetto"], azione="edit", modifiche="sensitive"))
    for n in range(2, 16):
        (project / f"arrangements/v{n}.json").write_text("{}")
    before = files(root)
    s = guide_text("session")
    assert s["versioni"][0]["nome"] == "v1" and s["versioni"][-1]["nome"] == "v15"
    assert s["versioni"][0]["variant"] == dict(id=5, revision=2, title="Selected")
    assert s["omitted_versions"] == 3 and s["stato"]["selezione"] == state["selezione"]
    assert s["recent"][0]["azione"] == "edit" and "sensitive" not in json.dumps(s)
    assert files(root) == before


def _revise(project, edit):
    path = project / "arrangements/v1.json"
    score = json.loads(path.read_text())
    edit(score)
    path.write_text(json.dumps(score))
    return arrangement.load(path, str(project))


def _reference(arr, start, end, mute=()):
    from roccia_music.engine.buses import process_bus
    mixer = Mixer(arr)
    for t in arr["tracks"]:
        if t["id"] not in mute:
            mixer.add_track(t)
    for rule in arr.get("sidechain", []):
        mixer.apply_sidechain(rule)
    signal = sum(process_bus(k, x, arr["buses"].get(k))[0] for k, x in mixer.buses.items())
    return signal[:, round(start*mixer.bar*SR):round(end*mixer.bar*SR)]


def test_native_inserts_sends_compression_and_bus_mute(project):
    def edit(arr):
        lead, pad, layer = arr["tracks"]
        lead.update(inserts=[dict(effect="gain", params=dict(db=-3))],
                    automation=[dict(type="reverb", points=[[0, .35], [1, .2]])])
        pad.update(inserts=[dict(effect="eq", params=dict(hz=330, db=-4), bars=[0, .5])])
        layer.update(bus="bass")
        arr["buses"] = dict(music=dict(compressor=dict(threshold_db=-28), hp=60, reverb=dict(wet=.2)),
                            bass=dict(eq=[[330, 2, 1]]))
    arr = _revise(project, edit)
    before = files(project)
    a = diagnose(project, "v1", ["focus"], bars=[.2, 1], without=["layer"], post_bus=True)
    for key, mute in [("with_all", []), ("with_mute", ["layer"])]:
        expected = passage._levels(_reference(arr, .2, 1, mute), arr["bpm"])
        assert a[key] == expected
    assert a["post_bus"] and a["buses"] == 2 and a["context_s"] == .4
    assert files(project) == before


def test_withdrawing_sidechain_key_releases_background(project):
    def edit(arr):
        lead, pad, key = arr["tracks"]
        key.update(bus="kick", max_s=.01, parts=[dict(hits=[[3, 0, .1]])])
        pad.update(parts=[dict(hits=[[3, 0, .8]])])
        lead.update(parts=[dict(hits=[[3, 0, 1]])])
        arr["sidechain"] = [{"from": ["layer"], "to": ["music"], "db": -15, "release_ms": 400}]
    arr = _revise(project, edit)
    result = diagnose(project, "v1", ["focus"], bars=[3.03, 3.4], without=["layer"], post_bus=True)
    assert result["muted_active"] == [] and result["muted_triggers"] == ["layer"]
    assert result["with_mute"]["lufs"] > result["with_all"]["lufs"] + 2
    competition = result["competition"]
    assert competition["focus_change_db"] > 2
    assert competition["focus_over_backing_after_db"] == competition["focus_over_backing_db"]
    for name, muted in [("with_all", []), ("with_mute", ["layer"])]:
        assert result[name] == passage._levels(_reference(arr, 3.03, 3.4, muted), arr["bpm"])


def test_tail_cannot_stand_in_for_an_attack(project):
    def edit(arr):
        arr["tracks"][0].update(max_s=.2, bus="brass")
        arr["buses"] = dict(brass=dict(reverb=dict(room=.85, wet=.7)))
    _revise(project, edit)
    d = diagnose(project, "v1", ["focus"], bars=[0, 1], post_bus=True)
    assert d["competition"]["focus_ms"] == 200
    tail = diagnose(project, "v1", ["focus"], bars=[.25, 1], post_bus=True)
    assert tail["competition"] == {"status": "focus_silent", "tail_only": True}


@pytest.mark.parametrize("unsupported", ["plugin", "ir", "density", "ott", "tape_stops"])
def test_no_hidden_fallback_to_raw_or_plugin_execution(project, unsupported, monkeypatch):
    def edit(arr):
        if unsupported == "plugin":
            arr["tracks"][0]["inserts"] = [dict(effect="plugin", params={"name": "CHOWTapeModel"})]
        elif unsupported == "tape_stops":
            arr["tape_stops"] = [{"bar": 0, "step": 8}]
        else:
            cfg = {"reverb": {"ir": "/unsupported.wav"}} if unsupported == "ir" else {unsupported: .3}
            arr["buses"] = {"music": cfg}
    _revise(project, edit)
    monkeypatch.setattr("roccia_music.core.plugins.load", lambda *a: pytest.fail("unexpected plugin"))
    before = files(project)
    with pytest.raises(RocciaError, match="track-only"):
        diagnose(project, "v1", ["focus"], bars=[0, 1], post_bus=True)
    assert "lufs" in diagnose(project, "v1", ["focus"], bars=[0, 1])["with_all"]
    assert files(project) == before


def test_post_bus_requires_read_only_bars(project):
    for kw in [{}, dict(bars=[0, 1], publish=True), dict(bars=[0, 1], studio_root=project.parent.parent)]:
        with pytest.raises(RocciaError):
            diagnose(project, "v1", post_bus=True, **kw)


def test_draft_processed_through_mcp(project):
    draft = studio_live(project, base="v1", tracks=[dict(id="focus", inserts=[dict(effect="gain", params=dict(db=-5))])])
    before = files(project)
    args = dict(project_dir=str(project), version="live", bars=[0, 1], tracks=["focus"], without=["layer"], post_bus=True)
    r = asyncio.run(build_server().call_tool("studio_diagnose", args)).structured_content
    assert r["ok"] and r["revision"] == draft["revision"] and r["post_bus"]
    assert r["competition"]["focus_over_backing_db"] == -5
    assert files(project) == before


def test_scoped_insert_cropped_ramps_do_not_move_with_probe():
    from roccia_music.engine.inserts import chain
    bpm = 137
    src = np.random.default_rng(42).standard_normal((2, SR))
    for first, last in [(420, 16000), (810, 983), (900, 902), (930, 933)]:
        bars = [i*bpm/(240*SR) for i in [first, last]]
        steps = [dict(effect="gain", params={"db": -6}, bars=bars, mix=.8)]
        full = chain(steps, bpm, x=src)
        expected = src.copy()
        fade = np.ones(last-first)
        edge = min(len(fade)//2, SR//200)
        fade[:edge] = np.linspace(0, 1, edge)
        fade[-edge:] = 1-fade[:edge]
        expected[:, first:last] *= 1 + .8 * (10**(-6/20)-1)*fade
        np.testing.assert_allclose(full, expected, rtol=0, atol=1e-14)
        # Arbitrary cuts, including both sides of each 5 ms ramp.
        boundaries = sorted({0, first-5, first+1, first+8, (first+last)//2, last-10, last-1, last+7, SR})
        slices = [chain(steps, bpm, frames=SR, x=src[:, a:b], origin=a) for a, b in zip(boundaries, boundaries[1:], strict=False)]
        np.testing.assert_array_equal(np.concatenate(slices, axis=1), full)


def test_partial_insert_across_both_phrase_edges(project):
    def edit(arr):
        for t in arr["tracks"]:
            t["parts"] = [dict(hits=[[3, 0, .35]])]
        arr["tracks"][0]["inserts"] = [dict(effect="gain", params=dict(db=-9), bars=[0, 7])]
    arr = _revise(project, edit)
    before = files(project)
    a = diagnose(project, "v1", ["focus"], bars=[3.5, 4], without=["layer"], post_bus=True)
    assert a["with_all"] == passage._levels(_reference(arr, 3.5, 4), 120)
    assert a["competition"]["focus_over_backing_db"] == pytest.approx(-15.02, abs=.01)
    assert files(project) == before


@pytest.mark.parametrize("offset", [0, 48, 96])
def test_duck_preserves_pre_attack_at_right_edge(project, offset):
    from roccia_music.studio.bus_probe import _duck
    arr = arrangement.load(project / "arrangements/v1.json", str(project))
    first, end = 5 * SR, 6 * SR
    reader = passage._Window(arr, first, end, post_bus=True)
    reader.trigger_frames["key"] = [end + offset]
    rule = {"from": ["key"], "to": ["music"], "db": -6}
    native = Mixer(arr)
    native.hits["key"] = [(end + offset + .25) / SR]
    expected = native.sidechain_curve(rule)[reader.first:end]
    np.testing.assert_array_equal(_duck(reader, [rule], set()), expected)
    assert np.all(_duck(reader, [rule], {"key"}) == 1)


@pytest.mark.parametrize("duration_ms", [5, 10])
def test_short_attacks_on_grid_have_the_same_weight_as_inside_a_frame(duration_ms):
    frames = np.arange(2*SR)
    focus = np.tile(.1*np.sin(frames*2*np.pi*700/SR), (2, 1))
    hits = focus*10*((frames % (SR//2)) < duration_ms*SR//1000)

    def balance(shift):
        moved = np.roll(hits, shift, axis=1)
        return passage._contrast(focus, np.zeros_like(focus), moved, 0, 2)["focus_over_backing_db"]

    assert balance(0) == pytest.approx(balance(SR//50), abs=.02)
