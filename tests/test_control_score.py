"""Saved-version fixtures. No project, pack, plugin, Vision or audio device required."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.studio.av_score import studio_av_score
from roccia_music.studio.control_score import score_controls, signal_size
from roccia_music.studio.multiverse import _hash


class Controls(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        self.music = home / "music"
        self.art = home / "visual"
        self.version = self.music / "arrangements/v2.json"
        self.render = self.music / "renders/v2"
        self.mix = self.render / "mix.wav"
        self.report = self.render / "report.json"
        self.version.parent.mkdir(parents=True)
        (self.music / "project.json").write_text("{}")
        for d in ("assets", "out", "versions"):
            (self.art / d).mkdir(parents=True)
        env = patch.dict(os.environ, {"VISIONS_HOME": str(home), "ROCCIA_MUSIC_LOCK": str(home / "test.lock")})
        env.start()
        self.addCleanup(env.stop)
        self.track = {"id": "kick-1", "role": "drums", "bus": "drums", "sound": "test",
                      "parts": [{"hits": [[0, 0, .3], [0, 4.5, .5], [0, 8, .25]]}]}
        self.arr = {"schema": "roccia.arrangement/1", "title": "Timing", "bpm": 120, "bars": 1,
                    "end": {"bar": 1, "tail_s": 0}, "sounds": {"test": {"file": "absent.wav"}},
                    "tracks": [self.track]}
        self.save()

    def save(self):
        self.version.write_text(json.dumps(self.arr), encoding="utf-8")

    def assets(self):
        return list((self.art / "assets").iterdir())

    def preview(self, mode="score"):
        return studio_av_score(str(self.music), "v2", action="preview", controls=mode)

    def export(self, mode="score"):
        result = studio_av_score(str(self.music), "v2", "visual", action="export", controls=mode)
        data = (self.art / result["timing"]).read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), result["sha256"])
        self.assertNotIn(str(self.music).encode(), data)
        return result, json.loads(data)

    def fake_mix(self, samples=32000, gain=.75):
        self.render.mkdir(parents=True, exist_ok=True)
        x = np.zeros((samples, 2))
        x[16000] = [gain, -gain]
        sf.write(self.mix, x, 16000, subtype="FLOAT")
        self.meta = {"schema": "roccia.render/1", "variant": "normal", "factor": 1.0,
                     "arrangement_fingerprint": _hash(self.arr)}
        self.report.write_text(json.dumps(self.meta))

    def test_preview_legacy_and_conflict(self):
        before = self.version.read_bytes()
        result = self.preview()
        self.assertEqual(result["hits"], {"kick": 3})
        self.assertNotIn("values", json.dumps(result))
        self.assertFalse(self.assets())
        old, legacy = self.export(None)
        self.assertEqual(old["timing"], f"assets/main-v2-{hashlib.sha256(before).hexdigest()[:12]}.timing.json")
        self.assertEqual(legacy["signals"], {})
        self.assertEqual(legacy["hits"]["perc"][1], [.5625, .5])
        new, timing = self.export()
        self.assertEqual(timing["hits"]["kick"][1], [.5625, .5])
        self.assertEqual(new["signals"], result["signals"])
        self.assertEqual(self.export()[0], new)
        self.assertEqual(self.export(None)[0], old)
        self.assertEqual(len(self.assets()), 2)
        (self.art / new["timing"]).write_bytes(b"changed")
        with self.assertRaises(RocciaError):
            self.export()
        self.assertEqual(self.version.read_bytes(), before)
        self.assertEqual(len(self.assets()), 2)

    def test_written_gains_and_cutoff(self):
        self.arr["sounds"]["test"]["gain_db"] = -2
        self.track.update(gain_db=-3, automation=[{"type": "volume", "points": [[0, 0], [.5, -12], [1, -70]]}])
        self.track["parts"] = [{"hits": [[0, 4, -.8], [0, 15, 1]], "vel": .5, "gain_db": -1}]
        self.save()
        _, timing = self.export()
        self.assertEqual(timing["hits"]["kick"], [[.5, round(.4 * 10**(-12/20), 6)]])
        self.assertEqual(timing["signals"]["scorePulse"]["values"][:30], [0.]*30)

    def test_independent_pulses_for_tracks_with_the_same_role(self):
        self.track.update(id="piano-1", role="pad", bus="music", parts=[{"hits": [[0, 0, .25], [0, 8, .8]]}])
        viola = dict(self.track, id="viola-2", parts=[{"hits": [[0, 4, .49], [0, 8, .36]]}])
        self.arr["tracks"].append(viola)
        self.save()
        original, base = self.export()
        self.assertEqual(original["hits"], {"scoreHit": 4})
        ids = {"trk_red": "piano-1", "trk_ivory": "viola-2"}

        def call(action="export", names=None, aliases=ids):
            return studio_av_score(str(self.music), "v2", "visual", action=action, controls="score",
                                   track_signals=aliases, signals=names)

        self.assertEqual(call(names=list(base["signals"])), original)
        expanded = json.loads((self.art / call()["timing"]).read_bytes())
        self.assertEqual(expanded["hits"], base["hits"])
        self.assertEqual(expanded["source"]["trackSignals"], ids)
        for key, curve in base["signals"].items():
            self.assertEqual(expanded["signals"][key], curve)
        preview = call("preview", list(ids))
        pair = call(names=list(ids))
        self.assertEqual(pair["trackSignals"], ids)
        self.assertEqual(preview, {k: v for k, v in pair.items() if k not in ("timing", "sha256")})
        self.assertEqual(pair, call(names=["trk_ivory", "trk_red", "trk_ivory"], aliases=dict(reversed(ids.items()))))
        data = json.loads((self.art / pair["timing"]).read_bytes())
        self.assertEqual(set(data["signals"]), set(ids))
        red, ivory = [data["signals"][alias]["values"] for alias in ids]
        self.assertEqual(red[0], .5)
        self.assertLess(red[30], .001)
        self.assertEqual(ivory[:30], [0.] * 30)
        self.assertEqual(ivory[30], .7)
        self.assertEqual(ivory[60], .6)
        self.assertEqual(np.maximum(red, ivory).tolist(), base["signals"]["scorePulse"]["values"])
        with patch("roccia_music.core.control_clock.MAX_SAMPLES", 121):
            with self.assertRaisesRegex(RocciaError, "budget"):
                call(names=list(ids))
            single = call(names=["trk_red"])
            self.assertEqual(single["trackSignals"], {"trk_red": "piano-1"})
            self.assertEqual(single["signals"], {"trk_red": pair["signals"]["trk_red"]})

    def test_track_signal_validation_before_export(self):
        def reject(mapping, mode="score"):
            with self.assertRaises(RocciaError):
                studio_av_score(str(self.music), "v2", "visual", action="export", controls=mode, track_signals=mapping)

        for bad in ("trk_", "scorePulse", "kick", "__proto__", "trk_x-y", "trk_x\n", "trk_" + "x" * 28):
            reject({bad: "kick-1"})
        for bad in ([], {}, {"trk_x": ""}, {"trk_x": "missing"}, {"trk_x": "kick-1", "trk_y": "kick-1"}):
            reject(bad)
        for mode in ("mix", None):
            reject({"trk_x": "kick-1"}, mode)
        for other in (dict(self.track), dict(self.track, id="off", mute=True),
                      {"id": "stem", "bus": "music", "stem": "absent.wav", "parts": [{"from": 0, "to": 1}]}):
            self.arr["tracks"] = [self.track, other]
            self.save()
            reject({"trk_x": other["id"]})
        self.assertFalse(self.assets())

    def test_muted_fill_stem_and_landing(self):
        self.track["parts"] = [{"from": 0, "to": 1, "pattern16": "x"*16, "last": "og" + "."*14}]
        self.arr["tracks"] += [dict(self.track, id="hat", mute=True),
                               dict(self.track, id="fx", align_end=True, parts=[{"hits": [[1, 0, 1]]}]),
                               {"id": "stem", "bus": "music", "stem": "absent.wav",
                                "parts": [{"from": 0, "to": 2}, {"from": 2, "to": 3}]}]
        self.save()
        _, timing = self.export()
        self.assertEqual(timing["hits"], {"kick": [[0., .78], [.125, .45]], "riseEnd": [[2., 1.]]})
        self.assertEqual(timing["source"]["stems"], [{"id": "stem", "from": 0., "to": 2.}])
        self.arr["tracks"] = self.arr["tracks"][-1:]
        self.save()
        self.assertEqual(self.preview()["signals"]["scoreDrive"]["peak"], 0)

    def test_budget_and_invalid_inputs(self):
        self.assertEqual(signal_size(499999/60, 6), 499999)
        with self.assertRaises(RocciaError):
            signal_size(500000/60, 6)
        for bad in ("?", "q"*16, "", "x"*17):
            self.track["parts"] = [{"from": 0, "to": 1, "pattern16": bad}]
            self.save()
            with self.assertRaises(RocciaError):
                self.preview()
        self.assertFalse(self.assets())

    def test_chord_order_and_guard(self):
        events = [[.1, .49], [.1, .81], [.1, .1]]
        a = score_controls({"scoreHit": events}, .5)
        b = score_controls({"scoreHit": events[::-1]}, .5)
        self.assertEqual(a, b)
        self.assertEqual(max(a["scorePulse"]["values"]), .9)
        self.assertTrue(all(c["values"][-1] == 0 for c in a.values()))

    def test_mix_is_immutable_and_bound_to_audio(self):
        self.fake_mix()
        preview = self.preview("mix")
        self.assertFalse(self.assets())
        first, data = self.export("mix")
        self.assertEqual(first["mixStats"]["samples"], 32000)
        self.assertEqual(first["signals"], preview["signals"])
        self.assertEqual(data["source"]["mixSha256"], hashlib.sha256(self.mix.read_bytes()).hexdigest())
        self.assertEqual(data["signals"]["stereoWidth"]["values"][60], 1)
        self.assertEqual(np.argmax(data["signals"]["attackFlux"]["values"]), 60)
        self.assertEqual(self.export("mix")[0], first)
        self.fake_mix(gain=.2)
        second, _ = self.export("mix")
        self.assertNotEqual(first["timing"], second["timing"])
        self.assertEqual(len(self.assets()), 2)

    def test_rejects_stale_incomplete_or_wrong_clock(self):
        self.fake_mix()
        for bad in ({"factor": True}, {"factor": .9}, {"variant": "slowed"}, {"arrangement_fingerprint": "stale"}):
            self.report.write_text(json.dumps({**self.meta, **bad}))
            with self.assertRaises(RocciaError):
                self.export("mix")
        self.fake_mix(samples=32002)
        with self.assertRaises(RocciaError):
            self.export("mix")
        self.fake_mix()
        os.utime(self.report, (1, 1))
        with self.assertRaises(RocciaError):
            self.export("mix")
        self.fake_mix()
        (self.render / ".studio-render").touch()
        with self.assertRaises(RocciaError):
            self.export("mix")
        self.assertFalse(self.assets())

    def test_invalid_or_linked_mix_fails_without_path(self):
        self.fake_mix()
        self.mix.write_bytes(b"invalid")
        self.report.touch()
        with self.assertRaises(RocciaError) as err:
            self.export("mix")
        self.assertNotIn(str(self.music), str(err.exception))
        self.mix.unlink()
        self.mix.symlink_to(self.version)
        with self.assertRaises(RocciaError):
            self.export("mix")
        self.assertFalse(self.assets())

    def test_fractional_duration_preview_matches_both_exports(self):
        for tail, frame_count in [(1/60, 121), (.123456, 128), (1/60 + 1/16000, 122)]:
            self.arr["end"]["tail_s"] = tail
            self.save()
            self.fake_mix(samples=int(16000*(2+tail)))
            for mode in ("mix", "score"):
                before = self.assets()
                preview = self.preview(mode)
                self.assertEqual(self.assets(), before)
                self.assertNotIn("values", json.dumps(preview))
                actual, timing = self.export(mode)
                self.assertEqual(preview, {k: v for k, v in actual.items() if k not in ("timing", "sha256")})
                for key, curve in timing["signals"].items():
                    self.assertEqual(curve["values"][-1], 0.)
                    self.assertEqual(len(curve["values"]), frame_count+1)
                    self.assertEqual(preview["signals"][key]["peak"], max(curve["values"]))

    def test_summary_never_converts_control_samples_to_python_list(self):
        from roccia_music.core.control_clock import pack_curve

        class NoLists(np.ndarray):
            def tolist(self):
                raise AssertionError("Summary allocated per-sample objects")

        for digits in [5, 6]:
            for peak in (0., .123455, .500005, .9999995, 1.):
                values = np.array([0., peak/2, peak])
                compact = pack_curve(values.view(NoLists), 60, digits, summary_only=True)
                encoded = pack_curve(values, 60, digits, summary_only=False)
                self.assertEqual(compact, {"fps": 60, "count": 4, "peak": max(encoded["values"])})
                json.dumps(compact, allow_nan=False)

    def test_reuse_needs_no_temporary_copy_and_checks_all_bytes(self):
        first, _ = self.export()
        path = self.art / first["timing"]
        data = path.read_bytes()
        with patch("roccia_music.studio.av_score.tempfile.NamedTemporaryFile",
                   side_effect=AssertionError("Identical map required a write")):
            self.assertEqual(self.export()[0], first)
            path.write_bytes(data[:-1] + b"!")
            with self.assertRaisesRegex(RocciaError, "conflict"):
                self.export()
            self.assertEqual(path.read_bytes(), data[:-1] + b"!")
            path.unlink()
            path.symlink_to(self.version)
            with self.assertRaisesRegex(RocciaError, "conflict"):
                self.export()

    def test_concurrent_export_does_not_replace_another_version(self):
        def simulate_race(tmp, target):
            target.write_bytes(b"other writer")
            raise FileExistsError()

        with patch("roccia_music.studio.av_score.os.link", simulate_race):
            with self.assertRaisesRegex(RocciaError, "conflict"):
                self.export()
        self.assertEqual(len(self.assets()), 1)
        self.assertEqual(self.assets()[0].read_bytes(), b"other writer")

    def test_change_during_analysis_does_not_publish(self):
        from roccia_music.measure.control_audio import audio_controls
        self.fake_mix()

        def rewrite(*args, **kwargs):
            result = audio_controls(*args, **kwargs)
            self.version.write_text("{}")
            return result

        with patch("roccia_music.measure.control_audio.audio_controls", rewrite):
            with self.assertRaisesRegex(RocciaError, "version changed"):
                self.export("mix")
        self.assertFalse(self.assets())

    def test_writer_and_reader_share_checksum_of_encoded_bytes(self):
        # Exercise only report assembly on an existing synthetic WAV. No mixer,
        # mastering, user samples, encoder or audio output.
        from roccia_music.engine import render

        self.fake_mix()
        expected = hashlib.sha256(self.mix.read_bytes()).hexdigest()
        with (patch.object(render.A, "validate", return_value={"errors": [], "warnings": []}),
              patch.object(render.Mixer, "run", return_value={}),
              patch.object(render, "_level", return_value={}),
              patch.object(render, "do_master", side_effect=lambda mix, _: (mix, {})),
              patch.object(render.audio, "save", return_value=str(self.mix)),
              patch.object(render, "write_manifest")):
            result = render.render(self.arr, str(self.render), project_dir=str(self.music),
                                   mp3=False, measure=False, stems=False)
        self.assertEqual(result["mix_sha256"], expected)
        report = json.loads(self.report.read_text())
        self.assertEqual(report["mix_sha256"], expected)
        # Reports moved from another computer may refer to a dead absolute path.
        report["mix"] = "/missing/somewhere-else.wav"
        self.report.write_text(json.dumps(report))
        preview = self.preview("mix")
        self.assertEqual(preview["mixSha256"], expected)
        self.assertNotIn("without a WAV checksum", str(preview["warnings"]))
        self.assertEqual(self.export("mix")[1]["source"]["mixSha256"], expected)

    def test_equal_size_and_timestamp_replacement_rejected_before_analysis(self):
        self.fake_mix()
        before = self.mix.stat()
        expected = hashlib.sha256(self.mix.read_bytes()).hexdigest()
        self.fake_mix(gain=.2)
        os.utime(self.mix, ns=(before.st_atime_ns, before.st_mtime_ns))
        self.assertEqual(before.st_size, self.mix.stat().st_size)
        self.assertEqual(before.st_mtime_ns, self.mix.stat().st_mtime_ns)
        with patch("roccia_music.measure.control_audio.audio_controls") as analyse:
            for bad in (expected, None, False, "", [expected]):
                self.report.write_text(json.dumps(dict(self.meta, mix_sha256=bad)))
                for work in (self.preview, self.export):
                    with self.assertRaisesRegex(RocciaError, "does not match") as err:
                        work("mix")
                    self.assertNotIn(str(self.music), str(err.exception))
            analyse.assert_not_called()
        self.assertFalse(self.assets())
        self.assertEqual(self.preview("score")["hits"], {"kick": 3})

    def test_legacy_warning_and_change_during_analysis(self):
        from roccia_music.measure.control_audio import audio_controls
        self.fake_mix()
        before = self.report.read_bytes()
        self.assertIn("without a WAV checksum", str(self.preview("mix")["warnings"]))
        self.assertEqual(before, self.report.read_bytes())
        expected = hashlib.sha256(self.mix.read_bytes()).hexdigest()
        self.report.write_text(json.dumps(dict(self.meta, mix_sha256=expected)))

        def replace_audio(*args, **kwargs):
            result = audio_controls(*args, **kwargs)
            temp = self.render / "other.wav"
            temp.write_bytes(self.mix.read_bytes())
            temp.replace(self.mix)
            return result

        with patch("roccia_music.measure.control_audio.audio_controls", replace_audio):
            with self.assertRaisesRegex(RocciaError, "changed while measuring"):
                self.export("mix")
        self.assertFalse(self.assets())

    def test_oversized_nesting_does_not_expose_local_paths(self):
        self.fake_mix()
        self.report.write_text("["*3000 + "]"*3000)
        with self.assertRaisesRegex(RocciaError, "Unreadable local mix|Unverified") as err:
            self.preview("mix")
        self.assertNotIn(str(self.music), str(err.exception))
