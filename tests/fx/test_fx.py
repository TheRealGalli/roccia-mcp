import os

import numpy as np
import pytest

from roccia_music.core import SR, save
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest, write_manifest
from roccia_music.fx import _dsp, api, design, space, time
from roccia_music.fx.pitched import detect_pitch, tune_to
from tests.fixtures.gen import tone


def _sine(hz, seconds, amp=0.5):
    t = np.arange(int(seconds * SR)) / SR
    y = amp * np.sin(2 * np.pi * hz * t)
    return np.stack([y, y])


def _centroid(x):
    m = x.mean(0)
    S = np.abs(np.fft.rfft(m))
    f = np.fft.rfftfreq(len(m), 1 / SR)
    return float((S * f).sum() / S.sum())


def test_detect_pitch_and_tune():
    assert abs(detect_pitch(tone(43.3, 1.0)) - 43.3) < 0.02
    assert detect_pitch(np.random.default_rng(0).standard_normal((2, SR))) is None
    y = tune_to(tone(50, 1.0), 55)
    assert abs(detect_pitch(y) - 55) < 0.03
    y = tune_to(tone(50, 1.0), 47, keep_length=True)
    assert abs(y.shape[1] - tone(50, 1.0).shape[1]) < 0.01 * SR and abs(detect_pitch(y, from_s=0.1) - 47) < 0.1


def test_lufs_reference():
    assert _dsp.lufs(_sine(997, 3.0, 0.1)) == pytest.approx(-20.0, abs=0.1)
    assert _dsp.lufs(np.zeros((2, SR))) == -99.0


def test_tape_stop_length_and_falling_pitch():
    x = _sine(440, 2.0)
    y = time.tape_stop(x, 1.0, start_s=0.5)
    assert y.shape[1] == int(1.5 * SR)
    p_early = detect_pitch(y, 50, 1000, 0.52, 0.70)
    p_late = detect_pitch(y, 50, 1000, 0.95, 1.15)
    assert p_early > p_late + 2
    assert np.abs(y[:, -10:]).max() < 1e-3


def test_riser_peaks_at_the_end():
    for src in (None, tone(67, 1.0)):
        y = design.riser(130, 2, source=src)
        assert y.shape[1] == int(round(2 * 4 * 60 / 130 * SR))
        env = np.abs(y).max(0)
        assert np.argmax(env) > 0.9 * len(env)


@pytest.mark.parametrize("kind", ["downlifter", "impact", "sub_drop", "drone"])
def test_generators_exact_length(kind):
    y = getattr(design, kind)(120, 2)
    assert y.shape == (2, 4 * SR) and np.isfinite(y).all() and 0.8 < np.abs(y).max() <= 1.0


