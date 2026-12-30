"""Dry, read-only inspection on temporary PCM fixtures."""
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import MissingSound, RocciaError
from roccia_music.sounds import quality


def _read(tmp_path, x, sr=48000, subtype="FLOAT"):
    path = tmp_path / "input.wav"
    sf.write(path, x, sr, subtype=subtype)
    original = path.read_bytes()
    report = quality.inspect_file(path)
    assert path.read_bytes() == original
    assert len(report["actions"]) == len(report["flags"])
    assert json.loads(json.dumps(report, allow_nan=False)) == report
    return report


def test_native_envelope_and_levels(tmp_path):
    x = np.zeros(44100)
    # 100 ms of headroom in time, a 100 ms rise, a 200 ms fall, then 600 ms silence.
    x[4410:8820] = np.linspace(0, .5, 4410)
    x[8820:17640] = np.linspace(.5, 0, 8820)
    row = _read(tmp_path, x, 44100)
    assert row["coverage"] == "full" and row["duration_s"] == row["analyzed_s"] == 1
    assert row["channels"] == 1 and row["sample_rate"] == 44100
    assert "mono_vs_stereo_db" not in row and not row["flags"]
    assert row["peak_dbfs"] == pytest.approx(-6.02, abs=.01)
    assert row["rms_dbfs"] == pytest.approx(-16.02, abs=.01)
    assert row["crest_db"] == pytest.approx(10, abs=.01)
    assert row["onset_ms"] == pytest.approx(101, abs=1)
    assert row["attack_ms"] == pytest.approx(49, abs=1)
    assert row["tail_ms"] == pytest.approx(98, abs=1)
    assert row["trailing_ms"] == pytest.approx(602, abs=1)


def test_persistent_channel_bias_across_blocks_and_transient_exception(tmp_path):
    x = np.zeros((96001, 2))
    x[:, 1] = -.02
    x[::2, 1] += .1
    x[1::2, 1] -= .1
    row = _read(tmp_path, x)
    assert "check_dc" in row["flags"] and row["channel_mean"] == [0., -.02]
    x[:] = 0
    x[2000:5000, 0] = .5
    assert "check_dc" not in _read(tmp_path, x)["flags"]
    assert "check_dc" not in _read(tmp_path, np.full(9000, .05))["flags"]


def test_no_attack_or_decay_across_gaps(tmp_path):
    x = np.zeros(48000)
    x[[1000, 12000, 30000]] = [.05, .5, .05]
    row = _read(tmp_path, x)
    assert "attack_ms" not in row and "tail_ms" not in row


@pytest.mark.parametrize(("samples", "flag"), [
    (np.zeros(0), "empty"), (np.zeros(1), "silent"), (np.array([np.nan]), "nonfinite"),
    (np.array([np.inf]), "nonfinite"), (np.array([.0001]), "check_level")
])
def test_degenerate_inputs(tmp_path, samples, flag):
    row = _read(tmp_path, samples)
    assert row["flags"] == [flag]
    if flag != "check_level":
        assert "rms_dbfs" not in row


def test_mono_cancellation_preserves_transient_measurement(tmp_path):
    x = np.zeros(4800)
    x[960:1920] = .7
    row = _read(tmp_path, np.stack((x, -x), axis=1))
    assert row["flags"] == ["check_mono"]
    assert row["mono_vs_stereo_db"] == -120 and row["onset_ms"] == 20
    same = _read(tmp_path, np.stack((x, x), axis=1))
    assert same["mono_vs_stereo_db"] == 0 and not same["flags"]


@pytest.mark.parametrize("rail", [-1., 1.])
def test_full_scale_run_across_chunks_but_no_single_sample_verdict(tmp_path, rail):
    boundary = quality._BLOCK // 48 * 48
    x = np.zeros((boundary + 4, 2))
    x[boundary-1:boundary+2, 1] = rail
    assert _read(tmp_path, x, subtype="PCM_16")["flags"] == ["check_full_scale_run"]
    x[boundary, 1] *= -1
    x[boundary-1, 0] = rail
    assert not _read(tmp_path, x, subtype="PCM_16")["flags"]
    x[boundary-1, 0] = rail * 1.1
    assert _read(tmp_path, x)["flags"] == ["over_full_scale"]


