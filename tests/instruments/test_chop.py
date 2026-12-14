"""Chop / slice / resample (instruments.chop) on short synthetic audio generated here (CC0, nothing recorded)."""
import os

import numpy as np
import pytest

from roccia_music.core import SR, save
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest
from roccia_music.fx.pitched import detect_pitch
from roccia_music.instruments import api, chop
from roccia_music.instruments.sampler import Instrument, render_notes
from tests.fixtures.gen import tone


def _break(bpm: float = 120.0, hits: int = 8, seed: int = 0) -> np.ndarray:
    """`hits` drum-like clicks (pitch-dropping sine + noise burst) one beat apart; length = hits beats."""
    rng = np.random.default_rng(seed)
    step = 60.0 / bpm
    n = int(round(hits * step * SR))
    y = np.zeros(n)
    L = int(0.08 * SR)
    t = np.arange(L) / SR
    for k in range(hits):
        i = int(round(k * step * SR))
        c = (0.5 * rng.standard_normal(L) + np.sin(2 * np.pi * (60 + 150 * np.exp(-t / 0.01)) * t)) * np.exp(-t / 0.015)
        y[i:i + L] += 0.8 * c[:n - i] * (1.0 if k % 2 == 0 else 0.6)
    return np.stack([y, y])


def test_break_onsets_and_bpm():
    x = _break(120, 8)
    on = chop.detect_onsets(x)
    assert len(on) == 8
    assert np.max(np.abs(on - np.round(np.arange(8) * 0.5 * SR))) < 0.002 * SR
    est = chop.estimate_bpm(x, onsets=on)
    assert abs(est["bpm"] - 120) <= 1
    s = chop.slice_audio(x, "onsets", onsets=on)
    assert len(s) == 8 and all(not r["silent"] for r in s)


@pytest.mark.parametrize("bpm", [90.0, 140.0, 170.0])
def test_bpm_other_tempi(bpm):
    assert abs(chop.estimate_bpm(_break(bpm, 8))["bpm"] - bpm) <= 1


@pytest.mark.parametrize("division,count", [("1/4", 8), ("1/8", 16), ("1/16", 32)])
def test_grid_slice_count(division, count):
    s = chop.slice_audio(_break(120, 8), "grid", bpm=120, division=division)
    assert len(s) == count
    assert all(abs(r["start"] - k * (r["end"] - r["start"])) <= 0.001 * SR + 1 for k, r in enumerate(s[:4]))


def test_equal_and_transients_grid():
    x = _break(120, 8)
    assert len(chop.slice_audio(x, "equal", n=5)) == 5
    s = chop.slice_audio(x, "transients+grid", bpm=120, division="1/4")
    on = chop.detect_onsets(x)
    assert len(s) == 8 and all(abs(r["start"] - o) <= int(0.001 * SR) for r, o in zip(s, on, strict=True))
    with pytest.raises(RocciaError):
        chop.slice_audio(x, "nope")


def test_fades_no_clicks():
    """Slicing a loud continuous sine at arbitrary points: every slice starts and ends near zero and no sample jump
    exceeds twice the sine's own largest step (the 1 ms raised-cosine fade adds at most ~0.03; cuts without fades
    would jump by up to 0.9)."""
    n = int(2.0 * SR)
    t = np.arange(n) / SR
    y = 0.9 * np.sin(2 * np.pi * 220 * t)
    x = np.stack([y, y])
    bound = 2 * 0.9 * 2 * np.pi * 220 / SR     # ~0.052
    for mode, kw in (("equal", {"n": 7}), ("grid", {"bpm": 123.0, "division": "1/8"})):
        sl = chop.slice_audio(x, mode, **kw)
        assert len(sl) > 3
        for s in sl:
            a = s["audio"]
            assert np.abs(a[:, 0]).max() < 0.02 and np.abs(a[:, -1]).max() < 0.02
            padded = np.concatenate([np.zeros((2, 1)), a, np.zeros((2, 1))], axis=1)
            assert np.abs(np.diff(padded, axis=1)).max() <= bound


