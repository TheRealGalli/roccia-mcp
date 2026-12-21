"""Portable preset inventory tests with synthetic files. Never loads plugins or CLAP."""
from __future__ import annotations

import importlib.util
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.sounds import index, preset_bank

script = Path(__file__).resolve().parents[2] / "scripts" / "index_presets.py"
spec = importlib.util.spec_from_file_location("index_presets", script)
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)


class TestPreviewCLI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "bundle with spaces"
        self.bank = self.root / "packs" / "presets-v1"
        plugins = self.root / "plugins"
        vst = plugins / "VST3"
        self.patch = vst / "SurgeXTData" / "patches_factory" / "Basses" / "Sub 1.fxp"
        self.patch.parent.mkdir(parents=True)
        self.patch.write_bytes(b"synthetic")
        meta = {"schema": "roccia.plugins/1", "version": 1, "plugins": {}}
        versions = {"Surge XT": "1.3.4", "Dexed": "1.1.1"}
        for name, version in versions.items():
            (vst / (name + ".vst3")).mkdir()
            meta["plugins"][name] = {"version": version}
        (plugins / "plugins.json").write_text(json.dumps(meta))
        env = patch.dict(os.environ, ROCCIA_MUSIC_PLUGINS=str(plugins), ROCCIA_MUSIC_PACKS=str(self.bank.parent))
        env.start()
        self.addCleanup(env.stop)
        for key in ["ROCCIA_MUSIC_SURGE_DATA", "SURGE_DATA_HOME", "ROCCIA_MUSIC_DEXED_CARTRIDGES", "ROCCIA_MUSIC_VST3"]:
            os.environ.pop(key, None)
        self.entries = cli.presets._surge_entries(vst / "SurgeXTData")
        self.records, sources, fingerprint = cli.fingerprint(self.entries)
        self.manifest = self.root / "spec.json"
        self.manifest.write_text(json.dumps({"plugins": versions, "bundle": 1, "sources": sources, "catalog_sha256": fingerprint}))
        for context in [patch.object(cli, "MANIFEST", self.manifest), patch.object(cli.ear, "model_ready", return_value=False)]:
            context.start()
            self.addCleanup(context.stop)
        self.addCleanup(cli.presets.clear_cache)

    def invoke(self, *args):
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = cli.main(list(args))
        return code, json.loads(buf.getvalue())

    def test_inventory_contains_no_absolute_path_and_ignores_user_catalog(self):
        with patch.object(cli.presets, "catalog", side_effect=AssertionError), patch.object(preset_bank, "build") as build:
            code, rows = self.invoke("--catalog")
            self.assertEqual(code, 0)
            self.assertEqual(rows[0]["id"], "surge:Basses/Sub 1")
            self.assertNotIn(str(self.root), json.dumps(rows))
            self.assertNotIn("layer", rows[0])
            self.assertNotIn("path", rows[0])
            self.assertFalse(self.bank.exists())
            build.assert_not_called()

    def test_rejects_modified_content_and_override_before_export(self):
        self.patch.write_bytes(b"changed")
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.invoke("--catalog", "--demo")
        with patch.dict(os.environ, ROCCIA_MUSIC_SURGE_DATA=str(self.root)), self.assertRaisesRegex(ValueError, "override"):
            cli.inputs()
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            cli.fingerprint(self.entries * 2)

    def test_readonly_check_distinguishes_missing_audio_missing_embeddings_and_changed_provenance(self):
        args = ["--check", "--require-complete"]
        self.assertEqual(self.invoke(*args)[0], 1)
        self.assertFalse(self.bank.exists())
        source = self.entries[0]["id"]
        sid, digest = self.records[source]
        self.bank.mkdir(parents=True)
        (self.bank / "pack.json").write_text(json.dumps(preset_bank.META))
        db = str(self.bank / "index.sqlite")
        index.create(db, preset_bank.META)
        filename = sid.split("/")[-1] + ".flac"
        audio = self.bank / "files" / filename
        audio.parent.mkdir()
        sf.write(audio, np.ones(512) * .1, 48000)
        row = dict(id=sid, path=filename, source=source, role="bass", kind="oneshot", category="synth",
                   quality_notes=digest, redistributable=False, licence="plugin-render")
        index.add(db, [row])
        self.assertEqual(self.invoke(*args, "--render-only")[0], 0)
        self.assertEqual(self.invoke(*args)[0], 1)
        index.add(db, [dict(row, clap=np.zeros(512))])
        self.assertEqual(self.invoke(*args)[0], 1)
        index.add(db, [dict(row, clap=np.ones(512))])
        self.assertEqual(self.invoke(*args)[0], 0)
        index.add(db, [dict(row, licence="CC0-1.0")])
        self.assertEqual(self.invoke(*args, "--render-only")[0], 1)
        audio.write_bytes(b"invalid audio")
        self.assertEqual(self.invoke(*args)[1]["previews"], 0)

    def test_dexed_display_padding_is_removed_without_changing_the_index_source(self):
        entry = dict(self.entries[0], engine="dexed", name="JAZZFLUTE\x00\x7f", id="dexed:SynprezFM_01/0")
        out = cli.catalog_row(entry)
        self.assertEqual(out["name"], "JAZZFLUTE")
        self.assertEqual(entry["name"], "JAZZFLUTE\x00\x7f")
        self.assertEqual(out["id"], entry["id"])

    def test_ineligible_source_stays_in_inventory_and_out_of_playable_total(self):
        manifest = json.loads(self.manifest.read_text())
        manifest["no_preview"] = {self.entries[0]["id"]: "Silent at all three pitches"}
        self.manifest.write_text(json.dumps(manifest))
        self.assertIn("no_preview", self.invoke("--catalog")[1][0])
        code, result = self.invoke("--check", "--render-only")
        self.assertEqual(code, 0)
        self.assertEqual(result["selected"], 0)
        self.assertEqual(result["no_preview"], manifest["no_preview"])

    def test_low_disk_space_blocks_build_before_any_writes(self):
        with (patch.object(cli.shutil, "disk_usage") as usage, patch.object(preset_bank, "build") as build,
              redirect_stderr(io.StringIO()), self.assertRaises(SystemExit)):
            usage.return_value.free = 5 * 1024**3
            self.invoke("--render-only")
        self.assertFalse(self.bank.exists())
        build.assert_not_called()
