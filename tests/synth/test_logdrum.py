import math

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.synth.voices import logdrum as ld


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


def test_shape_length_determinism():
    notes = [("F1", 0, 0.5, 1.0), ("Ab1", 0.75, 0.25, 0.8), ("C2", 1.0, 0.5)]
    x = ld.logdrum(notes, bpm=120, tail_s=0.2)
    assert x.shape == (2, int(round((1.5 * 0.5 + 0.2) * SR)))
    assert x.dtype == np.float64 and np.isfinite(x).all() and np.max(np.abs(x)) <= 1.0
    assert np.array_equal(x, ld.logdrum(notes, bpm=120, tail_s=0.2))
    assert np.array_equal(x[0], x[1])
    assert not np.array_equal(x, ld.logdrum(notes, bpm=120, tail_s=0.2, seed=3))
    y = ld.logdrum(notes, bpm=120, length_beats=4, tail_s=0)
    assert y.shape[1] == int(round(4 * 0.5 * SR))


@pytest.mark.parametrize("preset", [None, "deep", "tube"])
def test_pitch_settles_on_the_note(preset):
    x = ld.logdrum([(45, 0, 2.0)], bpm=120, preset=preset, decay=3.0)[0]          # A2 = 110 Hz
    assert abs(_cents(_f0(x[int(0.12 * SR):int(0.6 * SR)], 90, 130), 110.0)) < 5
    c = ld.control([(45, 0, 2.0)], bpm=120, preset=preset)
    assert abs(_cents(c["hz"][int(0.1 * SR)], 110.0)) < 1                          # within ±10 cents by far


def test_drop_is_present():
    c = ld.control([(45, 0, 1.0, 1.0)], bpm=120, drop_st=16, drop_ms=30)
    hz = c["hz"]
    assert _cents(hz[0], 110.0) > 1500                                            # struck ~16 st above
    assert np.all(np.diff(hz[: int(0.05 * SR)]) <= 0)                             # falls monotonically
    assert np.mean(hz[: int(0.02 * SR)]) > 1.3 * 110.0
    # in the audio: zero-crossing rate in the first 20 ms is clearly higher than later on (knock off)
    x = ld.logdrum([(57, 0, 1.0)], bpm=120, preset=None, knock=0, partial=0, drive=0, tone=0, decay=2.0)[0]

    def zc_hz(seg):
        return np.count_nonzero(np.diff(np.signbit(seg))) / 2 / (len(seg) / SR)
    early, late = zc_hz(x[: int(0.02 * SR)]), zc_hz(x[int(0.1 * SR):int(0.3 * SR)])
    assert early > 1.4 * late and abs(_cents(late, 220.0)) < 30


def test_glide_slides_to_the_next_note():
    notes = [(45, 0, 0.6), (52, 0.5, 1.0)]                                       # overlap -> legato slide
    c = ld.control(notes, bpm=120, glide=0.08)
    n1 = int(0.25 * SR)
    hz = c["hz"]
    assert len(c["strikes"]) == 1                                                 # the slide is not re-struck
    assert 110.0 < hz[n1 + int(0.04 * SR)] < 164.8                                # halfway through the slide
    assert np.max(np.abs(np.diff(hz[n1 - 10:n1 + int(0.1 * SR)]))) < 1.0          # no jump
    assert abs(_cents(hz[n1 + int(0.1 * SR)], 164.81)) < 1
    x = ld.logdrum(notes, bpm=120, preset="deep", glide=0.08, decay=3.0)[0]
    assert abs(_cents(_f0(x[n1 + int(0.12 * SR):n1 + int(0.45 * SR)], 140, 190), 164.81)) < 5
    c2 = ld.control([(45, 0, 0.5), (52, 0.5, 1.0)], bpm=120, glide=0.08)          # touching -> re-struck, jumps
    assert len(c2["strikes"]) == 2 and c2["hz"][n1] > 164.81 * 2


@pytest.mark.parametrize("preset", sorted(ld.PRESETS))
def test_presets_finite_and_bounded(preset):
    x = ld.logdrum(ld.DEMO_PATTERN[:5], bpm=113, preset=preset)
    assert np.isfinite(x).all() and 0.05 < np.max(np.abs(x)) <= 1.0


def test_extremes_and_denormals():
    x = ld.logdrum(ld.DEMO_PATTERN, bpm=113, drive=1.0, wet=1.0, knock=1.0, partial=1.0, drop_st=36,
                   tone=1.0, formant_gain=10.0, tail_s=1.0)
    assert np.isfinite(x).all() and np.max(np.abs(x)) <= 1.0
    nz = np.abs(x[0][x[0] != 0])
    assert nz.size == 0 or nz.min() > 1e-30
    y = ld.logdrum([("C6", 0, 0.25, 127)], bpm=113, sr=44100)                     # high note, other sr, MIDI vel
    assert np.isfinite(y).all() and np.max(np.abs(y)) <= 1.0


def test_bad_input():
    with pytest.raises(RocciaError):
        ld.logdrum([("A1", 0)], bpm=120)
    with pytest.raises(RocciaError):
        ld.logdrum([("A1", 0, 0.25)], preset="nope")
    with pytest.raises(RocciaError):
        ld.logdrum([("A1", 0, 0.25)], cutoff=100)
    assert np.max(np.abs(ld.logdrum([], bpm=120, tail_s=0.1))) == 0.0


def test_strike_has_no_step_click():
    # the 2.7x partial must ramp in with the attack: no one-sample jump at a strike (knock noise off)
    notes = ld.DEMO_PATTERN
    for preset in ("classic", "knock"):
        x = ld.logdrum(notes, preset=preset, knock=0.0, drive=0.0)[0]
        d = np.abs(np.diff(x))
        strikes = [s for s, _ in ld.control(notes, preset=preset)["strikes"]]
        at = max(d[max(0, s - 1):s + 2].max() for s in strikes)
        assert at < 3 * np.percentile(d, 99.9)
