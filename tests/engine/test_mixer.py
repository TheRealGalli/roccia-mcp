"""Sidechain and tape stop behaviour (acceptance A4). Mixer only (no bus chain, no master): light."""
import numpy as np
import pytest

from roccia_music.core.audio import SR, save
from roccia_music.engine import arrangement as A
from roccia_music.engine.mixer import Mixer

from .synthetic import write_sounds


@pytest.fixture
def snd(tmp_path):
    files = write_sounds(str(tmp_path))
    save(np.full((2, 4 * SR), 0.5), str(tmp_path / "dc.wav"))
    t = np.arange(4 * SR) / SR
    save(np.stack([np.sin(2 * np.pi * 220 * t)] * 2) * 0.5, str(tmp_path / "sine.wav"))
    files["dir"] = str(tmp_path)
    return files


def test_sidechain_dips_and_recovers(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {"kick": {"file": "kick.wav"}},
                "tracks": [{"id": "kick", "bus": "drums", "sound": "kick",
                            "parts": [{"from": 1, "to": 2, "pattern16": "x.......x......."}]},
                           {"id": "dc", "bus": "music", "stem": "dc.wav", "parts": [{"from": 0, "to": 4, "length_bars": 2}]}],
                "sidechain": {"from": ["kick"], "to": ["music"], "db": -6, "release_ms": 140}}, snd["dir"])
    m = Mixer(a)
    buses = m.run()
    bus = buses["music"][0]
    hit = int(2.0 * SR)          # bar 1 at 120 BPM
    deep = 10 ** (-6 / 20)
    assert bus[hit] == pytest.approx(0.5 * deep, rel=1e-3)
    rel = int(0.140 * SR)
    assert bus[hit + rel] == pytest.approx(0.5 * (1 - (1 - deep) * np.exp(-1)), rel=1e-3)
    assert bus[hit + 4 * rel + 10] == pytest.approx(0.5, rel=1e-6)          # recovered
    assert bus[hit - int(0.001 * SR)] < 0.5 and bus[hit - int(0.003 * SR)] == pytest.approx(0.5)   # 2 ms pre-attack
    assert bus[int(1.0 * SR)] == pytest.approx(0.5)                           # untouched before the first kick
    assert m.hits["kick"] == [2.0, 3.0]


