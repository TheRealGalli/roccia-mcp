"""Regression cases for the mono and small-speaker checks, no audio devices needed."""
import json

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.measure.phone import PROFILES, phone_check, response
from roccia_music.measure.report import measure_array


def tone(hz):
    return .2 * np.sin(2 * np.pi * hz * np.arange(SR) / SR)


@pytest.mark.parametrize("name", list(PROFILES))
def test_low_fundamental_and_audible_harmonics(name):
    bass = tone(50)
    richer = bass + .2 * tone(300) + .12 * tone(450)
    def loss(signal):
        return phone_check(signal)["profiles"][name]["filtered_vs_mono_db"]
    assert loss(bass) < -35
    assert loss(richer) > loss(bass) + 15
    assert loss(richer) == pytest.approx(loss(.1 * richer), abs=.01)
    assert response(np.array([50, 500]), name)[0] < .02


def test_stereo_fold_down_and_silence():
    y = tone(1000)
    assert phone_check(np.stack([y, y]))["mono_vs_stereo_db"] == 0
    assert phone_check(np.stack([y, y * 0], axis=1))["mono_vs_stereo_db"] == -3.01
    report = measure_array(np.stack([y, -y]), bpm=96)
    assert report["phone"]["mono_vs_stereo_db"] <= -100
    assert any("mono fold-down" in message for message in report["flags"])
    for x in (y * 0, np.stack([y, -y])):
        r = phone_check(x)
        assert r["profiles"]["compact"]["filtered_vs_mono_db"] is None
        json.dumps(r, allow_nan=False)


def test_harsher_profile_and_band_separation():
    r = phone_check(tone(320) + tone(950) + tone(2600))["profiles"]
    assert r["thin"]["body_vs_mids_db"] < r["compact"]["body_vs_mids_db"] < r["wide"]["body_vs_mids_db"]
    assert r["thin"]["presence_vs_mids_db"] > r["wide"]["presence_vs_mids_db"]
