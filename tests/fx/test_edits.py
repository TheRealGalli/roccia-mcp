"""Region edits run on private buffers with no real recordings, plugins or downloads."""
import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.fx.edits import edit_audio, validate_edits


def test_reorder_with_rests_and_gate():
    s = SR // 8  # 1/16 at 120 BPM
    left = np.repeat(np.arange(1., 9.), s)
    x = np.stack((left, -left))
    original = x.copy()
    y = edit_audio(x, 120, [{"op": "chop", "beats": [.5, 1.5], "order": [3, None, 1, 1], "gate": .5}])
    np.testing.assert_array_equal(x, original)
    np.testing.assert_array_equal(y[:, :2 * s], x[:, :2 * s])
    np.testing.assert_array_equal(y[:, 6 * s:], x[:, 6 * s:])
    np.testing.assert_array_equal(y[0, s // 4::s], [1, 2, 6, 0, 4, 4, 7, 8])
    np.testing.assert_array_equal(y[0, 3 * s // 4::s], [1, 2, 0, 0, 0, 0, 7, 8])
    np.testing.assert_array_equal(y[1], -y[0])
    for i in [3, 4, 5]:
        assert np.all(y[:, i * s - 1:i * s + 1] == 0)


def test_triplet_positions_do_not_drift_from_song_grid():
    bpm = 133
    beat = SR * 60 / bpm
    x = np.zeros((2, round(20 * beat)))
    x[:, round(1.25 * beat)] = .5
    y = edit_audio(x, bpm, [{"op": "stutter", "beats": [1.25, 17.25], "grid": "1/8t", "edge_ms": 0}])
    np.testing.assert_array_equal(np.flatnonzero(y[0]), [round((1.25 + k / 3) * beat) for k in range(48)])


def test_timeline_edits_in_order_copy_overlaps_and_gain():
    x = np.random.default_rng(42).uniform(-.1, .1, (2, SR))
    ops = [{"op": "reverse", "seconds": [0, .5]}, {"op": "copy", "beats": [0, 1], "to": .5},
           {"op": "gain", "seconds": [.25, .75], "db": -6}, {"op": "drop", "beats": [1.5, 2]}]
    y = edit_audio(x, 120, [dict(op, edge_ms=0) for op in ops])
    q = SR // 4
    np.testing.assert_array_equal(y[:, :q], x[:, q:2*q][:, ::-1])
    np.testing.assert_allclose(y[:, q:3*q], x[:, :2*q][:, ::-1] * 10 ** (-6 / 20))
    assert np.all(y[:, 3*q:] == 0)


def test_inner_drop_splices_are_smooth_and_outer_fades_reach_zero():
    x = np.ones((2, SR))
    y = edit_audio(x, 120, [{"op": "drop", "beats": [.5, 1.5]}, {"op": "fade", "direction": "in", "seconds": [0, .25]},
                            {"op": "fade", "direction": "out", "seconds": [.75, 1]}])
    assert np.all(y[:, [0, SR // 2, -1]] == 0)
    assert np.all(y[:, [SR // 4, 3 * SR // 4]] == 1)
    assert np.max(np.abs(np.diff(y))) < .006


def test_keep_regions_for_two_take_comp_with_complementary_fades():
    x = np.ones((2, SR))
    y = edit_audio(x, 120, [{"op": "keep", "ranges_s": [[.1, .25], [.5, .8]], "edge_ms": 5}])
    z = edit_audio(x, 120, [{"op": "keep", "ranges_s": [[.245, .505]], "edge_ms": 5}])
    assert np.all(y[:, :SR // 10] == 0) and np.all(y[:, 4 * SR // 5:] == 0)
    assert np.all(y[:, SR // 4:SR // 2] == 0)
    np.testing.assert_allclose((y + z)[:, SR // 5:3 * SR // 4], 1, atol=1e-14)


def test_throw_adds_only_delayed_taps_and_does_not_repeat_following_words():
    x = np.zeros((2, 2 * SR))
    x[:, 1000] = .25
    x[:, 9000] = .5
    y = edit_audio(x, 120, [{"op": "throw", "seconds": [0, .1], "grid": "1/8d", "repeats": 2, "pan": .8}])
    step = round(.375 * SR)
    np.testing.assert_array_equal(y[:, :step], x[:, :step])
    first, second = y[:, step:2 * step], y[:, 2 * step:3 * step]
    assert 0 < np.linalg.norm(first[0]) < np.linalg.norm(first[1])
    assert 0 < np.linalg.norm(second[1]) < np.linalg.norm(second[0]) < np.linalg.norm(first[1])
    assert np.all(first[:, :1000] == 0) and np.all(first[:, 4800:] == 0)
    assert np.all(y[:, 3 * step:] == 0)


def test_tape_stop_preserves_region_length_and_following_downbeat():
    x = np.tile(.3 * np.sin(np.arange(SR) * 2 * np.pi * 440 / SR), (2, 1))
    y = edit_audio(x, 120, [{"op": "tape_stop", "beats": [0, 1]}])
    assert y.shape == x.shape and np.isfinite(y).all()
    assert not np.array_equal(y[:, :SR // 2], x[:, :SR // 2])
    np.testing.assert_array_equal(y[:, SR // 2:], x[:, SR // 2:])


@pytest.mark.parametrize("bad", [
    {}, {"op": "unknown"}, {"op": "reverse", "seconds": [1, .5]}, {"op": "gain", "beats": [0, 1], "db": True},
    {"op": "copy", "beats": [1, 2], "to": -1}, {"op": "fade", "seconds": [0, 1], "direction": "up"},
    {"op": "drop", "beats": [0, 1], "seconds": [0, .5]}, {"op": "throw", "beats": [0, 1], "feedback": float("nan")},
    {"op": "stutter", "beats": [0, 1], "grid": "1/0"}, {"op": "chop", "beats": [0, 1], "order": [4]},
    {"op": "reverse", "beats": [0, 1], "edeg_ms": 1}, {"op": "keep", "ranges_s": [[0, 1], [.9, 2]]},
    {"op": "keep", "ranges_s": []}, {"op": "keep", "ranges_s": [[0, 1]], "seconds": [1, 2]},
    {"op": "throw", "beats": [0, 1], "repeats": 1.2}, {"op": "gain", "beats": [0, 1], "db": 1e15},
])
def test_bad_edits_fail_during_validation(bad):
    with pytest.raises(RocciaError, match=r"edits\[0\]"):
        validate_edits([bad], 100)


@pytest.mark.parametrize("edit", [
    {"op": "keep", "ranges_s": [[0, 1.01]]}, {"op": "copy", "beats": [0, 1], "to": 1.1},
    {"op": "reverse", "beats": [0, 3]}, {"op": "throw", "seconds": [.9, 1]},
])
def test_range_checks_when_duration_known(edit):
    validate_edits([edit], 120)
    with pytest.raises(RocciaError):
        validate_edits([edit], 120, n_frames=SR)
    with pytest.raises(RocciaError):
        edit_audio(np.zeros((2, SR)), 120, [edit])


def test_fx_apply_keeps_source_file_and_records_operations(tmp_path):
    from roccia_music.core.audio import load, save
    from roccia_music.core.manifest import read_manifest
    from roccia_music.fx.api import fx_apply

    src = tmp_path / "take.wav"
    save(np.full((2, SR), .1), str(src))
    original = src.read_bytes()
    params = {"edits": [{"op": "drop", "beats": [1, 2]}]}
    result = fx_apply(str(src), "edit_audio", str(tmp_path / "response.wav"), params=params, bpm=120)
    assert src.read_bytes() == original
    assert result["duration_s"] == 1
    assert read_manifest(result["path"])["params"]["params"] == params
    y = load(result["path"])
    assert np.all(y[:, :SR // 2] > .09) and np.all(y[:, -SR // 4:] == 0)
