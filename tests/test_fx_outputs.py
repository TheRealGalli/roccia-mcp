"""Private temporary noise only. The suite itself has the shared heavy lock."""
import errno
import os
import tempfile
import unittest
from contextlib import ExitStack, nullcontext
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core import manifest
from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import manifest_path, read_manifest
from roccia_music.fx import api


class FxOutput(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.src = self.root / "source.wav"
        self.dst = self.root / "edited.wav"
        self.meta = Path(manifest_path(str(self.dst)))
        x = np.random.default_rng(811).uniform(-.3, .3, (384, 2))
        sf.write(self.src, x, SR, subtype="PCM_24")
        self.before = self.src.read_bytes()
        self.stack.enter_context(patch.object(api, "heavy_job", side_effect=lambda *args: nullcontext()))

    def tearDown(self):
        self.assertEqual(self.src.read_bytes(), self.before)
        self.assertEqual(list(self.root.glob(".fx-*")), [])

    def run_fx(self, target=None, design=False):
        target = str(target or self.dst)
        if design:
            return api.sound_design("reverse", target, 120, source=str(self.src))
        return api.fx_apply(str(self.src), "reverse", target)

    def test_existing_recording_links_and_manifest_fail_before_decoding(self):
        hard = self.root / "hard.wav"
        os.link(self.src, hard)
        link = self.root / "broken.wav"
        link.symlink_to(self.root / "nowhere.wav")
        self.meta.write_bytes(b"original metadata")
        with patch.object(api._io, "load_sound", side_effect=AssertionError("read before preflight")):
            for dest in (self.src, hard, link, self.dst, self.dst.with_suffix(".flac")):
                for design in (True, False):
                    with self.assertRaisesRegex(RocciaError, "fresh"):
                        self.run_fx(dest, design)
        self.assertTrue(link.is_symlink())
        self.assertEqual(self.meta.read_bytes(), b"original metadata")
        self.assertFalse(self.dst.exists())

    def test_staged_failure_does_not_expose_an_orphan(self):
        with patch.object(api._io, "write_manifest", side_effect=OSError("test full disk")):
            with self.assertRaisesRegex(OSError, "full disk"):
                self.run_fx()
        self.assertFalse(self.meta.exists())
        self.assertFalse(self.dst.exists())

    def test_concurrent_recording_wins_and_own_manifest_rolls_back(self):
        publish = manifest.publish_file

        def collision(source, dest):
            if dest == self.dst:
                self.assertTrue(self.meta.exists())
                dest.write_bytes(b"concurrent recording")
            publish(source, dest)
        with patch.object(manifest, "publish_file", collision):
            with self.assertRaisesRegex(RocciaError, "fresh"):
                self.run_fx()
        self.assertEqual(self.dst.read_bytes(), b"concurrent recording")
        self.assertFalse(self.meta.exists())

    def test_do_not_remove_a_replacement_sidecar_on_failure(self):
        publish = manifest.publish_file

        def fail(source, dest):
            if dest == self.dst:
                self.meta.unlink()
                self.meta.write_bytes(b"replacement")
                raise OSError("test failed")
            publish(source, dest)
        with patch.object(manifest, "publish_file", fail):
            with self.assertRaisesRegex(OSError, "test failed"):
                self.run_fx(design=True)
        self.assertFalse(self.dst.exists())
        self.assertEqual(self.meta.read_bytes(), b"replacement")

    def test_both_tools_return_final_paths_and_source_credit(self):
        for design, tool in [(False, "fx_apply"), (True, "sound_design")]:
            dest = self.root / tool / "edited.wav"
            result = self.run_fx(dest, design)
            self.assertEqual(result["path"], str(dest))
            self.assertEqual(result["manifest"], manifest_path(str(dest)))
            self.assertNotIn(".fx-", str(result))
            m = read_manifest(str(dest))
            self.assertEqual(m["generator"], tool)
            self.assertEqual(m["sources"][0]["file"], str(self.src))
            self.assertNotIn(".fx-", str(m))
            np.testing.assert_array_equal(sf.read(dest)[0], sf.read(self.src)[0][::-1])

    def test_exclusive_fallback_without_hard_links(self):
        with patch.object(manifest.os, "link", side_effect=OSError(errno.ENOTSUP, "no hard links")):
            self.run_fx()
            self.assertTrue(self.dst.is_file() and self.meta.is_file())
            with self.assertRaisesRegex(RocciaError, "fresh"):
                self.run_fx()
