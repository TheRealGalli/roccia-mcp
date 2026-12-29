"""Delivery consistency on temporary silence and a single written timing marker."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import mido
import numpy as np
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.export import deliver


class DeliveryClock(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "out"
        self.src = self.root / "source"
        self.src.mkdir()

    def fixture(self, slow=False, **extra):
        tag = "-slowed" if slow else ""
        wav = self.src / f"mix{tag}.wav"
        sf.write(wav, np.zeros(24000 if slow else 19200), 8000)
        data = dict(bpm=120, bpm_out=96 if slow else 120, factor=.8 if slow else 1,
                    variant="slowed" if slow else "normal", arrangement_fingerprint="fixture",
                    mix_sha256=hashlib.sha256(wav.read_bytes()).hexdigest())
        (self.src / f"report{tag}.json").write_text(json.dumps({**data, **extra}))
        return wav

    def request(self, **kw):
        opts = dict(credits=False, midi=False, formats=("wav",))
        return deliver.export_track(str(self.src), str(self.out), "Probe", "Test", 120, **(opts | kw))

    def test_normal_cannot_be_delivered_twice_as_a_slowed_mix(self):
        self.fixture()
        with self.assertRaisesRegex(RocciaError, "no slowed mix"):
            self.request(slowed_render_dir=str(self.src))
        self.assertFalse(self.out.exists())

    def test_both_wavs_verified_before_copy(self):
        main = self.fixture()
        slow = self.fixture(True)
        for wav in (main, slow):
            original = wav.read_bytes()
            wav.write_bytes(original[:-1] + b"\x01")
            with self.assertRaisesRegex(RocciaError, "checksum"):
                self.request(slowed_render_dir=str(self.src))
            self.assertFalse(self.out.exists())
            wav.write_bytes(original)
        self.fixture(True, arrangement_fingerprint="different")
        with self.assertRaisesRegex(RocciaError, "matching slowed"):
            self.request(slowed_render_dir=str(self.src))
        self.assertFalse(self.out.exists())

    def test_each_mix_keeps_its_own_ceiling_and_tempo(self):
        self.fixture(master={"ceiling_db": -1})
        self.fixture(True, master={"ceiling_db": -2})
        with patch.object(deliver, "_encode", side_effect=lambda src, dst, *a: dst) as encoder:
            self.request(slowed_render_dir=str(self.src), formats=("mp3",))
        self.assertEqual([(Path(c.args[0]).name, Path(c.args[1]).name, c.args[4]) for c in encoder.call_args_list], [
            ("mix.wav", "Probe - Test (120).mp3", -1),
            ("mix-slowed.wav", "Probe - Test (slowed 96).mp3", -2)])

    def test_slow_only_clock_stems_and_written_pitch(self):
        mix = self.fixture(True, stems={"music": r"C:\old\music-slowed.wav"})
        stems = self.src / "stems"
        stems.mkdir()
        for name in ("music-slowed.wav", "music.wav", "stale-slowed.wav"):
            (stems / name).write_bytes(mix.read_bytes())
        score = self.src / "probe.json"
        score.write_text(json.dumps(dict(bpm=120, bars=2, key="C", sections={"mark": [1, 2]},
                                         sounds={"probe": dict(file=mix.name, root_midi=60)},
                                         tracks=[dict(id="marker", bus="music", sound="probe",
                                                      parts=[dict(hits=[[1, 0, .5, 60]])])])))
        result = self.request(midi=True, arrangement=str(score), daw_pack=True, stems=True)
        self.assertTrue((self.out / "Probe - Test (slowed 96).wav").is_file())
        self.assertEqual([p.name for p in (self.out / "stems").iterdir()], ["music-slowed.wav"])
        daw = self.out / "DAW"
        rpp = (daw / "Probe.rpp").read_text()
        self.assertIn("TEMPO 96 4 4", rpp)
        self.assertIn('MARKER 1 2.5 "mark"', rpp)
        self.assertNotIn("stale", rpp)
        self.assertIn("varispeed", (daw / "HOW TO OPEN.txt").read_text())
        self.assertIn("pitches", str(result["warnings"]))
        for path in (self.out, daw):
            midi = mido.MidiFile(path / "Probe.mid")
            onset = next(m for m in midi.tracks[1] if m.type == "note_on")
            self.assertEqual((onset.time, onset.note), (4*midi.ticks_per_beat, 60))
            self.assertEqual(next(m for m in midi if m.type == "note_on").time, 2.5)

    def test_legacy_reports_and_precise_tempo(self):
        self.assertEqual(deliver._slowed_bpm(dict(bpm=121, factor=.8724, bpm_out=105.56), 120, []), 121*.8724)
        self.assertEqual(deliver._slowed_bpm(dict(bpm_out=96), 120, []), 96)
        self.assertEqual(deliver._slowed_bpm(dict(factor=.8), 120, []), 96)
        self.fixture(True)
        (self.src / "report-slowed.json").write_text('{"factor":0.8}')
        self.request()
        self.assertTrue((self.out / "Probe - Test (slowed 96).wav").exists())

    def test_partial_or_malformed_mixes_do_not_start_a_delivery(self):
        self.fixture()
        marker = self.src / ".studio-render"
        marker.touch()
        with self.assertRaisesRegex(RocciaError, "unfinished"):
            self.request()
        marker.unlink()
        for bad in ("null", "[", "[]"):
            (self.src / "report.json").write_text(bad)
            with self.assertRaisesRegex(RocciaError, "invalid render report"):
                self.request()
        self.assertFalse(self.out.exists())
