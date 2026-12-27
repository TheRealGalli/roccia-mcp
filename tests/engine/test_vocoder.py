"""Non-musical test tones for the local multiband vocal insert."""
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine.inserts import chain
from roccia_music.fx.api import fx_apply, sound_design
from roccia_music.fx.vocoder import vocoder
from roccia_music.studio import processor_advisor


def _tone(hz, n=SR):
    return np.tile(.12 * np.sin(2 * np.pi * hz * np.arange(n) / SR), (2, 1))


def _frequency(x):
    return np.argmax(np.abs(np.fft.rfft(x * np.hanning(len(x)), n=SR)))


@pytest.mark.parametrize("params", [
    {"midi": True}, {"midi": 23}, {"midi": 85}, {"midi": np.nan}, {"bands": 11},
    {"bands": 24.5}, {"bands": 49}, {"clarity": 1.1}, {"clarity": -.01}, {"mix": .3}, {"unknown": 1},
])
def test_parameter_bounds_checked_before_render(params):
    with pytest.raises(RocciaError, match="vocoder"):
        chain([{"effect": "vocoder", "params": params}], 120)


def test_tuning_timbre_consonants_and_phase_across_batches():
    x = _tone(310)
    snapshot = x.copy()
    synth = vocoder(x, midi=57, bands=24)
    assert _frequency(synth[0]) == 220
    assert _frequency(vocoder(x, midi=57.5)[0]) == 226
    assert np.array_equal(x, snapshot)
    assert np.array_equal(synth, vocoder(x, midi=57, bands=24))
    assert np.array_equal(synth[0], synth[1])
    # Detect accidental oscillator resets at batch boundaries.
    assert np.max(np.abs(np.diff(synth[0, 2048:-2048]))) < .02
    bright = _tone(6181)
    textured = vocoder(bright, clarity=0)
    assert _frequency(textured[0]) > 4600
    assert not np.allclose(textured, vocoder(bright, bands=48, clarity=0))
    assert np.corrcoef(bright[0], vocoder(bright, clarity=1)[0])[0, 1] > .999


def test_silence_no_wrap_channel_isolation_and_peak_handling():
    for n in (0, 1, 25, SR):
        assert not vocoder(np.zeros((2, n))).any()
    x = np.zeros((2, SR * 2 + 37))
    x[0, -1800:] = _tone(321, 1800)[0]
    x[1, :1800] = _tone(248, 1800)[0]
    y = vocoder(x)
    assert y.shape == x.shape and y[0, -1800:].any() and y[1, :1800].any()
    assert not y[0, :-1800].any() and not y[1, 1900:].any()
    for note in (24, 84):
        hot = vocoder(_tone(6150) * 7, midi=note)
        assert np.isfinite(hot).all() and np.abs(hot).max() <= 1
    with pytest.raises(RocciaError):
        vocoder(np.full((2, 300), np.nan))


def test_insert_dry_wet_and_tempo_boundaries():
    x = _tone(230)
    step = {"effect": "vocoder"}
    assert chain([{**step, "bypass": True}], 120, x=x) is x
    assert chain([{**step, "mix": 0}], 120, x=x) is x
    np.testing.assert_allclose(chain([{**step, "mix": .4}], 120, x=x), x * .6 + vocoder(x) * .4)
    for bpm in (90, 150):
        a, b = [round(bar * 240 / bpm * SR) for bar in (.125, .25)]
        wet = chain([{**step, "bars": [.125, .25]}], bpm, x=x)
        assert np.array_equal(x[:, :a], wet[:, :a]) and np.array_equal(x[:, b:], wet[:, b:])
        assert not np.allclose(x[:, a:b], wet[:, a:b])
    info = processor_advisor.describe("vocoder")
    assert info["available"] and info["controls"]["bands"]["integer"]
    trials = processor_advisor.recommend("texture", role="vocal", evidence={"midi": 54})
    trial = next(c for c in trials["candidates"] if c["label"] == "vocoder")
    assert trial["steps"][0]["params"]["midi"] == 54


@pytest.mark.heavy
def test_file_effect_and_vocal_produce_render_preserve_take(tmp_path):
    from roccia_music.engine.render import render
    from roccia_music.engine.vocal_produce import vocal_produce

    (tmp_path / "project.json").write_text("{}")
    (tmp_path / "arrangements").mkdir()
    src = tmp_path / "take.wav"
    sf.write(src, _tone(310).T, SR)
    take = src.read_bytes()
    with pytest.raises(RocciaError, match="fresh"):
        fx_apply(str(src), "vocoder", str(src))
    params = {"midi": 57, "bands": 24, "clarity": .6}
    result = fx_apply(str(src), "vocoder", str(tmp_path / "new.wav"), params=params)
    assert _frequency(sf.read(result["path"])[0][:, 0]) == 220
    design = sound_design("vocoder", str(tmp_path / "design.wav"), bpm=120, source=str(src), note="A3")
    assert _frequency(sf.read(design["path"])[0][:, 0]) == 220
    path = tmp_path / "arrangements/v1.json"
    arr = dict(schema="roccia.arrangement/1", bpm=120, bars=1, master={"console": False},
               tracks=[dict(id="take", bus="voce", stem="take.wav", parts=[{"from": 0, "to": 1}])])
    path.write_text(json.dumps(arr))
    args = dict(chains={"take": [{"effect": "vocoder", "params": params}]}, duck=False)
    plan = vocal_produce(path, **args)
    assert not plan["saved"]
    saved = vocal_produce(path, **args, preview_id=plan["preview_id"], save=True)
    report = render(saved["arrangement_path"], str(tmp_path / "export"), mp3=False, measure=False)
    voice, sr = sf.read(report["stems"]["voce"])
    assert sr == SR and _frequency(voice[:SR, 0]) == 220
    assert json.loads(path.read_text()) == arr and src.read_bytes() == take
