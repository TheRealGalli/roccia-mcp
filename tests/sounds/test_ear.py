"""CLAP ear (heavy, needs the analysis extra): a kick is closer to 'a kick drum' than to 'a closed hi-hat'."""
from __future__ import annotations

import pytest

from .conftest import noise_hit, tone

pytestmark = pytest.mark.heavy


def test_clap_text_similarity(tmp_path):
    from roccia_music.sounds import ear
    if not ear.available():
        pytest.skip("analysis extra not installed")
    kick = tone(tmp_path / "kick.wav", 50.0, 0.6, decay=0.12)
    hat = noise_hit(tmp_path / "hat.wav", 0.02)
    r = ear.similarity([kick, hat], texts=["a kick drum", "a closed hi-hat"])
    assert r[0]["texts"]["a kick drum"] > r[0]["texts"]["a closed hi-hat"]
    k = ear.kit_coherence({"kick": [kick], "hat": [hat]})
    assert k["n"] == 2 and -1 <= k["mean"] <= 1
