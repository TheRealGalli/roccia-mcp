"""Measured audition levels and local guardrails using short, synthetic stereo signals."""
import json

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.measure.loudness import integrated_lufs, true_peak_db
from roccia_music.measure.master_audit import audit_masters


def source():
    t = np.arange(2 * SR) / SR
    return np.tile(.12 * np.sin(2 * np.pi * 1000 * t), (2, 1))


def test_different_gains_produce_same_listening_level_without_changing_originals():
    x = source()
    trials = {"naturale": x, "definito": x * 2, "potente": x * 4}
    report = audit_masters(x, trials, sections={"first": [-1, 1], "second": [1, 3], "outside": [3, 5]})
    assert report["target_lufs"] == pytest.approx(integrated_lufs(x), abs=.001)
    assert list(report["candidates"]) == list(trials)
    for name, row in report["candidates"].items():
        assert not row["blocked"] and not row["warnings"]
        assert row["trim_db"] <= 0
        assert row["lufs"] == pytest.approx(integrated_lufs(trials[name]), abs=.001)
        heard = trials[name] * 10 ** (row["trim_db"] / 20)
        assert np.allclose(heard, x, rtol=2e-5)
        assert row["matched_lufs"] == pytest.approx(integrated_lufs(heard), abs=.001)
        assert row["matched_true_peak_db"] == pytest.approx(true_peak_db(heard), abs=.001)
        assert list(row["sections"]) == ["first", "second"]
        assert row["sections"]["second"]["seconds"] == [1, 2]
        assert abs(row["sections"]["first"]["relative_gain_db"]) < .01
    assert np.array_equal(x, source())
    json.dumps(report, allow_nan=False)


def test_preview_ceiling_and_silence_do_not_bias_valid_candidates():
    x = source()
    report = audit_masters(x, {"valid": x * 4, "over": x * 7, "muted": x * 0}, ceilings={"over": -3})
    assert report["target_lufs"] == -14
    valid, over, muted = report["candidates"].values()
    assert not valid["blocked"] and valid["matched_lufs"] == pytest.approx(-14, abs=.01)
    assert over["blocked"] == ["above_ceiling"]
    assert muted["blocked"] == ["silent"] and muted["trim_db"] == 0
    assert muted["mono_vs_stereo_db"] is None
    json.dumps(report, allow_nan=False)


def test_transients_inside_ceiling_still_limit_the_audition_level():
    x = source()
    x[:, SR] = .94
    report = audit_masters(x, {"a": x}, ceilings={"a": 0})
    row = report["candidates"]["a"]
    assert not row["blocked"]
    assert row["matched_true_peak_db"] == pytest.approx(-1, abs=.002)
    assert row["trim_db"] < 0 and row["matched_lufs"] == pytest.approx(report["target_lufs"], abs=.001)


def test_changed_balance_dropout_and_severe_local_cancellation_are_distinct():
    x = source()
    lost = x.copy()
    lost[:, SR:] = 0
    mild = x.copy()
    mild[:, SR:] *= .5
    anti = x.copy()
    anti[1, SR:] *= -1
    report = audit_masters(x, {"a": lost, "b": mild, "c": anti}, sections={"first": [0, 1], "last": [1, 2]})
    a, b, c = report["candidates"].values()
    assert a["blocked"] == ["section_dropout"]
    assert "section_dropout" in a["sections"]["last"]["flags"]
    assert "flags" not in a["sections"]["first"]
    assert not b["blocked"] and b["warnings"] == ["section_balance"]
    assert c["blocked"] == ["mono_cancellation"]
    assert c["mono_vs_stereo_db"] > -4  # Global check alone would miss this.
    assert "section_mono" in c["sections"]["last"]["flags"]
    assert "flags" not in c["sections"]["first"]


def test_preexisting_phase_issue_and_peak_loss_are_reviewable_without_ranking():
    x = source()
    x[1] *= -1
    spiky = x.copy()
    spiky[:, SR // 2] = [.75, -.75]
    row = audit_masters(spiky, {"a": x})["candidates"]["a"]
    assert {"peak_reduction", "low_correlation", "mono_loss"} == set(row["warnings"])
    assert not row["blocked"]


@pytest.mark.parametrize("case", ["empty", "short", "silent", "nonfinite", "misaligned", "bad_ceiling", "mono"])
def test_invalid_trials_do_not_reach_playback(case):
    x = source()
    trial = x.copy()
    if case == "nonfinite":
        trial[0, 0] = np.nan
    if case == "short":
        x = x[:, :SR // 4]
    if case == "mono":
        trial = trial[0]
    if case == "misaligned":
        trial = trial[:, :-1]
    if case == "silent":
        x *= 0
    with pytest.raises(RocciaError):
        audit_masters(x, {} if case == "empty" else {"a": trial}, ceilings={"a": np.inf} if case == "bad_ceiling" else None)


def test_band_shift_is_gain_invariant_and_measured_before_mono_fold_down():
    x = source()
    t = np.arange(x.shape[-1]) / SR
    bright = .12 * np.sin(2 * np.pi * 6300 * t)
    version = np.stack([bright, -bright])
    report = audit_masters(x, {"same": x * 2, "bright": version})
    same, changed = report["candidates"].values()
    assert same["tonal_shift_pp"] < .01
    assert changed["tonal_shift_pp"] > 99
    assert changed["bands_pct"]["5000-20000"] > 99
    assert "tonal_shift" in changed["warnings"] and "mono_cancellation" in changed["blocked"]


def test_long_sections_do_not_hide_short_interior_dropouts():
    x = source()
    gapped = x * 2
    gapped[:, SR // 2:SR + SR // 4] = 0
    row = audit_masters(x, {"a": gapped}, sections={"song": [0, 2]})["candidates"]["a"]
    assert row["blocked"] == ["section_dropout"]
    assert row["dropout_intervals_s"] == [[.5, 1.25]]
    assert "flags" not in row["sections"]["song"]


def test_removing_noise_in_quiet_gaps_does_not_trigger_dropout_guard():
    x = source()
    x[:, SR:] *= .001
    cleaned = x * 2
    cleaned[:, SR:] = 0
    row = audit_masters(x, {"a": cleaned}, sections={"active": [0, 1], "tail": [1, 2]})["candidates"]["a"]
    assert not row["blocked"] and not row["warnings"]
    assert "relative_gain_db" not in row["sections"]["tail"]


def test_unaligned_half_second_failures_are_detected_inside_a_long_section():
    x = source()
    muted, inverted = x.copy(), x.copy()
    span = slice(round(.633 * SR), round(1.133 * SR))
    muted[:, span] = 0
    inverted[1, span] *= -1
    rows = audit_masters(x, {"lost": muted, "phase": inverted}, sections={"all": [0, 2]})["candidates"]
    lost, phase = rows.values()
    assert lost["blocked"] == ["section_dropout"]
    assert phase["blocked"] == ["mono_cancellation"]
    assert "mono_cancellation_intervals_s" not in lost
    for intervals in [lost["dropout_intervals_s"], phase["mono_cancellation_intervals_s"]]:
        assert len(intervals) == 1
        assert intervals[0] == pytest.approx([.633, 1.133], abs=.03)


def test_quiet_or_preexisting_phase_issue_stays_reviewable():
    x = source()
    x[1, :SR // 2] *= -1
    x[:, SR:] *= .001
    y = x * 2
    y[1, SR:] *= -1
    row = audit_masters(x, {"same": y}, sections={"partial": [0, .3]})["candidates"]["same"]
    assert not row["blocked"]
    assert "mono_cancellation_intervals_s" not in row
