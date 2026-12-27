"""Profile planning on test tones, with a round trip through the native master."""
from copy import deepcopy

import numpy as np
import pytest

from roccia_music.core.audio import SR
from roccia_music.core.errors import RocciaError
from roccia_music.engine.inserts import chain
from roccia_music.engine.master import master
from roccia_music.engine.master_profiles import master_baseline, master_variants
from roccia_music.lock import heavy_job
from roccia_music.measure.loudness import integrated_lufs, true_peak_db
from roccia_music.measure.spectrum import band_balance


@pytest.fixture
def stereo():
    t = np.arange(2 * SR) / SR
    samples = .25 * (np.sin(2 * np.pi * 310 * t) + .13 * np.sin(2 * np.pi * 3100 * t) + .2 * np.sin(2 * np.pi * 92 * t))
    samples *= .36 + .45 * np.exp(-np.mod(t, .25) / .025)
    return np.vstack([samples, samples])


def test_choices_from_stereo_power_ignore_polarity_and_follow_tempo(stereo):
    details = {}
    choices = master_variants({"bpm": 120}, stereo, details)
    assert list(choices) == ["naturale", "definito", "potente"]
    assert all(details["reasons"][key] for key in choices)
    assert details["metrics"]["low_mid_db"] > -1
    assert "glue" not in choices["naturale"] and "inserts" not in choices["naturale"]
    assert "glue" not in choices["definito"]
    cut, lift = choices["definito"]["inserts"]
    assert cut["params"]["db"] < 0 < lift["params"]["db"]
    assert choices["potente"]["inserts"][0]["params"]["hz"] == 90
    assert choices["potente"]["glue"]["release_ms"] == 125
    assert master_variants({"bpm": 150}, stereo)["potente"]["glue"]["release_ms"] == 100
    stereo[1] *= -1
    assert master_variants({"bpm": 120}, stereo) == choices


def test_bright_sustained_signal_gets_no_bass_lift_or_glue():
    signal = np.sin(np.arange(SR) * (2 * np.pi * 3100 / SR)) * .2
    choices = master_variants({}, np.vstack([signal, signal]))
    defined, powerful = choices["definito"], choices["potente"]
    eq, = defined["inserts"]
    assert eq["params"]["hz"] == 3100 and -.85 <= eq["params"]["db"] < 0
    assert "glue" not in powerful and "inserts" not in powerful


def test_transients_get_more_headroom_and_compressor_stays_conservative(stereo):
    arr = {"master": {"lufs": -6}}
    ordinary = master_variants(arr, stereo)
    assert ordinary["potente"]["lufs"] == -8
    stereo[:, SR] = .7
    details = {}
    dynamic = master_variants(arr, stereo, details)
    assert all(dynamic[k]["lufs"] < ordinary[k]["lufs"] for k in ordinary)
    glue = dynamic["potente"]["glue"]
    assert ordinary["potente"]["glue"]["attack_ms"] < glue["attack_ms"] <= 28
    over = details["metrics"]["true_peak_db"] - glue["threshold_db"]
    assert 0 < over * (1 - 1 / glue["ratio"]) <= 3


def test_user_controls_and_independent_copies(stereo):
    steps = [{"effect": "gain", "params": {"db": -3}, "bars": [.25, .75]},
             {"effect": "plugin", "params": {"name": "ZL Equalizer 2"}, "bypass": True}]
    arr = {"master": {"lufs": -14, "ceiling_db": -1.7, "console": False, "glue": {"ratio": 2}, "inserts": steps},
           "tracks": [{"id": "lead"}], "meta": {"roccia_locks": {"lead": ["inserts"]}, "auto_master": {"print": "v1"}}}
    original = deepcopy(arr)
    choices = master_variants(arr, stereo)
    a, b, c = choices.values()
    assert a["lufs"] < b["lufs"] < c["lufs"] <= -14
    for cfg in choices.values():
        assert cfg == {**original["master"], "lufs": cfg["lufs"]}
    c["glue"]["ratio"] = 20
    b["inserts"][0]["params"]["db"] = 24
    assert a["inserts"] == steps and a["glue"]["ratio"] == 2
    assert arr == original


@pytest.mark.parametrize("effect", ["compressor", "saturate", "ZL Compressor", "CHOWTapeModel"])
def test_dynamics_not_duplicated_even_if_bypassed(stereo, effect):
    step = {"effect": effect} if effect.islower() else {"effect": "plugin", "params": {"name": effect}}
    step["bypass"] = True
    powerful = master_variants({"master": {"inserts": [step]}}, stereo)["potente"]
    assert "glue" not in powerful and powerful["inserts"][0] == step


def test_capacity_and_disabled_glue(stereo):
    steps = [{"effect": "gain"}] * 32
    choices = master_variants({"master": {"inserts": steps, "glue": False}}, stereo)
    assert all(c["inserts"] == steps and c["glue"] is False for c in choices.values())


@pytest.mark.parametrize("key", ["naturale", "definito", "potente"])
def test_replanning_starts_before_selected_profile_and_refuses_new_edits(stereo, key):
    arr = {"master": {"inserts": [{"effect": "gain", "params": {"db": -2}}]}}
    choices = master_variants(arr, stereo)
    profile = {"id": key, "applied": choices[key], "base_master": master_baseline(arr)}
    branch = {"meta": {"roccia_master_profile": profile}, "master": deepcopy(choices[key])}
    assert master_variants(branch, stereo) == choices
    branch["master"]["inserts"][0]["params"]["db"] = -5
    with pytest.raises(RocciaError, match="changed"):
        master_baseline(branch)
    profile["applied"] = branch["master"]
    with pytest.raises(RocciaError, match="changed"):
        master_baseline(branch)


