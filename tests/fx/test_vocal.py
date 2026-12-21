"""Measure only synthetic fixtures so a recording and the optional plugins are never required."""
import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.fx import vocal


def tone(hz, seconds=1., amplitude=.2):
    return np.tile(amplitude * np.sin(2 * np.pi * hz * np.arange(round(seconds * SR)) / SR), (2, 1))


def frequency(x):
    mid = x[0, SR // 4:-SR // 4]
    spectrum = np.fft.rfft(mid * np.hanning(len(mid)), n=SR * 2)
    return np.argmax(np.abs(spectrum)) / 2


@pytest.mark.parametrize("effect", vocal.PROCESSORS)
def test_stereo_offline_effect(effect):
    for n in (0, 1, SR):
        x = np.zeros((2, n), dtype=np.float32)
        y = vocal.apply(x, effect)
        assert np.array_equal(x, y) and y.dtype == np.float64
    x = np.pad(tone(215, .25), ((0, 0), (SR, SR)))
    original = x.copy()
    y = vocal.apply(x, effect)
    assert np.array_equal(x, original)
    assert x.shape == y.shape and np.isfinite(y).all()
    assert np.max(np.abs(y[:, :SR // 2])) < 1e-5
    assert np.max(np.abs(y[:, -SR // 2:])) < 1e-5


@pytest.mark.parametrize(("effect", "params"), [
    ("deess", {"hz": 24000}), ("deess", {"max_db": float("nan")}), ("deess", {"foo": 1}),
    ("pitch_correct", {"scale": []}), ("pitch_correct", {"scale": [1.5]}), ("pitch_correct", {"key": "Hm"}),
    ("pitch_correct", {"scale": "typo"}), ("pitch_correct", {"amount": True}), ("vocal_level", {"floor_db": None}),
    ("vocal_level", {"max_gain_db": float("inf")}), ("vocal_double", {"mix": 2}), ("vocal_double", {"delay_ms": -1}),
    ("harmony", {"keep_formants": "no"}), ("harmony", {"semitones": 25}), ("typo", {}), ("deess", {"x": None}),
])
def test_validate_on_empty_input(effect, params):
    with pytest.raises(RocciaError):
        vocal.apply(np.zeros((2, 0)), effect, params)


def test_deess_targets_sibilants_and_preserves_low_band():
    low = tone(230)
    high = tone(8000)
    x = low + high
    x[1] *= .5
    y = vocal.deess(x, max_db=8)
    sl = slice(SR // 4, 3 * SR // 4)
    for part, db in ((high, -8), (low, 0)):
        ratio = np.dot(y[0, sl], part[0, sl]) / np.dot(x[0, sl], part[0, sl])
        assert 20 * np.log10(ratio) == pytest.approx(db, abs=.05)
    assert np.allclose(y[0], y[1] * 2)
    quiet = .001 * high
    assert np.array_equal(vocal.deess(quiet), quiet)


def test_level_limits_gain_and_leaves_the_room_floor_alone():
    x = np.concatenate([tone(300, amplitude=a) for a in (.0001, .02, .5)], axis=1)
    y = vocal.vocal_level(x, max_gain_db=5)
    for i, db in enumerate((0, 5, -5)):
        sl = slice(i * SR + SR // 4, i * SR + 3 * SR // 4)
        assert 20 * np.log10(y[:, sl].std() / x[:, sl].std()) == pytest.approx(db, abs=.01)


def test_pitch_correct_follows_the_scale_and_respects_consonants():
    consonant = np.random.default_rng(42).normal(0, .05, (2, SR // 2))
    x = np.concatenate((tone(215), consonant, tone(251)), axis=1)
    y = vocal.pitch_correct(x, key="A", scale="minor", amount=1., retune_ms=0)
    assert frequency(y[:, :SR]) == pytest.approx(220, abs=.6)
    assert frequency(y[:, -SR:]) == pytest.approx(247, abs=.6)
    assert np.array_equal(y[:, SR + 2000:SR + SR // 2 - 2000], consonant[:, 2000:-2000])
    assert np.max(np.abs(y)) <= np.max(np.abs(x)) + 1e-8
    assert np.array_equal(vocal.pitch_correct(x, amount=0), x)
    # A-only custom scale, bounded to 30 cents even when the input is much further away.
    assert frequency(vocal.pitch_correct(tone(240), key="A", scale=[0], max_cents=30, amount=1)) == pytest.approx(236, abs=.6)


def test_harmony_and_double_can_be_exported_wet_only():
    x = tone(220)
    y = vocal.harmony(x, semitones=7, mix=1)
    assert frequency(y) == pytest.approx(330, abs=1.)
    z = vocal.vocal_double(x, delay_ms=20, cents=0, mix=1)
    assert np.flatnonzero(z[0])[0] == pytest.approx(SR * .020 * .86, abs=2)
    assert np.flatnonzero(z[1])[0] == pytest.approx(SR * .020 * 1.14, abs=2)
    assert not np.array_equal(z[0], z[1])
    assert np.array_equal(vocal.vocal_double(x, mix=0), x)
    assert np.array_equal(vocal.harmony(x, mix=0), x)


def test_sustained_harmony_keeps_its_level_across_the_block_join():
    x = np.pad(tone(220, seconds=2), ((0, 0), (7 * SR, 0)))
    y = vocal.harmony(x, semitones=7, mix=1)
    levels = y[0, 8 * SR - SR // 10:8 * SR + SR // 5].reshape(-1, SR // 100).std(axis=1)
    assert levels.min() > .75 * levels.max()


def test_vocal_processors_are_available_as_stems_and_track_inserts(tmp_path):
    from roccia_music.core.audio import load, save
    from roccia_music.core.manifest import read_manifest
    from roccia_music.engine.inserts import chain
    from roccia_music.fx.api import fx_apply

    path = save(tone(215, seconds=.4), str(tmp_path / "take.wav"))
    x = load(path)
    original = x.copy()
    for name in vocal.PROCESSORS:
        steps = [{"effect": name, "params": {}}]
        chain(steps, bpm=100, frames=x.shape[1])
        y = chain(steps, bpm=100, x=x)
        rendered = fx_apply(path, name, str(tmp_path / f"{name}.wav"))
        assert read_manifest(rendered["path"])["params"]["effect"] == name
        assert np.allclose(load(rendered["path"]), y, atol=2e-6)
    assert np.array_equal(load(path, cache=False), original)
