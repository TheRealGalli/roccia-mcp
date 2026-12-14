import struct

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.core.notes import midi_to_hz
from roccia_music.synth.voices import wavetable as wt


def _f0(x, f_guess):
    """fundamental by zero-padded FFT + parabolic interpolation around the expected peak"""
    m = x[0] if x.ndim == 2 else x
    n = 1 << 20
    S = np.abs(np.fft.rfft(m * np.hanning(m.shape[0]), n))
    f = np.fft.rfftfreq(n, 1 / SR)
    sel = np.nonzero((f > f_guess * 0.97) & (f < f_guess * 1.03))[0]
    k = sel[np.argmax(S[sel])]
    a, b, c = np.log(S[k - 1:k + 2] + 1e-30)
    return float((k + 0.5 * (a - c) / (a - 2 * b + c)) * SR / n)


@pytest.mark.parametrize("recipe", sorted(wt.RECIPES) + ["plaits_bank1", "plaits_bank2"])
def test_recipe_tables_clean_and_bandlimited(recipe):
    t = wt.recipe_table(recipe, frames=16, max_harmonic=256)
    assert t.shape[1] == wt.FRAME and t.shape[0] in (16, 64)
    assert np.isfinite(t).all()
    assert np.allclose(np.max(np.abs(t), axis=1), 1.0)
    chk = wt.bandlimit_check(t, 256)
    assert chk["ok"], chk
    assert chk["highest_harmonic"] <= 256


def test_recipe_morphs_dark_to_bright():
    t = wt.recipe_table("harmonic_sweep", frames=32)
    c = [wt.spectral_centroid(f) for f in t]
    assert c[0] < 1.01 and c[-1] > 2.5 and np.all(np.diff(c) > -1e-6)


def test_unknown_inputs():
    with pytest.raises(RocciaError):
        wt.recipe_table("nope")
    with pytest.raises(RocciaError):
        wt.render([(0, 60, 0.1)], preset="nope")
    with pytest.raises(RocciaError):
        wt.recipe_table("pwm", frames=0)
    with pytest.raises(RocciaError):
        wt.render([(0, 60, -1)])


@pytest.mark.parametrize("fmt", ["int16", "float32"])
def test_wt_header_and_round_trip(tmp_path, fmt):
    t = wt.recipe_table("pwm", frames=24)
    p = wt.write_wt(tmp_path / "x.wt", t, fmt=fmt, metadata="<source>pwm</source>")
    b = open(p, "rb").read()
    assert b[:4] == b"vawt"
    size, nf, flags = struct.unpack("<IHH", b[4:12])
    assert (size, nf) == (2048, 24)
    w = 2 if fmt == "int16" else 4
    assert bool(flags & 0x04) == (fmt == "int16") and flags & 0x10
    assert b[12 + size * nf * w:].endswith(b"</wtmeta>\x00")
    r, info = wt.read_wt(p)
    assert r.shape == (24, 2048) and info["format"] == fmt and info["metadata"] == "<wtmeta><source>pwm</source></wtmeta>"
    if fmt == "float32":
        assert np.array_equal(r, t.astype(np.float32).astype(np.float64))
    else:
        q = np.round(t / np.max(np.abs(t)) * 32767) / 32767
        assert np.array_equal(r, q) and np.max(np.abs(r - t)) < 2e-5
    assert np.max(np.abs(r.mean(axis=1))) < 1e-4            # no DC after quantisation either


def test_wt_rejects_bad(tmp_path):
    with pytest.raises(RocciaError):
        wt.write_wt(tmp_path / "a.wt", np.zeros((4, 1000)))
    (tmp_path / "b.wt").write_bytes(b"RIFF0000")
    with pytest.raises(RocciaError):
        wt.read_wt(tmp_path / "b.wt")


def test_cycles_table_from_wavs(tmp_path):
    rng = np.random.default_rng(0)
    n = 600
    ph = np.arange(n) / n
    for i, h in enumerate([1, 3, 8, 20, 40]):                 # cycles of rising brightness, random rotation + DC
        x = sum(np.sin(2 * np.pi * k * ph) / k for k in range(1, h + 1)) + 0.2
        sf.write(tmp_path / f"c{4 - i}.wav", np.roll(x, int(rng.integers(n))) * 0.5, 44100, subtype="PCM_16")
    sf.write(tmp_path / "dup.wav", np.sin(2 * np.pi * ph) * 0.4 + 0.2, 44100, subtype="PCM_16")
    t, info = wt.cycles_table(tmp_path, frames=16)
    assert t.shape == (16, 2048) and info["skipped"] == 1
    assert np.all(np.diff(info["centroids"]) >= 0)
    assert wt.bandlimit_check(t)["ok"]
    c = [wt.spectral_centroid(f) for f in t]
    assert c[0] < c[-1]
    # phase alignment: neighbouring frames correlate (smooth morph)
    corr = [np.dot(t[i], t[i + 1]) / np.linalg.norm(t[i]) / np.linalg.norm(t[i + 1]) for i in range(15)]
    assert min(corr) > 0.5


