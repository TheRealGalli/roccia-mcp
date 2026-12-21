"""Preset discovery and rendering through the public MCP schema without loading VSTs."""
import asyncio
import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

from roccia_music.core import paths, plugins
from roccia_music.core.audio import SR
from roccia_music.server import build_server
from roccia_music.sounds import index, policy, preset_bank
from roccia_music.synth import host, presets, recipes


class PresetMCPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = build_server()

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for override in (
            patch.dict(os.environ, ROCCIA_MUSIC_PACKS=tmp.name, ROCCIA_MUSIC_HOME=tmp.name, ROCCIA_MUSIC_NO_LOCK="1"),
            patch.object(paths, "surge_data_dirs", return_value=[self.root]),
            patch.object(paths, "dexed_cartridge_dirs", return_value=[self.root]),
            patch.object(plugins, "find", side_effect=lambda name: self.root if name == "Surge XT" else None),
        ):
            override.start()
            self.addCleanup(override.stop)
        presets.clear_cache()
        self.addCleanup(presets.clear_cache)
        self.factory = self.root / "patches_factory" / "Pads"
        self.factory.mkdir(parents=True)
        for name in ("Warm", "Cool"):
            (self.factory / f"{name}.fxp").touch()
        (self.root / "FM.syx").write_bytes(host.cartridge_from_voice(bytes(145) + b"E.PIANO 1 "))
        self.bank = self.root / "presets-v1"
        self.db = str(self.bank / "index.sqlite")
        index.create(self.db, preset_bank.META)
        (self.bank / "pack.json").write_text(json.dumps(preset_bank.META))
        (self.bank / "files").mkdir()
        (self.bank / "files" / "warm.flac").touch()
        self.row = dict(id="surge/pad/warm", path="warm.flac", category="synth", role="pad", kind="oneshot",
                        source="surge:Pads/Warm", licence="CC0-1.0", music_use="free", redistributable=False,
                        quality_notes="a" * 64)
        index.add(self.db, [self.row])
        self.ref = "pack:presets/surge/pad/warm"

    def call(self, tool, **kwargs):
        return asyncio.run(self.server.call_tool(tool, kwargs)).structured_content

    def test_pagination_filters_and_refresh(self):
        first = self.call("synth_recipes", presets="", limit=1)
        self.assertEqual(first["total"], 34)
        self.assertEqual(first["by_engine"], {"dexed": 32, "surge": 2})
        self.assertEqual(first["next_offset"], 1)
        self.assertIsNone(first["presets"][0]["preview_ref"])
        second = self.call("synth_recipes", engine="surge", role="pad", offset=first["next_offset"])
        self.assertEqual(second["presets"][0]["preview_ref"], self.ref)
        self.assertIsNone(second["next_offset"])
        self.assertEqual(self.call("synth_recipes", presets="", offset=40)["shown"], 0)
        self.assertFalse(self.call("synth_recipes", presets="", offset=-1)["ok"])
        self.assertFalse(self.call("synth_recipes", engine="bogus")["ok"])
        (self.factory / "Soft.fxp").touch()
        self.assertEqual(self.call("synth_recipes", presets="soft", refresh=True)["total"], 1)

    def test_exact_native_ids_do_not_match_different_programs(self):
        native = "dexed:FM/1"
        r = self.call("sounds_search", kind="preset", query=native)
        self.assertEqual(r["results"], [])
        entry, = r["catalog"]["presets"]
        self.assertEqual(entry["id"], native)
        self.assertEqual(entry["layer"]["program"], 1)
        self.assertFalse(entry["available"])
        details = self.call("sound_info", ref=native)
        self.assertEqual(details["layer"], entry["layer"])
        self.assertIsNone(details["preview_ref"])
        self.assertFalse(self.call("sound_info", ref="dexed:FM/32")["ok"])
        self.assertFalse(self.call("sounds_search", kind="preset", query="surge:Pads/Missing")["results"])

    def test_local_previews_do_not_inherit_public_domain_licence(self):
        r = self.call("sounds_search", kind="preset", query=self.row["source"])
        self.assertEqual(r["catalog"]["presets"][0]["preview_ref"], self.ref)
        for hit in (r["results"][0], self.call("sound_info", ref=self.ref)):
            self.assertEqual(hit["licence"], "plugin-render")
            self.assertFalse(hit["redistributable"])
            self.assertEqual(hit["preset"], self.row["source"])
        free = self.call("sounds_search", kind="preset", licence="free")
        self.assertNotIn("catalog", free)
        self.assertEqual(free["results"], [])
        self.assertTrue(policy.pack_licence_problems("plugin-render", source_url="local"))
        preset_bank.build(self.bank, [self.row], clap=False, limit=0)
        self.assertEqual(index._row(self.db, self.row["id"])["licence"], "plugin-render")
        (self.bank / "files" / "warm.flac").unlink()
        self.assertIsNone(self.call("sound_info", ref=self.row["source"])["preview_ref"])

    def test_plugin_render_filter_checks_each_row_in_mixed_bank(self):
        for i, licence in enumerate(("unknown", "personal-only", "plugin-render")):
            row = dict(self.row, id=f"dexed/keys/{i}", source=f"dexed:FM/{i}", licence=licence,
                       music_use=policy.music_use_for(licence), path=f"tone{i}.flac")
            (self.bank / "files" / row["path"]).touch()
            index.add(self.db, [row])
        r = self.call("sounds_search", kind="preset", licence="plugin-render")
        self.assertEqual({hit["preset"] for hit in r["results"]}, {"surge:Pads/Warm", "dexed:FM/2"})
        self.assertTrue(all(hit["licence"] == "plugin-render" for hit in r["results"]))
        for i, licence in enumerate(("unknown", "personal-only")):
            result = self.call("sounds_search", kind="preset", licence=licence)
            self.assertEqual([hit["preset"] for hit in result["results"]], [f"dexed:FM/{i}"])
        self.assertEqual(self.call("sounds_search", kind="preset", licence="CC0-1.0")["results"], [])

    def test_preview_reference_renders_native_notes_and_preserves_exact_id(self):
        sample = .1 * np.sin(2 * np.pi * 440 * np.arange(SR) / SR)
        fake = (np.stack([sample, sample]), {"plugins": ["Surge XT"], "warnings": []})
        with patch.object(recipes, "render_info", return_value=fake) as render:
            result = self.call("synth_render", recipe=self.ref, out_path=str(self.root / "take.wav"),
                               notes=[[0, 60, .75, .8], [1, 63, .5, .7]], time_unit="beats", bpm=120)
            self.assertTrue(result["ok"], result)
            r, notes = render.call_args.args[:2]
            self.assertEqual(r["layers"][0]["patch"], "patches_factory/Pads/Warm.fxp")
            self.assertEqual(notes[1], (.5, 63, .25, .7))
        saved = json.loads(Path(result["manifest"]).read_text())
        self.assertEqual(result["preset"], self.row["source"])
        self.assertEqual(saved["params"]["recipe"], self.row["source"])
        self.assertEqual(saved["sources"][0]["licence"], "plugin-render")
        self.assertFalse(saved["sources"][0]["redistributable"])
