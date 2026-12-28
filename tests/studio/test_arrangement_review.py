"""Small synthetic fixtures for the read-only, before-commit production review."""
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.engine import arrangement
from roccia_music.engine.project import new_project
from roccia_music.sounds.analyze import analyze, articulation
from roccia_music.studio import folder, inspection
from roccia_music.studio.arrangement_review import review
from roccia_music.studio.live import studio_live


@pytest.fixture
def project(tmp_path):
    from pathlib import Path
    root = Path(new_project("Review", str(tmp_path), bpm=120)["project_dir"])
    x = .5 * np.sin(np.arange(48000) * (2*np.pi*440/48000))
    sf.write(root / "test.wav", x, 48000)
    arr = folder.empty_arrangement("Review", 120)
    arr.update(bars=4, end={"bar": 4}, sections={"a": [0, 4]}, sounds={"t": {"file": "test.wav", "root_midi": 69}})
    arr["tracks"] = [
        dict(id="part", sound="t", bus="music", parts=[dict(hits=[[0, 0, 1, 69, 4], [0, 0, 1, 72, 4]])]),
        dict(id="layer", sound="t", bus="music", parts=[dict(hits=[[0, 0, 1, 69, 4], [0, 0, 1, 72, 4]])]),
        dict(id="late", sound="t", bus="music", parts=[dict(hits=[[0, 4, 1, 69, 4]])]),
        dict(id="off", sound="t", bus="music", mute=True, parts=[dict(hits=[[0, 0, 1, 69]])]),
    ]
    folder.write_new_version(root, arr)
    return root, arr


def test_chords_count_once_and_touching_releases_do_not_overlap(project):
    root, arr = project
    data, sources = review(root, arrangement.load(arr, str(root)))
    assert data["status"] == "ok" and len(sources) == 1
    assert data["activity"]["active_tracks"] == 3
    assert data["activity"]["peak_simultaneous"] == 2
    assert data["activity"]["sound_attacks_per_bar"] == .75
    assert data["pitch_doubles"] == [dict(tracks=["layer", "part"], shared_s=.5, shorter_part_pct=100, listen_bars=[0, 1])]
    assert all(cue["release_ms"] == 4 for cue in data["energetic_cuts"])
    assert len(data["energetic_cuts"]) == 3
    json.dumps(data, allow_nan=False)


def test_review_extreme_registers_and_missing_audio(project):
    root, arr = project
    arr["tracks"][1]["parts"][0]["hits"] = [[0, 0, 1, 99]]
    data, _ = review(root, arrangement.load(arr, str(root)))
    assert data["register_checks"][0]["semitones"] == 30
    assert not data["pitch_doubles"]
    assert data["status"] == "ok"
    (root / "test.wav").unlink()
    unavailable, _ = review(root, arrangement.load(arr, str(root)))
    assert unavailable["status"] == "partial" and unavailable["skipped_count"] == 3


def test_live_review_is_read_only_and_compares_exact_base(project):
    root, arr = project
    draft = studio_live(root, base="v1", remove=["layer"])
    p = root / "arrangements/live.json"
    before = p.read_bytes()
    status = studio_live(root, action="status", review=True)
    assert status["revision"] == draft["revision"] and p.read_bytes() == before
    assert status["base_activity"]["peak_simultaneous"] == 2
    assert status["arrangement_review"]["activity"]["peak_simultaneous"] == 1
    assert status["shared_source_paths"] == 1
    with pytest.raises(RocciaError):
        studio_live(root, action="commit", review=True, expected_revision=draft["revision"])
    saved = studio_live(root, action="commit", expected_revision=draft["revision"])
    result = inspection.compare(root, "v1", saved["version"])
    assert result["groove_review"] == {"status": "requires_matched_renders"}
    assert result["arrangement_review"]["candidate_pitch_doubles"] == []


def test_gate_transposition_and_stereo_envelope(project):
    root, _ = project
    x = np.ones(48000)
    x[9600:] *= .1
    stats = articulation(np.stack((x, -x)), 48000, 600)
    assert stats["at_100ms_db"] == 0
    assert stats["at_300ms_db"] == stats["before_cut_db"] == -20
    a = analyze(str(root / "test.wav"), clap=False, gate_ms=750, transpose=12)
    assert a["articulation"]["source_ends_early_ms"] == 250
    assert "before_cut_db" not in a["articulation"]
    with pytest.raises(RocciaError):
        analyze("missing", transpose=1)
    assert articulation(np.zeros(4800), 48000, 50) == {"status": "silent_gate"}


def test_mono_and_full_scale_checks_do_not_judge_one_peak():
    from roccia_music.sounds.analyze import signal_checks
    one = np.array([0., .4, 1., .4, 0.])
    assert not signal_checks(np.stack([one, one]))["flags"]
    assert signal_checks(np.stack([one, -one]))["flags"] == ["check_mono"]
    assert signal_checks(np.ones((1, 10)))["flags"] == ["check_full_scale_run"]
    assert signal_checks(np.zeros((2, 10)))["flags"] == ["silent"]
