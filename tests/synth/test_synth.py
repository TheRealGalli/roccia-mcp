import json
import os

import numpy as np
import pytest

from roccia_music.core import plugins
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest
from roccia_music.fx import _dsp
from roccia_music.synth import api, host, recipes

NOTES = [(0.0, 43, 0.5, 0.8), (0.5, 55, 0.5, 0.7), (1.0, 58, 1.0, 0.8), (1.0, 62, 1.0, 0.7)]


def test_shipped_recipes_valid_and_portable():
    ids = recipes.shipped_ids()
    assert len(ids) >= 9
    for rid in ids:
        raw = json.loads((recipes.SHIPPED / f"{rid}.json").read_text())
        r = recipes.validate(raw)
        assert r["id"] == rid and r["licence"] == "CC0-1.0"
        for L in r["layers"]:
            if L["engine"] == "surge":
                assert not os.path.isabs(L["patch"]) and L["patch"].startswith(("patches_factory/", "patches_3rdparty/"))
            if L["engine"] == "dexed" and "cartridge" in L:     # only cartridges that ship inside the official Dexed
                assert L["cartridge"] == "Dexed_01.syx" or L["cartridge"].startswith("SynprezFM/SynprezFM_")
        text = json.dumps(raw).lower()
        assert "voxengo" not in text and "supermassive" not in text and not os.path.isabs(text.strip('"'))


def test_list_and_save(tmp_path):
    lst = recipes.list_recipes(role="bass")
    assert {r["id"] for r in lst} >= {"bass_pulse_dx"} and all("available" in r for r in lst)
    mine = {"id": "my_pad", "role": "pad", "layers": [{"engine": "odin", "param": {}}], "fx": [{"ir": "hall-large", "mix": 0.2}]}
    p = recipes.save(mine)
    assert os.path.exists(p) and recipes.get("my_pad")["role"] == "pad"
    with pytest.raises(RocciaError):
        recipes.save(mine)
    recipes.save(mine, overwrite=True)
    with pytest.raises(RocciaError):
        recipes.save({"id": "Bad Id", "role": "x", "layers": [{"engine": "surge", "patch": "a.fxp"}]})
    with pytest.raises(RocciaError):
        recipes.save({"id": "bad_voice", "role": "x", "layers": [{"engine": "dexed", "voice": "00"}]})


def test_notes_to_midi_order():
    msgs = host.notes_to_midi([(0, 60, 1.0, 1.0), (1.0, 60, 1.0, 0.5)], transpose=2, vel_scale=0.5)
    assert [(m.type, m.time) for m in msgs] == [("note_on", 0.0), ("note_off", 1.0), ("note_on", 1.0), ("note_off", 2.0)]
    assert msgs[0].note == 62 and msgs[0].velocity == 64


def test_juce_codec_and_dx7_voice_roundtrip():
    data = bytes(range(256)) * 3
    assert host.juce_b64_decode(host.juce_b64_encode(data)) == data
    rng = np.random.default_rng(0)
    op = [99] * 8 + [99, 99, 99, 3, 3, 7, 3, 7, 99, 1, 31, 99, 14]
    widths = op * 6 + [99] * 8 + [31, 7, 1, 99, 99, 99, 99, 1, 5, 7, 48] + [90] * 10
    v = bytes(int(rng.integers(0, w + 1)) for w in widths)
    assert len(v) == 155
    assert host.vmem_to_vced(host.vced_to_vmem(v)) == v
    syx = host.cartridge_from_voice(v)
    assert len(syx) == 4104 and syx[0] == 0xF0 and syx[-1] == 0xF7


def test_fx_chain_skips_missing_vst_and_resolves_note_values():
    ch = host.fx_chain([{"vst": "NoSuchPlugin"}, {"pb": "Delay", "args": {"delay_seconds": "1/8d", "mix": 0.3}},
                        {"ir": "plate-short", "mix": 0.2, "tail_s": 0.5}], bpm=120)
    assert ch.warnings and "NoSuchPlugin" in ch.warnings[0]
    x = np.zeros((2, 48000))
    x[:, 0] = 1
    y = ch(x)
    assert y.shape == x.shape and abs(int(np.argmax(np.abs(y[0, 100:]) > 0.05)) + 100 - 18000) < 300
    with pytest.raises(RocciaError):
        host.fx_chain([{"pb": "load_plugin", "args": {"path_to_plugin_file": "x"}}])


def test_missing_synth_is_reported(monkeypatch):
    monkeypatch.setattr(plugins, "find", lambda name: None)
    r = {x["id"]: x for x in recipes.list_recipes()}["lead_ob8_brass"]
    assert r["available"] is False and "plugin Surge XT" in r["missing"]
    with pytest.raises(RocciaError) as e:
        recipes.render("lead_ob8_brass", NOTES)
    assert "plugins_install" in e.value.hint


def _available(rid):
    return {x["id"]: x for x in recipes.list_recipes()}[rid]["available"]


@pytest.mark.plugins
@pytest.mark.heavy
@pytest.mark.parametrize("rid", recipes.shipped_ids())
def test_render_every_shipped_recipe(rid, tmp_path):
    if not _available(rid):
        pytest.skip(f"{rid}: synths or their content not installed")
    r = api.synth_render(rid, [list(n) for n in NOTES], str(tmp_path / f"{rid}.wav"), bpm=108)
    from roccia_music.core import load
    x = load(r["path"])
    if np.abs(x).max() <= 0.01:          # tell which layer is silent on this OS
        lay = []
        for i, L in enumerate(recipes.get(rid)["layers"]):
            p = host.load_layer(L, key=f"diag{i}")
            y = host.play(p, [tuple(n) for n in NOTES], 4.0, L.get("transpose", 0))
            lay.append((L["engine"], float(np.abs(y).max()), float(np.abs(host.fx_chain(L.get("fx"), 108)(y)).max())))
        pytest.fail(f"{rid} is silent: per layer (engine, peak, peak after layer fx) = {lay}, warnings {r['warnings']}")
    assert np.abs(x).max() > 0.01
    assert abs(_dsp.lufs(x) - (-16.0)) <= 1.0
    assert 20 * np.log10(np.abs(x).max()) <= -1.0 + 0.05
    m = read_manifest(r["path"])
    assert m["generator"] == "synth_render" and len(m["notes"]) == 4 and m["plugins"]
