"""Small metering signals exercise the matched-render comparison without rendering music."""
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.studio import groove_review as gr

SR = 12000
SCORE = {"bpm": 120, "sections": {"a": [0, 2], "b": [2, 4]}, "end": {"bar": 4}}


def signal(bars=4, hz=60):
    return .2 * np.sin(2 * np.pi * hz * np.arange(2 * bars * SR) / SR)


def write(tmp_path, x, name="base", sr=SR):
    path = tmp_path / (name + ".wav")
    sf.write(path, x, sr, subtype="FLOAT")
    return path


def test_gain_change_only_has_no_motion_delta_and_no_writes(tmp_path):
    a = write(tmp_path, signal())
    b = write(tmp_path, signal() * 2, "other")
    saved = [p.read_bytes() for p in (a, b)]
    result = gr.compare_mixes(a, b, SCORE, SCORE)
    assert result["status"] == "ok" and result["compared"] == 2
    assert result["audition"] == []
    assert [p.read_bytes() for p in (a, b)] == saved
    json.dumps(result, allow_nan=False)


def test_largest_change_is_local_and_level_matched(tmp_path):
    x = signal()
    y = x.copy()
    y[4 * SR:] *= np.where(np.arange(4 * SR) % (SR // 2) < SR // 4, .1, 1)
    a, b = write(tmp_path, x), write(tmp_path, y, "other")
    result = gr.compare_mixes(a, b, SCORE, {**SCORE, "sections": {"x": [0, 2], "y": [2, 4]}})
    cue = result["audition"][0]
    assert cue["bars"] == [2, 4]
    assert cue["bounce_db"][1] - cue["bounce_db"][0] > 15
    assert cue["trim_db"][0] < -1 and cue["trim_db"][1] == 0
    assert len(result["audition"]) == 1
    louder = write(tmp_path, y * 2, "louder")
    louder_cue = gr.compare_mixes(a, louder, SCORE, SCORE)["audition"][0]
    assert louder_cue["trim_db"][0] == 0
    assert louder_cue["trim_db"][1] == pytest.approx(-6.02 - cue["trim_db"][0], abs=.02)
    assert louder_cue["bounce_db"] == pytest.approx(cue["bounce_db"], abs=.01)


def test_no_guessing_when_sections_or_bpm_change(tmp_path):
    a = write(tmp_path, signal())
    assert gr.compare_mixes(a, a, SCORE, {**SCORE, "bpm": 128})["status"] == "different_tempo"
    changed = {**SCORE, "sections": {"a": [0, 1], "b": [1, 4]}}
    assert gr.compare_mixes(a, a, SCORE, changed)["status"] == "different_form"
    assert gr.compare_mixes(a, tmp_path / "missing.wav", SCORE, SCORE)["status"] == "unavailable_audio"
    assert gr.compare_mixes(a, write(tmp_path, signal(1), "short"), SCORE, SCORE)["status"] == "unavailable_audio_or_grid"
    assert gr.compare_mixes(a, write(tmp_path, signal(), "other", 8000), SCORE, SCORE)["status"] == "incompatible_audio"


def test_skip_silence_no_low_band_and_mono_cancellation(tmp_path):
    x = signal()
    a = write(tmp_path, np.stack((x, x), axis=1))
    silent = np.zeros_like(x)
    for left, right, reason in ((silent, silent, "gated_or_silent"), (x, -x, "insufficient_mono_bass"),
                                (signal(hz=3200), signal(hz=3200), "insufficient_mono_bass")):
        b = write(tmp_path, np.stack((left, right), axis=1), "other")
        assert gr.compare_mixes(a, b, SCORE, SCORE) == {"status": "no_comparable_windows", "skipped": {reason: 2}}


def test_read_budget_is_bounded_even_for_long_tracks():
    windows = list(gr._windows([(i * 8, i * 8 + 8) for i in range(5000)], 4))
    assert len(windows) == gr.MAX_WINDOWS
    assert all(0 < (stop - start) * 4 <= gr.MAX_SECONDS for start, stop in windows)
    assert windows[0][0] < 8 and windows[-1][0] >= 4999 * 8


def test_nonfinite_data_is_unavailable_without_numbers(tmp_path):
    x = signal()
    x[10] = np.nan
    path = write(tmp_path, x)
    result = gr.compare_mixes(path, path, SCORE, SCORE)
    assert result["status"] == "unavailable_audio_or_grid"
    json.dumps(result, allow_nan=False)
