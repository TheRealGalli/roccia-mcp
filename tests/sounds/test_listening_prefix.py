"""Dry CLAP inputs without model downloads. Existing playback and export must remain stereo."""
import numpy as np
import pytest
import soundfile as sf

from roccia_music.core import audio
from roccia_music.core.errors import RocciaError
from roccia_music.sounds import ear


@pytest.mark.parametrize("rate", [44100, 48000, 96000])
def test_excerpt_matches_full_decode_without_reading_the_tail(tmp_path, monkeypatch, rate):
    source = np.random.default_rng(42).normal(0, .1, (rate*3, 2))
    path = str(tmp_path / "source.wav")
    sf.write(path, source, rate, subtype="FLOAT")
    full = audio.load(path, cache=False)
    frames = []
    read = sf.SoundFile.read

    def monitor(f, size, **kwargs):
        frames.append(size)
        return read(f, size, **kwargs)

    monkeypatch.setattr(sf.SoundFile, "read", monitor)
    excerpt = ear._audio(path, .5)
    np.testing.assert_allclose(excerpt, full[:, :24000].mean(axis=0), atol=1e-6)
    assert frames and 0 < sum(frames) <= rate * .75


def test_opposite_channels_do_not_cancel_the_matching_input(tmp_path):
    path = str(tmp_path / "stereo.wav")
    x = np.linspace(-.5, .5, 9600)
    sf.write(path, np.stack([x, -x], axis=1), 48000, subtype="FLOAT")
    np.testing.assert_allclose(ear._audio(path, .1), x[:4800], atol=1e-7)
    assert np.all(audio.load(path).mean(axis=0) == 0)
    with pytest.raises(RocciaError):
        ear._audio(path, -1)
