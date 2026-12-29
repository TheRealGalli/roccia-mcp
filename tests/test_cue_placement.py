"""DJ entry evidence uses the same sample clock as the optional score controls."""
import unittest
from copy import deepcopy
from pathlib import Path

from roccia_music.core.audio import SR
from roccia_music.studio.av_score import _timing
from roccia_music.studio.cues import cue_map


def score(*velocities, role="kick", **track):
    notes = [[b, s, v] for b in range(4) for s in (0, 4, 8, 12) for v in velocities]
    return dict(title="Fixture", bpm=120, bars=4, end=dict(bar=4, tail_s=0),
                sounds={"probe": dict(role=role, file="absent.wav")},
                tracks=[dict(id="line", sound="probe", parts=[dict(hits=notes)], **track)])


class CuePlacement(unittest.TestCase):
    def check_grid(self, arr, count, window):
        before = deepcopy(arr)
        cues = cue_map(arr)
        hits = _timing(arr, Path("fixture"), "v1", "test", "score")["hits"]
        self.assertEqual(len(hits.get("kick", ())), count)
        self.assertEqual(cues["sections"][0]["kick_count"], count)
        self.assertEqual(bool(cues["windows"]), window)
        self.assertEqual(before, arr)
        return cues

    def test_choked_or_zero_duration_grid_cannot_produce_a_dj_window(self):
        self.check_grid(score(1, 0, choke=True), 0, False)
        self.check_grid(score(1, max_s=.49/SR), 0, False)
        self.check_grid(score(1, max_s=.51/SR), 16, True)
        self.check_grid(score(1, .25, choke=True), 16, True)
        self.check_grid(score(1, .25, choke=False), 32, True)

    def test_gain_uses_first_sample_and_keeps_inverted_attacks(self):
        self.check_grid(score(-.7), 16, True)
        arr = score(1, automation=[dict(type="volume", points=[[0, -80], [1/(2*SR), 0]])])
        first = arr["tracks"][0]["parts"][0]["hits"][0]
        first[1] = .00007
        self.check_grid(arr, 15, False)
        first[1] = .00009
        self.check_grid(arr, 16, True)

    def test_cutoff_is_the_song_boundary_not_the_selection(self):
        arr = score(1)
        arr["tracks"][0]["parts"][0]["hits"].extend([[1, 15.99998, 1], [3, 15.99998, 1]])
        self.check_grid(arr, 17, True)
        self.assertEqual(cue_map(arr, [0, 2])["sections"][0]["kick_count"], 9)
        arr["end"]["tail_s"] = .1
        self.check_grid(arr, 18, True)
        del arr["end"]
        self.assertEqual(cue_map(arr)["sections"][0]["kick_count"], 17)

    def test_compound_kick_labels_and_voice_veto(self):
        for label in ("bass drum", "kickdrum", "grancassa", "bd"):
            arr = score(1, role=label)
            cue = self.check_grid(arr, 16, True)
            self.assertNotIn("bass_at", cue["windows"][0])
            arr["tracks"].append(dict(id="fx", sound="probe", bus="voce", align_end=True,
                                      parts=[dict(hits=[[4, 0, 1]])]))
            reverse = cue_map(arr)
            self.assertEqual(reverse["windows"], [])
            self.assertEqual(reverse["possible_voice_until"], 4)
            self.assertEqual(reverse["end_aligned"], ["fx"])

    def test_voice_identified_by_track_id_but_never_by_file_name(self):
        arr = score(1)
        arr["sounds"]["other"] = {"file": "voice.wav"}
        track = dict(id="pad", sound="other", parts=[dict(hits=[[0, 1, 1]])])
        arr["tracks"].append(track)
        self.check_grid(arr, 16, True)
        track["id"] = "vox-01"
        self.check_grid(arr, 16, False)
