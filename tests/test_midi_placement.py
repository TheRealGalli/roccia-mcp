"""One-shot markers and temporary silence only. No sound packs or saved projects."""
import tempfile
import unittest
from pathlib import Path

import mido
import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.core.manifest import write_manifest
from roccia_music.engine import arrangement as A
from roccia_music.export.midi import _notes_for_track, arrangement_to_midi
from roccia_music.studio.live import _stem_notes
from roccia_music.studio.score import notes


class MidiPlacement(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def marker(self, hits, **extra):
        track = dict(id="kick", bus="drums", sound="probe", parts=[dict(hits=hits)], **extra)
        arr = dict(bpm=120, bars=2, end=dict(bar=1, tail_s=0), tracks=[track],
                   sounds=dict(probe=dict(file="no-file.wav")))
        result = arrangement_to_midi(arr, str(self.root / "marker.mid"), str(self.root))
        events = [msg for msg in mido.MidiFile(result["midi"]).tracks[1] if not msg.is_meta]
        self.assertEqual(result["notes"], sum(msg.type == "note_on" for msg in events))
        return events

    def test_silent_hit_still_chokes_previous_hit(self):
        for offset in (0, .00001):
            self.assertEqual(self.marker([[0, 0, 1, 60.25], [0, offset, 0]], choke=True), [])
        events = self.marker([[0, 0, .7, 60], [0, .016, 0, 60]], choke=True)
        self.assertEqual([(m.type, m.time) for m in events], [("note_on", 0), ("note_off", 2)])

    def test_inverted_note_keeps_level_and_bend(self):
        events = self.marker([[0, 0, -.8, 60.25]])
        self.assertEqual([m.pitch for m in events if m.type == "pitchwheel"], [1024])
        self.assertEqual([(m.note, m.velocity) for m in events if m.type == "note_on"], [(60, 102)])

    def test_rounded_gate_and_drum_identity(self):
        self.assertEqual(self.marker([[0, 0, 1, None, .49*8/SR]]), [])
        events = self.marker([[0, 0, .5]], max_s=.51/SR)
        self.assertEqual(events[-1].time, 1)
        events = self.marker([[0, 0, 1, 60.5], [0, .00001, .5]], choke=True)
        self.assertEqual([(m.channel, m.velocity) for m in events if m.type == "note_on"], [(9, 64)])
        self.assertFalse(any(m.type == "pitchwheel" for m in events))

    def test_no_render_crop_or_unwanted_choking_of_independent_layers(self):
        events = self.marker([[1, 4, .5], [1, 4, .3]])
        self.assertEqual([m.time for m in events if m.type == "note_on"], [2400, 0])
        events = self.marker([[0, 4, .7], [0, 4, 0]], align_end=True, choke=True)
        self.assertEqual([m.time for m in events if m.type == "note_on"], [360])

    def stem(self, rows, **part):
        wav = self.root / "silence.wav"
        sf.write(wav, np.zeros(8000), 8000)
        write_manifest(str(wav), "user", notes=rows)
        t = dict(id="pulse", bus="music", stem=wav.name, parts=[part])
        return A.load(dict(bpm=120, bars=10, tracks=[t]), str(self.root))

    def test_live_and_score_bound_notes_to_partial_last_loop(self):
        arr = self.stem([[0, 60, .1, 0], [.4, 61, .6, .5], [.4, 62, 0, .8]],
                        **{"from": 0, "to": .25, "length_bars": 1})
        hit, = _stem_notes(self.root, arr)["pulse"]
        self.assertAlmostEqual(hit[2], .1)
        self.assertEqual(notes(self.root, arr)["notes"]["pulse"]["stem_notes"], [[0, 3.2, .5, 61, .8]])

    def test_manifest_cannot_extend_past_the_local_file_or_before_trim(self):
        arr = self.stem([[.1, 60, 2, .5], [1.01, 61, .1, .6]],
                        **{"from": 1, "to": 2, "length_bars": 1, "offset_s": .25})
        hits, _ = _notes_for_track(arr, arr["tracks"][0], 0, str(self.root))
        self.assertEqual(hits, [(2., 60, .75, .5)])

    def test_loop_period_guard_at_validation_and_expansion(self):
        for length in (-1, 0, True, 1e-10, float("inf"), float("nan")):
            arr = self.stem([], **{"from": 0, "to": 1, "length_bars": length})
            self.assertIn("length_bars", str(A.validate(arr)["errors"]))
            with self.assertRaisesRegex(RocciaError, "length_bars"):
                A.stem_loops(arr, arr["tracks"][0], 1)
        arr = self.stem([], **{"from": 0, "to": 1, "length_bars": .25})
        self.assertEqual(len(A.stem_loops(arr, arr["tracks"][0], 1)), 4)

    def test_partial_end_bar_does_not_break_validation(self):
        arr = self.stem([], **{"from": 0, "to": 9, "length_bars": 1})
        for stop in (8.5, 9.0, 9):
            arr["end"]["bar"] = stop
            result = A.validate(arr)
            self.assertFalse(result["errors"])
            self.assertIn("intro does not grow", str(result["warnings"]))

    def test_round_trip_preserves_short_positive_gates_and_polarity_magnitude(self):
        from roccia_music.core.midifile import read

        self.marker([[0, 0, -.8, 60], [0, .016, 0, 60]], choke=True)
        note, = read(self.root / "marker.mid")["notes"]
        self.assertAlmostEqual(note[2] * 480, 2, delta=.0003)
        self.assertAlmostEqual(note[3], 102/127, places=4)

    def test_repeated_key_releases_in_order_and_same_tick_fallback(self):
        from roccia_music.core.midifile import _track_notes

        messages = [mido.Message("note_on", note=60, velocity=v, time=t)
                    for v, t in ((80, 0), (90, 1), (0, 1), (0, 2), (70, 5), (0, 0))]
        rows = _track_notes(messages, 480)[0]
        self.assertEqual([round(x[3]*127) for x in rows], [80, 90, 70])
        self.assertAlmostEqual(rows[0][2]*480, 2)
        self.assertAlmostEqual(rows[1][2]*480, 3)
        self.assertEqual(rows[2][2], 1/64)

    def test_invalid_or_nonbeat_clock_is_explicit(self):
        from roccia_music.core.midifile import read
        self.marker([[0, 0, .7, 60]])
        path = self.root / "marker.mid"
        data = path.read_bytes()
        for division in (b"\x00\x00", b"\xe7\x28"):
            path.write_bytes(data[:12] + division + data[14:])
            with self.assertRaisesRegex(RocciaError, "ticks-per-beat"):
                read(path)