def test_first_and_last_sample_boundaries(tmp_path):
    row = _read(tmp_path, np.array([.5, 0, -.5]))
    assert row["flags"] == ["check_start", "check_end"]


def test_long_file_reads_only_scoped_windows_and_does_not_join_them(tmp_path, monkeypatch):
    sizes = []
    read = sf.SoundFile.read

    def bounded(self, frames, **kwargs):
        sizes.append(frames)
        return read(self, frames, **kwargs)

    monkeypatch.setattr(sf.SoundFile, "read", bounded)
    sr = 24000
    x = np.zeros(60 * sr)
    x[sr*15] = .5
    row = _read(tmp_path, x, sr)
    assert row["coverage"] == "windows" and row["flags"] == ["silent_windows"]
    assert row["windows_s"] == [[0, 4], [28, 32], [56, 60]]
    assert max(sizes) <= quality._BLOCK and sum(sizes) == sr*12
    x[sr*4-2:sr*4] = 1.
    x[sr*28] = 1.
    row = _read(tmp_path, x, sr)
    assert "onset_ms" not in row and row["analyzed_s"] == 12
    assert not row["flags"]


def test_missing_instrument_unsupported_and_corrupt(tmp_path):
    with pytest.raises(MissingSound):
        quality.inspect_file(tmp_path / "absent.wav")
    sfz = tmp_path / "example.sfz"
    sfz.write_text("")
    with pytest.raises(MissingSound):
        quality.inspect_file(sfz)
    bad = tmp_path / "bad.wav"
    bad.write_bytes(b"bad")
    with pytest.raises(RocciaError):
        quality.inspect_file(bad)
    sf.write(bad, np.zeros((16, 3)), 48000)
    with pytest.raises(RocciaError):
        quality.inspect_file(bad)


def test_changed_during_read(tmp_path, monkeypatch):
    path = tmp_path / "source.wav"
    sf.write(path, np.zeros(48), 48000)
    stamps = iter([(1, 2), (1, 3)])
    monkeypatch.setattr(quality, "_file_stamp", lambda _: next(stamps))
    with pytest.raises(RocciaError, match="changed"):
        quality.inspect_file(path)


@pytest.mark.parametrize("seconds", [1, 15])
def test_ffmpeg_fallback_preserves_native_rate_and_float_range(tmp_path, monkeypatch, seconds):
    path = tmp_path / "source.wav"
    sr = 22050
    x = np.zeros(sr * seconds)
    x[10] = 1.25
    if seconds > 12:
        x[12*sr-1] = .7  # At the cutoff, not the end of the actual recording.
        x[13*sr] = 1.8
    sf.write(path, x, sr, subtype="FLOAT")
    original = path.read_bytes()
    open_file = sf.SoundFile

    def unsupported(file, *args, **kwargs):
        if file == path:
            raise sf.LibsndfileError(1)
        return open_file(file, *args, **kwargs)

    monkeypatch.setattr(sf, "SoundFile", unsupported)
    row = quality.inspect_file(path)
    assert path.read_bytes() == original
    assert row["decoder"] == "ffmpeg" and row["sample_rate"] == sr and row["channels"] == 1
    assert row["peak_dbfs"] == pytest.approx(1.94, abs=.01)
    assert row["flags"] == ["over_full_scale"]
    if seconds > 12:
        assert row["coverage"] == "prefix" and row["windows_s"] == [[0, 12]]
        assert "duration_s" not in row and "tail_ms" not in row
        assert row["analyzed_s"] == 12
    else:
        assert row["coverage"] == "full" and row["duration_s"] == row["analyzed_s"] == 1


def test_ffmpeg_timeout_is_reported(tmp_path, monkeypatch):
    path = tmp_path / "bad.ogg"
    path.write_bytes(b"bad")

    def timeout(cmd, **kwargs):
        assert kwargs["timeout"] <= 10
        raise quality.subprocess.TimeoutExpired(cmd, 10)

    monkeypatch.setattr(quality, "ffmpeg", lambda: "ffmpeg")
    monkeypatch.setattr(quality.subprocess, "run", timeout)
    with pytest.raises(RocciaError, match="FFmpeg"):
        quality.inspect_file(path)