def test_kit_sfz_plays_each_slice(tmp_path):
    x = _break(120, 8)
    src = save(x, str(tmp_path / "break_120.wav"))
    r = api.sample_chop(src, str(tmp_path / "kit"), mode="onsets", root="C1")
    assert r["bpm"] == 120 and r["bpm_source"] == "estimated"
    assert len(r["slices"]) == 8 and [s["key"] for s in r["slices"]] == list(range(24, 32))
    assert os.path.exists(r["sfz"]) and os.path.exists(r["midi"])
    assert r["pattern_time_unit"] == "beats" and [p[0] for p in r["pattern"]] == pytest.approx(list(range(8)), abs=0.01)
    assert read_manifest(r["sfz"])["generator"] == "instruments.chop"
    inst = Instrument(r["sfz"], release_s=0.01)
    assert len(inst.zones) == 8
    for s in r["slices"]:
        y, P = render_notes(inst, [(0.0, s["key"], 0.2, 1.0)], 0.3, pad_s=0.0)
        assert np.abs(y).max() > 0.1, s
    # the pattern replays the break: hits land where they were
    out = api.instrument_render(r["sfz"], r["pattern"], str(tmp_path / "replay.wav"), bpm=r["bpm"], time_unit="beats",
                                style="none", tail_s=0.1)
    from roccia_music.core import load
    z = load(out["path"]).mean(axis=0)
    on = chop.detect_onsets(z)
    assert len(on) == 8 and np.max(np.abs(on - np.round(np.arange(8) * 0.5 * SR))) < 0.006 * SR


def test_chop_to_bpm_and_register(tmp_path):
    x = _break(120, 8)
    src = save(x, str(tmp_path / "b.wav"))
    r = api.sample_chop(src, str(tmp_path / "kit"), mode="grid", bpm=120, divisions="1/4", to_bpm=150, name="fast",
                        register_as="fast-break")
    assert r["bpm"] == 150 and r["instrument"] == "fast-break"
    assert [p[0] for p in r["pattern"]] == pytest.approx(list(range(8)), abs=0.02)   # still one hit per beat
    assert abs(r["slices"][-1]["start_s"] - 7 * 0.4) < 0.01                            # 7 beats at 150 bpm
    assert Instrument("fast-break").zones


def test_pitch_tags_and_resample(tmp_path):
    x = tone(57, seconds=1.0, decay_s=0.8)          # A3
    s = chop.tag_pitch(chop.slice_audio(x, "equal", n=1))
    assert s[0]["pitch_midi"] == pytest.approx(57, abs=0.05) and s[0]["pitch_note"] == "A3"
    src = save(x, str(tmp_path / "tone.wav"))
    r = api.sample_resample(src, str(tmp_path / "res"), "My Tone", low="C3", high="C5", step_st=3)
    assert r["instrument"] == "my-tone" and r["root_midi"] == pytest.approx(57, abs=0.05)
    inst = Instrument("my-tone")
    for midi in (60, 62):                           # sampled note and a transposed one
        y, P = render_notes(inst, [(0.0, midi, 0.6, 0.8)], 0.8, pad_s=0.0)
        f = detect_pitch(y, 60, 1000, 0.05, 0.5)
        assert f is not None and abs(f - midi) * 100 < 5, (midi, f)


def test_resample_unpitched_needs_root(tmp_path):
    rng = np.random.default_rng(1)
    noise = rng.standard_normal(int(0.3 * SR)) * np.exp(-np.arange(int(0.3 * SR)) / (0.05 * SR)) * 0.5
    src = save(np.stack([noise, noise]), str(tmp_path / "noise.wav"))
    with pytest.raises(RocciaError):
        api.sample_resample(src, str(tmp_path / "res"), "noise", low="C4", high="C5", step_st=6)
    r = api.sample_resample(src, str(tmp_path / "res"), "noise", low="C4", high="C5", step_st=6, root="C4")
    assert r["notes"] == [60, 66, 72] and len(r["files"]) == 3
