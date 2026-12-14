"""Rendering acceptance tests (A1, A3, A6, A8). Heavy: they render audio (run with -m heavy)."""
import json
import os
import threading
import time

import numpy as np
import pytest

from roccia_music.core.audio import SR, load, save
from roccia_music.engine import arrangement as A
from roccia_music.engine.master import master
from roccia_music.engine.render import render
from roccia_music.lock import heavy_job
from roccia_music.measure.loudness import integrated_lufs, true_peak_db
from roccia_music.measure.spectrum import band_balance

from .synthetic import pad, write_sounds

pytestmark = pytest.mark.heavy


def has_ffmpeg() -> bool:
    try:
        from roccia_music.core.audio import ffmpeg
        ffmpeg()
        return True
    except Exception:
        return False


def legacy_arrangement() -> dict:
    """An arrangement in the ORIGINAL engine's Italian format, written the way the original composers wrote them
    (hits lists, pattern16 with fills, an automated hat, a looped stem, sidechain, bus reverb, tape stop, glue)."""
    giro = [31, 34, 29, 31]
    return {
        "bpm": 120, "battute": 12, "titolo": "legacy acceptance",
        "suoni": {"kick": {"file": "kick.wav", "midi": 31}, "clap": {"file": "clap.wav", "midi": None},
                  "hat": {"file": "hat.wav", "midi": None}, "bass": {"file": "bass.wav", "midi": 31},
                  "lead": {"file": "lead.wav", "midi": 60, "gain_db": -2}, "riser": {"file": "riser.wav", "midi": None},
                  "impact": {"file": "impact.wav", "midi": None}},
        "tracce": [
            {"id": "kick", "bus": "batteria", "suono": "kick", "nota": 31, "taglia": True,
             "parti": [{"da": 2, "a": 6, "pattern16": "x...x...x...x...", "ultima": "x...x...x.x.xxxx"},
                       {"da": 6, "a": 12, "pattern16": ["x...x...x...x...", "x...x...x..x.x.."]}]},
            {"id": "clap", "bus": "batteria", "suono": "clap", "gain_db": -3,
             "parti": [{"colpi": [[b, s, 1.0] for b in range(4, 12) for s in (4, 12)]}]},
            {"id": "hat", "bus": "batteria", "suono": "hat", "gain_db": -8, "pan": 0.2,
             "parti": [{"da": 0, "a": 12, "pattern16": "..x...x...x...xg"}],
             "automazione": [{"tipo": "hp", "punti": [[0, 4000], [1.9, 600], [2, 20]]}]},
            {"id": "bass", "bus": "basso", "suono": "bass", "taglia": True,
             "parti": [{"colpi": [[b, s, 1.0, giro[b % 4], 3] for b in range(4, 12) for s in (2, 6, 10, 14)]}]},
            {"id": "lead", "bus": "musica", "suono": "lead", "max_s": 0.4,
             "parti": [{"colpi": [[b, s, 0.9, [67, 70, 74, 72][(b + s) % 4]] for b in range(2, 12) for s in (0, 6, 12)]}]},
            {"id": "pad", "bus": "musica", "stem": "pad.wav", "gain_db": -4, "parti": [{"da": 0, "a": 11, "lunghezza_battute": 2}]},
            {"id": "riser", "bus": "fx", "suono": "riser", "allinea_fine": True, "gain_db": -6, "parti": [{"colpi": [[4, 0, 1.0]]}]},
            {"id": "impact", "bus": "sd", "suono": "impact", "parti": [{"colpi": [[4, 0, 1.0], [12, 0, 1.0]]}]},
        ],
        "sidechain": {"da": ["kick"], "su": ["basso", "musica"], "db": -6, "rilascio_ms": 140},
        "bus": {"batteria": {"hp": 30, "satura": 1.5, "eq": [[5000, 2, 0.8]]}, "basso": {"mono_sotto": 150},
                "musica": {"hp": 120, "largo": {"db": 2, "sopra": 1500},
                           "riverbero": {"stanza": 0.8, "wet": 0.2, "hp": 300, "smorza": 0.4}},
                "fx": {"hp": 80, "mono_sotto": 150}},
        "nastro": [{"battuta": 7, "passo": 8, "passi": 8, "forma": 1.6}],
        "master": {"lufs": -9.0, "tetto_db": -1.0, "colla": {"soglia_db": -14, "rapporto": 2, "attacco_ms": 30, "rilascio_ms": 120}},
    }


