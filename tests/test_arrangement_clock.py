"""Finite, sample-representable arrangement times, with no asset lookup for AV."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement as A
from roccia_music.studio.av_score import _timing
from roccia_music.studio.cues import cue_map


class ArrangementClock(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.part = {"hits": [[1, -.5, -.8, 61.25, 1.5]]}
        self.track = dict(id="kick", bus="drums", sound="probe", parts=[self.part])
        self.raw = dict(title="Synthetic", bpm=120, bars=4, tracks=[self.track],
                        sounds={"probe": {"file": "absent.wav"}}, end=dict(bar=2.5, tail_s=.125))

    def validate(self, **overrides):
        arr = A.load(dict(self.raw, **overrides), str(self.root))
        with patch.object(A, "resolve_ref", return_value="probe"):
            result = A.validate(arr)
        json.dumps(result, allow_nan=False)
        return arr, result

    def rejected(self, field, **overrides):
        with patch.object(A, "_track_bars", side_effect=AssertionError("expanded a rejected score")):
            arr, result = self.validate(**overrides)
        self.assertIn(field, str(result["errors"]))
        with patch.object(A, "track_events", side_effect=AssertionError("expanded a rejected map")):
            with self.assertRaisesRegex(RocciaError, field):
                cue_map(arr)
            for controls in (None, "score", "mix"):
                with self.assertRaisesRegex(RocciaError, field):
                    _timing(arr, self.root, "v1", "fixture", controls)
        return result

    def test_bad_clocks_never_leak_nonfinite_json(self):
        for v in (0, -1, True, None, "1", float("inf"), float("nan"), 10**400, 1e-310, 1e200):
            self.assertIsNone(self.rejected("bpm", bpm=v)["summary"]["seconds"])
            self.assertIsNone(self.rejected("bars", bars=v)["summary"]["bars"])
        for v in (-1, True, None, "1", float("inf"), float("nan"), 10**400):
            self.assertIsNone(self.rejected("end.bar", end={"bar": v})["summary"]["seconds"])
            self.assertIsNone(self.rejected("tail_s", end={"tail_s": v})["summary"]["seconds"])
        for end in (dict(bar=0, tail_s=0), dict(bar=1e-12, tail_s=0), dict(bar=1, tail_s=1e300)):
            self.rejected("end", end=end)
        with self.assertRaisesRegex(RocciaError, "end"):
            A.load(dict(self.raw, end="bad"))

    def test_sample_resolution_and_inverted_pickup(self):
        arr, report = self.validate()
        self.assertEqual(report["errors"], [])
        self.assertEqual(report["summary"]["seconds"], 5.12)
        with patch.object(A, "resolve_ref", side_effect=AssertionError("opened a sample")):
            mapped = _timing(arr, self.root, "v1", "fixture", "score")
        self.assertEqual(mapped["hits"]["kick"], [[1.9375, .8]])
        self.assertEqual(mapped["seconds"], 5.125)
        self.assertFalse(self.validate(end=dict(bar=0, tail_s=1/SR))[1]["errors"])

    def test_indexed_bad_hit_diagnostics(self):
        for h in ([], [0, 0], ["1", 0, 1], [1, True, .5], [0, 0, "0.5"], [0, 0, 1, None, -.1],
                  [0, 1e308, .5], [1, 0, .5, None, 1e308]):
            self.part["hits"] = [h]
            self.rejected("hits")
        for i in range(5):
            for bad in (float("nan"), float("inf"), 10**400):
                h = [0, 0, .5, 64, 1]
                h[i] = bad
                self.part["hits"] = [h]
                self.rejected("hits")

    def test_defaults_and_ranges(self):
        for k, v in (("vel", True), ("max_s", -1), ("gain_db", 9000), ("note", "C")):
            self.track["parts"] = [dict(self.part, **{k: v})]
            self.rejected(k)
        self.track["parts"] = [{"from": 0, "to": float("inf"), "pattern16": "."*16}]
        self.rejected("parts")
        self.track["parts"] = [self.part]
        self.track["max_s"] = float("nan")
        self.rejected("max_s")

    def test_invalid_fallback_duration_and_malformed_hits_do_not_break_inference(self):
        self.raw.pop("bars")
        self.part["hits"].extend([[float("inf"), 0, 1], [], None])
        _, report = self.validate(end={"bar": 1})
        self.assertEqual(report["summary"]["bars"], 2)
        self.assertIn("hits[1]", str(report["errors"]))
        self.track["parts"] = [{"from": 0, "to": 2.5, "pattern16": "."*16}]
        self.assertEqual(self.validate()[1]["summary"]["bars"], 3)

    def test_other_time_fields_and_slowed_factor(self):
        for key, value in (("factor", True), ("factor", "bad"), ("tail_s", float("nan")), ("tail_s", -1)):
            self.assertIn("slowed." + key, str(self.validate(slowed={key: value})[1]["errors"]))
        self.track["automation"] = [dict(type="volume", points=[[float("nan"), -6]])]
        self.assertIn("points", str(self.validate()[1]["errors"]))

    def test_no_expansion_on_oversize_patterns_or_hits(self):
        for part in ({"hits": [[0, 0, .8]] * 200001}, {"from": 0, "to": 2, "pattern16": "x"*100001}):
            self.track["parts"] = [part]
            with patch.object(A, "track_events", side_effect=AssertionError("expanded too many steps")):
                with self.assertRaisesRegex(RocciaError, "Too many"):
                    cue_map(self.raw)
                with self.assertRaisesRegex(RocciaError, "Too many"):
                    _timing(self.raw, self.root, "v1", "fixture", "score")

    def test_density_advice_bounded_without_changing_map_budget(self):
        self.track["parts"] = [{"from": 0, "to": 13000, "pattern16": "x"*16}]
        with patch.object(A, "track_events", side_effect=AssertionError("expanded too many steps")):
            arr, report = self.validate(bars=13000)
            self.assertFalse(report["errors"])
            self.assertIn("density", str(report["warnings"]))
            with self.assertRaisesRegex(RocciaError, "Too many"):
                _timing(arr, self.root, "v1", "fixture", "score")
