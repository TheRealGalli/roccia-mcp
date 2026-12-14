"""Pack v2 content -> part dirs (scripts/build_parts_v2.py) and catalog fragments -> catalog.json
(scripts/merge_fragments.py), on a tiny synthetic v2 tree: CREDITS.json / oneshots.json shapes, CC BY-SA isolation,
quarantine and demo folders skipped, policy stops, packing with build_pack --from-part-dir, and a merged part
instrument that becomes "installed" once its part is in the packs dir."""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sqlite3
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

REPO = Path(__file__).resolve().parents[2]


def _load(name):
    spec = importlib.util.spec_from_file_location(name, REPO / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def bpv2():
    return _load("build_parts_v2")


@pytest.fixture(scope="module")
def mf():
    return _load("merge_fragments")


def _flac(p: Path, hz=220.0, seconds=0.3, sr=48000):
    p.parent.mkdir(parents=True, exist_ok=True)
    t = np.arange(int(seconds * sr)) / sr
    x = 0.3 * np.sin(2 * np.pi * hz * t) * np.exp(-t * 4)
    sf.write(str(p), np.stack([x, x]).T, sr, subtype="PCM_24", format="FLAC")


def _entry(sfz, licence="CC0-1.0", credit="Synth Keys by Someone, CC0", family="keys", pack="keys"):
    return {"pack": pack, "sfz": sfz, "family": family, "range": ["C3", "C5"], "max_st": 2, "lead_s": 0.0,
            "release_s": 0.2, "threshold_db": -30, "vel_curve": 1.0, "credit": credit, "licence": licence,
            "notes": "a test instrument", "build": {"from": "sfz"}}


def make_v2(root: Path) -> Path:
    v2 = root / "v2"
    # keys/src-a: one instrument, one one-shot ({"oneshots": [...]} shape), credit_line + source_urls, junk + quarantine
    a = v2 / "keys" / "src-a"
    _flac(a / "samples" / "c4.flac", 261.6)
    (a / "inst_a.sfz").write_text("<region> sample=samples/c4.flac pitch_keycenter=60\n")
    _flac(a / "oneshots" / "conga" / "hit.flac", 300)
    _flac(a / "junk.flac", 500)
    _flac(a / "_quarantine-x" / "bad.flac", 600)
    (a / "LICENSE.txt").write_text("CC0 1.0 Universal\n")
    (a / "catalog-fragment.json").write_text(json.dumps({"inst_a": _entry("src-a/inst_a.sfz")}))
    (a / "oneshots.json").write_text(json.dumps({"_comment": "x", "oneshots": [
        {"file": "oneshots/conga/hit.flac", "category": "latin_conga", "root_midi": None, "bpm": None,
         "licence": "CC0-1.0", "credit": "Synth Keys by Someone, CC0", "duration_s": 0.3}]}))
    (a / "CREDITS.json").write_text(json.dumps({"id": "src-a", "licence": "CC0-1.0", "credit_line": "Synth Keys by "
                                                "Someone, CC0", "source_urls": ["https://example.org/src-a"]}))
    # keys/src-b: CC0 instrument + CC BY-SA kit in its own folder, named sub-sources, list-shaped oneshots
    b = v2 / "keys" / "src-b"
    _flac(b / "main" / "c4.flac", 261.6)
    (b / "main.sfz").write_text("<region> sample=main/c4.flac pitch_keycenter=60\n")
    _flac(b / "sa-kit" / "samples" / "kick.flac", 60)
    (b / "sa-kit" / "kit.sfz").write_text("<region> sample=samples/kick.flac key=36\n")
    (b / "sa-kit" / "LICENSE-SA.txt").write_text("CC BY-SA 3.0 full text\n")
    (b / "catalog-fragment.json").write_text(json.dumps({
        "inst_b": _entry("src-b/main.sfz"),
        "kit_sa": _entry("src-b/sa-kit/kit.sfz", "CC-BY-SA-3.0", "Kit by Drummer, CC BY-SA 3.0", "drums")}))
    (b / "oneshots.json").write_text("[]")
    (b / "CREDITS.json").write_text(json.dumps({
        "main": {"name": "Main", "author": "Someone", "licence": "CC0-1.0", "credit": "Main by Someone, CC0",
                 "source_urls": ["https://example.org/main"], "instruments": ["inst_b"]},
        "sa": {"name": "SA Kit", "author": "Drummer", "licence": "CC-BY-SA-3.0",
               "credit": "Kit by Drummer, CC BY-SA 3.0", "source_urls": ["https://example.org/kit"],
               "folder": "sa-kit/", "instruments": ["kit_sa"]}}))
    # textures/src-c: IRs + a loop ({"files": [...]} shape), "sources" list in CREDITS, CC BY 4.0
    c = v2 / "textures" / "src-c"
    _flac(c / "ir" / "plate" / "plate_a.flac", 2000)
    _flac(c / "loops" / "vinyl" / "hiss.flac", 4000, seconds=0.5)
    (c / "catalog-fragment.json").write_text("{}")
    (c / "oneshots.json").write_text(json.dumps({"files": [
        {"file": "ir/plate/plate_a.flac", "category": "ir", "subcategory": "plate", "root_midi": None, "bpm": None,
         "licence": "CC-BY-4.0", "credit": "Plates by Lab, CC BY 4.0"},
        {"file": "loops/vinyl/hiss.flac", "category": "vinyl", "root_midi": None, "bpm": None, "loopable": True,
         "licence": "CC-BY-4.0", "credit": "Plates by Lab, CC BY 4.0"}]}))
    (c / "CREDITS.json").write_text(json.dumps({"part": "textures", "sources": [
        {"name": "Plates", "author": "Lab", "licence": "CC-BY-4.0", "credit": "Plates by Lab, CC BY 4.0",
         "url": "https://example.org/plates"}]}))
    # skipped: demo voices (no credits) and a quarantine part
    _flac(v2 / "demo-voices" / "acid" / "demo.flac")
    _flac(v2 / "_quarantine-part" / "x" / "y.flac")
    return v2


def _rows(db):
    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    try:
        return {r["id"]: dict(r) for r in con.execute("SELECT * FROM sounds")}
    finally:
        con.close()


def test_normalisers(bpv2):
    assert bpv2.oneshot_entries([{"file": "a"}]) == [{"file": "a"}]
    assert bpv2.oneshot_entries({"oneshots": [{"file": "a"}], "_comment": "x"}) == [{"file": "a"}]
    assert bpv2.oneshot_entries({"files": [{"file": "b"}, "junk"]}) == [{"file": "b"}]
    cs = bpv2.credit_sources({"licence": "CC-BY-4.0 (chops) + CC0-1.0 (orks)", "credit": "mixed", "sources": [
        {"name": "Chops", "licence": "CC-BY-4.0", "credit": "Chops by A, CC BY 4.0", "repo": "https://example.org/c"},
        {"name": "Orks", "licence": "CC0-1.0", "credit_line": "Orks by B, CC0", "page": "https://example.org/o"}]}, "s")
    assert {c["name"] for c in cs} == {"Chops", "Orks"}                 # the mixed top level is dropped
    assert {c["url"] for c in cs} == {"https://example.org/c", "https://example.org/o"}
    hats = bpv2.credit_sources({"instruments": {"hat": {"licence": "CC0-1.0", "credit": "Hat, CC0",
                                                        "source_repo": "https://example.org/hat"}}}, "s")
    assert hats[0]["instruments"] == ["hat"] and hats[0]["url"] == "https://example.org/hat"
    assert bpv2.oneshot_category("synth_kick", "oneshots/x.flac")[:3] == ("drums", "synth_kick", "kick")
    assert bpv2.oneshot_category("ir", "ir/hall/x.flac")[0] == "ir"


def test_dry_run_writes_nothing(bpv2, tmp_path):
    v2 = make_v2(tmp_path)
    out = tmp_path / "parts"
    rep = bpv2.main(["--v2", str(v2), "--out", str(out), "--dry-run", "--no-analyse"])
    assert rep["dry_run"] and set(rep["parts"]) == {"keys", "textures"}
    assert not out.exists()
    k = rep["parts"]["keys"]
    assert k["problems"] == [] and k["rows"] == 4 and k["unreferenced_audio"] == 1      # junk.flac


def test_build_parts_and_pack(bpv2, tmp_path):
    v2 = make_v2(tmp_path)
    out = tmp_path / "parts"
    rep = bpv2.main(["--v2", str(v2), "--out", str(out), "--no-analyse", "--min-free-gb", "0"])
    keys = out / "keys"
    rows = _rows(keys / "index.sqlite")
    assert set(rows) == {"instruments/inst_a", "instruments/inst_b", "instruments/kit_sa",
                         "perc/latin-conga/src-a-hit"}
    assert rows["instruments/inst_a"]["path"] == "src-a/inst_a.sfz" and rows["instruments/inst_a"]["kind"] == "multisample"
    assert rows["instruments/kit_sa"]["licence"] == "CC-BY-SA-3.0" and rows["instruments/kit_sa"]["music_use"] == "share-alike"
    assert rows["instruments/kit_sa"]["source_url"] == "https://example.org/kit"
    assert rows["perc/latin-conga/src-a-hit"]["source_url"] == "https://example.org/src-a"
    from roccia_music.sounds.policy import index_row_problems
    assert not [p for r in rows.values() for p in index_row_problems(r)]
    # files: referenced audio + sfz + licence texts; no junk, no quarantine, no metadata json
    files = {p.relative_to(keys / "files").as_posix() for p in (keys / "files").rglob("*") if p.is_file()}
    assert {"src-a/inst_a.sfz", "src-a/samples/c4.flac", "src-a/oneshots/conga/hit.flac", "src-b/sa-kit/kit.sfz",
            "src-b/sa-kit/samples/kick.flac", "src-b/sa-kit/LICENSE-SA.txt"} <= files
    assert not any("junk" in f or "_quarantine" in f or f.endswith(".json") for f in files)
    # the BY-SA kit is its own credited source with its own licence file
    srcs = json.loads((keys / "sources.json").read_text())
    sa = [k for k, s in srcs.items() if s["licence"] == "CC-BY-SA-3.0"]
    assert len(sa) == 1 and rows["instruments/kit_sa"]["source"] == sa[0]
    assert "BY-SA 3.0 full text" in (keys / "LICENSES" / f"{sa[0]}.txt").read_text()
    tex = _rows(out / "textures" / "index.sqlite")
    kinds = {r["kind"] for r in tex.values()}
    assert kinds == {"ir", "loop"}
    cred = json.loads((keys / "credits.json").read_text())
    assert cred["count"] == 4 and sum(cred["counts"].values()) == 4
    assert rep["parts"]["keys"]["rows"] == 4
    # rerun is idempotent
    bpv2.main(["--v2", str(v2), "--out", str(out), "--no-analyse", "--part", "keys", "--min-free-gb", "0"])
    assert set(_rows(keys / "index.sqlite")) == set(rows)
    # packs with build_pack --from-part-dir
    bp = _load("build_pack")
    rel = tmp_path / "release"
    r = bp.main(["--from-part-dir", str(keys), "--name", "keys", "--version", "1", "--kind", "part",
                 "--requires", "core", "--out", str(rel), "--base-url", "https://example.org/",
                 "--min-free-gb", "0"])
    assert r["count"] == 4 and (rel / "roccia-sounds-keys-v1.rmpack").exists()
    man = json.loads((rel / "roccia-sounds.json").read_text())
    assert man["schema"] == "roccia.release/2" and man["packs"][0]["requires"] == ["core"]


def test_policy_problems_stop_the_run(bpv2, tmp_path):
    v2 = make_v2(tmp_path)
    # a CC0 file inside the BY-SA folder, and a one-shot with no source url anywhere
    _flac(v2 / "keys" / "src-b" / "sa-kit" / "other.flac")
    (v2 / "keys" / "src-b" / "oneshots.json").write_text(json.dumps([
        {"file": "sa-kit/other.flac", "category": "fx", "licence": "CC0-1.0", "credit": ""}]))
    c = v2 / "textures" / "src-c" / "CREDITS.json"
    c.write_text(json.dumps({"sources": [{"name": "Plates", "licence": "CC-BY-4.0", "credit": "Plates by Lab"}]}))
    out = tmp_path / "parts"
    rep = bpv2.main(["--v2", str(v2), "--out", str(out), "--no-analyse", "--min-free-gb", "0"])
    assert "stopped" in rep and not out.exists()
    probs = " | ".join(rep["parts"]["keys"]["problems"] + rep["parts"]["textures"]["problems"])
    assert "inside the BY-SA folder" in probs and "no source url" in probs
    # --skip-bad drops the rows without a source url and builds the rest
    rep2 = bpv2.main(["--v2", str(v2), "--out", str(out), "--no-analyse", "--skip-bad", "--part", "textures", "--min-free-gb", "0"])
    assert rep2["parts"]["textures"]["rows"] == 0


def test_repo_credits_block(bpv2, tmp_path):
    v2 = make_v2(tmp_path)
    out = tmp_path / "parts"
    bpv2.main(["--v2", str(v2), "--out", str(out), "--no-analyse", "--min-free-gb", "0"])
    md = tmp_path / "CREDITS.md"
    md.write_text("# Credits\n\n## Sounds\n\nold\n\n## Thanks\n\n- everyone\n")
    creds = [json.loads(p.read_text()) for p in sorted(out.glob("*/credits.json"))]
    bpv2.update_repo_credits(creds, str(md))
    bpv2.update_repo_credits(creds, str(md))                       # replaced, not duplicated
    txt = md.read_text()
    assert txt.count(bpv2.PARTS_BEGIN) == 1 and txt.index(bpv2.PARTS_END) < txt.index("## Thanks")
    assert "Kit by Drummer, CC BY-SA 3.0 (share-alike" in txt and "Part `textures`" in txt


def test_merge_fragments(mf, tmp_path, monkeypatch):
    v2 = make_v2(tmp_path)
    cat = tmp_path / "catalog.json"
    shutil.copyfile(REPO / "src" / "roccia_music" / "instruments" / "catalog.json", cat)
    base = json.loads(cat.read_text())
    for k in list(base.pop(mf.MERGED_KEY, None) or {}):          # keep only the shipped core entries
        base.pop(k, None)
    cat.write_text(json.dumps(base))
    rep = mf.main(["--v2", str(v2), "--catalog", str(cat)])
    assert rep["merged"] == 3 and rep["by_part"] == {"keys": 3}
    data = json.loads(cat.read_text())
    assert data["inst_a"]["pack"] == "keys" and data["kit_sa"]["share_alike"] is True
    assert data[mf.MERGED_KEY]["kit_sa"] == "keys/src-b"
    once = cat.read_text()
    mf.main(["--v2", str(v2), "--catalog", str(cat)])
    assert cat.read_text() == once                                  # idempotent
    # a fragment id that collides with a core instrument is refused
    frag = v2 / "keys" / "src-a" / "catalog-fragment.json"
    frag.write_text(json.dumps({"piano": _entry("src-a/inst_a.sfz")}))
    with pytest.raises(SystemExit, match="already in the shipped catalogue"):
        mf.main(["--v2", str(v2), "--catalog", str(cat)])
    # a gone fragment drops its ids on the next merge
    frag.write_text("{}")
    rep = mf.main(["--v2", str(v2), "--catalog", str(cat)])
    assert rep["removed"] == ["inst_a"] and "inst_a" not in json.loads(cat.read_text())


def test_merged_instrument_installed_with_its_part(mf, bpv2, tmp_path, monkeypatch, home):
    v2 = make_v2(tmp_path)
    cat = tmp_path / "catalog.json"
    cat.write_text(json.dumps({"_comment": "test"}))
    mf.main(["--v2", str(v2), "--catalog", str(cat)])
    from roccia_music.instruments import catalog
    monkeypatch.setattr(catalog, "CATALOG", cat)
    catalog._shipped.cache_clear()
    try:
        e = catalog.get("inst_a")
        assert e["pack"] == "keys" and not e["installed"] and e["install"] == "sounds_install('keys')"
        listed = {i["id"]: i for i in catalog.list_instruments(pack="keys")}
        assert set(listed) == {"inst_a", "inst_b", "kit_sa"} and listed["kit_sa"]["install"]
        assert catalog.list_instruments(pack="keys", installed_only=True) == []
        # "install" the part: its part dir unpacked as <packs>/keys-v1/
        out = tmp_path / "parts"
        bpv2.main(["--v2", str(v2), "--out", str(out), "--no-analyse", "--part", "keys", "--min-free-gb", "0"])
        shutil.copytree(out / "keys", Path(os.environ["ROCCIA_MUSIC_PACKS"]) / "keys-v1")
        e = catalog.get("inst_a")
        assert e["installed"] and e["install"] is None and e["sfz_abs"].endswith("inst_a.sfz")
        from roccia_music.instruments.sampler import Instrument
        inst = Instrument("kit_sa")
        assert inst.sources[0]["licence"] == "CC-BY-SA-3.0"
    finally:
        catalog._shipped.cache_clear()
