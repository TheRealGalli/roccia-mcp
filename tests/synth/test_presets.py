import numpy as np
import pytest

from roccia_music.core import paths
from roccia_music.core.errors import MissingSound
from roccia_music.synth import host, presets, recipes


@pytest.fixture
def fake_presets(tmp_path, monkeypatch):
    surge = tmp_path / "SurgeXTData"
    for rel in ("patches_factory/Basses/Sub 1.fxp", "patches_factory/Pads/Warm Choir.fxp",
                "patches_factory/Templates/Init Saw.fxp", "patches_3rdparty/Luna/Bells/Glass Bell.fxp",
                "patches_3rdparty/Luna/Audio In/Vocoder.fxp"):
        f = surge / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"CcnK")
    carts = tmp_path / "Cartridges"
    (carts / "SynprezFM").mkdir(parents=True)
    (carts / "SynprezFM" / "SynprezFM_03.syx").write_bytes(host.cartridge_from_voice(bytes(145) + b"E.PIANO 1 "))
    (carts / "notes.syx").write_bytes(b"\xf0\x43 not a cartridge")
    monkeypatch.setattr(paths, "surge_data_dirs", lambda: [surge, tmp_path / "missing"])
    monkeypatch.setattr(paths, "dexed_cartridge_dirs", lambda: [carts])
    presets.clear_cache()
    yield
    presets.clear_cache()


def test_catalog_reads_every_preset_where_the_plugins_keep_them(fake_presets):
    ids = {e["id"]: e for e in presets.catalog()}
    assert set(ids) == {"surge:Basses/Sub 1", "surge:Pads/Warm Choir", "surge:3rdparty/Luna/Bells/Glass Bell",
                        *(f"dexed:SynprezFM_03/{i}" for i in range(32))}       # templates and audio-in skipped
    assert ids["surge:Basses/Sub 1"]["role"] == "bass" and ids["surge:Pads/Warm Choir"]["role"] == "pad"
    assert ids["surge:3rdparty/Luna/Bells/Glass Bell"]["author"] == "Luna"
    assert ids["dexed:SynprezFM_03/7"]["name"] == "E.PIANO 1" and ids["dexed:SynprezFM_03/7"]["role"] == "keys"
    assert ids["dexed:SynprezFM_03/7"]["layer"] == {"engine": "dexed", "cartridge": "SynprezFM/SynprezFM_03.syx",
                                                     "program": 7}


def test_search_by_words_and_role(fake_presets):
    r = presets.find("luna bell")
    assert [p["id"] for p in r["presets"]] == ["surge:3rdparty/Luna/Bells/Glass Bell"]
    assert presets.find("", role="bass")["total"] == 1
    allp = presets.find("", limit=5)
    assert allp["total"] == 35 and allp["shown"] == 5 and allp["by_engine"] == {"surge": 3, "dexed": 32}
    assert presets.find("dexed piano")["total"] == 32 and presets.find("violin")["total"] == 0


def test_a_preset_id_is_a_one_layer_recipe(fake_presets):
    r = recipes.get("surge:Basses/Sub 1")
    assert r["layers"] == [{"engine": "surge", "patch": "patches_factory/Basses/Sub 1.fxp"}] and r["fx"] == []
    assert recipes.validate(r)["id"] == "surge_basses_sub_1"
    assert recipes.get("dexed:SynprezFM_03/31")["layers"][0]["program"] == 31
    with pytest.raises(MissingSound, match="unknown surge preset"):
        recipes.get("surge:Basses/Nope")


@pytest.mark.plugins
@pytest.mark.heavy
def test_presets_play(tmp_path):
    from roccia_music.core import load, plugins
    from roccia_music.synth import api
    if plugins.find("Surge XT") is None or plugins.find("Dexed") is None:
        pytest.skip("Surge XT or Dexed not installed")
    presets.clear_cache()
    picks = [presets.find("", engine=e, role=r, limit=1)["presets"] for e, r in
             (("surge", "bass"), ("surge", "pad"), ("dexed", "keys"))]
    if not all(picks):
        pytest.skip("the synths' presets are not installed")
    for (p,) in picks:
        r = api.synth_render(p["id"], [[0, 48, 1, 0.8], [1, 55, 1, 0.8]], str(tmp_path / "p.wav"), bpm=120,
                             time_unit="beats")
        x = load(r["path"])
        assert np.abs(x).max() > 0.01 and r["lufs"] > -20, p["id"]
