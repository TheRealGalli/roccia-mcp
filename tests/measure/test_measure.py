"""Measurements (acceptance A2 + the report functions). Light: short generated signals."""
import re
import subprocess

import numpy as np
import pytest

from roccia_music.core.audio import SR, save
from roccia_music.measure import BANDS
from roccia_music.measure.loudness import integrated_lufs, per_bar_db, short_term_lufs, true_peak_db
from roccia_music.measure.report import check_targets, compare, measure_mix
from roccia_music.measure.rhythm import bounce, tail_after_end
from roccia_music.measure.spectrum import band_balance, spectral_centroid
from roccia_music.measure.stereo import correlation, side_below_db, width_by_band


def _ffmpeg():
    try:
        from roccia_music.core.audio import ffmpeg
        return ffmpeg()
    except Exception:
        return None


def ffmpeg_ebur128(x):
    r = subprocess.run([_ffmpeg(), "-hide_banner", "-nostats", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-",
                        "-af", "ebur128=peak=true", "-f", "null", "-"],
                       input=np.ascontiguousarray(x.T, dtype=np.float32).tobytes(), capture_output=True)
    s = r.stderr.decode()
    s = s[s.rfind("Summary"):]
    return float(re.search(r"I:\s+(-?[\d.]+) LUFS", s).group(1)), float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", s).group(1))


T = np.arange(SR * 6) / SR


def signals():
    rng = np.random.default_rng(0)
    ph = T % 0.5
    kick = np.sin(2 * np.pi * np.cumsum(50 + 150 * np.exp(-ph * 30)) / SR) * np.exp(-ph * 6)
    return {
        "sine 1 kHz -6 dBFS": np.stack([0.5 * np.sin(2 * np.pi * 1000 * T)] * 2),
        "intersample peak 3 kHz": np.stack([0.9 * np.sin(2 * np.pi * 3000 * T + np.pi / 4)] * 2),
        "white noise": rng.standard_normal((2, len(T))) * 0.1,
        "unbalanced lows": np.stack([0.7 * np.sin(2 * np.pi * 50 * T), 0.3 * np.sin(2 * np.pi * 60 * T)]),
        "kick + gated noise": np.stack([0.8 * kick, 0.8 * kick]) + rng.standard_normal((2, len(T))) * 0.05 * (ph < 0.1),
    }


@pytest.mark.skipif(_ffmpeg() is None, reason="ffmpeg not installed")
@pytest.mark.parametrize("name", list(signals()))
def test_a2_loudness_matches_ffmpeg(name):
    x = signals()[name]
    i_ff, tp_ff = ffmpeg_ebur128(x)
    assert abs(integrated_lufs(x) - i_ff) <= 0.3
    assert abs(true_peak_db(x) - tp_ff) <= 0.3


def test_loudness_basics():
    x = np.stack([0.5 * np.sin(2 * np.pi * 1000 * T)] * 2)
    assert integrated_lufs(x) == pytest.approx(-6.0, abs=0.05)       # BS.1770: 997 Hz-ish sine at -6 dBFS stereo
    assert integrated_lufs(np.zeros((2, SR))) == -99.0
    assert true_peak_db(x) == pytest.approx(-6.02, abs=0.05)
    st = short_term_lufs(x)
    assert len(st) > 10 and np.allclose(st, -6.0, atol=0.1)
    tp = true_peak_db(np.stack([0.9 * np.sin(2 * np.pi * 12000 * T + np.pi / 4)] * 2))
    assert tp > 20 * np.log10(0.9 * np.sin(np.pi / 4)) + 2               # sees the peak between the samples


def test_per_bar_and_tail():
    bar = 2.0   # 120 BPM
    x = np.concatenate([np.full((2, int(bar * SR)), 0.1 * k) for k in (1, 2, 4)] + [np.zeros((2, SR))], 1)
    pb = per_bar_db(x, 120, end_bar=2)
    assert pb == pytest.approx([-20.0, -14.0, -8.0], abs=0.1)
    assert per_bar_db(x, 120, speed_factor=0.5)[:1] == pytest.approx([-16.0], abs=0.1)   # bars of 4 s
    assert tail_after_end(x, 3 * bar) == pytest.approx(0.0, abs=0.01)
    assert tail_after_end(x, 2 * bar) == pytest.approx(bar, abs=0.01)
    assert tail_after_end(np.zeros((2, SR)), 0.5) is None


