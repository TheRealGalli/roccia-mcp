"""core.tuning: Scala parsing, built-in tunings, and the arrangement hook (sampler plays the retuned pitch)."""
import math

import numpy as np
import pytest

from roccia_music.core.audio import SR, save
from roccia_music.core.errors import RocciaError
from roccia_music.core.tuning import Tuning, get_tuning, list_tunings, parse_kbm, parse_scl
from roccia_music.engine import arrangement as A


def test_builtins_monotonic_and_named():
    names = [t["name"] for t in list_tunings() if t["name"] != "N-tet"]
    for n in ["12-tet", "just", "rast", "bayati", "hijaz", "saba", "nahawand", "kurd", "makam-rast", "makam-hicaz",
              "makam-ussak", "shruti-22", "pelog", "slendro"]:
        assert n in names
    for n in names:
        t = get_tuning(n)
        assert all(b > a for a, b in zip([0.0, *t.cents], t.cents, strict=False)), n
        assert t.period == pytest.approx(1200.0, abs=1e-6)
        assert t.pitch(t.root) == pytest.approx(t.root, abs=1e-9)          # the tonic never moves
        assert t.pitch(t.root + len(t.cents)) == pytest.approx(t.root + 12, abs=1e-9)   # one period up = octave


def test_maqam_quarter_tones():
    rast = get_tuning("rast")                     # C D E-half-flat F G A B-half-flat
    assert rast.root == 60 and rast.pitch(64) == pytest.approx(63.5) and rast.pitch(71) == pytest.approx(70.5)
    assert rast.pitch(76) == pytest.approx(75.5) and rast.pitch(52) == pytest.approx(51.5)   # every octave
    assert rast.pitch(62) == pytest.approx(62) and rast.pitch(63) == pytest.approx(63)       # Eb stays (descending)
    bay = get_tuning("bayati", root="D")
    assert bay.pitch(64) == pytest.approx(63.5) and bay.cents_offsets()[2] == pytest.approx(-50)
    assert get_tuning("Maqam_Bayati", root="A").pitch(71) == pytest.approx(70.5)
    assert get_tuning("rast", root=48).pitch(64) == pytest.approx(63.5)


def test_makam_commas_and_just():
    comma = 1200 / 53
    r = get_tuning("makam-rast")                   # G: steps 9 8 5 9 9 8 5 commas
    assert r.root == 67
    assert (r.pitch(71) - 67) * 100 == pytest.approx(17 * comma, abs=1e-6)   # segah: 17 commas above rast
    h = get_tuning("makam-hicaz")                  # A Bb(5) C#(17) ...
    assert (h.pitch(70) - 69) * 100 == pytest.approx(5 * comma, abs=1e-6)
    assert (h.pitch(73) - 69) * 100 == pytest.approx(17 * comma, abs=1e-6)
    j = get_tuning("just", root="C4")
    assert (j.pitch(64) - 60) * 100 == pytest.approx(1200 * math.log2(5 / 4), abs=1e-6)
    assert (j.pitch(67) - 60) * 100 == pytest.approx(1200 * math.log2(3 / 2), abs=1e-6)
    s = get_tuning("shruti-22")                     # linear: 22 keys per octave
    assert s.pitch(60 + 22) == pytest.approx(72) and (s.pitch(61) - 60) * 100 == pytest.approx(1200 * math.log2(256 / 243))
    assert get_tuning("24-tet").pitch(61) == pytest.approx(60.5)
    assert get_tuning("53-edo").pitch(113) == pytest.approx(72)
    for name in ("pelog", "slendro"):
        assert max(abs(c) for c in get_tuning(name).cents_offsets()) <= 50


