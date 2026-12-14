"""fx.stretch: length and pitch independent, every engine, Paulstretch, fx_apply wiring."""
import numpy as np
import pytest

from roccia_music.core import SR, save
from roccia_music.core.audio import load
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest
from roccia_music.fx import api
from roccia_music.fx import stretch as S
from roccia_music.fx.pitched import detect_pitch

ENGINES = ["auto", "pedalboard", "numpy", "wsola", "pv",
           pytest.param("signalsmith", marks=pytest.mark.skipif(not S.backends()["signalsmith"],
                                                                reason="python-stretch not installed"))]


def _sine(hz=440.0, seconds=1.0):
    t = np.arange(int(seconds * SR)) / SR
    return np.stack([0.5 * np.sin(2 * np.pi * hz * t)] * 2)


def _drums(hits=8, gap_s=0.25):
    rng = np.random.default_rng(0)
    y = np.zeros((2, int((hits * gap_s + 0.25) * SR)))
    L = int(0.08 * SR)
    for k in range(hits):
        i = int((0.05 + k * gap_s) * SR)
        y[:, i:i + L] += rng.standard_normal(L) * np.exp(-np.arange(L) / SR / 0.015) * 0.6
    return y


def _onsets(y):
    """Count of attacks: jumps of > 9 dB in 10 ms, merged within 60 ms."""
    m = np.abs(y).mean(0)
    h = SR // 100
    nb = len(m) // h
    e = 20 * np.log10(np.sqrt((m[:nb * h].reshape(nb, h) ** 2).mean(1)) + 1e-6)
    idx = np.where((np.diff(e) > 9) & (e[1:] > e.max() - 30))[0]
    out = []
    for i in idx:
        if not out or i - out[-1] > 6:
            out.append(i)
    return len(out)


def test_backends_report():
    b = S.backends()
    assert b["numpy"] is True and b["auto"] in ("signalsmith", "pedalboard", "numpy")
    assert set(S.QUALITIES) <= set(b["qualities"])


@pytest.mark.parametrize("quality", ENGINES)
def test_stretch_2x_keeps_pitch_and_length(quality):
    x = _sine(440, 1.0)
    y = S.stretch(x, 2.0, quality=quality)
    assert y.shape == (2, 2 * SR)
    assert abs(y.shape[1] - 2 * x.shape[1]) <= 0.01 * 2 * x.shape[1]
    assert abs(detect_pitch(y, from_s=0.3, to_s=1.7) - 69) * 100 < 5


@pytest.mark.parametrize("quality", ENGINES)
def test_pitch_shift_keeps_length(quality):
    x = _sine(440, 1.0)
    y = S.pitch_shift(x, 7, quality=quality)
    assert abs(y.shape[1] - x.shape[1]) <= 0.01 * x.shape[1]
    assert abs(detect_pitch(y, from_s=0.2, to_s=0.8) - 76) * 100 < 5


@pytest.mark.parametrize("quality", ["auto", "pedalboard", "numpy", "wsola"])
def test_drum_loop_keeps_transients(quality):
    x = _drums()
    n0 = _onsets(x)
    assert n0 == 8
    for r in (1.5, 0.7):
        y = S.stretch(x, r, quality=quality)
        assert y.shape[1] == round(x.shape[1] * r)
        assert _onsets(y) == n0


def test_numpy_picks_wsola_for_drums_and_pv_for_tones():
    assert S._is_percussive(_drums(), SR)
    assert not S._is_percussive(_sine(), SR)


def test_formants_and_bpm():
    x = _sine(440, 1.0)
    y = S.pitch_shift(x, 5, keep_formants=True, quality="numpy")
    assert y.shape == x.shape and abs(detect_pitch(y, from_s=0.2, to_s=0.8) - 74) * 100 < 5
    y = S.stretch_to_bpm(x, 120, 140)
    assert y.shape[1] == round(SR * 120 / 140)
    assert S.stretch(x, 1.0).shape == x.shape
    with pytest.raises(RocciaError):
        S.stretch(x, 2.0, quality="nope")


def test_paulstretch_length_and_determinism():
    x = _sine(330, 0.5)
    y = S.paulstretch(x, 8.0)
    assert y.shape == (2, 8 * x.shape[1])
    assert np.isfinite(y).all() and 0.1 < np.abs(y).max() <= 0.5 + 1e-9
    assert np.array_equal(y, S.paulstretch(x, 8.0))
    assert abs(detect_pitch(y, from_s=1.0, to_s=3.0) - (69 + 12 * np.log2(330 / 440))) < 0.1
    with pytest.raises(RocciaError):
        S.paulstretch(x, 0.5)


def test_fx_apply_effects(tmp_path):
    src = save(_sine(440, 1.0), str(tmp_path / "s.wav"))
    r = api.fx_apply(src, "stretch", str(tmp_path / "a.wav"), {"to_bpm": 60}, bpm=120)
    assert r["duration_s"] == pytest.approx(2.0, abs=0.01) and read_manifest(r["path"])["bpm"] == 60
    r = api.fx_apply(src, "stretch", str(tmp_path / "b.wav"), {"to_length_s": 1.5, "quality": "numpy"})
    assert r["duration_s"] == pytest.approx(1.5, abs=0.01)
    r = api.fx_apply(src, "pitch_shift", str(tmp_path / "c.wav"), {"semitones": -12})
    y = load(r["path"])
    assert r["duration_s"] == pytest.approx(1.0, abs=0.01) and abs(detect_pitch(y, from_s=0.2, to_s=0.8) - 57) < 0.05
    r = api.fx_apply(src, "paulstretch", str(tmp_path / "d.wav"), {"factor": 4})
    assert r["duration_s"] == pytest.approx(4.0, abs=0.01)
    r = api.fx_apply(src, "tune_to", str(tmp_path / "e.wav"), {"target": "E5", "root": "A4", "keep_length": True})
    assert r["duration_s"] == pytest.approx(1.0, abs=0.01)
    assert abs(detect_pitch(load(r["path"]), from_s=0.2, to_s=0.8) - 76) < 0.05
    with pytest.raises(RocciaError):
        api.fx_apply(src, "stretch", str(tmp_path / "f.wav"), {"ratio": 2, "to_bpm": 100})
    with pytest.raises(RocciaError):
        api.fx_apply(src, "stretch", str(tmp_path / "g.wav"), {"to_bpm": 100})


def test_auto_falls_back_without_optional_engines(monkeypatch):
    x = _sine(440, 0.5)
    monkeypatch.setattr(S, "_has_signalsmith", lambda: False)
    assert S.backends()["auto"] == "pedalboard"
    with pytest.raises(RocciaError):
        S.stretch(x, 2.0, quality="signalsmith")
    monkeypatch.setattr(S, "_has_pedalboard", lambda: False)
    assert S.backends()["auto"] == "numpy"
    y = S.stretch(x, 2.0)
    assert y.shape[1] == SR and abs(detect_pitch(y, from_s=0.2, to_s=0.8) - 69) * 100 < 5
