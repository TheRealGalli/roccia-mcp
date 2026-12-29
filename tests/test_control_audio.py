"""Small synthetic fixtures for the streaming mix controls."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.measure import control_audio as ca


class AudioControlsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)

    def fixture(self, values, rate=48000, fmt="WAV"):
        path = self.directory / ("mix." + fmt.lower())
        sf.write(path, values, rate, format=fmt, subtype="FLOAT" if fmt == "WAV" else "PCM_16")
        return path

    def test_silence_guards_and_noninteger_hops(self):
        path = self.fixture(np.zeros(14000), 44100, "FLAC")
        out = ca.audio_controls(path, seconds=.301, fps=59)
        self.assertEqual(len(out["signals"]), 6)
        self.assertEqual(out["stats"]["frames"], 18)
        self.assertTrue(out["warnings"])
        self.assertNotIn(str(path), json.dumps(out, allow_nan=False))
        for sig in out["signals"].values():
            self.assertEqual(sig["fps"], 59)
            self.assertEqual(sig["values"], [0.] * 19)

    def test_mono_antiphase_one_sided_and_stereo(self):
        y = .4 * np.sin(2 * np.pi * 80 * np.arange(24000) / 48000)
        reference = ca.audio_controls(self.fixture(y), seconds=.5)["signals"]
        for right, width in [(y, 0), (-y, 1), (y * 0, .5)]:
            path = self.fixture(np.column_stack([y, right]))
            controls = ca.audio_controls(path, seconds=.5)["signals"]
            for name in ("energy", "lowEnergy", "attackFlux"):
                self.assertEqual(controls[name]["values"], reference[name]["values"])
            self.assertEqual(controls["stereoWidth"]["values"], [width] * 30 + [0.])

    def test_bands_have_shared_reference_and_time_alignment(self):
        chunks = [a*np.sin(2*np.pi*f*np.arange(12000)/48000) for a, f in ((.6, 80), (.3, 900), (.15, 5600))]
        path = self.fixture(np.concatenate(chunks))
        out = ca.audio_controls(path, seconds=.75)["signals"]
        for j, name in enumerate(("lowEnergy", "midEnergy", "highEnergy")):
            self.assertAlmostEqual(out[name]["values"][7+15*j], .5**j, delta=.06)
            for k, other in enumerate(("lowEnergy", "midEnergy", "highEnergy")):
                if k != j:
                    self.assertLess(out[other]["values"][7+15*j], .01)
        self.assertTrue(all(0 <= v <= 1 for c in out.values() for v in c["values"]))
        self.assertTrue(all(c["values"][-1] == 0 for c in out.values()))

    def test_transient_and_no_leak_into_silence(self):
        y = np.zeros(48000)
        y[24000] = .7
        out = ca.audio_controls(self.fixture(y), seconds=1)["signals"]
        for name in ("attackFlux", "energy"):
            self.assertEqual(np.argmax(out[name]["values"]), 30)
            self.assertGreater(out[name]["values"][30], .5)
            self.assertEqual(np.count_nonzero(out[name]["values"]), 1)

    def test_transient_on_quiet_bed_is_not_one_frame_early(self):
        for index in (24000, 24001, 24799, 65536, 95999):
            y = .002 * np.sin(2 * np.pi * 440 * np.arange(96000) / 48000)
            y[index] += .8
            path = self.fixture(y)
            out = ca.audio_controls(path, seconds=2)["signals"]["attackFlux"]["values"]
            self.assertEqual(np.argmax(out), index // 800)
            self.assertLess(out[index // 800 - 1], .05)
            with patch.object(ca, "_BLOCK", 8192):
                self.assertEqual(ca.audio_controls(path, seconds=2)["signals"]["attackFlux"]["values"], out)

    def test_streaming_is_repeatable_and_boundary_does_not_make_an_onset(self):
        path = self.fixture(np.full(110000, .35))
        read = sf.SoundFile.read
        sizes = []

        def observed(stream, frames, **kwargs):
            sizes.append(frames)
            return read(stream, frames, **kwargs)

        with patch.object(sf.SoundFile, "read", observed):
            out = ca.audio_controls(path, seconds=2.001, fps=60)
        self.assertGreater(len(sizes), 1)
        self.assertTrue(all(0 < n <= ca._BLOCK for n in sizes))
        self.assertEqual(out, ca.audio_controls(path, seconds=2.001, fps=60))
        self.assertEqual(out["signals"]["energy"]["values"], [1.] * 121 + [0.])
        self.assertEqual(out["signals"]["attackFlux"]["values"], [1.] + [0.] * 121)

    def test_sustained_sub_bass_is_not_a_train_of_attacks(self):
        for rate in (44100, 48000):
            t = np.arange(rate) / rate
            for hz in (24, 26, 34):
                y = np.sin(2*np.pi*hz*t + .4) * .1
                y[rate//2:] *= 4
                out = ca.audio_controls(self.fixture(y, rate), seconds=1)["signals"]
                flux = out["attackFlux"]["values"]
                self.assertLess(max(flux[3:27]+flux[33:-1]), .08)
                self.assertGreater(max(flux[29:32]), .75)
                self.assertAlmostEqual(out["lowEnergy"]["values"][12], .25, delta=.025)
                self.assertLess(max(out["highEnergy"]["values"][3:27]), .015)

    def test_partial_frame_of_a_sustained_note_is_not_a_new_attack(self):
        sr = 44100
        path = self.fixture(.36 * np.sin(2*np.pi*71*np.arange(sr+11)/sr), sr)
        controls = ca.audio_controls(path, seconds=(sr+11)/sr, fps=59)["signals"]
        self.assertGreater(min(controls["energy"]["values"][:-1]), .99)
        self.assertLess(max(controls["attackFlux"]["values"][1:]), .05)

    def test_flux_detects_a_timbre_change_at_constant_amplitude_across_blocks(self):
        t = np.arange(48000)/48000
        y = np.r_[.4*np.sin(2*np.pi*100*t), .4*np.sin(2*np.pi*2400*t)]
        path = self.fixture(y)
        baseline = ca.audio_controls(path, seconds=2, fps=24)
        with patch.object(ca, "_BLOCK", 8192):
            self.assertEqual(ca.audio_controls(path, seconds=2, fps=24), baseline)
        flux = baseline["signals"]["attackFlux"]["values"]
        self.assertGreater(max(flux[23:26]), .4)
        self.assertLess(max(flux[26:]), .05)

    def test_trailing_samples_outside_the_request_are_never_used(self):
        x = np.zeros(32000)
        x[16000:] = 1.
        path = self.fixture(x, 16000, "FLAC")
        result = ca.audio_controls(path, seconds=1, fps=24)
        self.assertEqual(result["stats"]["samples"], 16000)
        self.assertEqual(result["stats"]["peak"], 0)
        self.assertEqual(ca.audio_controls(path, seconds=2+1/16000)["stats"]["samples"], 32000)
        with self.assertRaises(RocciaError):
            ca.audio_controls(path, seconds=2+2/16000)

    def test_last_sample_at_fractional_hop_boundaries(self):
        for sr, fps in [(16000, 60), (44100, 59), (48000, 23), (22050, 24), (48000, 60)]:
            for delta in (-1, 0, 1):
                size = (sr * 7 + fps - 1) // fps + delta
                x = np.zeros(size)
                x[-1] = .4
                result = ca.audio_controls(self.fixture(x, sr), seconds=size/sr, fps=fps)
                last = (size - 1) * fps // sr
                self.assertEqual(result["stats"]["samples"], size)
                self.assertAlmostEqual(result["stats"]["rms"], .4 / np.sqrt(size), places=8)
                for key in ("energy", "attackFlux"):
                    values = result["signals"][key]["values"]
                    self.assertEqual(np.flatnonzero(values).tolist(), [last], (sr, fps, delta))
                    self.assertEqual(values[-1], 0.)

    def test_one_sample_and_invalid_arguments(self):
        path = self.fixture(np.ones(1))
        out = ca.audio_controls(path, seconds=1/48000, fps=240)
        self.assertEqual(out["signals"]["energy"]["values"], [1., 0.])
        for seconds in (True, 0, -1, float("inf"), float("nan"), "1", 1e-100, 36001):
            with self.assertRaises(RocciaError):
                ca.audio_controls(path, seconds=seconds)
        for fps in (0, 60., True, -2, 241):
            with self.assertRaises(RocciaError):
                ca.audio_controls(path, seconds=1, fps=fps)
        with self.assertRaisesRegex(RocciaError, "budget"):
            ca.audio_controls(path, seconds=2500, fps=200)  # 500000 + one guard per curve

    def test_invalid_audio(self):
        for x in (np.array([]), np.full(1200, np.nan), np.zeros((1200, 3))):
            with self.assertRaises(RocciaError):
                ca.audio_controls(self.fixture(x), seconds=.025)
        with self.assertRaises(RocciaError):
            ca.audio_controls(self.fixture(np.zeros(1200), fmt="AIFF"), seconds=.025)
        path = self.directory / "unreadable.wav"
        path.write_bytes(b"broken")
        with self.assertRaises(RocciaError) as err:
            ca.audio_controls(path, seconds=.2)
        self.assertNotIn(str(path), str(err.exception))


if __name__ == "__main__":
    unittest.main()
