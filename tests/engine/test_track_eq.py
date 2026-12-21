"""Track EQ must be isolated from the rest of the bus, including cached renders."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from roccia_music.core.audio import SR, save
from roccia_music.engine import arrangement as A
from roccia_music.engine.mixer import Mixer
from roccia_music.engine.track_cache import TrackCache


class TrackEQTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        time = np.arange(SR) / SR
        tone = np.sin(2 * np.pi * 440 * time) * .1
        save(np.stack([tone, tone]), str(Path(tmp.name) / "tone.wav"))
        self.arr = A.load({
            "bpm": 120, "bars": 1, "sounds": {"tone": {"file": "tone.wav"}},
            "tracks": [
                {"id": "sample", "bus": "music", "sound": "tone", "pan": -1,
                 "parts": [{"hits": [[0, 0, 1]]}]},
                {"id": "stem", "bus": "music", "stem": "tone.wav", "pan": 1,
                 "parts": [{"from": 0, "to": 1}], "automation": [{"type": "volume", "points": [[0, -3]]}]},
            ],
        }, tmp.name)

    def test_isolation_and_cache(self):
        cache = TrackCache()
        dry = Mixer(self.arr, cache=cache).run()["music"]
        window = slice(SR // 2, SR * 3 // 4)
        for channel, db in enumerate((6, -6)):
            self.arr["tracks"][channel]["eq"] = [[440, db, .72]]
            self.assertEqual(A.validate(self.arr)["errors"], [])
            m = Mixer(self.arr, cache=cache)
            wet = m.run()["music"]
            self.assertEqual(m.stats["rendered"], [self.arr["tracks"][channel]["id"]])
            levels = np.std(wet[:, window], axis=1) / np.std(dry[:, window], axis=1)
            np.testing.assert_allclose(20 * np.log10(levels), [6, -6 if channel else 0], atol=.02)
            np.testing.assert_array_equal(wet, Mixer(self.arr, cache=cache).run()["music"])
        self.arr["tracks"][0]["eq"] = []
        self.arr["tracks"][1]["eq"] = [[440, 0, .72]]
        np.testing.assert_array_equal(dry, Mixer(self.arr).run()["music"])

    def test_validation(self):
        for bad in (42, [[440, 4]], [["hz", 6, 1]], [[440, float("nan"), 1]], [[440, 6, 0]], [[24000, 4, 1]]):
            self.arr["tracks"][0]["eq"] = bad
            self.assertIn(".eq", " ".join(A.validate(self.arr)["errors"]))
