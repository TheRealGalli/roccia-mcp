"""Small synthetic fixtures for the V6 render loop. No external plug-ins or downloads."""
import os

import numpy as np
import pytest

from roccia_music.core.audio import SR, load, save
from roccia_music.core.dsp import svf_automated
from roccia_music.engine import arrangement as A
from roccia_music.engine.mixer import Mixer
from roccia_music.engine.track_cache import TrackCache


def test_svf_hold_and_v5_window():
    t = np.arange(2 * SR) / SR
    x = np.stack([np.sin(2 * np.pi * f * t) for f in (100, 8000)])
    for mode, cut, passed in (("lp", 1, 0), ("hp", 0, 1)):
        point = [(0.8, 1000)]
        y = svf_automated(x, mode, point)
        old = svf_automated(x, mode, point, v5_window=True)
        for part in (slice(5000, 16000), slice(-16000, None)):
            assert np.std(y[cut, part]) < 0.02
            assert np.std(y[passed, part]) > 0.68
            assert np.array_equal(old[:, part], x[:, part])
        assert np.std(old[cut, SR:SR + 1000]) < 0.02


def test_svf_blocks_match_reference():
    # Compare against the original sample-by-sample algorithm over the whole input,
    # including two chunk boundaries, a fractional beat, a sweep and an odd final block.
    x = np.random.default_rng(42).standard_normal((2, 65539))
    points = [(0, 40), (0.2017, 19888), (0.7, 1720), (2, 40)]
    for mode in ("lp", "hp"):
        ref = svf_automated(x, mode, points, v5_window=True)
        np.testing.assert_allclose(svf_automated(x, mode, points), ref, atol=1e-12)


def song(root):
    rng = np.random.default_rng(42)
    for name in ("shot", "stem"):
        save(rng.uniform(-0.2, 0.2, size=(2, 20000)), str(root / (name + ".wav")))
    return A.load({
        "bpm": 120, "bars": 1, "sounds": {"hit": {"file": "shot.wav", "root_midi": 60}},
        "tracks": [
            {"id": "kick", "sound": "hit", "bus": "drums", "parts": [{"hits": [[0, 0, 1, 60], [0, 3, 0.7, 62]]}]},
            {"id": "roll", "sound": "hit", "bus": "drums", "pan": 0.35,
             "parts": [{"from": 0, "to": 1, "pattern16": "xxxxx...xxxx...x"}]},
            {"id": "voice", "stem": "stem.wav", "bus": "music", "parts": [{"from": 0, "to": 1}],
             "automation": [{"type": "lp", "points": [[0.3, 2100]]}]}],
        "sidechain": {"from": ["kick"], "to": ["music"], "db": -5, "release_ms": 150},
    }, str(root))


def compare(arr, cache, reused):
    fresh, saved = Mixer(arr), Mixer(arr, cache=cache)
    a, b = fresh.run(), saved.run()
    assert a.keys() == b.keys()
    for bus in a:
        assert np.array_equal(a[bus], b[bus])
    assert fresh.sources == saved.sources
    assert fresh.hits == saved.hits
    assert saved.stats["reused"] == reused


def test_incremental_tracks(tmp_path):
    arr = song(tmp_path)
    cache = TrackCache()
    compare(arr, cache, [])
    compare(arr, cache, ["kick", "roll", "voice"])
    arr["tracks"][1]["gain_db"] = -1
    compare(arr, cache, ["kick", "voice"])
    arr["tracks"][0]["parts"][0]["hits"][0][1] = 1  # sidechain must follow
    compare(arr, cache, ["roll", "voice"])
    arr["tracks"][2]["automation"][0]["v5_window"] = True
    assert not A.validate(arr)["errors"]
    compare(arr, cache, ["kick", "roll"])
    arr["sounds"]["hit"]["root_midi"] = 59
    compare(arr, cache, ["voice"])
    arr["bpm"] = 125
    compare(arr, cache, [])
    arr["sidechain"][0]["db"] = -9
    compare(arr, cache, ["kick", "roll", "voice"])
    # A same-size edit with restored modification time must invalidate both the
    # track cache and the decoded audio, even when the file name is unchanged.
    path = tmp_path / "shot.wav"
    st = path.stat()
    save(np.zeros((2, 20000)), str(path))
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns))
    compare(arr, cache, ["voice"])


def test_limited_cache(tmp_path):
    arr = song(tmp_path)
    # A track larger than the budget is rendered normally and never retained.
    cache = TrackCache(ram=1, backing=1)
    compare(arr, cache, [])
    compare(arr, cache, [])


@pytest.mark.heavy
def test_incremental_master_and_stems(tmp_path, monkeypatch):
    from roccia_music.engine import render

    arr = song(tmp_path)
    arr["master"]["console"] = False
    monkeypatch.setattr(render, "render_cache", TrackCache())

    def output(label):
        result = render.render(arr, str(tmp_path / label), project_dir=str(tmp_path), mp3=False, measure=False)
        return result["track_cache"], [result["mix"], *result["stems"].values()]

    output("initial")
    arr["tracks"][1]["gain_db"] = -2
    stats, warm = output("edited")
    assert stats == {"reused": ["kick", "voice"], "rendered": ["roll"]}
    monkeypatch.setattr(render, "render_cache", TrackCache(0, 0))
    _, cold = output("fresh")
    for a, b in zip(warm, cold, strict=True):
        # Float WAV headers include a PEAK timestamp, so compare decoded samples.
        assert np.array_equal(load(a, cache=False), load(b, cache=False))