@pytest.mark.parametrize("preset", sorted(wt.PRESETS))
def test_presets_render_clean_and_deterministic(preset):
    notes = [(0.0, 48, 0.25, 0.9), (0.2, "G3", 0.2)]
    a = wt.render(notes, preset=preset, seed=5, tail_s=0.1)
    b = wt.render(notes, preset=preset, seed=5, tail_s=0.1)
    assert a.shape == (2, int(round(0.5 * SR)) + 1)
    assert np.array_equal(a, b)
    assert np.isfinite(a).all() and np.max(np.abs(a)) <= 1.0 and np.max(np.abs(a)) > 0.01
    assert not ((a != 0) & (np.abs(a) < 1e-15)).any()
    if wt.PRESETS[preset]["unison"] > 1:
        assert not np.array_equal(a, wt.render(notes, preset=preset, seed=6, tail_s=0.1))


@pytest.mark.parametrize("recipe,pos,midi", [("harmonic_sweep", 0.3, 57), ("pwm", 0.0, 45), ("sync", 0.0, 64.5),
                                             ("formant", 0.0, 50)])
def test_pitch_accuracy(recipe, pos, midi):
    t = wt.recipe_table(recipe, frames=16)
    x = wt.render([(0, midi, 0.8)], preset=None, table=t, position=pos, adsr=(0.01, 0.1, 1.0, 0.01), tail_s=0)
    f0 = midi_to_hz(midi)
    assert abs(1200 * np.log2(_f0(x, f0) / f0)) < 5.0


def test_no_alias_high_note():
    x = wt.render([(0, 100, 0.3)], preset=None, table=wt.recipe_table("pwm", 16), position=0.0, tail_s=0)
    S = np.abs(np.fft.rfft(x[0] * np.hanning(x.shape[1])))
    f = np.fft.rfftfreq(x.shape[1], 1 / SR)
    f0 = midi_to_hz(100)
    harm = np.abs(f / f0 - np.round(f / f0)) * f0 < 30          # bins near harmonics of f0
    assert S[~harm].max() < 1e-3 * S.max()


def test_table_from_file_and_stereo_width(tmp_path):
    p = wt.write_wt(tmp_path / "s.wt", wt.recipe_table("sync", 16))
    x = wt.render([(0, 48, 0.2)], preset="pwm_pad", table=p, tail_s=0.05)
    assert x.shape[0] == 2 and not np.allclose(x[0], x[1])
    m = wt.render([(0, 48, 0.2)], preset=None, table=p, tail_s=0.05)
    assert np.array_equal(m[0], m[1])


def test_no_alias_low_note_bright_table():
    """low notes of a full-band table: linear-interpolation images must stay far down (oversampled mips)."""
    x = wt.render([(0, 24, 1.3, 1.0)], preset=None, table=wt.recipe_table("sync", 16, max_harmonic=1023),
                  position=1.0, adsr=(0.001, 0.01, 1.0, 0.01))[0, int(0.3 * SR):int(1.3 * SR)]
    k = np.arange(x.size) / (x.size - 1) * 2 * np.pi
    w = 0.35875 - 0.48829 * np.cos(k) + 0.14128 * np.cos(2 * k) - 0.01168 * np.cos(3 * k)
    S = np.abs(np.fft.rfft(x * w)) ** 2
    f = np.fft.rfftfreq(x.size, 1 / SR)
    f0 = midi_to_hz(24)
    harm = (np.abs(f / f0 - np.round(f / f0)) * f0 < 5) | (f < 20)
    assert 10 * np.log10(S[~harm].sum() / S[harm].sum()) < -60


def test_note_cut_by_buffer_end_fades():
    x = wt.render([(0, 48, 0.5)], preset="sync_lead", tail_s=0)
    assert x.shape[1] == int(round(0.5 * SR)) + 1
    assert np.max(np.abs(x[:, -1])) < 1e-9 and np.max(np.abs(x[:, -3:])) < 0.02


def test_trisaw_sweep_has_no_jump():
    t = wt.recipe_table("trisaw", frames=64)
    corr = [np.dot(t[i], t[i + 1]) / np.linalg.norm(t[i]) / np.linalg.norm(t[i + 1]) for i in range(63)]
    assert min(corr) > 0.6


def test_preset_render_is_fast_and_cached():
    import time
    notes = [(i * 0.125, 48 + (i * 7) % 24, 0.12, 0.9) for i in range(16)]      # 1 bar of 16ths at 120 bpm
    wt.render(notes, preset="organ_bank")
    t0 = time.perf_counter()
    wt.render(notes, preset="organ_bank")
    assert time.perf_counter() - t0 < 0.5
    a = wt.recipe_table("pwm", 8)
    a[:] = 0                                              # callers get their own copy, never the cached one
    assert np.max(np.abs(wt.render([(0, 60, 0.1)], preset="pwm_pad"))) > 0.01
