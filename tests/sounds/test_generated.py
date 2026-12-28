"""Generated sounds use one WAV, one source manifest and two interchangeable indexes."""
import json
import runpy
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import LicenceError, MissingSound, RocciaError
from roccia_music.core.manifest import read_manifest
from roccia_music.engine import arrangement
from roccia_music.sounds import generated, index, licences, search, user
from roccia_music.studio import folder, library, multiverse


def make(root, name="Stella Rossa", **opts):
    x = .5 * np.sin(np.arange(4800) * (2 * np.pi * 90 / 48000))
    return generated.publish(root, name, np.stack((x, -.75*x)), 48000, {"seed": 1, "depth": .8}, role="impact",
                             category="fx", tags=["cinematic", "stellar"], description="Dense shockwave", **opts)


def test_one_sound_across_studio_mcp_and_cli(tmp_path, home):
    song = tmp_path / "progetti" / "song"
    song.mkdir(parents=True)
    assert not library.project_catalog(song)
    made = make(tmp_path, root_midi=41.25)
    ref = made["ref"]
    pcm = Path(made["file"])
    assert ref == "../../suoni-miei/loops/stella-rossa.wav"
    assert arrangement.resolve_ref(ref, str(song)) == index.resolve(made["mcp_ref"]) == str(pcm)
    assert sf.info(pcm).subtype == "PCM_24"
    row = made["metadata"]
    assert row == json.loads((pcm.parent / "indice.json").read_bytes())["suoni"][0]
    assert row["star"] and row["generated"] and row["root_midi"] == 41.25
    assert row["duration_s"] == .1 and len(row["peaks"]) == 64 and len(row["bands"]) == 7
    assert np.argmax(row["bands"]) == 2 and row["loudness_lufs"] < 0
    assert row["recipe"] == read_manifest(str(pcm))["params"]["recipe"]
    result = search.search("shockwave", genre="cinematic")[0]
    assert result["ref"] == made["mcp_ref"] and result["studio_ref"] == ref
    detail = index.info(made["mcp_ref"])
    assert detail["bands"] == row["bands"] and detail["recipe"] == row["recipe"] and detail["sources"] == [generated.ORIGINAL]
    points = library.project_catalog(song)
    assert len(points) == 1 and points[0]["ref"] == ref and points[0]["aliases"] == [made["mcp_ref"]]
    loops = runpy.run_path(str(Path(__file__).parents[2] / "scripts" / "loops.py"))
    assert loops["library_row"](pcm, {}) == row
    html = runpy.run_path(str(Path(__file__).parents[2] / "scripts" / "loops_html.py"))
    assert not html["catalog"](tmp_path)["suoni"]
    # A portable Studio must remain playable without its old SQLite cache.
    alias = made["mcp_ref"].split("/")[0].removeprefix("user:")
    with pytest.raises(RocciaError):
        user.rescan(alias)
    private = pcm.parent / "private.wav"
    private.write_bytes(b"private")
    with pytest.raises(MissingSound):
        index.resolve("user:" + alias + "/" + private.name)
    user.remove_folder(alias)
    assert library.project_catalog(song) == points


def test_concurrent_publication_preserves_uploads(tmp_path, home):
    directory = tmp_path / "suoni-miei" / "loops"
    directory.mkdir(parents=True)
    previous = {"ref": "../../suoni-miei/loops/stella-rossa.wav", "file": "suoni-miei/loops/stella-rossa.wav", "custom": True}
    path = directory / "indice.json"
    path.write_text(json.dumps({"schema": generated.SCHEMA, "suoni": [previous], "custom": 18}))
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(make, [tmp_path]*4))
    doc = json.loads(path.read_bytes())
    assert len(doc["suoni"]) == 5 and doc["suoni"][-1] == previous and doc["custom"] == 18
    assert len({item["file"] for item in results}) == 4
    assert len(search.search("stellar")) == 4
    assert user.list_folders()[0]["count"] == 4


