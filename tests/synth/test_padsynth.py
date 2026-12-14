import sys

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.core.notes import midi_to_hz
from roccia_music.synth.voices import padsynth as ps


def _peak_hz(x, f_guess, span=0.03):
    """energy centroid of the spectrum within +-3% of f_guess (PADsynth partials are Gaussian bands)."""
    m = x[0] if x.ndim == 2 else x
    S = np.abs(np.fft.rfft(m)) ** 2
    f = np.fft.rfftfreq(m.shape[0], 1 / SR)
    sel = (f > f_guess * (1 - span)) & (f < f_guess * (1 + span))
    return float(np.sum(f[sel] * S[sel]) / np.sum(S[sel]))


def test_presets_listed():
    ids = [p["id"] for p in ps.list_presets()]
    assert set(ids) == set(ps.PRESETS) and 3 <= len(ids) <= 6
    with pytest.raises(RocciaError):
        ps.table(60, "nope")


@pytest.mark.parametrize("preset", sorted(ps.PRESETS))
def test_table_loops_and_is_clean(preset):
    t = ps.table(57, preset, seed=3)
    assert t.shape == (2, 1 << 18)
    assert np.isfinite(t).all() and np.max(np.abs(t)) <= 1.0
    seam = np.abs(t[:, 0] - t[:, -1])                        # wrap-around step vs the typical adjacent step
    typical = np.abs(np.diff(t, axis=1))
    assert np.all(seam <= np.percentile(typical, 99.9, axis=1) + 1e-9)
    tiny = (t != 0) & (np.abs(t) < 1e-15)
    assert not tiny.any()


def test_loop_seam_is_periodic():
    t = ps.table(45, "strings", seed=1, size_log2=16)
    # a periodic signal's FFT-based derivative estimate at the seam equals the actual wrap step
    d = np.diff(np.concatenate([t[0], t[0][:1]]))
    assert abs(d[-1]) <= 6 * np.std(d)


@pytest.mark.parametrize("preset,midi", [("glass", 69), ("warm_saw", 48), ("hollow", 60), ("strings", 64.5)])
def test_pitch_accuracy(preset, midi):
    t = ps.table(midi, preset, seed=0, bw_cents=4.0)
    f0 = midi_to_hz(midi)
    got = _peak_hz(t, f0)
    assert abs(1200 * np.log2(got / f0)) < 5.0
    # partials at harmonics: the 2nd harmonic band is where it should be too
    got2 = _peak_hz(t, 2 * f0)
    assert abs(1200 * np.log2(got2 / (2 * f0))) < 5.0


def test_spectral_peaks_at_harmonics():
    f0 = midi_to_hz(48)
    t = ps.table(48, "warm_saw", seed=0, bw_cents=4.0)
    S = np.abs(np.fft.rfft(t[0])) ** 2
    f = np.fft.rfftfreq(t.shape[1], 1 / SR)
    on = sum(S[np.abs(f - k * f0) < 0.01 * k * f0].sum() for k in range(1, 9))
    off = sum(S[np.abs(f - (k + 0.5) * f0) < 0.01 * k * f0].sum() for k in range(1, 9))
    assert on > 1000 * off


def test_deterministic_by_seed():
    a = ps.table(60, "choir_ah", seed=5, size_log2=15)
    b = ps.table(60, "choir_ah", seed=5, size_log2=15)
    c = ps.table(60, "choir_ah", seed=6, size_log2=15)
    assert np.array_equal(a, b) and not np.allclose(a, c)
    ps._table_cached.cache_clear()
    assert np.array_equal(a, ps.table(60, "choir_ah", seed=5, size_log2=15))


def test_stereo_width():
    mono = ps.table(60, "strings", seed=0, size_log2=15, width=0.0)
    wide = ps.table(60, "strings", seed=0, size_log2=15, width=1.0)
    assert np.allclose(mono[0], mono[1])
    assert abs(np.corrcoef(wide)[0, 1]) < 0.2