@pytest.fixture
def sounds(tmp_path):
    files = write_sounds(str(tmp_path / "snd"))
    files["pad"] = save(pad(4.0), str(tmp_path / "snd" / "pad.wav"))
    return str(tmp_path / "snd")


@pytest.mark.skipif(not has_ffmpeg(), reason="the original engine (oracle) needs ffmpeg")
@pytest.mark.parametrize("target", [-9.0, -20.0])   # -20: the original limiter is idle and reaches its target
def test_a1_legacy_arrangement_matches_original_engine(sounds, tmp_path, target):
    """The oracle (tests/engine/legacy_engine.py) was checked once against the original engine itself: identical
    output to 24-bit precision on this arrangement. At -9 LUFS the ORIGINAL master misses its own target (its
    ffmpeg limiter overshoots the true-peak ceiling and the final rescale drops ~0.7 dB); there the new master must
    be closer to the target than the original, everything else must match."""
    from . import legacy_engine
    leg = legacy_arrangement()
    leg["master"]["lufs"] = target
    ref_pre, ref = legacy_engine.render(leg, sounds)
    r = render(leg, str(tmp_path / "out"), project_dir=sounds, stems=False, mp3=False, measure=False)
    new = load(r["mix"], cache=False)
    assert new.shape == ref.shape                                        # length identical
    pre_new = r["pre_master"]["lufs"]
    assert abs(pre_new - integrated_lufs(ref_pre)) < 0.1                  # the mix before the master
    L_new, L_ref = integrated_lufs(new), integrated_lufs(ref)
    if abs(L_ref - target) <= 0.3:
        assert abs(L_new - L_ref) <= 0.3, (L_new, L_ref)
    else:
        assert abs(L_new - target) < abs(L_ref - target), (L_new, L_ref)
        assert abs(L_new - target) <= 0.3
    bn, br = band_balance(new), band_balance(ref)
    assert max(abs(p - q) for p, q in zip(bn, br, strict=False)) <= 0.5, (bn, br)
    assert true_peak_db(new) <= -1.0 + 0.01


def test_a3_master_hits_target(tmp_path):
    rng = np.random.default_rng(7)
    t = np.arange(20 * SR) / SR
    ph = t % (60 / 128)
    kick = np.sin(2 * np.pi * np.cumsum(45 + 150 * np.exp(-ph * 30)) / SR) * np.exp(-ph * 5)
    x = np.stack([kick * 0.3 + rng.standard_normal(len(t)) * 0.02, kick * 0.3 + rng.standard_normal(len(t)) * 0.02])
    for target in (-9.0, -7.5):
        y, info = master(x, {"lufs": target, "ceiling_db": -1.0, "glue": {"threshold_db": -14, "ratio": 2}})
        assert abs(integrated_lufs(y) - target) <= 0.3, info
        assert true_peak_db(y) <= -1.0 + 1e-6
        assert info["lufs"] == pytest.approx(integrated_lufs(y), abs=0.01)
    if has_ffmpeg():   # cross-check with an independent meter
        from .legacy_engine import lufs as ffmpeg_lufs
        i, tp = ffmpeg_lufs(y)
        assert abs(i - target) <= 0.3 and tp <= -1.0 + 0.3


def _short_arrangement(sounds_dir: str, bars: int = 4) -> dict:
    return {"bpm": 120, "bars": bars, "title": "short",
            "sounds": {"kick": {"file": "kick.wav", "root_midi": 31}},
            "tracks": [{"id": "kick", "bus": "drums", "sound": "kick", "parts": [{"from": 0, "to": bars, "pattern16": "x...x...x...x..."}]},
                       {"id": "pad", "bus": "music", "stem": "sine.wav", "parts": [{"from": 0, "to": bars, "length_bars": 2}]}],
            "buses": {"music": {"reverb": {"room": 0.5, "wet": 0.05}}},
            "master": {"lufs": -12.0, "ceiling_db": -1.0, "console": False},
            "end": {"bar": bars, "tail_s": 1.0},
            "slowed": {"factor": 0.8, "tail_s": 2.0, "buses": {"music": {"reverb": {"room": 0.9, "wet": 0.3}}}}}


