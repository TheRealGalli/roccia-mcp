import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.synth import api, host


def test_curves_are_read_in_the_notes_unit():
    c = api._curves({"cutoff": [[8, 0.9], [0, 0.2]]}, "beats", 120)
    t, v = c["cutoff"]
    assert list(t) == [0.0, 4.0] and list(v) == [0.2, 0.9]            # sorted, beats -> seconds
    assert api._curves(None, "seconds", None) == {}
    with pytest.raises(RocciaError, match="raw 0..1"):
        api._curves({"cutoff": [[0, 587]]}, "seconds", None)
    with pytest.raises(RocciaError, match="bad automation"):
        api._curves({"cutoff": [[0]]}, "seconds", None)


def _need(name):
    from roccia_music.core import plugins
    if plugins.find(name) is None:
        pytest.skip(f"{name} not installed")


def _centroid(x, start_s, len_s=1.0):
    m = x.mean(0)[int(start_s * SR):int((start_s + len_s) * SR)]
    f = np.abs(np.fft.rfft(m * np.hanning(len(m))))
    fr = np.fft.rfftfreq(len(m), 1 / SR)
    return float((f * fr).sum() / f.sum())


NOTES = [(i * 0.5, 45 + (i % 4) * 3, 0.45, 0.8) for i in range(16)]


@pytest.mark.plugins
@pytest.mark.heavy
def test_still_knob_changes_nothing_and_a_moving_knob_is_heard():
    _need("Dexed")
    L = {"engine": "dexed", "cartridge": "SynprezFM/SynprezFM_03.syx", "program": 0}
    try:
        p = host.load_layer(L, key="auto")
    except Exception as e:
        pytest.skip(f"Dexed cartridges not installed: {e}")
    a = host.play(p, NOTES, 9.0)
    p = host.load_layer(L, key="auto")
    a2 = host.play(p, NOTES, 9.0)
    p = host.load_layer(L, key="auto")
    now = float(p.parameters["cutoff"].raw_value)
    b = host.play_automated(p, NOTES, 9.0, {"cutoff": (np.array([0.0]), np.array([now]))})
    n = min(a.shape[1], a2.shape[1], b.shape[1])
    rms = [float(np.sqrt(np.mean(v[:, :n] ** 2))) for v in (a, a2, b, a[:, :n] - a2[:, :n], a[:, :n] - b[:, :n])]
    # a still knob sounds like no automation: as close to the plain render as two plain renders are to each other
    # (bit-identical where the synth is deterministic, as on macOS)
    assert rms[0] > 1e-3 and rms[2] > 1e-3, rms
    assert rms[4] <= rms[3] * 1.5 + 1e-6, rms
    p = host.load_layer(L, key="auto")
    c = host.play_automated(p, NOTES, 9.0, {"cutoff": (np.array([0.0, 8.0]), np.array([0.05, 1.0]))})
    assert _centroid(c, 0.5) < 0.6 * _centroid(c, 7.0)                     # the filter opens over the part


@pytest.mark.plugins
@pytest.mark.heavy
def test_synth_render_moves_knobs_and_explains_wrong_names(tmp_path):
    _need("Surge XT")
    from roccia_music.synth import presets
    presets.clear_cache()
    lead = presets.find("acidofil", engine="surge", limit=1)["presets"]
    if not lead:
        pytest.skip("Surge XT patches not installed")
    pid = lead[0]["id"]
    k = api.knobs(pid)
    cut = {x["name"]: x for x in k["layers"][0]["knobs"]}["a_filter_1_cutoff"]
    assert cut["scale"]["0.5"].endswith("Hz") and k["layers"][0]["count"] > 500
    assert "a_filter_1_resonance" in [x["name"] for x in api.knobs(pid, "resonance")["layers"][0]["knobs"]]
    notes = [[n[0] * 2, n[1], n[2] * 2, n[3]] for n in NOTES]               # beats at 120 = the same seconds
    r = api.synth_render(pid, notes, str(tmp_path / "sweep.wav"), bpm=120, time_unit="beats", normalize=False,
                         automation={"a_filter_1_cutoff": [[0, 0.15], [16, 0.95]]})
    assert r["automated"] == {"a_filter_1_cutoff": ["surge"]}
    from roccia_music.core import load
    x = load(r["path"])
    assert _centroid(x, 0.5) < 0.5 * _centroid(x, 6.0)
    with pytest.raises(RocciaError, match="no synth of this recipe has the knob") as e:
        api.synth_render(pid, notes, str(tmp_path / "bad.wav"), bpm=120, time_unit="beats",
                         automation={"filter_1_cutoff": [[0, 0.2]]})
    assert "a_filter_1_cutoff" in e.value.hint
