import json
import os

import numpy as np
import pytest

from roccia_music.core import SR
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import read_manifest
from roccia_music.fx._dsp import side_mid_db
from roccia_music.fx.pitched import detect_pitch
from roccia_music.instruments import api, catalog
from roccia_music.instruments.sampler import Instrument, fold_loop, render_curves, render_notes, render_section
from tests.fixtures.gen import sfz_instrument


@pytest.fixture
def inst(tmp_path):
    return Instrument("test", sfz_path=sfz_instrument(str(tmp_path / "inst")), release_s=0.3)


def test_pick_nearest_ties_transpose_down(inst):
    f, st = inst.pick(50, 0.2)                 # 48 and 52 both 2 st away: take 52 and go down
    assert os.path.basename(f).startswith("s52_v1") and st == -2
    f, st = inst.pick(49, 0.2)
    assert os.path.basename(f) == "s48_v1.wav" and st == 1
    f, _ = inst.pick(49, 1.0)
    assert os.path.basename(f) == "s48_v2.wav"  # loud layer
    a, _ = inst.pick(52, 0.2)
    b, _ = inst.pick(52, 0.2)
    assert a != b                               # round robin
    inst.pick(70, 0.2)
    assert inst.warnings and "transposed" in inst.warnings[-1]


@pytest.mark.parametrize("midi", [50, 53.5, 57])
def test_render_pitch_and_no_click(inst, midi):
    x, P = render_notes(inst, [(0.0, midi, 0.5, 0.6)], 1.2)
    y = x[:, P:]
    f = detect_pitch(y, 60, 1000, 0.05, 0.45)
    assert f is not None and abs(f - midi) * 100 < 5
    end = int(0.8 * SR)                         # note end (0.5) + release (0.3)
    body = np.sqrt(np.mean(y[:, int(0.1 * SR):int(0.4 * SR)] ** 2))
    last = np.sqrt(np.mean(y[:, end - int(0.01 * SR):end] ** 2))
    assert 20 * np.log10(last / body) < -40
    assert np.abs(y[:, end + 10:]).max() < 1e-9


def test_attack_aligned_and_pedal(inst):
    x, P = render_notes(inst, [(0.1, 48, 0.2, 0.6)], 2.0, pedal=[(0.0, 1.0)])
    y = np.abs(x[0, P:])
    onset = np.argmax(y > 0.01 * y.max()) / SR
    assert abs(onset - 0.1) < 0.006             # the 20 ms of silence in the sample was skipped
    assert y[int(0.9 * SR)] > 0.05 * y.max() and y[int(1.35 * SR):].max() < 1e-9   # pedal holds to 1.0 s


def test_section_wider_same_pitch(inst):
    notes = [(0.0, 52, 1.0, 0.6)]
    one, P = render_notes(inst, notes, 1.2)
    six, P6 = render_section(inst, notes, 1.2, voices=6)
    a, b = one[:, P:P + int(0.9 * SR)], six[:, P6:P6 + int(0.9 * SR)]
    assert side_mid_db(b) > side_mid_db(a) + 10
    f = detect_pitch(b, 60, 1000, 0.1, 0.8)
    assert f is not None and abs(f - 52) * 100 < 20


def test_curves_slide(inst):
    x, P = render_curves(inst, [(0.0, [(0.0, 52), (0.3, 52), (0.5, 55)], 1.0, 0.6, 0, 5)], 1.2)
    y = x[:, P:]
    assert abs(detect_pitch(y, 60, 1000, 0.05, 0.28) - 52) < 0.1
    assert abs(detect_pitch(y, 60, 1000, 0.6, 0.95) - 55) < 0.1


def test_fold_loop_keeps_energy():
    x = np.zeros((2, 1000))
    x[:, 50:1000] = 1.0
    y = fold_loop(x, 100, 400)
    assert y.shape == (2, 400) and np.isclose(y.sum(), x.sum())


def _fake_pack(tmp_path, monkeypatch):
    root = tmp_path / "packs" / "core-v1" / "files" / "instruments" / "piano"
    sfz_instrument(str(root))
    os.rename(root / "main.sfz", root / "piano.sfz")
    monkeypatch.setenv("ROCCIA_MUSIC_PACKS", str(tmp_path / "packs"))


