"""Small regressions for the offline Live pack assembler. No downloads or local packs."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from scripts import build_live_bank as bank


class TestLiveBank(unittest.TestCase):
    def test_only_documented_free_rows(self):
        row = dict(id="test", licence="CC0-1.0", redistributable=1, music_use="free",
                   source_url="https://example.org/sound")
        self.assertTrue(bank.approved(row, "CC0 1.0"))
        self.assertFalse(bank.approved(row, "CC BY 4.0"))
        self.assertFalse(bank.approved(dict(row, redistributable=0), "CC0"))
        self.assertFalse(bank.approved(dict(row, source_url=""), "CC0"))

    def test_selects_playable_zones_at_native_pitch(self):
        zones = [dict(region={"lovel": lo, "hivel": hi}, root=n + .12, rr=1, file=str(lo))
                 for n in range(40, 61) for lo, hi in [(1, 50), (51, 127)]]
        zones.append(dict(region={"trigger": "release"}, root=12, rr=1, file="release"))
        chosen = list(bank.registers(zones))
        self.assertEqual([z["root"] for z in chosen], [50.12, 44.12, 56.12])
        self.assertTrue(all(z["file"] == "51" for z in chosen))

    def test_dedupes_pcm_across_containers(self):
        with tempfile.TemporaryDirectory() as temp:
            x = np.arange(6000, dtype=np.int16)
            hashes = set()
            for ext in ["wav", "flac"]:
                p = Path(temp) / ("sample." + ext)
                sf.write(p, x, 44100, subtype="PCM_16")
                hashes.add(bank.fingerprint(*bank.samples(p)))
            self.assertEqual(len(hashes), 1)

    def test_missing_provenance_never_imported(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "roccia-originals"
            source.mkdir()
            (source / "sound.wav").touch()
            row = dict(source=source.name, id="a", path="roccia-originals/sound.flac", star=1,
                       licence="CC0-1.0", redistributable=1, music_use="free",
                       source_url="https://example.org/a", root_midi=60, role="keys", author="test")
            self.assertEqual(list(bank.core_shots(root, [row])), [])
            (source / "provenance.json").write_text(json.dumps({"licence": "CC0-1.0"}))
            shots = list(bank.core_shots(root, [row]))
            self.assertEqual(shots[0][0].name, "sound.wav")
            self.assertIn("C4", shots[0][1]["description"])