def test_scl_round_trip_and_kbm(tmp_path):
    text = "! test.scl\n!\nQuarter-tone test\n 4\n!\n 150.0\n 5/4\n 3/2 ! comment\n 2\n"
    desc, cents, toks = parse_scl(text)
    assert desc == "Quarter-tone test" and toks == ["150.0", "5/4", "3/2", "2"]
    assert cents == pytest.approx([150, 1200 * math.log2(1.25), 1200 * math.log2(1.5), 1200])
    p = tmp_path / "t.scl"
    p.write_text(text)
    t = get_tuning(str(p), root=60)
    assert t.pitch(61) == pytest.approx(61.5) and t.pitch(64) == pytest.approx(72)
    d2, c2, t2 = parse_scl(t.to_scl())
    assert c2 == pytest.approx(cents) and t2 == toks
    for n in ("rast", "makam-ussak", "just"):
        b = get_tuning(n)
        (tmp_path / f"{n}.scl").write_text(b.to_scl())
        rt = get_tuning(str(tmp_path / f"{n}.scl"), root=b.root)
        assert [rt.pitch(k) for k in range(48, 84)] == pytest.approx([b.pitch(k) for k in range(48, 84)], abs=1e-7)
    # .kbm: 12-key map of a 7-note scale onto the white keys, A4 = 432 Hz, black keys unmapped
    kbm = "! k\n12\n0\n127\n60\n69\n432.0\n7\n0\nx\n1\nx\n2\n3\nx\n4\nx\n5\nx\n6\n"
    km = parse_kbm(kbm)
    assert km.size == 12 and km.mapping[1] is None and km.mapping[11] == 6
    (tmp_path / "w.kbm").write_text(kbm)
    (tmp_path / "maj.scl").write_text("major\n7\n9/8\n5/4\n4/3\n3/2\n5/3\n15/8\n2/1\n")
    t = get_tuning("maj.scl", kbm="w.kbm", base_dir=str(tmp_path))
    assert t.hz(69) == pytest.approx(432.0)
    assert t.hz(60) == pytest.approx(432.0 / (5 / 3)) and t.hz(72) == pytest.approx(2 * 432.0 / (5 / 3))
    assert t.pitch(61) == pytest.approx(61)                           # unmapped -> 12-TET
    assert parse_kbm(t.keymap.to_kbm()).mapping == km.mapping


def test_errors():
    with pytest.raises(RocciaError):
        get_tuning("no-such-tuning")
    with pytest.raises(RocciaError):
        parse_scl("desc\n3\n100.0\n")
    with pytest.raises(RocciaError):
        Tuning("x", [])


def _arr(tmp_path, **extra):
    t = np.arange(2 * SR) / SR
    save(np.stack([0.5 * np.sin(2 * np.pi * 261.6255653 * t)] * 2), str(tmp_path / "c4.wav"))   # C4
    return A.load({"bpm": 120, "bars": 2, "sounds": {"s": {"file": "c4.wav", "root_midi": 60}},
                   "tracks": [{"id": "lead", "bus": "music", "sound": "s",
                               "parts": [{"hits": [[0, 0, 1.0, 64, 8], [1, 0, 1.0, 62, 8]]}]}], **extra}, str(tmp_path))


def test_arrangement_hook_and_quarter_tone_render(tmp_path):
    from roccia_music.engine.mixer import Mixer
    from roccia_music.fx.pitched import detect_pitch
    a = _arr(tmp_path, tuning="rast", tuning_root="C")
    assert A.validate(a, str(tmp_path))["errors"] == []
    ev = A.track_events(a, a["tracks"][0])
    assert [e["note"] for e in ev] == pytest.approx([63.5, 62.0])
    bus = Mixer(a).run()["music"]
    e_half_flat = detect_pitch(bus, from_s=0.2, to_s=0.9)
    assert abs((e_half_flat - 63) * 100 - 50) <= 2                    # +50 cents over Eb, +-2
    assert abs(detect_pitch(bus, from_s=2.2, to_s=2.9) - 62) * 100 <= 2
    # track override switches it off
    b = _arr(tmp_path, tuning="rast")
    b["tracks"][0]["tuning"] = None
    assert [e["note"] for e in A.track_events(b, b["tracks"][0])] == [64, 62]
    # validation of a bad tuning
    c = _arr(tmp_path, tuning="nope")
    assert any("tuning" in e for e in A.validate(c, str(tmp_path))["errors"])