def test_underwater_centroid_and_mono_lows():
    rng = np.random.default_rng(1)
    x = rng.standard_normal((2, 2 * SR)) * 0.2           # wide, bright stereo noise
    y = space.underwater(x, amount=1.0)
    assert y.shape[1] == x.shape[1] + 2 * SR
    assert _centroid(y[:, :x.shape[1]]) < 0.5 * _centroid(x)
    side = (y[0] - y[1]) / 2
    mid = (y[0] + y[1]) / 2
    lo = lambda s: np.abs(np.fft.rfft(s))[(np.fft.rfftfreq(len(s), 1 / SR) > 20) & (np.fft.rfftfreq(len(s), 1 / SR) < 90)]
    assert 20 * np.log10(np.sqrt(np.mean(lo(side) ** 2)) / np.sqrt(np.mean(lo(mid) ** 2))) < -25
    dive = space.underwater(x, amount={"from": 0, "to": 1}, reverb_mix=0)
    assert _centroid(dive[:, :SR // 2]) > _centroid(dive[:, int(1.5 * SR):2 * SR])


def _rt60(h):
    e = (h ** 2).sum(0)
    edc = np.cumsum(e[::-1])[::-1]
    edc_db = 10 * np.log10(edc / edc[0] + 1e-30)
    i5, i25 = np.argmax(edc_db < -5), np.argmax(edc_db < -25)
    return 3 * (i25 - i5) / SR                       # T20 extrapolated to 60 dB


def test_synthetic_irs():
    for kind in space.SYNTH_IRS:
        h = space.synthetic_ir(kind)
        assert h.shape[0] == 2 and np.isclose(np.sum(h ** 2) / 2, 1.0)
        assert np.array_equal(h, space.synthetic_ir(kind))              # deterministic
    for kind in ("room-small", "hall-large", "church", "plate-medium"):
        rt = space.PRESETS[kind]["rt60"]
        assert 0.6 * rt < _rt60(space.synthetic_ir(kind)) < 1.3 * rt, kind
    h = space.synthetic_ir("hall-large")
    assert np.corrcoef(h[0], h[1])[0, 1] < 0.5                        # wide
    g = space.synthetic_ir("gated-80s")
    assert g.shape[1] < 0.4 * SR


def test_convolution_reverb_with_file_ir(tmp_path):
    x = _sine(440, 0.5)
    y = space.convolution_reverb(x, "plate-short", mix=0.3, tail_s=1.0)
    assert y.shape[1] == x.shape[1] + SR
    p = save(space.synthetic_ir("chamber"), str(tmp_path / "my_ir.wav"))
    y2 = space.convolution_reverb(x, p, mix=0.3, tail_s=1.0)
    assert y2.shape == y.shape and np.abs(y2[:, x.shape[1] + 1000:]).max() > 1e-4


def test_gated_reverb_cut():
    x = np.zeros((2, SR // 10))
    x[:, 0] = 1.0
    y = space.gated_reverb(x, rt60_s=2.0, hold_s=0.2, release_s=0.05)
    assert y.shape[1] <= int(0.27 * SR) and np.abs(y[:, -10:]).max() < 1e-6 and np.abs(y[:, int(0.15 * SR)]).max() > 1e-4


def test_time_processors():
    x = tone(60, 1.0)
    assert time.stutter(x, 120, "1/16", 8).shape[1] == pytest.approx(SR, abs=2)
    assert time.stutter(x, 120, "1/8", 8, accelerate=True).shape[1] < SR
    r = time.reverse_swell(x, 1.5)
    assert r.shape[1] == x.shape[1] + int(1.5 * SR) and np.argmax(np.abs(r).max(0)) > 0.8 * r.shape[1]
    e = time.echo_throw(x, 120, repeats=4)
    assert e.shape[1] > x.shape[1]
    g = time.granular(x, 2.0, 0.1, 0.9, semitones=-12)
    assert g.shape[1] == 2 * SR and np.abs(g).max() > 0
    assert time.division_s("1/8d", 120) == pytest.approx(0.375)


def test_fx_apply_and_sound_design_tools(tmp_path):
    src = save(tone(55, 1.0), str(tmp_path / "in.wav"))
    write_manifest(src, "user", sources=[{"file": src, "licence": "CC0-1.0", "credit": "", "redistributable": True}])
    r = api.fx_apply(src, "convolution_reverb", str(tmp_path / "out" / "wet.wav"), params={"ir": "church", "mix": 0.3})
    m = read_manifest(r["path"])
    assert m["generator"] == "fx_apply" and m["sources"][0]["licence"] == "CC0-1.0"
    r = api.fx_apply(src, "underwater", str(tmp_path / "uw.wav"), params={"amount": {"from": 0, "to": 1}})
    assert os.path.exists(r["path"])
    with pytest.raises(RocciaError) as e:
        api.fx_apply(src, "nope", str(tmp_path / "x.wav"))
    assert "tape_stop" in e.value.hint
    r = api.sound_design("sub_drop", str(tmp_path / "sd.wav"), 130, bars=1, note="G1")
    m = read_manifest(r["path"])
    assert m["sources"][0]["licence"] == "CC0-1.0" and m["params"]["note"] == "G1"
    assert abs(detect_pitch(__import__("roccia_music.core", fromlist=["load"]).load(r["path"]), 30, 200, 1.0, 1.6) - 31) < 0.3
    r = api.sound_design("riser", str(tmp_path / "rs.wav"), 130, bars=1, source=src)
    srcs = read_manifest(r["path"])["sources"]
    assert any(s.get("file") == src for s in srcs)
    r = api.sound_design("stutter", str(tmp_path / "st.wav"), 130, source=src, params={"repeats": 4})
    assert os.path.exists(r["path"])


def test_limiter_makeup_does_not_raise_normalized_synth_loudness():
    x = np.tile(np.random.default_rng(42).standard_normal(SR * 2) * .05, (2, 1))
    # Cross the limiter threshold with one isolated peak, leaving the bed unchanged.
    for peak in (.5, .6, .9):
        x[:, 4200] = peak
        y = _dsp.normalize_loudness(x, -16, -1, 4)
        assert _dsp.lufs(y) == pytest.approx(-16, abs=.2)
        assert np.max(np.abs(y)) <= 10 ** (-1 / 20)
    x[:, 4200] = 4
    quiet = _dsp.normalize_loudness(x, -16, -1, 4)
    assert _dsp.lufs(quiet) < -16.5
    assert np.max(np.abs(quiet)) <= 10 ** (-1 / 20)
