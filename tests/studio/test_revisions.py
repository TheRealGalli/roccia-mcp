"""Both preview and destructive tests run strictly inside throwaway projects."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from roccia_music.core.errors import RocciaError
from roccia_music.studio import folder as F
from roccia_music.studio.api import ApiError, Studio
from roccia_music.studio.revisions import project_finalize


class RevisionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.p = self.root / "beat"
        self.p.mkdir()
        (self.p/"project.json").write_text('{"title":"Test"}')
        self.arr = F.empty_arrangement("Test", 96)
        self.arr.pop("meta")
        _, self.base = F.write_new_version(self.p, self.arr)
        self.api = Studio(self.root,True)

    def save(self, src, stamp):
        return self.api.r_versione({},dict(p="beat", da=src, lavoro=True, modificato=stamp, arrangement=self.arr))

    def test_save(self):
        before = self.base.read_bytes()
        first = self.save("v1", self.base.stat().st_mtime)
        self.assertEqual(first["nome"], "v2")
        self.arr["title"] = "Second edit"
        second = self.save("v2", first["modificato"])
        self.assertEqual(second["nome"], "v3")
        self.assertEqual(first["variant"], {"id": 1, "revision": 2, "title": "Test"})
        self.assertEqual(second["variant"], {"id": 1, "revision": 3, "title": "Test"})
        self.assertEqual(json.loads((self.p/first["file"]).read_text())["title"], "Test")
        working = self.p/second["file"]
        self.assertEqual(json.loads(working.read_text())["title"], "Second edit")
        self.assertEqual(json.loads(working.read_text())["meta"]["studio"]["da"], "v2")
        self.assertEqual(self.base.read_bytes(),before)
        with self.assertRaises(ApiError):
            self.save("v2", first["modificato"]-1)
        self.assertEqual(F.version_names(self.p), ["v1", "v2", "v3"])
        F.write_new_version(self.p, self.arr)
        self.assertEqual(self.save("v2", first["modificato"])["nome"], "v5")

    def test_print_and_manual_source_survive_cleanup(self):
        F.write_new_version(self.p, self.arr)
        self.arr["meta"] = {"production":{"from":"v2","monitor_reference_db":{"base":-12}}}
        F.write_new_version(self.p, self.arr)
        self.arr["meta"]["production"].update(changes=[], print={"version":"v3"})
        F.write_new_version(self.p, self.arr)
        plan = project_finalize(str(self.p),"v4","v1")
        self.assertEqual(plan["keep"], ["v1","v2","v3","v4"])
        self.assertEqual(plan["remove"], [])

    def test_final(self):
        for _ in range(2,5):
            F.write_new_version(self.p,self.arr)
        rd=self.p/"renders/v2"
        rd.mkdir(parents=True)
        for f in ("mix.wav","notes.txt"):
            (rd/f).write_text("sound")
        (rd/"report.json").write_text(json.dumps({"schema":"roccia.render/1","arrangement":"v2.json"}))
        (self.p/"parts").mkdir()
        (self.p/"parts/take.wav").write_bytes(b"raw")
        before=self.api.r_finale({},dict(p="beat",final="v3",base="v1"))
        self.assertEqual(before["remove"],["v2"])
        self.assertIn("renders/v2/mix.wav",before["files"])
        self.assertFalse(before["applied"])
        self.assertTrue((rd/"mix.wav").exists())
        (rd/"mix.wav").write_text("changed")
        with self.assertRaises(RocciaError):
            project_finalize(str(self.p),"v3","v1",True,before["preview_id"])
        plan=project_finalize(str(self.p),"v3","v1")
        with patch("roccia_music.studio.revisions.write_json_atomic",side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                project_finalize(str(self.p),"v3","v1",True,plan["preview_id"])
        self.assertTrue((rd/"mix.wav").exists())
        self.assertTrue((self.p/"arrangements/v2.json").exists())
        result=self.api.r_finale({},dict(p="beat",final="v3",base="v1",apply=True,preview_id=plan["preview_id"]))
        self.assertTrue(result["applied"])
        self.assertEqual(F.version_names(self.p),["v1","v3","v4"])
        self.assertEqual(F.project_info(self.root,self.p)["finale"],"v3")
        self.assertFalse((rd/"mix.wav").exists())
        self.assertTrue((rd/"notes.txt").exists())
        self.assertEqual((self.p/"parts/take.wav").read_bytes(),b"raw")

    def test_final_protects_working_file(self):
        first=self.save("v1",self.base.stat().st_mtime)
        plan=project_finalize(str(self.p),"v2")
        project_finalize(str(self.p),"v2",apply=True,preview_id=plan["preview_id"])
        res=self.save("v2",first["modificato"])
        self.assertEqual(res["nome"],"v3")

    def test_unknown_final_and_symlink(self):
        with self.assertRaises(RocciaError):
            project_finalize(str(self.p),"v2")
        (self.p/"arrangements/v2.json").symlink_to(self.base)
        with self.assertRaises(RocciaError):
            project_finalize(str(self.p),"v1")


if __name__=="__main__":
    unittest.main()


def test_variant_and_revision_ids_survive_trash_and_restore(tmp_path):
    project = tmp_path / "song"
    project.mkdir()
    (project / "project.json").write_text('{"title":"Test"}')
    score = F.empty_arrangement("First", 96)
    F.write_new_version(project, score)
    api = Studio(tmp_path, True)

    def save(base, title, *, new=False):
        proposal = F.empty_arrangement(title, 96)
        proposal["meta"]["roccia_variant"] = {"id": 77, "revision": 77, "title": "Stale editor"}
        return api.r_versione({}, dict(p="song", da=base, new_variant=new, arrangement=proposal))

    def move(row, restore=False):
        return api.r_cestino({}, dict(p="song", nome=row["nome"], modificato=row["modificato"], ripristina=restore))

    second = save("v1", "Mix")
    assert second["variant"] == {"id": 1, "revision": 2, "title": "First"}
    other = save("v2", "Acoustic", new=True)
    assert other["variant"] == {"id": 2, "revision": 1, "title": "Acoustic"}
    before = (project / second["file"]).read_bytes()
    move(second)
    move(other)
    info = F.project_info(tmp_path, project)
    assert [(r["nome"], r["variant"]["revision"]) for r in info["trashed_versions"]] == [("v3", 1), ("v2", 2)]
    assert info["versioni"][0]["variant"] == {"id": 1, "revision": 1, "title": "First"}
    third = save("v1", "New mix")
    assert third["nome"] == "v4" and third["variant"] == {"id": 1, "revision": 3, "title": "First"}
    assert save("v4", "Club", new=True)["variant"] == {"id": 3, "revision": 1, "title": "Club"}
    move(second, True)
    assert (project / second["file"]).read_bytes() == before
    assert F.project_info(tmp_path, project)["cestino"] == ["v3"]
    assert save("v2", "Fourth")["variant"] == {"id": 1, "revision": 4, "title": "First"}


def test_missing_base_or_stale_editor_does_not_create_new_variant(tmp_path):
    import pytest
    project = tmp_path / "song"
    project.mkdir()
    (project / "project.json").write_text('{"title":"Test"}')
    score = F.empty_arrangement("First", 96)
    F.write_new_version(project, score)
    api = Studio(tmp_path, True)
    for args in ({"da": "v2"}, {"da": "v1", "modificato": 1}, {"da": "v1", "new_variant": "false"}):
        with pytest.raises(ApiError):
            api.r_versione({}, dict(p="song", arrangement=score, **args))
    assert F.version_names(project) == ["v1"]


def test_cli_preserves_lineage_and_requires_unambiguous_base(tmp_path, monkeypatch):
    import importlib.util
    from types import SimpleNamespace

    import pytest
    path = Path(__file__).resolve().parents[2] / "scripts/loops.py"
    spec = importlib.util.spec_from_file_location("loops_cli", path)
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)
    monkeypatch.setattr(cli, "ROOT", tmp_path)
    monkeypatch.setattr(cli, "configure_engine", lambda: None)
    root = tmp_path / "progetti/song"
    root.mkdir(parents=True)
    (root / "project.json").write_text('{"title":"Test"}')
    proposal = F.empty_arrangement("First", 96)
    F.write_new_version(root, proposal)
    (root / "proposal.json").write_text(json.dumps(proposal))
    args = SimpleNamespace(cmd="versione", project="progetti/song", file="progetti/song/proposal.json")
    assert cli.production(args)["variant"] == {"id": 1, "revision": 2, "title": "First"}
    with pytest.raises(ValueError, match="--base"):
        cli.production(args)
    args.base = "v1"
    assert cli.production(args)["variant"]["revision"] == 3
    args.new_variant = True
    assert cli.production(args)["variant"] == {"id": 2, "revision": 1, "title": "First"}
