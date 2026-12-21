"""Project coordinates and musical evidence without downloading a model in CI."""
import asyncio
import json
from types import SimpleNamespace as NS

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.engine import song_context as sc
from roccia_music.server import build_server


@pytest.fixture
def score(tmp_path):
    (tmp_path/"project.json").write_text("{}")
    path = tmp_path/"arrangements/v1.json"
    path.parent.mkdir()
    wav = tmp_path/"voice.wav"
    t = np.arange(2*24000)/24000
    tone = .15*np.sin(2*np.pi*440*t)*(t >= 1)
    sf.write(wav, np.stack([tone, -tone], axis=1), 24000)
    track = dict(id="lead", bus="voce", stem="voice.wav",
                 parts=[dict(offset_s=1, **{"from": 1.25, "to": 1.75, "length_bars": 1})])
    arr = dict(schema=sc.A.SCHEMA, bpm=120, bars=2, sections={"intro": [0, 1], "verse": [1, 2]},
               tracks=[track, dict(track, id="double", mute=True)], sounds={})
    path.write_text(json.dumps(arr))
    return path


def test_timed_mcp_result(score, monkeypatch):
    class Stub:
        def transcribe(self, audio, **opts):
            assert opts["language"] is None and opts["word_timestamps"]
            assert len(audio) == pytest.approx(32000, abs=5)
            assert np.max(abs(audio[:7900])) < .001 < np.max(abs(audio[8100:15000]))
            a = NS(word=" Città,", start=.5, end=.75, probability=.94)
            b = NS(word=" mia!", start=.8, end=1.1, probability=.84)
            return [NS(words=[a]), NS(words=[b])], NS(language="it", language_probability=.95)

    monkeypatch.setattr(sc, "_model", lambda name: Stub())
    opts = dict(arrangement_path=str(score), find="CITTÀ MIA", bars=[1, 2], word_timestamps=True)
    r = asyncio.run(build_server().call_tool("song_context", opts)).structured_content
    assert r["ok"] and list(r["voices"]) == ["lead"]
    lane = r["voices"]["lead"]
    assert lane["phrases"][0]["words"][0]["probability"] == .94
    hit, = lane["matches"]
    assert (hit["bar"], hit["end_s"], hit["section"], hit["min_probability"]) == (1.25, 3.1, "verse", .84)
    assert r["warnings"] and not r["mix_cues"]


def test_silence_and_section_change(score, monkeypatch):
    monkeypatch.setattr(sc, "_model", lambda *_: pytest.fail("No download for silence"))
    r = sc.song_context(score, bars=[0, 1])
    assert not r["voices"]["lead"]["phrases"]
    mix = score.parent.parent/"renders/v1/mix.wav"
    mix.parent.mkdir(parents=True)
    t = np.arange(32000)/16000
    sf.write(mix, np.r_[.1*np.sin(2*np.pi*100*t), .4*np.sin(2*np.pi*3300*t)], 16000)
    sf.write(score.parent.parent/"voice.wav", np.zeros(48000), 24000)
    import os
    os.utime(mix, (mix.stat().st_mtime+2,)*2)
    a, b = sc.song_context(score)["mix_cues"]
    assert a["section"] == "intro" and b["change_high_pct_points"] > 95 and b["change_db"] > 11
    os.utime(mix, (1, 1))
    assert not sc.song_context(score)["mix_cues"]


def test_repeated_offset_and_cut(score):
    arr = sc.A.load(str(score))
    track = arr["tracks"][0]
    track["parts"] = [{"from": .5, "to": 1.25, "length_bars": .5, "offset_s": 1}]
    x = sc._timeline(arr, track, score.parent.parent, 0, 4)
    assert np.max(abs(x[:16000])) == np.max(abs(x[40000:])) == 0
    assert np.max(abs(x[32500:39000])) > .1


@pytest.mark.parametrize("opts", [dict(model="base.en"), dict(bars=[1, 1]), dict(voice_ids=["double"])])
def test_bad_request(score, opts):
    with pytest.raises(RocciaError):
        sc.song_context(score, **opts)


def test_multilingual_phrase_gaps_and_punctuation():
    words = [dict(text=text, start_s=i, end_s=i+.3, bar=i/2, end_bar=i/2+.15, probability=.8)
             for i, text in [(0, "夜"), (.4, "空。"), (3, " L’été"), (4, " arrive!")]]
    assert sc._matches(words, "夜空")[0]["end_s"] == .7
    assert sc._matches(words, "L'ÉTÉ arrive")[0]["start_s"] == 3
    assert not sc._matches(words, "空 L’été")
    assert not sc._matches(words, "missing")
