"""SFZ opcodes of the sampler: release triggers, crossfades (velocity, CC1/dyn), choke, ampeg, pan law, robustness.
Every sample is generated here (short sines / noise), nothing is a real recording."""
import os

import numpy as np
import pytest

from roccia_music.core import SR, save
from roccia_music.core.errors import RocciaError
from roccia_music.instruments.sampler import Instrument, render_notes, render_section


def _sine(hz, seconds=1.0, amp=0.5, stereo=None):
    t = np.arange(int(seconds * SR)) / SR
    y = amp * np.sin(2 * np.pi * hz * t)
    y[:int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
    return np.stack([y, y]) if stereo is None else np.stack([y, stereo * y])


def _kit(tmp_path, sfz: str, samples: dict) -> str:
    os.makedirs(tmp_path / "s", exist_ok=True)
    for name, x in samples.items():
        save(x, str(tmp_path / "s" / f"{name}.wav"), bits=16)
    p = tmp_path / "t.sfz"
    p.write_text(sfz, encoding="utf-8")
    return str(p)


def _amp(y, hz, a, b):
    """Amplitude of the `hz` component of channel 0 between a and b seconds."""
    seg = y[0, int(a * SR):int(b * SR)]
    t = np.arange(seg.size) / SR
    return 2 * abs(np.sum(seg * np.exp(-2j * np.pi * hz * t))) / max(1, seg.size)


def _rms(y, a, b):
    return float(np.sqrt(np.mean(y[:, int(a * SR):int(b * SR)] ** 2)))


def _render(inst, notes, dur, **kw):
    x, P = render_notes(inst, notes, dur, **kw)
    return x[:, P:]


# ---- release triggers
REL = """<control> default_path=s/
<global> amp_veltrack=0 lokey=0 hikey=127 pitch_keycenter=69
<region> sample=body.wav
<group> trigger=release rt_decay=6
<region> sample=rel.wav
"""


def test_release_region_plays_after_note_off(tmp_path):
    p = _kit(tmp_path, REL, {"body": _sine(440, 2.0), "rel": _sine(1320, 0.3)})
    inst = Instrument(p, release_s=0.05)
    assert inst.mapped
    y = _render(inst, [(0.0, 69, 0.5, 0.8)], 1.2)
    assert _amp(y, 1320, 0.1, 0.45) < 0.01                    # not during the note
    loud = _amp(y, 1320, 0.52, 0.75)
    assert loud > 0.2
    # rt_decay: held 1 s longer -> 6 dB quieter
    y2 = _render(inst, [(0.0, 69, 1.5, 0.8)], 2.2)
    assert 20 * np.log10(_amp(y2, 1320, 1.52, 1.75) / loud) == pytest.approx(-6, abs=0.7)
    # pedal: the release plays at the pedal end
    y3 = _render(inst, [(0.0, 69, 0.2, 0.8)], 1.2, pedal=[(0.0, 0.6)])
    assert _amp(y3, 1320, 0.25, 0.58) < 0.01 and _amp(y3, 1320, 0.62, 0.85) > 0.1


# ---- velocity crossfade
VELXF = """<control> default_path=s/
<global> amp_veltrack=0 lokey=0 hikey=127 pitch_keycenter=69
<region> sample=soft.wav xfout_lovel=40 xfout_hivel=90
<region> sample=loud.wav xfin_lovel=40 xfin_hivel=90
"""


def test_velocity_crossfade_equal_power(tmp_path):
    p = _kit(tmp_path, VELXF, {"soft": _sine(440), "loud": _sine(660)})
    inst = Instrument(p)
    lo = _render(inst, [(0.0, 69, 0.6, 20 / 127)], 0.8)
    assert _amp(lo, 440, 0.1, 0.5) == pytest.approx(0.5, rel=0.05) and _amp(lo, 660, 0.1, 0.5) < 0.01
    hi = _render(inst, [(0.0, 69, 0.6, 1.0)], 0.8)
    assert _amp(hi, 660, 0.1, 0.5) == pytest.approx(0.5, rel=0.05) and _amp(hi, 440, 0.1, 0.5) < 0.01
    mid = _render(inst, [(0.0, 69, 0.6, 65 / 127)], 0.8)      # half way: sqrt(0.5) each, power kept
    a, b = _amp(mid, 440, 0.1, 0.5), _amp(mid, 660, 0.1, 0.5)
    assert a == pytest.approx(0.5 * np.sqrt(0.5), rel=0.05) and b == pytest.approx(a, rel=0.05)
    assert a ** 2 + b ** 2 == pytest.approx(0.25, rel=0.08)


# ---- CC1 / dyn crossfades over 3 layers (like a mod-wheel wind or choir library)
DYN = """<control> default_path=s/ set_cc1=80
<global> amp_veltrack=0
<group> xfout_locc1=40 xfout_hicc1=80
<region> sample=p.wav lokey=60 hikey=80 pitch_keycenter=69
<group> xfin_locc1=40 xfin_hicc1=80 xfout_locc1=85 xfout_hicc1=120
<region> sample=mf.wav lokey=60 hikey=80 pitch_keycenter=69
<group> xfin_locc1=85 xfin_hicc1=120
<region> sample=f.wav lokey=60 hikey=80 pitch_keycenter=69
"""


def test_cc1_dyn_crossfade_three_layers(tmp_path):
    p = _kit(tmp_path, DYN, {"p": _sine(440), "mf": _sine(550), "f": _sine(660)})
    inst = Instrument(p)
    assert inst.mapped

    def layers(note):
        y = _render(inst, [note], 0.8)
        return [_amp(y, hz, 0.1, 0.5) for hz in (440, 550, 660)]
    assert layers((0.0, 69, 0.6, 0.8, 0.1)) == pytest.approx([0.5, 0, 0], abs=0.01)
    assert layers({"t": 0.0, "midi": 69, "dur": 0.6, "vel": 0.8, "dyn": 0.95}) == pytest.approx([0, 0, 0.5], abs=0.01)
    pm = layers((0.0, 69, 0.6, 0.8, 60 / 127))                 # between p and mf
    assert pm[2] < 0.01 and pm[0] == pytest.approx(pm[1], rel=0.1) and pm[0] ** 2 + pm[1] ** 2 == pytest.approx(0.25, rel=0.1)
    assert layers((0.0, 69, 0.6, 0.1)) == pytest.approx([0.5, 0, 0], abs=0.01)     # dyn defaults to the velocity
    assert layers((0.0, 69, 0.6, 0.8, None, {1: 0.95})) == pytest.approx([0, 0, 0.5], abs=0.01)   # cc dict wins
    # sections keep dyn
    x, P = render_section(inst, [(0.0, 69, 0.6, 0.8, 0.95)], 0.8, voices=2, cents=0, spread_s=0)
    assert _amp(x[:, P:], 440, 0.1, 0.5) < 0.02


# ---- choke: open hat cut by the closed hat
KIT = """<control> default_path=s/
<global> loop_mode=one_shot amp_veltrack=0 pitch_keytrack=0
<region> key=42 sample=ch.wav group=1
<region> key=46 sample=oh.wav group=2 off_by=1
<region> key=49 sample=oh.wav group=3 off_by=1 off_mode=time off_time=0.1
"""


def test_choke_open_hat(tmp_path):
    rng = np.random.default_rng(0)
    oh = rng.uniform(-0.4, 0.4, (1, SR)).repeat(2, 0)
    ch = oh[:, :int(0.04 * SR)] * np.linspace(1, 0, int(0.04 * SR))
    p = _kit(tmp_path, KIT, {"ch": ch, "oh": oh})
    inst = Instrument(p)
    assert inst.mapped and inst.has_choke
    ring = _render(inst, [(0.0, 46, 0.1, 0.8)], 1.2)
    assert _rms(ring, 0.5, 0.9) > 0.1                         # one_shot: rings past the note end
    y = _render(inst, [(0.0, 46, 0.1, 0.8), (0.3, 42, 0.1, 0.8)], 1.2)
    assert _rms(y, 0.0, 0.29) > 0.1
    assert np.abs(y[:, int((0.3 + 0.006 + 0.04) * SR) + 5:]).max() < 1e-9     # open hat gone after the fast off
    # off_mode=time: fades over off_time
    y = _render(inst, [(0.0, 49, 0.1, 0.8), (0.3, 42, 0.1, 0.8)], 1.2)
    assert _rms(y, 0.35, 0.37) > 0.01 and np.abs(y[:, int(0.41 * SR):]).max() < 1e-9
    # same group re-trigger: no self choke unless off_by says so; simultaneous notes do not choke each other
    y = _render(inst, [(0.0, 46, 0.1, 0.8), (0.0, 42, 0.1, 0.8)], 1.2)
    assert _rms(y, 0.5, 0.9) > 0.1


# ---- ampeg ADSR
ENV = """<control> default_path=s/
<region> sample=s.wav lokey=0 hikey=127 pitch_keycenter=69 amp_veltrack=0
 ampeg_attack=0.1 ampeg_decay=0.2 ampeg_sustain=50 ampeg_release=0.4
"""


def test_ampeg_adsr_shape_and_release(tmp_path):
    p = _kit(tmp_path, ENV, {"s": _sine(440, 2.0)})
    inst = Instrument(p)                                      # catalogue release_s 0.25 -> SFZ 0.4 wins
    y = _render(inst, [(0.0, 69, 0.8, 1.0)], 1.5)
    a = lambda t: _amp(y, 440, t - 0.01, t + 0.01)  # noqa: E731
    assert a(0.05) == pytest.approx(0.25, rel=0.15)           # half way up the attack
    assert a(0.1) == pytest.approx(0.5, rel=0.1)              # peak
    assert 0.25 < a(0.2) < 0.45                               # decaying
    assert a(0.6) == pytest.approx(0.25, rel=0.08)            # sustain 50 %
    assert a(1.0) > 0.01                                      # still releasing 0.2 s after the note end
    assert np.abs(y[:, int(1.21 * SR):]).max() < 1e-9         # done after 0.4 s
    short = Instrument(p, release_s=0.05)                     # an explicit release_s still wins
    y2 = _render(short, [(0.0, 69, 0.8, 1.0)], 1.5)
    assert np.abs(y2[:, int(0.86 * SR):]).max() < 1e-9


# ---- pan / width
PAN = """<control> default_path=s/
<global> lokey=0 hikey=127 pitch_keycenter=69 amp_veltrack=0
<region> sample=s.wav lokey=60 hikey=60 pan=100
<region> sample=s.wav lokey=61 hikey=61 pan=-50
<region> sample=s.wav lokey=62 hikey=62
<region> sample=st.wav lokey=63 hikey=63 width=0
"""


def test_pan_law_and_width(tmp_path):
    p = _kit(tmp_path, PAN, {"s": _sine(440), "st": _sine(440, stereo=-0.5)})
    inst = Instrument(p)

    def lr(key):
        y = _render(inst, [(0.0, key, 0.6, 1.0)], 0.8)
        return _rms(y[:1], 0.1, 0.5), _rms(y[1:], 0.1, 0.5), y
    cl, cr, _ = lr(62)                                        # centre
    assert cl == pytest.approx(cr)
    left, r, _ = lr(60)
    assert left < 1e-6 and r == pytest.approx(cl * np.sqrt(2), rel=1e-3)
    left, r, _ = lr(61)                                          # equal power: L^2 + R^2 = 2 * centre^2, left louder
    assert left > r and left ** 2 + r ** 2 == pytest.approx(2 * cl ** 2, rel=1e-3)
    _, _, y = lr(63)
    assert np.allclose(y[0], y[1])                            # width=0 -> mono


# ---- amp_velcurve / velocity ranges on a key-mapped SFZ
VEL = """<control> default_path=s/
<global> lokey=0 hikey=127 pitch_keycenter=69
<region> sample=a.wav lovel=1 hivel=63 amp_velcurve_1=0.5 amp_velcurve_63=0.5
<region> sample=b.wav lovel=64 hivel=127 amp_veltrack=0
"""


def test_velocity_ranges_and_curves(tmp_path):
    p = _kit(tmp_path, VEL, {"a": _sine(440), "b": _sine(660)})
    inst = Instrument(p)
    y = _render(inst, [(0.0, 69, 0.6, 0.2)], 0.8)
    assert _amp(y, 440, 0.1, 0.5) == pytest.approx(0.25, rel=0.05) and _amp(y, 660, 0.1, 0.5) < 0.01
    y = _render(inst, [(0.0, 69, 0.6, 0.6)], 0.8)
    assert _amp(y, 660, 0.1, 0.5) == pytest.approx(0.5, rel=0.05) and _amp(y, 440, 0.1, 0.5) < 0.01


# ---- loops with loop_crossfade
LOOP = """<control> default_path=s/
<region> sample=s.wav lokey=0 hikey=127 pitch_keycenter=69 loop_mode=loop_continuous loop_start=4800 loop_end=14400
 loop_crossfade=0.02 amp_veltrack=0
"""


def test_loop_crossfade_sustains(tmp_path):
    p = _kit(tmp_path, LOOP, {"s": _sine(500, 0.4)})
    inst = Instrument(p, release_s=0.05)
    y = _render(inst, [(0.0, 69, 1.5, 1.0)], 1.7)
    assert np.isfinite(y).all() and _rms(y, 1.2, 1.4) > 0.2


# ---- malformed SFZ
def test_malformed_sfz_never_crashes(tmp_path):
    bad = """/* an unclosed comment
<control> default_path=s/ set_cc1=abc note_offset=x
<global> lokey=zz hikey=?? volume=loud pan=left
<region> sample=a.wav pitch_keycenter=sample lovel=x hivel= xfin_locc1=q group=g off_by=? ampeg_attack=-1
<region> sample=missing.wav key=60
<region> sample=a.wav key=c#4 ampeg_sustain=nan amp_velcurve_200=3
<weird> foo=bar
<region>
"""
    p = _kit(tmp_path, bad, {"a": _sine(440, 0.3)})
    inst = Instrument(p)
    for note in [(0.0, 61, 0.2, 0.7), (0.1, 30, 0.2, 0.1, 0.5), {"t": 0.2, "midi": 100, "dur": 0.1, "vel": 1.0}]:
        x, _ = render_notes(inst, [note], 0.6)
        assert np.isfinite(x).all()
    (tmp_path / "g.sfz").write_text("<region> sample=nothing.wav\n<<<>>> == = garbage", encoding="utf-8")
    with pytest.raises(RocciaError):
        Instrument(str(tmp_path / "g.sfz"))