def test_tape_stop_silences_window(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {},
                "tracks": [{"id": "pad", "bus": "music", "stem": "sine.wav", "parts": [{"from": 0, "to": 4, "length_bars": 2}]},
                           {"id": "fx", "bus": "fx", "stem": "sine.wav", "parts": [{"from": 0, "to": 4, "length_bars": 2}]}],
                "tape_stops": [{"bar": 1, "step": 0, "steps": 12, "shape": 1.6, "silence_steps": 4}]}, snd["dir"])
    buses = Mixer(a).run()
    i0, n, hold = 2 * SR, int(1.5 * SR), int(0.5 * SR)          # 12 steps of stop + 4 steps of silence (one bar)
    music, fx = buses["music"][0], buses["fx"][0]

    def rms_db(s):
        return 20 * np.log10(np.sqrt(np.mean(s ** 2)) + 1e-12)
    before = rms_db(music[i0 - SR // 2:i0])
    assert abs(music[i0 + n - 1]) < 1e-3                                  # faded to zero at the end of the stop
    assert rms_db(music[i0 + n - int(0.1 * SR):i0 + n]) < before - 6
    assert np.max(np.abs(music[i0 + n:i0 + n + hold])) == 0.0              # silence for the rest of the window

    def crossings(s):
        return int(np.sum(np.abs(np.diff(np.sign(s))) > 0))
    q = [crossings(music[i0 + k * n // 4:i0 + (k + 1) * n // 4]) for k in range(4)]
    assert q[0] > q[1] > q[2] > q[3]                                       # the pitch falls (playback rate 1 -> 0)
    assert abs(rms_db(music[i0 + n + hold:i0 + n + hold + SR // 2]) - before) < 0.5   # audio resumes after the window
    assert abs(rms_db(fx[i0 + n:i0 + n + hold]) - before) < 0.5            # the fx bus is untouched by default


def test_choke_max_s_align_end_and_stem_cut(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {"bass": {"file": "bass.wav", "root_midi": 31}, "riser": {"file": "riser.wav"}},
                "tracks": [{"id": "bass", "bus": "bass", "sound": "bass", "choke": True,
                            "parts": [{"hits": [[0, 0, 1.0, 31], [0, 4, 1.0, 43], [1, 0, 1.0, None, 2]]}]},
                           {"id": "riser", "bus": "fx", "sound": "riser", "align_end": True, "parts": [{"hits": [[2, 0, 1.0]]}]},
                           {"id": "pad", "bus": "music", "stem": "sine.wav", "parts": [{"from": 0, "to": 3, "length_bars": 2}]}]},
               snd["dir"])
    b = Mixer(a).run()
    bass = b["bass"][0]
    assert abs(bass[int(0.5 * SR) - 1]) < 0.02                  # choked (4 ms fade) right before the 2nd hit
    seg = bass[int(2.0 * SR) + int(0.25 * SR) + 10:int(2.0 * SR) + int(0.5 * SR)]
    assert np.max(np.abs(seg)) < 1e-9                            # dur 2 steps = 0.25 s
    fx = b["fx"][0]
    assert np.max(np.abs(fx[int(4.0 * SR) + 5:])) < 1e-9          # riser ends exactly at bar 2
    assert np.max(np.abs(fx[int(3.5 * SR):int(4.0 * SR)])) > 0.05
    music = b["music"][0]
    assert np.max(np.abs(music[int(6.0 * SR) + 5:])) < 1e-9       # last loop cut at bar 3
    assert np.max(np.abs(music[int(5.5 * SR):int(6.0 * SR) - 400])) > 0.4


def _dc_track(auto, bars=4):
    return {"bpm": 120, "bars": bars, "sounds": {},
            "tracks": [{"id": "dc", "bus": "music", "stem": "dc.wav", "automation": auto,
                        "parts": [{"from": 0, "to": bars, "length_bars": 2}]}]}


def test_volume_and_pan_automation(snd):
    # volume: -60 dB at bar 0 to 0 dB at bar 2 (straight line in dB), then held
    a = A.load(_dc_track([{"type": "volume", "points": [[0, -60], [2, 0]]}]), snd["dir"])
    assert A.validate(a, snd["dir"])["errors"] == []
    bus = Mixer(a).run()["music"][0]
    assert bus[10] == pytest.approx(0.5 * 10 ** (-60 / 20), rel=1e-3)
    assert bus[int(2.0 * SR)] == pytest.approx(0.5 * 10 ** (-30 / 20), rel=1e-2)       # bar 1 = halfway
    assert bus[int(5.0 * SR)] == pytest.approx(0.5, rel=1e-6)
    # pan: hard left at bar 0, centre at bar 2, hard right at bar 4 (balance law)
    a = A.load(_dc_track([{"type": "pan", "points": [[0, -1], [2, 0], [4, 1]]}]), snd["dir"])
    b = Mixer(a).run()["music"]
    assert b[0, 10] == pytest.approx(0.5) and b[1, 10] == pytest.approx(0.0, abs=1e-4)
    assert b[0, int(4.0 * SR)] == pytest.approx(0.5) and b[1, int(4.0 * SR)] == pytest.approx(0.5)
    assert b[0, int(7.99 * SR)] == pytest.approx(0.0, abs=1e-2) and b[1, int(7.99 * SR)] == pytest.approx(0.5)


def test_reverb_send_opens_and_the_tail_rings_on(snd):
    a = A.load({"bpm": 120, "bars": 4, "sounds": {"kick": {"file": "kick.wav"}},
                "tracks": [{"id": "kick", "bus": "drums", "sound": "kick", "parts": [{"hits": [[0, 0, 1.0], [2, 0, 1.0]]}],
                            "automation": [{"type": "reverb", "points": [[0, 0], [1.9, 0], [2, 1], [2.2, 0]],
                                            "reverb": {"room": 0.9, "hp": 100}}]}]}, snd["dir"])
    assert A.validate(a, snd["dir"])["errors"] == []
    dry = A.load({**a, "tracks": [{**a["tracks"][0], "automation": []}]}, snd["dir"])
    wet_bus, dry_bus = Mixer(a).run()["drums"], Mixer(dry).run()["drums"]
    def rms(x, s0, s1):
        return float(np.sqrt(np.mean(x[:, int(s0 * SR):int(s1 * SR)] ** 2)))
    assert rms(wet_bus, 1.5, 1.9) == pytest.approx(rms(dry_bus, 1.5, 1.9), abs=1e-9)    # first hit: send closed
    assert rms(wet_bus, 5.5, 6.5) > 10 * rms(dry_bus, 5.5, 6.5) + 1e-6                   # second hit: it rings on


def test_automation_values_are_checked(snd):
    v = A.validate(A.load(_dc_track([{"type": "pan", "points": [[0, -2]]}, {"type": "volume", "points": []},
                                     {"type": "width", "points": [[0, 1]]},
                                     {"type": "lp", "points": [[0, 500]], "reverb": {"room": 1}}]), snd["dir"]),
                   snd["dir"])
    errs = " | ".join(v["errors"])
    assert "pan values must be -1..1" in errs and "needs points [[bar, dB]" in errs
    assert "type must be one of" in errs and "'reverb' settings only go with type 'reverb'" in errs


def test_stem_trim_keeps_the_file_time_and_stops_at_the_right_edge(tmp_path):
    source = np.full((2, 2 * SR), .1)
    source[:, SR:] = .6
    save(source, str(tmp_path / "voice.wav"))
    a = A.load({"bpm": 120, "bars": 2, "tracks": [
        {"id": "voce", "bus": "voce", "stem": "voice.wav", "parts": [
            {"from": .5, "to": .75, "length_bars": .25, "offset_s": 1},
            {"from": 1, "to": 1.25, "length_bars": .25, "offset_s": 0}]}]}, str(tmp_path))
    assert not A.validate(a)["errors"]
    audio = Mixer(a).run()["voce"][0]
    assert np.max(np.abs(audio[:SR])) == 0
    assert audio[SR + 1000] == pytest.approx(.6, abs=.001)
    assert np.max(np.abs(audio[SR * 3 // 2:2 * SR])) == 0
    assert audio[2 * SR + 1000] == pytest.approx(.1, abs=.001)
    for bad in (-1, True, "1", float("inf")):
        a["tracks"][0]["parts"][0]["offset_s"] = bad
        assert any("offset_s" in msg for msg in A.validate(a)["errors"])


def test_sample_release_inside_hit_boundaries_and_timing_lock(snd):
    from copy import deepcopy

    from roccia_music.core.errors import RocciaError
    from roccia_music.engine.protections import assert_locks

    a = A.load({"bpm": 120, "bars": 5, "sounds": {"test": {"file": "dc.wav"}},
                "tracks": [{"id": "test", "bus": "music", "sound": "test",
                            "parts": [{"hits": [[0, 0, 1, None, 2]]}, {"hits": [[1, 0, 1]], "max_s": .25},
                                      {"hits": [[2, 0, 1], [2, 2, 1]], "choke": True}]}],
                "meta": {"roccia_locks": {"test": ["timing"]}}}, snd["dir"])
    original = Mixer(a).run()["music"][0]
    b = deepcopy(a)
    row = b["tracks"][0]
    row["release_ms"] = 4
    assert_locks(a, b)
    np.testing.assert_array_equal(Mixer(b).run()["music"][0], original)
    row["release_ms"] = 100
    assert A.validate(b, snd["dir"])["errors"] == []
    with pytest.raises(RocciaError, match="timing locked"):
        assert_locks(a, b)
    actual = Mixer(b).run()["music"][0]
    for start in [0, 2 * SR, 4 * SR]:
        end = start + SR // 4
        np.testing.assert_array_equal(actual[start:end - SR // 10], original[start:end - SR // 10])
        np.testing.assert_allclose(actual[end - SR // 10:end], .5 * np.linspace(1, 0, SR // 10), atol=1e-6)
        assert actual[end] == original[end]
    # The last hit reaches the sample's natural end, without a new fade.
    np.testing.assert_array_equal(actual[end:], original[end:])
    for value in [False, "40", None, float("nan"), 3.99, 251]:
        row["release_ms"] = value
        assert any("release_ms" in err for err in A.validate(b, snd["dir"])["errors"])
    stem = A.load(_dc_track([]), snd["dir"])
    stem["tracks"][0]["release_ms"] = 25
    assert any("release_ms" in err for err in A.validate(stem, snd["dir"])["errors"])
