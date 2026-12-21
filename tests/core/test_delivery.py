import os

import numpy as np
import pytest

from roccia_music.core import audio
from roccia_music.measure.loudness import true_peak_db

pytestmark = pytest.mark.skipif(not audio.ffmpeg_info()["path"], reason="FFmpeg needed for delivery")


@pytest.mark.parametrize("ext", ["mp3", "m4a"])
def test_checked_delivery(tmp_path, ext):
    # Include a non-packet-aligned tail and force a second pass.
    t = np.arange(audio.SR * 2 + 321) / audio.SR
    x = .8 * np.sin(2 * np.pi * 440 * t)
    src = audio.save(x, str(tmp_path / "source.wav"))
    before = open(src, "rb").read()
    dst = str(tmp_path / f"master.{ext}")
    info = audio.encode_delivery(src, dst, -5)
    assert info["attempts"] > 1 and info["gain_db"] < 0
    assert info["true_peak_db"] <= -5
    assert abs(info["frames"] - len(x)) <= (0 if ext == "mp3" else 1024)
    assert true_peak_db(audio.load(dst, cache=False)) <= -4.95
    assert open(src, "rb").read() == before
    assert not list(tmp_path.glob(".encode-*"))


def test_delivery_failure_keeps_previous_file(tmp_path, monkeypatch):
    x = np.zeros(audio.SR)
    src = audio.save(x, str(tmp_path / "source.wav"))
    dst = tmp_path / "master.mp3"
    dst.write_bytes(b"previous")
    monkeypatch.setattr(audio, "_decoded_peak", lambda p: (-12, 8))
    with pytest.raises(OSError, match="duration mismatch"):
        audio.encode_delivery(src, os.fspath(dst), -1)
    assert dst.read_bytes() == b"previous"
    assert not list(tmp_path.glob(".encode-*"))