def test_fail_closed_and_rollback(tmp_path, home, monkeypatch):
    directory = tmp_path / "suoni-miei" / "loops"
    directory.mkdir(parents=True)
    path = directory / "indice.json"
    path.write_text("{")
    with pytest.raises(RocciaError):
        make(tmp_path)
    assert path.read_text() == "{" and not list(directory.glob("*.wav"))
    path.unlink()
    first = make(tmp_path)
    before = path.read_bytes()
    replace = Path.replace

    def fail(src, dest):
        if dest == path:
            raise OSError("publication failed")
        return replace(src, dest)

    monkeypatch.setattr(Path, "replace", fail)
    with pytest.raises(OSError):
        make(tmp_path)
    assert path.read_bytes() == before
    assert list(directory.glob("*.wav")) == [Path(first["file"])]
    assert list(directory.glob("*.roccia.json")) == [Path(first["manifest"])]
    assert len(search.search("stellar")) == 1


def test_provenance(tmp_path, home):
    for lic in ("unknown", "CC-BY-4.0", "CC-BY-NC"):
        with pytest.raises(LicenceError):
            make(tmp_path, sources=[{"id": "test", "licence": lic}])
    made = make(tmp_path, sources=[generated.ORIGINAL, {"id": "test", "licence": "CC-BY-4.0", "credit": "Test author"}])
    plugin = {"id": "test-instrument", "licence": "plugin-render", "redistributable": False}
    patch = make(tmp_path, sources=[generated.ORIGINAL, plugin])
    assert index.info(patch["mcp_ref"])["licence"] == "plugin-render"
    assert not index.info(patch["mcp_ref"])["redistributable"]
    loops = runpy.run_path(str(Path(__file__).parents[2] / "scripts" / "loops.py"))
    assert loops["library_row"](Path(patch["file"]), {}) == patch["metadata"]
    with pytest.raises(ValueError):
        loops["provenance"]([plugin])
    with pytest.raises(LicenceError):
        make(tmp_path, sources=[dict(plugin, redistributable=True)])
    song = tmp_path / "progetti" / "song"
    song.mkdir(parents=True)
    for ref in (made["ref"], made["mcp_ref"]):
        arr = song / "v1.json"
        arr.write_text(json.dumps({"sounds": {"effect": {"file": ref}}}))
        result = licences.audit(str(arr))
        assert result["ok"] and result["credits"] == ["Test author"]


def test_generated_sound_is_a_playable_constellation_seed(tmp_path, home):
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22:
        pytest.skip("Studio requires Node 22+")
    song = tmp_path / "progetti" / "example"
    song.mkdir(parents=True)
    (song / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Original", 96)
    sf.write(song / "hit.wav", np.sin(np.arange(4800)*.05)*.3, 48000)
    arr.update(sounds={"fx": {"file": "hit.wav", "role": "impact"}},
               tracks=[{"id": "hit", "sound": "fx", "bus": "fx", "parts": [{"hits": [[0, 0, 1]]}]}])
    folder.write_new_version(song, arr)
    made = make(tmp_path)
    result = multiverse.constellation(song, "v1", query="stellar")
    assert result["matches"] == 1 and result["sounds"][0]["ref"] == made["ref"]
    multiverse.constellation(song, "v1", mode="single", seed=made["mcp_ref"], tracks=["hit"], title="V7", save=True)
    version = json.loads((song / "arrangements" / "v2.json").read_bytes())
    assert version["sounds"][version["tracks"][0]["sound"]]["file"] == made["ref"]


def test_search_tracks_browser_reclassification(tmp_path, home):
    made = make(tmp_path)
    catalog = Path(made["file"]).with_name("indice.json")
    doc = json.loads(catalog.read_bytes())
    doc["suoni"][0].update(category="pad", subcategory="pad", role="pad", root_midi=40.5, licence="unknown")
    catalog.write_text(json.dumps(doc))
    found = search.search("shockwave", category="pad", root_midi_near=41)
    assert len(found) == 1 and found[0]["root_midi"] == 40.5 and found[0]["licence"] == "user-declared:ours"
    assert not search.search("shockwave", category="fx")


def test_renamed_personal_star_keeps_design_notes_and_ref(tmp_path, home):
    made = make(tmp_path)
    wav = Path(made["file"])
    for path in (wav.with_name("indice.json"), wav.with_suffix(".roccia.json")):
        doc = json.loads(path.read_bytes())
        target = doc["params"] if "params" in doc else doc["suoni"][0]
        target.update(originalLabel=target["name"], name="Aurivessa")
        path.write_text(json.dumps(doc))
    found = search.search("Aurivessa")[0]
    assert found["name"] == "Aurivessa"
    assert found["ref"] == search.search("shockwave")[0]["ref"]
