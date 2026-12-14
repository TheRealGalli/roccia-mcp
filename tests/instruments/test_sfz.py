import os

from roccia_music.instruments.sfz import note_value, read_sfz, write_sfz_from_names, zones
from tests.fixtures.gen import sfz_instrument, tone


def test_read_sfz_inheritance_define_include(tmp_path):
    main = sfz_instrument(str(tmp_path / "inst"))
    regs = read_sfz(main)
    assert len(regs) == 8                                       # include loop cut, release region still listed
    r0 = regs[0]
    assert r0["_file"] == os.path.join(str(tmp_path / "inst"), "samples", "s48_v1.wav")   # default_path + $EXT
    assert r0["ampeg_release"] == "0.3"                         # <global>
    assert r0["volume"] == "-1"                                 # <master> from the #include
    assert r0["lovel"] == "1"                                   # <group>
    loud = [r for r in regs if r["sample"].endswith("s52_v2.wav")][0]
    assert loud["lovel"] == "64"                                # #define $LOUD
    assert regs[-1]["trigger"] == "release"


def test_zones_rank_layers_and_round_robins(tmp_path):
    z = zones(sfz_instrument(str(tmp_path / "inst")))
    assert len(z) == 7                                          # release region skipped
    assert {(r, layer) for r, layer, _, _ in z} == {(48, 1), (52, 1), (55, 1), (48, 2), (52, 2), (55, 2)}
    rr = sorted((rr, os.path.basename(f)) for r, layer, rr, f in z if r == 52 and layer == 1)
    assert rr == [(1, "s52_v1_rr1.wav"), (2, "s52_v1_rr2.wav")]  # ranked by lorand
    assert any(r == 55 and f.endswith("s55_v1.wav") for r, _, _, f in z)     # note name g3 = 55


def test_zones_keep_and_missing_files(tmp_path):
    main = sfz_instrument(str(tmp_path / "inst"))
    os.remove(tmp_path / "inst" / "samples" / "s55_v2.wav")
    z = zones(main, keep=lambda d: "v2" in d["sample"])
    assert sorted(r for r, *_ in z) == [48, 52]


def test_note_values():
    assert note_value("c4") == 60 and note_value("Ab1") == 32 and note_value("Ds2") == 39 and note_value("61") == 61


def test_write_sfz_from_names_octave_offset_and_pitch_map(tmp_path):
    folder = tmp_path / "lib" / "sus"
    from roccia_music.core import save
    for name in ("Viola_sus_C2_v1_1", "Viola_sus_C2_v1_2", "Viola_sus_E2_v1_1", "Viola_sus_C2_v2_1", "Viola_sus_E2_v2_1"):
        save(tone(48, 0.1), str(folder / f"{name}.wav"), bits=16)
    out = write_sfz_from_names(str(folder), r"_(?P<n>[A-G]#?\d)_v(?P<v>\d)_(?P<rr>\d)", str(tmp_path / "pack" / "violas.sfz"),
                               octave_offset=1)
    z = zones(out)
    assert sorted({r for r, *_ in z}) == [48, 52]               # names one octave low -> +12
    assert {layer for _, layer, _, _ in z} == {1, 2}
    assert sorted(rr for r, layer, rr, _ in z if r == 48 and layer == 1) == [1, 2]
    regs = read_sfz(out)
    lo = [r for r in regs if r["pitch_keycenter"] == "48"][0]
    assert lo["hikey"] == "49"                                  # tie (50) goes to the upper sample: transposes down
    assert all(os.path.exists(r["_file"]) for r in regs)
    # measured pitches: a take that sings 47.7 gets pitch_keycenter 48 and +30 cents of tune
    out2 = write_sfz_from_names(str(folder), r"_rr(?P<rr>\d)$|Viola", str(tmp_path / "pack" / "v2.sfz"),
                                pitch_map={"Viola_sus_C2_v1_1.wav": 47.7})
    z2 = zones(out2)
    assert any(abs(r - 47.7) < 1e-6 for r, *_ in z2)