def test_bands_stereo_centroid():
    x = np.stack([np.sin(2 * np.pi * 60 * T)] * 2)
    b = band_balance(x)
    assert len(b) == len(BANDS) and b[1] == pytest.approx(0.0, abs=0.1) and max(b[3:]) < -40
    assert spectral_centroid(np.stack([np.sin(2 * np.pi * 1000 * T)] * 2)) == pytest.approx(1000, rel=0.05)
    assert correlation(x) == pytest.approx(1.0) and correlation(np.stack([x[0], -x[0]])) == pytest.approx(-1.0)
    assert side_below_db(x) < -100
    wide = np.stack([np.sin(2 * np.pi * 60 * T), np.sin(2 * np.pi * 60 * T + 1.0)])
    assert side_below_db(wide) > -10
    w = width_by_band(np.stack([np.sin(2 * np.pi * 60 * T), np.zeros(len(T))]))
    assert w["45-70"] == pytest.approx(0.0, abs=0.1)


def _pumping(bpm, duty):
    """Sub at 55 Hz gated on each beat: on for duty * beat, off otherwise -> bounce grows as the gap grows."""
    beat = 60 / bpm
    t = np.arange(int(16 * beat * SR)) / SR
    gate = ((t % beat) < duty * beat).astype(float)
    gate = np.convolve(gate, np.hanning(96) / np.hanning(96).sum(), mode="same")
    s = np.sin(2 * np.pi * 55 * t) * gate * 0.5
    return np.stack([s, s])


def test_bounce():
    assert bounce(_pumping(130, 1.0), 130) < 2
    tight, loose = bounce(_pumping(130, 0.5), 130), bounce(_pumping(130, 0.9), 130)
    assert tight > 20 and tight > loose
    assert bounce(np.zeros((2, 100)), 130) == 0.0


def test_measure_mix_report_and_targets(tmp_path):
    bpm = 120
    rng = np.random.default_rng(3)
    intro = np.concatenate([rng.standard_normal((2, 2 * SR)) * a for a in (0.01, 0.03, 0.1, 0.2)], 1)
    drop = _pumping(bpm, 0.5)[:, : 4 * 2 * SR] + rng.standard_normal((2, 4 * 2 * SR)) * 0.05
    x = np.concatenate([intro, drop, np.zeros((2, SR))], 1)
    p = save(x, str(tmp_path / "mix.wav"))
    r = measure_mix(p, bpm, sections={"drop1": [4, 8]}, intro=[0, 3], end_bar=8)
    assert set(r) >= {"total", "duration_s", "sections", "per_bar_db", "intro_per_bar_db", "correlation",
                      "side_below_150_db", "tail_after_end_s", "flags"}
    assert r["duration_s"] == pytest.approx(17.0)
    assert len(r["sections"]["drop1"]["bands"]) == 7 and r["sections"]["drop1"]["bounce"] > 16
    assert r["intro_per_bar_db"][-1] - r["intro_per_bar_db"][0] > 20
    assert abs(r["tail_after_end_s"]) < 0.05
    targets = {"lufs": [-10, -8], "true_peak_db": -1, "drop_bands": r["sections"]["drop1"]["bands"],
               "band_tolerance_db": 2.5, "bounce": [16, 60], "intro_growth_db": 6}
    flags = check_targets(r, targets)
    assert all("loudness" in f or "true peak" in f for f in flags), flags   # only the (unmastered) level is off
    bad = check_targets(r, {**targets, "bounce": [55, 60], "drop_bands": [0] * 7, "intro_growth_db": 60})
    assert any("bounce" in f for f in bad) and any("band" in f for f in bad) and any("intro" in f for f in bad)
    c = compare(p, p, bpm=bpm, mix_section=[4, 8], reference_section_s=[8.0, 16.0])
    assert c["deltas"]["lufs"] == 0 and c["deltas"]["bands"] == [0] * 7
    c2 = compare(p, save(x * 0.5, str(tmp_path / "ref.wav")))
    assert c2["deltas"]["lufs"] == pytest.approx(6.0, abs=0.1) and "louder" in c2["summary"][0]


def test_measure_mix_tool_names_the_targets_it_used(tmp_path):
    from roccia_music.server import build_server
    p = str(tmp_path / "x.wav")
    save(0.2 * np.random.default_rng(0).standard_normal((2, SR * 4)), p)
    ask = build_server().roccia_functions["measure_mix"]
    near = ask(path=p, bpm=120, genre="rock")
    assert near["ok"] and near["targets_from"] == "rock-pop-punk" and "no rock template" in near["target_note"]
    unknown = ask(path=p, bpm=120, genre="zydeco")
    assert unknown["ok"] and unknown["total"]["lufs"] and unknown["target_flags"] is None and "zydeco" in unknown["target_note"]
