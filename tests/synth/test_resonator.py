import math

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.core.notes import midi_to_hz
from roccia_music.synth.voices import resonator


def _f0(x: np.ndarray, lo: float, hi: float) -> float:
    """strongest spectral peak between lo and hi Hz (Hann, zero-padded, parabolic interpolation)"""
    n = len(x)
    nfft = 1 << (int(math.log2(n)) + 4)
    s = np.abs(np.fft.rfft(x * np.hanning(n), nfft))
    f = np.fft.rfftfreq(nfft, 1 / SR)
    i0, i1 = np.searchsorted(f, lo), np.searchsorted(f, hi)
    i = i0 + int(np.argmax(s[i0:i1]))
    a, b, c = np.log(s[i - 1:i + 2] + 1e-30)
    return float(f[i] + 0.5 * (a - c) / (a - 2 * b + c) * (f[1] - f[0]))


def _cents(f, ref):
    return 1200 * math.log2(f / ref)


def _ok(x, n):
    assert x.shape == (2, n)
    assert np.all(np.isfinite(x))
    assert np.max(np.abs(x)) <= 1.0


@pytest.mark.parametrize("midi", [40, 57, 69, 84])
def test_karplus_pitch(midi):
    ref = midi_to_hz(midi)
    x = resonator.karplus(midi, seconds=1.0, decay_s=3.0, brightness=0.6)
    _ok(x, SR)
    f = _f0(x[0, SR // 4:], ref * 0.8, ref * 1.2)
    assert abs(_cents(f, ref)) < 5


@pytest.mark.parametrize("partials", ["harmonic", "bar", "plate", "bell"])
def test_modal_pitch(partials):
    ref = midi_to_hz(60)
    x = resonator.modal("C4", seconds=1.0, partials=partials, decay_s=2.0)
    _ok(x, SR)
    f = _f0(x.mean(0), ref * 0.95, ref * 1.05)
    assert abs(_cents(f, ref)) < 5


def test_determinism_and_seed():
    a = resonator.render("pluck", "E3", seconds=0.5, seed=3)
    b = resonator.render("pluck", "E3", seconds=0.5, seed=3)
    c = resonator.render("pluck", "E3", seconds=0.5, seed=4)
    assert np.array_equal(a, b)
    assert not np.array_equal(a, c)


def _t60(x):
    """decay time from the slope of the RMS envelope in dB (20 ms frames)"""
    m = x.mean(0)
    k = SR // 50
    e = 20 * np.log10(np.sqrt(np.mean(m[: len(m) // k * k].reshape(-1, k) ** 2, 1)) + 1e-12)
    t = (np.arange(len(e)) + 0.5) * k / SR
    sel = (t > 0.2) & (e > e.max() - 50)
    slope = np.polyfit(t[sel], e[sel], 1)[0]
    return -60 / slope


@pytest.mark.parametrize("engine", ["karplus", "modal"])
def test_decay_follows_damping(engine):
    fn = resonator.karplus if engine == "karplus" else resonator.modal
    kw = {"brightness": 0.3} if engine == "karplus" else {"brightness": 0.0}
    short = _t60(fn("A3", seconds=1.5, decay_s=0.5, **kw))
    long = _t60(fn("A3", seconds=1.5, decay_s=1.5, **kw))
    assert 0.35 < short < 0.65
    assert 1.1 < long < 1.9


def test_any_sample_excitation():
    rng = np.random.default_rng(0)
    hit = rng.normal(0, 1, (2, SR // 10)) * np.exp(-np.arange(SR // 10) / 600)
    ref = midi_to_hz(52)
    for fn in (resonator.karplus, resonator.modal):
        x = fn("E3", seconds=0.8, excite=hit, decay_s=2.0)
        _ok(x, int(0.8 * SR))
        f = _f0(x.mean(0)[SR // 5:], ref * 0.9, ref * 1.1)
        assert abs(_cents(f, ref)) < 5


def test_presets_and_multisample():
    for name in resonator.PRESETS:
        _ok(resonator.render(name, "G3", seconds=0.3), int(0.3 * SR))
    ms = resonator.render_multisample("marimba", notes=[48, "C5"], seconds=0.2)
    assert sorted(ms) == [48.0, 72.0]


def test_errors_and_silence():
    with pytest.raises(RocciaError):
        resonator.render("nope")
    with pytest.raises(RocciaError):
        resonator.karplus("C9")
    with pytest.raises(RocciaError):
        resonator.modal("C4", excite=np.zeros(100))
    x = resonator.karplus("A1", seconds=0.3, normalize=False)
    assert np.max(np.abs(x)) <= 1.0
    assert not np.any((x != 0) & (np.abs(x) < 1e-30))


@pytest.mark.parametrize("name,note", [("tuned_chop", "B7"), ("tuned_chop", "C4"), ("marimba", "C4"),
                                       ("plate_gong", "C4"), ("bell", "C1")])
def test_no_dc_and_centred_stereo(name, note):
    x = resonator.render(name, note, seconds=2.0)
    assert np.abs(x.mean(1)).max() < 5e-3                 # no DC build-up in the loop / mallet
    rms = np.sqrt((x ** 2).mean(1))
    assert abs(20 * np.log10(rms[0] / rms[1])) < 6       # the note itself sits in the centre