def test_render_notes_length_peak_determinism():
    notes = [(0.0, 48, 0.6, 0.8), (0.2, 55, 0.4), (0.2, 60, 0.4, 1.0)]
    a = ps.render_notes(notes, "warm_saw", seed=2, release_s=0.3, size_log2=16)
    b = ps.render_notes(notes, "warm_saw", seed=2, release_s=0.3, size_log2=16)
    assert np.array_equal(a, b)
    assert a.shape[0] == 2 and abs(a.shape[1] - int(round(0.9 * SR))) <= 2
    assert np.isfinite(a).all() and 0 < np.max(np.abs(a)) <= 1.0
    assert np.max(np.abs(a[:, -10:])) < 1e-3                     # released to silence
    with pytest.raises(RocciaError):
        ps.render_notes([(0.0, 60, 0.0)], "glass")


def test_build_sfz_plays_through_sampler(tmp_path):
    from roccia_music.instruments.sampler import Instrument, render_notes
    out = ps.build_sfz("glass", str(tmp_path / "glass"), seed=0, step_st=12, lo=60, hi=72, size_log2=14,
                       register_as="pad-glass-test")
    assert out["registered"] == "pad-glass-test" and len(out["samples"]) == 2
    s0 = out["samples"][0]
    assert (s0["lokey"], s0["hikey"], out["samples"][1]["lokey"], out["samples"][1]["hikey"]) == (0, 65, 66, 127)
    x, sr = sf.read(str(tmp_path / "glass" / s0["file"]), always_2d=True)
    assert sr == SR and sf.info(str(tmp_path / "glass" / s0["file"])).subtype == "PCM_24"
    a, b = s0["loop_start"], s0["loop_end"]
    assert b - a + 1 == 1 << 14 and x.shape[0] == b + 1
    assert np.all(np.abs(x[b] - x[a - 1]) < 1e-4)            # sample before loop start == loop end (periodic)
    text = open(out["sfz"]).read()
    assert "loop_mode=loop_continuous" in text and ("/" + "Users/") not in text
    inst = Instrument(out["sfz"])
    y, pad = render_notes(inst, [(0.0, 64, 1.0, 0.8)], 1.2)
    assert np.isfinite(y).all() and np.max(np.abs(y)) > 0.01


@pytest.mark.skipif(sys.platform != "darwin" and not sys.platform.startswith("linux"), reason="ru_maxrss")
def test_ram_under_200mb():
    import resource                                               # Unix only (the skipif keeps Windows out)
    before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    ps._table_cached.cache_clear()
    for m in (24, 60, 96):
        ps.table(m, "air", seed=9)
    after = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    unit = 1 if sys.platform == "darwin" else 1024                # bytes on macOS, KiB on Linux
    assert (after - before) * unit < 200e6


def test_wide_spectrum_matches_brute_force_and_is_fast():
    """the coarse-grid path for wide Gaussians ("air") matches a direct sum and keeps one bar < 0.5 s."""
    import time
    f0 = midi_to_hz(48)
    p = ps.PRESETS["air"]
    amps = ps.harmonic_profile("air", f0)
    N = 1 << 18
    hz = SR / N
    ref = np.zeros(N // 2 + 1)
    base = (2 ** (p["bw_cents"] / 1200) - 1) * f0
    for i, A in enumerate(amps):
        k = i + 1
        bw = max(base * k ** p["bw_scale"] / hz, 1.5)
        c = k * f0 / hz
        lo, hi = max(1, int(c - 4 * bw)), min(N // 2, int(c + 4 * bw) + 1)
        if A > 1e-6 and lo < hi:
            x = (np.arange(lo, hi) - c) / bw
            ref[lo:hi] += A * np.exp(-x * x) / bw
    got = ps.spectrum(f0, amps, p["bw_cents"], p["bw_scale"])
    assert np.max(np.abs(got - ref)) < 0.01 * ref.max()
    assert abs(np.sum(got ** 2) / np.sum(ref ** 2) - 1) < 1e-3
    ps._table_cached.cache_clear()
    t = time.perf_counter()
    ps.render_notes([(0.0, m, 2.0) for m in (36, 48, 55, 60, 64)], "air", seed=3)
    assert time.perf_counter() - t < 1.0                          # ~0.2 s on the dev Mac; slack for CI