def test_catalog_installed_and_render_tool(tmp_path, monkeypatch):
    listed = {i["id"]: i for i in catalog.list_instruments()}
    assert listed["piano"]["installed"] is False
    with pytest.raises(RocciaError) as e:
        Instrument("piano")
    assert "sounds_install" in getattr(e.value, "hint", "")
    _fake_pack(tmp_path, monkeypatch)
    assert {i["id"]: i for i in catalog.list_instruments("keys")}["piano"]["installed"] is True
    out = tmp_path / "parts" / "keys.wav"
    r = api.instrument_render("piano", [[0, "C3", 1, 0.7], [1, 52, 1, 0.5]], str(out), bpm=120, time_unit="beats",
                              style="piano", pedal=[[0, 2]])
    assert os.path.exists(r["path"]) and r["duration_s"] == pytest.approx(1.0 + 1.0, abs=0.01)
    m = read_manifest(r["path"])
    assert m["generator"] == "instrument_render" and m["notes"][0][:2] == [0.0, 48.0]
    assert m["sources"][0]["licence"] == "CC-BY-3.0" and "Salamander" in r["credit"]
    loop = api.instrument_render("piano", [[0, 48, 1, 0.7], [3, 52, 1.5, 0.7]], str(tmp_path / "loop.wav"), bpm=120,
                                 time_unit="beats", loop_bars=1, section_voices=3)
    assert loop["duration_s"] == pytest.approx(2.0, abs=1e-3)
    from tests.core.test_midifile import write_song
    song = write_song(tmp_path / "song.mid", bpm=120)
    fm = api.instrument_render("piano", None, str(tmp_path / "from_midi.wav"), style="piano",
                               midi={"path": str(song), "track": "lead", "to_beat": 4})
    assert fm["midi"]["bpm_used"] == 120 and fm["midi"]["pedal"] == 1
    m = read_manifest(fm["path"])
    assert [n[1] for n in m["notes"]] == [67.0, 70.0] and m["params"]["pedal"] == [[0.0, 3.0]]


def test_catalog_json_contract():
    data = json.loads(catalog.CATALOG.read_text())
    entries = {k: v for k, v in data.items() if not k.startswith("_")}
    must = {"piano", "violas", "cellos", "trombone", "trumpet", "trumpet_stac", "horn", "horn_stac", "rhodes",
            "rhodes_vibrato", "guitar_clean", "guitar_distorted", "choir_men", "choir_men_stac"}
    assert must <= set(entries)
    text = json.dumps(data).lower()
    assert "sonatina" in data["_not_included"].lower()
    merged = data.get("_merged_fragments", {})
    parts = {"keys", "band", "drums-plus", "winds-orch", "synths-vintage", "textures-space", "world", "crate"}
    for iid, e in entries.items():
        if iid in merged:                    # pack v2 part instruments (scripts/merge_fragments.py)
            assert e["pack"] in parts and merged[iid].split("/")[0] == e["pack"], iid
            assert e["licence"] in ("CC0-1.0", "PD", "Unlicense", "CC-BY-3.0", "CC-BY-4.0", "CC-BY-SA-3.0",
                                    "CC-BY-SA-4.0"), iid
            assert e["sfz"].startswith(merged[iid].split("/", 1)[1] + "/") and e["sfz"].endswith(".sfz"), iid
            assert ".." not in e["sfz"].split("/")
        else:
            assert e.get("pack", "core") == "core", iid
            assert e["licence"] in ("CC0-1.0", "CC-BY-3.0", "CC-BY-4.0", "Unlicense"), iid
            assert e["sfz"].startswith("instruments/") and e["sfz"].endswith(".sfz")
        assert e["credit"] and e["notes"] and len(e["range"]) == 2
        assert "sonatina" not in (e["credit"] + e["notes"]).lower() and "vpo" not in e["credit"].lower()
    assert not __import__("re").search(r"/(users|home)/\w", text)


def test_starter_instruments_installed_and_credited_by_path():
    """The starter set's SFZs (files/vsco2-ce/..., files/hadzi-fia-voice/...) count as the catalogue instruments
    `cellos` / `choir_men_stac`, and playing them by path keeps the catalogue licence and credit."""
    from roccia_music.instruments import catalog
    from roccia_music.instruments.sampler import Instrument
    for iid in ("cellos", "choir_men_stac"):
        e = catalog.get(iid)
        if not e["installed"]:
            pytest.skip("starter set not present in this checkout")
        assert catalog.find_by_sfz(e["sfz_abs"]) == iid
        inst = Instrument(e["sfz_abs"])
        src = inst.sources[0]
        assert src["licence"] == "CC0-1.0" and src["redistributable"] is True
        assert src["credit"] == e["credit"]


def test_instrument_list_is_compact_by_default(tmp_path, monkeypatch):
    from roccia_music.server import build_server
    _fake_pack(tmp_path, monkeypatch)
    ask = build_server().roccia_functions["instruments_list"]
    short, full = ask(), ask(details=True)
    row = next(r for r in short["instruments"] if r["id"] == "piano")
    assert set(row) <= {"id", "family", "star", "range"} and "-" in row["range"]
    absent = {r["id"] for r in full["instruments"] if not r["installed"]}
    assert absent and absent == {i for ids in short["not_installed"].values() for i in ids}
    assert absent.isdisjoint(r["id"] for r in short["instruments"])
    assert len(json.dumps(short)) < len(json.dumps(full)) / 5
    assert next(r for r in ask(family="keys")["instruments"] if r["id"] == "piano")["notes"]
    assert {"credit", "licence", "install"} <= set(full["instruments"][0])
