"""The core pack ships each library as it was staged (<library>/<program>.sfz), not as instruments/<id>/<id>.sfz:
the catalogue must find every core instrument there (it once reported all of them as not installed)."""
from __future__ import annotations

from roccia_music.instruments import catalog


def test_core_instruments_resolve_from_the_library_layout(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_PACKS", str(tmp_path / "packs"))
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "home"))
    files = tmp_path / "packs" / "core-v1" / "files"
    for rel in ("jrhodes3d/jRhodes3d-st-no-xfade.sfz", "epic-choir/roccia-S_ah.sfz", "emilyguitar/emily_clean.sfz",
                "salamander-grand/salamander-piano/salamander-piano.sfz",
                "vsco2-ce/vsco2-brass-f-horn-stac/vsco2-brass-f-horn-stac.sfz",
                "hadzi-fia-voice/Samples/vowel_sustain/hadzi-fia-vowel-sustain.sfz",
                "hadzi-fia-voice/Programs/modules/x.sfz"):
        p = files / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("<region> sample=a.flac\n")
    want = {"rhodes": "jRhodes3d-st-no-xfade.sfz", "choir_soprano_ah": "roccia-S_ah.sfz", "guitar_clean": "emily_clean.sfz",
            "guitar_distorted": "emily_clean.sfz", "piano": "salamander-piano.sfz", "horn_stac": "vsco2-brass-f-horn-stac.sfz",
            "choir_men": "hadzi-fia-vowel-sustain.sfz"}
    for iid, name in want.items():
        e = catalog.get(iid)
        assert e["installed"] and e["sfz_abs"].endswith(name) and e["install"] is None, iid
    assert not catalog.get("violins")["installed"]              # its library is not in this fake pack