def _peak_hz(x: np.ndarray) -> float:
    m = x.mean(0)
    f = np.fft.rfftfreq(len(m), 1 / SR)
    P = np.abs(np.fft.rfft(m * np.hanning(len(m))))
    sel = f > 300
    return float(f[sel][np.argmax(P[sel])])


def test_a6_slowed_variant(sounds, tmp_path):
    t = np.arange(4 * SR) / SR
    save(np.stack([np.sin(2 * np.pi * 440 * t)] * 2) * 0.4, os.path.join(sounds, "sine.wav"))
    arr = _short_arrangement(sounds)
    rn = render(arr, str(tmp_path / "n"), project_dir=sounds, mp3=False)
    rs = render(arr, str(tmp_path / "s"), variant="slowed", project_dir=sounds, mp3=False)
    assert os.path.basename(rs["mix"]) == "mix-slowed.wav" and rs["stems"]["music"].endswith("music-slowed.wav")
    xn, xs = load(rn["mix"], cache=False), load(rs["mix"], cache=False)
    bar = 2.0
    expected = xn.shape[1] / SR / 0.8
    assert abs(xs.shape[1] / SR - expected) <= bar / 0.8 + 1e-6          # normal / factor, +- 1 bar of (longer) tail
    assert abs(xs.shape[1] / SR - (4 * bar + 2.0) / 0.8) < 0.01           # exactly (end + slowed tail) / factor
    pn, ps = _peak_hz(xn[:, : int(7 * SR)]), _peak_hz(xs[:, : int(7 * SR / 0.8)])
    assert pn == pytest.approx(440, rel=0.01) and ps == pytest.approx(440 * 0.8, rel=0.01)
    rep = json.load(open(rs["report"]))
    assert rep["factor"] == 0.8 and rep["bpm_out"] == 96.0 and rep["variant"] == "slowed"
    assert abs(rep["master"]["lufs"] + 12) <= 0.3                          # mastered after slowing
    assert os.path.exists(os.path.join(tmp_path / "s", "mix-slowed.roccia.json"))


def test_a8_render_holds_the_heavy_lock(sounds, tmp_path):
    t = np.arange(4 * SR) / SR
    save(np.stack([np.sin(2 * np.pi * 440 * t)] * 2) * 0.4, os.path.join(sounds, "sine.wav"))
    arr = _short_arrangement(sounds, bars=2)
    done: dict = {}

    def job():
        done["r"] = render(arr, str(tmp_path / "out"), project_dir=sounds, stems=False, mp3=False, measure=False)

    with heavy_job("someone else"):
        th = threading.Thread(target=job)
        th.start()
        time.sleep(1.5)
        assert th.is_alive() and "r" not in done                          # waiting for the lock
        assert not os.path.exists(tmp_path / "out" / "mix.wav")
    th.join(timeout=120)
    assert "r" in done and os.path.exists(done["r"]["mix"])


def test_render_example_with_mocked_starter(tmp_path, monkeypatch):
    from .synthetic import mock_starter
    mock_starter(monkeypatch, str(tmp_path / "snd"))
    r = render(A.example(), str(tmp_path / "out"), mp3=False)
    assert abs(r["master"]["lufs"] + 9) <= 0.3 and r["master"]["true_peak_db"] <= -1.0
    assert set(r["stems"]) == {"drums", "bass", "music", "fx"}
    m = r["measurements"]
    assert set(m["sections"]) == {"intro", "drop1", "break", "drop2"} and len(m["sections"]["drop1"]["bands"]) == 7
    assert m["intro_per_bar_db"][-1] > m["intro_per_bar_db"][0] + 6       # the example intro grows
    assert m["tail_after_end_s"] <= 1.6
    stems_sum = sum(load(p, cache=False) for p in r["stems"].values())
    assert abs(integrated_lufs(stems_sum) - r["pre_master"]["lufs"]) < 0.05   # stems sum to the pre-master mix