def test_invalid_settings_and_audio_are_not_silently_substituted(stereo):
    for settings in ({"ceiling_db": -12}, {"lufs": -69}, {"glue": {"ratio": .1}}, {"lufs": np.nan}):
        with pytest.raises(RocciaError):
            master_variants({"master": settings}, stereo)
    for x in (stereo[0], stereo[:, :100], np.zeros_like(stereo), np.full_like(stereo, np.nan)):
        with pytest.raises(RocciaError):
            master_variants({}, x)


@pytest.mark.heavy
def test_native_profiles_are_distinct_after_loudness_matching(stereo):
    plr, presence = {}, {}
    with heavy_job("test_master_profiles"):
        for key, cfg in master_variants({"master": {"console": False}}, stereo).items():
            signal = chain(cfg.get("inserts", []), 120, x=stereo.copy())
            y, info = master(signal, cfg)
            assert not info["warnings"]
            assert true_peak_db(y) <= cfg["ceiling_db"]
            level = integrated_lufs(y)
            assert level == pytest.approx(cfg["lufs"], abs=.3)
            matched = y * 10 ** ((-16 - level) / 20)
            plr[key] = true_peak_db(matched) - integrated_lufs(matched)
            presence[key] = band_balance(matched, [(2000, 4600)])[0]
    assert presence["definito"] > presence["naturale"] + 1
    assert plr["naturale"] > plr["potente"] + .3


def test_full_mix_peak_outside_the_audition_guards_compression(stereo):
    arr = {"bpm": 120}
    quiet = stereo / 10
    full = np.pad(quiet, ((0, 0), (0, 7 * SR + 1)))
    full[1, -1] = -.7
    snapshot = full.copy()
    details = {}
    assert "glue" in master_variants(arr, quiet)["potente"]
    proposals = master_variants(arr, quiet, details, whole_mix=full)
    assert "glue" not in proposals["potente"]
    assert details["metrics"]["mix_sample_peak_s"] == 9
    assert details["metrics"]["peak_gap_db"] > 8
    for reasons in details["reasons"].values():
        assert any("0:09" in text for text in reasons)
    np.testing.assert_array_equal(full, snapshot)
    full[1, -1] = np.abs(quiet).max() * 2.2
    glue = master_variants(arr, quiet, details, whole_mix=full)["potente"]["glue"]
    over = details["metrics"]["mix_sample_peak_dbfs"] - glue["threshold_db"]
    assert 0 < over * (1 - 1 / glue["ratio"]) <= 3
    full[1, -1] = np.nan
    with pytest.raises(RocciaError):
        master_variants(arr, quiet, whole_mix=full)


def test_profile_metadata_cannot_override_user_controls_or_repeat_an_effect(stereo):
    original = {"master": {"inserts": [{"effect": "gain", "params": {"db": -3}}]}}
    choices = master_variants(original, stereo)
    trial = choices["potente"]

    def reject(settings, base):
        record = {"id": "potente", "base_master": base, "applied": settings}
        with pytest.raises(RocciaError, match="changed"):
            master_baseline({"master": settings, "meta": {"roccia_master_profile": record}})

    for patch in ({"lufs": -65}, {"ceiling_db": 0}, {"console": False}, {"inserts": trial["inserts"][1:]},
                  {"inserts": trial["inserts"] + trial["inserts"][1:]}):
        reject({**trial, **patch}, original["master"])
    for step in ({"effect": "compressor", "bypass": True},
                 {"effect": "plugin", "params": {"name": "ZL Equalizer 2"}, "bypass": True}):
        base = {"inserts": [step]}
        reject({**trial, "inserts": [step, *trial["inserts"][1:]]}, base)


@pytest.mark.heavy
def test_when_context_covers_whole_song_replayed_selection_matches_export(tmp_path, stereo):
    import json

    import soundfile as sf

    from roccia_music.engine.render import render
    from roccia_music.studio import folder, master_trials

    (tmp_path / "project.json").write_text("{}")
    sf.write(tmp_path / "probe.wav", stereo.T, SR, subtype="FLOAT")
    arr = dict(schema="roccia.arrangement/1", title="Profile test", bpm=120, bars=1, end=dict(bar=1, tail_s=.25),
               tracks=[dict(id="probe", bus="music", stem="probe.wav", parts=[{"from": 0, "to": 1}])],
               buses={"music": {}}, master=dict(console=False, inserts=[dict(effect="gain", params={"db": -3}, bars=[.25, .75])]),
               meta={"roccia_locks": {"probe": ["gain"]}})
    folder.write_new_version(tmp_path, arr)
    audition = master_trials.masters(tmp_path, "v1", from_bar=.25, to_bar=.75)
    row = next(c for c in audition["candidates"] if c["id"] == "definito")
    assert len(row["master"]["inserts"]) > 1
    branch = master_trials.masters(tmp_path, "v1", preview_id=audition["preview_id"], choice=row["id"], save=True)
    master_cfg = json.loads((tmp_path / "arrangements/v2.json").read_text())["master"]
    assert master_cfg == row["master"]
    report = render(branch["path"], str(tmp_path / "render"), mp3=False, measure=False)
    final, _ = sf.read(report["mix"])
    clip, _ = sf.read(tmp_path / "auditions" / "masters" / audition["preview_id"] / row["file"])
    reference = final[SR // 2:3 * SR // 2] * 10 ** (row["metrics"]["trim_db"] / 20)
    np.testing.assert_allclose(clip, reference, rtol=0, atol=3e-7)
