"""Synthetic timing and control messages. No patches, instruments or plugins loaded."""
import tempfile
import unittest
from pathlib import Path

import mido
import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.manifest import write_manifest
from roccia_music.core.midifile import read
from roccia_music.export.midi import arrangement_to_midi
from roccia_music.fx._io import to_notes
from roccia_music.instruments.sampler import Instrument
from roccia_music.synth.api import _from_midi, _voice_notes
from roccia_music.synth.host import notes_to_midi


def cc(channel, control, value):
    return mido.Message("control_change", channel=channel, control=control, value=value)


def sensitivity(channel, semitones, cents=0):
    return [cc(channel, k, v) for k, v in
            [(101, 0), (100, 0), (6, semitones), (38, cents), (101, 127), (100, 127)]]


def wheel(channel, value, dt=0):
    return mido.Message("pitchwheel", channel=channel, pitch=value, time=dt)


def note(channel=0, release=False, dt=0):
    return mido.Message("note_off" if release else "note_on", channel=channel, note=60, velocity=85, time=dt)


class StaticBend(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "probe.mid"

    def write(self, *messages):
        mf = mido.MidiFile(ticks_per_beat=480)
        mf.tracks.append(mido.MidiTrack(messages))
        mf.save(self.path)
        return read(self.path)

    def test_roundtrip_into_native_and_sampler_pitch_math(self):
        t = dict(id="marker", bus="music", sound="probe", parts=[dict(hits=[[0, 0, .7, 60.25]])])
        arr = dict(bpm=120, bars=1, tracks=[t])
        arrangement_to_midi(arr, str(self.path), str(self.root))
        ns, bpm, unit, info = _from_midi(self.path, None, None, "seconds")
        self.assertEqual(info["pitch_bends"], {"static_applied": 1, "kept_written_key": 0})
        native, _, _ = _voice_notes(ns, unit, bpm)
        self.assertEqual(native[0][1], 60.25)
        _, midi, _, vel = to_notes(ns, unit, bpm)[0]
        self.assertEqual(Instrument._st(dict(base=60, root=60, kt=1, pvt=0), midi, vel), .25)
        keys, _, _, info = _from_midi(self.path, None, None, "seconds", static_bends=False)
        self.assertEqual(keys[0][1], 60)
        self.assertEqual(info["pitch_bends"]["kept_written_key"], 1)

    def test_channels_remain_independent_with_dynamics_and_selection(self):
        result = self.write(*sensitivity(0, 2), *sensitivity(1, 1, 50), cc(1, 1, 32),
                            wheel(0, 1024), wheel(1, -4096), note(0), note(1),
                            note(0, True, 120), note(1, True))
        self.assertEqual(sorted(n[1] for n in result["notes"]), [59.25, 60.25])
        selected = read({"path": self.path, "channel": 2, "transpose": 12})
        self.assertEqual(selected["notes"], [[0., 71.25, .25, round(85/127, 4), round(32/127, 4)]])
        self.assertEqual(selected["info"]["pitch_bends"]["static_applied"], 1)

    def test_motion_during_hold_is_not_a_constant_transposition(self):
        result = self.write(*sensitivity(0, 2), wheel(0, 1024), note(),
                            wheel(0, 2048, 24), wheel(0, 1024, 24), note(0, True, 72))
        self.assertEqual(result["notes"][0][1], 60)
        self.assertEqual(result["info"]["pitch_bends"]["kept_written_key"], 1)
        result = self.write(*sensitivity(0, 2), wheel(0, 1024), note(),
                            wheel(0, 1024, 12), wheel(0, 0, 108), note(0, True))
        self.assertEqual(result["notes"][0][1], 60.25)

    def test_range_must_be_declared_and_nrpn_does_not_change_it(self):
        for setup in ([], [cc(0, 6, 12)], [cc(0, 101, 0), cc(0, 6, 12)],
                      [*sensitivity(0, 2), cc(0, 121, 0)]):
            result = self.write(*setup, wheel(0, 4096), note(), note(0, True, 120))
            self.assertEqual(result["notes"][0][1], 60)
            self.assertEqual(result["info"]["pitch_bends"]["kept_written_key"], 1)
        result = self.write(*sensitivity(0, 2), cc(0, 6, 12), cc(0, 99, 0), cc(0, 98, 0),
                            cc(0, 6, 10), wheel(0, 4096), note(), note(0, True, 120))
        self.assertEqual(result["notes"][0][1], 61)

    def test_unbent_file_has_no_new_fields(self):
        plain = self.write(note(), note(0, True, 96))
        self.assertNotIn("pitch_bends", plain["info"])
        self.assertEqual(plain["notes"], [[0., 60, .2, round(85/127, 4)]])

    def test_fractional_stem_manifest_does_not_round_to_an_integer(self):
        wav = self.root / "blank.wav"
        sf.write(wav, np.zeros(4000), 8000)
        write_manifest(str(wav), "user", notes=[[0, 60.25, .1, .6]])
        t = dict(id="probe", bus="music", stem=wav.name, parts=[{"from": 0, "to": 1}])
        arrangement_to_midi(dict(bpm=120, bars=1, tracks=[t]), str(self.path), str(self.root))
        self.assertEqual(read(self.path)["notes"][0][1], 60.25)

    def test_plugin_event_list_has_no_orphan_note_on_or_silent_trigger(self):
        for row in [(0, 60, .5, 0), (0, 60, 0, .8), (0, 60, -.2, .8), (0, 60, .49/SR, .8)]:
            self.assertEqual(notes_to_midi([row]), [])
        self.assertEqual(notes_to_midi([(0, 60, .5, 1)], vel_scale=0), [])
        events = notes_to_midi([(0, 60, .51/SR, .5)])
        self.assertEqual([(m.type, m.velocity) for m in events], [("note_on", 64), ("note_off", 0)])
