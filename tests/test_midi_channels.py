"""Merged MIDI channel tests using synthetic markers and temporary silence only."""
import json
import re
import tempfile
import unittest
from pathlib import Path

import mido
import numpy as np
import soundfile as sf

from roccia_music.export import deliver, midi


def line(index, *keys, **attrs):
    hits = [[0, 0, .5, key, 2] for key in keys]
    return dict(id=f"row{index}", bus="music", sound="probe", parts=[dict(hits=hits)], **attrs)


def arrange(tracks):
    return dict(bpm=120, bars=2, tracks=tracks, sounds={"probe": dict(file="probe.wav", root_midi=60)})


def attacks(song):
    """What a single receiver sees, including wheel changes made by other tracks."""
    wheel = [0] * 16
    for msg in song.merged_track:
        if msg.type == "pitchwheel":
            wheel[msg.channel] = msg.pitch
        if msg.type == "note_on":
            yield msg.note + wheel[msg.channel] / 4096, msg.channel


class MidiChannels(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def send(self, tracks):
        r = midi.arrangement_to_midi(arrange(tracks), str(self.root / "probe.mid"), str(self.root))
        song = mido.MidiFile(r["midi"])
        self.assertEqual(len(song.tracks), len(tracks) + 1)
        self.assertEqual([t.name for t in song.tracks[1:]], [t["id"] for t in tracks])
        for track in song.tracks:
            on = sorted((m.channel, m.note) for m in track if m.type == "note_on")
            off = sorted((m.channel, m.note) for m in track if m.type == "note_off")
            self.assertEqual(on, off)
        return song, r["warnings"]

    def test_bent_first_and_last_both_keep_plain_notes_in_tune(self):
        for j in (0, 15):
            pitches = [40 + n + (.25 if n == j else 0) for n in range(16)]
            song, warnings = self.send([line(n, k) for n, k in enumerate(pitches)])
            self.assertEqual(warnings, [])
            actual = list(attacks(song))
            self.assertEqual([p for p, _ in actual], pitches)
            self.assertNotIn(9, [c for _, c in actual])
            self.assertEqual(sum(c == actual[j][1] for _, c in actual), 1)

    def test_variable_wheel_and_multi_channel_chord_keep_all_events_together(self):
        chord = line(1, 60.25, 65.5)
        chord["parts"][0]["hits"].append([0, 4, .4, 67, 1])
        plain = [line(i, 30+i) for i in range(2, 18)]
        drum = dict(id="kick", bus="drums", sound="kick", parts=[dict(hits=[[0, 0, .8]])])
        song, warnings = self.send([*plain, chord, drum])
        self.assertFalse(warnings)
        all_notes = list(attacks(song))
        self.assertIn((36, 9), all_notes)
        self.assertEqual(sorted(p for p, c in all_notes if c != 9), [*range(32, 48), 60.25, 65.5, 67])
        track = song.tracks[-2]
        channels = {msg.channel for msg in track if msg.type == "note_on"}
        self.assertEqual(len(channels), 2)
        for msgtype in ("control_change", "pitchwheel"):
            self.assertEqual(channels, {m.channel for m in track if m.type == msgtype})

    def test_empty_muted_rows_do_not_force_a_collision(self):
        tracks = [line(0, 60.25), *[line(i, 60, mute=True) for i in range(1, 14)],
                  dict(id="rest", bus="music", stem="unavailable.wav", mute=True, parts=[]), line(15, 60)]
        song, warnings = self.send(tracks)
        self.assertFalse(warnings)
        actual = list(attacks(song))
        self.assertEqual([p for p, _ in actual], [60.25, 60])
        self.assertNotEqual(actual[0][1], actual[1][1])

    def test_equal_bends_may_share_and_plain_files_keep_the_rotation(self):
        for bend in (.25, 0):
            keys = [40 + n + bend for n in range(20)]
            song, warnings = self.send([line(n, key) for n, key in enumerate(keys)])
            self.assertFalse(warnings)
            actual = list(attacks(song))
            self.assertEqual([p for p, _ in actual], keys)
            if not bend:
                self.assertEqual([c for _, c in actual], [*range(9), *range(10, 16), *range(5)])
                self.assertFalse(any(m.type == "pitchwheel" for m in song.merged_track))

    def test_no_false_retuning_message_for_duplicate_key_and_no_unnecessary_retune(self):
        events, _, warnings = midi._bend_events([(0, 50, 60, .25, 64), (0, 10, 61, .5, 64),
                                                (1, 5, 60, .25, 64)], [0, 1])
        self.assertIn("release early", warnings[0])
        self.assertFalse(any(e[0] == 1 and e[2] == "pitchwheel" for e in events))
        _, _, warnings = midi._bend_events([(0, 20, 60, .25, 64), (1, 5, 61, .5, 64)], [0])
        self.assertIn("pitch change", warnings[0])

    def test_excess_wheels_warn_once_for_both_delivery_modes(self):
        tracks = [line(i, 40 + i + (i+1)/64) for i in range(16)]
        song, warnings = self.send(tracks)
        self.assertEqual(len(list(attacks(song))), 16)
        self.assertEqual(len(warnings), 1)
        self.assertIn("separate instrument", warnings[0])
        src = self.root / "input"
        src.mkdir()
        sf.write(src / "mix.wav", np.zeros(4000), 8000)
        arrangement = src / "probe.json"
        arrangement.write_text(json.dumps(arrange(tracks)))
        for include_midi in (True, False):
            out = self.root / f"out{include_midi}"
            result = deliver.export_track(str(src), str(out), "Test", "Test", 120, formats=("wav",),
                                          credits=False, midi=include_midi, daw_pack=True, arrangement=str(arrangement))
            self.assertEqual(result["warnings"].count(warnings[0]), 1)
            self.assertIn(warnings[0], (out / "DAW/HOW TO OPEN.txt").read_text())

    def test_reaper_all_notes_off_follows_only_the_item_channels(self):
        from roccia_music.export.reaper import _midi_tracks
        song, _ = self.send([line(0, 40), line(1, 60.25, 64.5)])
        text = list(_midi_tracks(self.root / "probe.mid", 120, 4.0))
        offs = [m.groups() for row in text if (m := re.match(r"\s*E (\d+) b([0-9a-f]) 7b 00$", row))]
        channels = sorted({m.channel for m in song.tracks[-1] if m.type == "note_on"})
        self.assertEqual([int(c, 16) for _, c in offs], [0, *channels])
        self.assertEqual(offs[-1][0], "0")
