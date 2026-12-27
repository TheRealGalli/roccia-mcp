"""One recording, everything that was meant. Synthetic takes, whisper faked: no model, no download, no microphone."""
from __future__ import annotations

import json
import sys
from types import ModuleType, SimpleNamespace

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.research import voice_idea
from roccia_music.research.voice_idea import listen

SR = 22050
TUNE = [(0, 1, 69), (1, .5, 72), (1.5, .5, 71), (2, 2, 69), (4, 1, 64), (5, .5, 67), (5.5, .5, 69), (6, 2, 64)]


def _hum(notes, bpm, shift=0.):
    """A closed-mouth line: [(beat, beats, midi)], a short breath after every note."""
    beat = 60 / bpm
    out = np.zeros(round((max(b + n for b, n, _ in notes) * beat + .1) * SR))
    for b, n, midi in notes:
        t = np.arange(round((n * beat - .05) * SR)) / SR
        phase = 2 * np.pi * np.cumsum(440 * 2 ** ((midi + shift + .15 * np.sin(2 * np.pi * 5 * t) - 69) / 12)) / SR
        tone = sum(np.sin(phase * h) / h ** 1.5 for h in range(1, 7))
        at = round(b * beat * SR)
        out[at:at + len(t)] += .2 * tone * np.minimum(1, np.minimum(t / .02, (t[-1] - t) / .03))
    return out


def _mouth(pattern, bpm, bars=2, swing=0.):
    """Mouth drums from 16-character rows."""
    rng = np.random.default_rng(7)
    t = np.arange(round(.16 * SR)) / SR
    noise = rng.normal(0, 1, (3, len(t)))
    bright = np.diff(noise[1], prepend=0)
    sounds = {
        "kick": .8 * np.sin(2 * np.pi * np.cumsum(70 + 130 * np.exp(-t / .02)) / SR) * np.exp(-t / .05),
        "snare": .22 * noise[0] * np.exp(-t / .045) + .15 * np.sin(2 * np.pi * 240 * t) * np.exp(-t / .03),
        "hat": .11 * np.diff(bright, prepend=0) * np.exp(-t / .018),
    }
    step = 15 / bpm
    out = np.zeros(round((bars * 16 * step + .3) * SR))
    for name, row in pattern.items():
        for k in range(16 * bars):
            if row[k % 16] == "x":
                at = round((k + (swing if k % 2 else 0)) * step * SR)
                out[at:at + len(t)] += sounds[name]
    return out


def _talk(seconds, seed=3):
    """Not words, but what tells talk from the rest: uneven syllables, sliding pitch, hisses between the vowels."""
    rng = np.random.default_rng(seed)
    out = np.zeros(round(seconds * SR))
    at = 0.
    while at < seconds - .35:
        size = rng.uniform(.07, .24)
        t = np.arange(round(size * SR)) / SR
        f0 = rng.uniform(105, 165) * 2 ** (rng.uniform(-4, 3) * t / size / 12)
        phase = 2 * np.pi * np.cumsum(f0) / SR
        tops = rng.uniform((300, 900), (800, 2300))
        vowel = sum(np.sin(phase * h) * sum(np.exp(-((130 * h - f) / 170) ** 2) for f in tops) for h in range(1, 24))
        i = round(at * SR)
        out[i:i + len(t)] += .16 * vowel * np.hanning(len(t)) ** .5
        if rng.random() < .6:
            hiss = rng.normal(0, rng.uniform(.01, .05), round(rng.uniform(.03, .09) * SR))
            j = i + len(t)
            out[j:j + len(hiss)] += (hiss * np.hanning(len(hiss)))[:len(out[j:j + len(hiss)])]
            at += len(hiss) / SR
        at += size + (rng.uniform(.12, .3) if rng.random() < .2 else rng.uniform(0, .05))
    return out


def _save(tmp_path, *parts, sr=SR, name="take.wav"):
    signal = np.concatenate(parts)
    signal = signal + np.random.default_rng(0).normal(0, .0008, len(signal))
    path = tmp_path / name
    sf.write(path, signal, sr, subtype="FLOAT")
    return str(path)


def _rest(seconds):
    return np.zeros(round(seconds * SR))


def _whisper(monkeypatch, text, probability=.95, spread=3., language="it", **about):
    """Replace the loader. Every call returns `text`, its words spread over the first seconds of what it was given."""
    calls = []

    class Fake:
        def transcribe(self, audio, **options):
            calls.append(options)
            parts = text.split()
            each = min(spread, len(audio) / voice_idea.FPS_SR - .4) / max(1, len(parts))
            words = [SimpleNamespace(start=.1 + i * each, end=.1 + (i + 1) * each, word=" " + w, probability=probability)
                     for i, w in enumerate(parts)]
            row = {"text": text, "compression_ratio": 1.2, "no_speech_prob": .1, "avg_logprob": -.2, "words": words} | about
            return iter([SimpleNamespace(**row)] if parts else []), SimpleNamespace(language=language)

    monkeypatch.setattr(voice_idea, "_model_path", lambda name: name)
    monkeypatch.setattr(voice_idea, "_model", lambda name: Fake())
    return calls


def _no_whisper(monkeypatch):
    def loader(name):
        raise AssertionError("whisper must not be loaded")
    monkeypatch.setattr(voice_idea, "_model", loader)


def test_hummed_line(tmp_path, monkeypatch):
    monkeypatch.setattr(voice_idea, "_transcribe", lambda *a: pytest.fail("nothing here may be talk"))
    # Every note 30 cents flat, as people without a reference do.
    report = listen(_save(tmp_path, _rest(.6), _hum(TUNE, 100, shift=-.3), _rest(.5)), bpm=100)
    json.dumps(report, allow_nan=False)
    assert report["schema"] == "roccia.voice-idea/1"
    assert [s["kind"] for s in report["segments"]] == ["melody"]
    line = report["melodies"][0]
    assert [(n[0], n[1]) for n in line["notes"]] == [(b, m) for b, _, m in TUNE]
    assert (line["low"], line["high"], line["transposed_octaves"]) == (64, 72, 0)
    assert report["tempo"]["beat1_s"] == pytest.approx(.6, abs=.05)
    assert (report["tempo"]["bpm"], report["tempo"]["source"], report["tempo"]["confidence"]) == (100, "provided", 1)
    assert report["key"]["key"] == "A minor" and report["key"]["source"] == "melody"


BEAT = {"kick": "x.....x.x.......", "snare": "....x.......x...", "hat": "..x.......x...x."}


@pytest.mark.parametrize("bpm", (88, 124))
def test_mouth_drums(tmp_path, monkeypatch, bpm):
    _no_whisper(monkeypatch)
    report = listen(_save(tmp_path, _rest(.5), _mouth(BEAT, bpm), _rest(.4)))
    segment, = report["segments"]
    assert (segment["kind"], segment["role"], segment["role_from"]) == ("beatbox", "drums", "sound")
    assert report["tempo"]["bpm"] == pytest.approx(bpm, rel=.02) and report["tempo"]["source"] == "beatbox"
    part = report["drums"][0]
    played = {n: [r.replace("o", "x").replace("g", "x") for r in rows] for n, rows in part["pattern16"].items()}
    assert played == {n: [r] * 2 for n, r in BEAT.items()}
    assert part["swing"] == 0
    # The tempo and the positions tell the same story: read back in seconds they give the performance.
    times = [report["tempo"]["beat1_s"] + h[0] * 60 / report["tempo"]["bpm"] for h in part["hits"]]
    truth = sorted(.5 + k * 15 / bpm for r in BEAT.values() for k in range(32) if r[k % 16] == "x")
    np.testing.assert_allclose(times, truth, atol=.045)


def test_swing_is_measured_not_flattened(tmp_path):
    beat = {"kick": "x......xx.......", "snare": "....x.......x...", "hat": "xxxxxxxxxxxxxxxx"}
    beat["hat"] = "".join("." if "x" in (beat["kick"][i], beat["snare"][i]) else "x" for i in range(16))
    report = listen(_save(tmp_path, _rest(.4), _mouth(beat, 90, swing=.33), _rest(.4)), words=False)
    # Not 135 with triplets.
    assert report["tempo"]["bpm"] == pytest.approx(90, rel=.02)
    assert report["drums"][0]["swing"] == pytest.approx(.33, abs=.08)
    assert report["drums"][0]["pattern16"]["kick"] == [beat["kick"]] * 2


def test_words_give_tempo_key_and_role(tmp_path, monkeypatch):
    low = [(b, n, m - 24) for b, n, m in TUNE]
    path = _save(tmp_path, _rest(.3), _talk(3.6), _rest(.7), _hum(low, 140), _rest(.4))
    calls = _whisper(monkeypatch, "Una base trap scura a 140 bpm in la minore, il basso fa così")
    report = listen(path, language="it")
    assert [s["kind"] for s in report["segments"]] == ["speech", "melody"]
    talk, line = report["segments"]
    assert talk["text"].startswith("Una base trap") and line["cue"].endswith("il basso fa così")
    assert (line["role"], line["role_from"]) == ("bass", "words")
    assert (report["tempo"]["bpm"], report["tempo"]["source"]) == (140, "spoken")
    assert (report["key"]["key"], report["key"]["source"]) == ("A minor", "spoken")
    assert report["words"]["available"] and report["words"]["language"] == "it"
    assert [(n[0], n[1]) for n in report["melodies"][0]["notes"]] == [(b, m) for b, _, m in low]
    assert len(calls) == 1 and calls[0]["language"] == "it"


def test_correction_keeps_the_words(tmp_path, monkeypatch):
    path = _save(tmp_path, _rest(.3), _talk(3.6), _rest(.7), _hum(TUNE, 100), _rest(.4))
    _whisper(monkeypatch, "la melodia è questa, in la minore", language="it")
    first = listen(path)
    _no_whisper(monkeypatch)
    second = listen(path, bpm=200, key="C major", reuse=json.loads(json.dumps(first)))
    assert second["words"] == first["words"]
    keep = ("id", "kind", "start_s", "end_s", "text", "cue", "role", "role_from")
    assert [[s[k] for k in keep] for s in second["segments"]] == [[s[k] for k in keep] for s in first["segments"]]
    assert (second["tempo"]["bpm"], second["key"]["key"], second["key"]["source"]) == (200, "C major", "provided")
    assert [n[0] for n in second["melodies"][0]["notes"]] == [2 * b for b, _, _ in TUNE]
    # Another recording, or a report made without the model: the words must be heard again.
    calls = _whisper(monkeypatch, "la melodia è questa")
    listen(path, reuse=first | {"source": {"duration_s": 99, "sample_rate": SR}})
    listen(path, reuse=first | {"words": first["words"] | {"available": False}})
    assert len(calls) == 2


def test_missing_model_is_said_and_never_downloaded(tmp_path, monkeypatch):
    asked = []
    package, utils = ModuleType("faster_whisper"), ModuleType("faster_whisper.utils")
    package.WhisperModel = lambda *a, **k: pytest.fail("an incomplete model must not be opened: the library would download")
    (tmp_path / "model").mkdir()
    (tmp_path / "model" / "model.bin").write_bytes(b"x")    # no tokenizer.json

    def download_model(name, **options):
        asked.append(options)
        return str(tmp_path / "model")
    utils.download_model = download_model
    monkeypatch.setitem(sys.modules, "faster_whisper", package)
    monkeypatch.setitem(sys.modules, "faster_whisper.utils", utils)
    report = listen(_save(tmp_path, _rest(.3), _talk(3.), _rest(.7), _hum(TUNE, 100), _rest(.4)))
    assert asked and all(options == {"local_files_only": True} for options in asked)
    assert report["words"]["available"] is False
    assert "'small' is not on this computer. sounds_install() downloads it" in report["words"]["warning"]
    assert len(report["melodies"][0]["notes"]) == len(TUNE)


def test_what_whisper_makes_up_is_not_a_request(tmp_path, monkeypatch):
    path = _save(tmp_path, _rest(.3), _talk(3.), _rest(.5))
    for ghost in ("Sottotitoli creati dalla comunità Amara.org", "A beat in D minor with kick, snare, hi-hats"):
        _whisper(monkeypatch, ghost)
        report = listen(path)
        assert report["words"]["text"] == "" and report["key"]["key"] is None


@pytest.mark.parametrize("text, bpm", [
    ("a 140 bpm", 140), ("centoquaranta bpm", 140), ("a novanta", 90), ("around eighty five bpm", 85), ("at one forty", 140),
    ("con un 808 pesante", None), ("quattro battute", None), ("come negli anni 90", None), ("dura 30 secondi", None), ("", None)])
def test_spoken_tempo(text, bpm):
    said = voice_idea._spoken_tempo(text)
    assert (said and said[0]) == bpm


@pytest.mark.parametrize("text, tonic, mode", [
    ("in la minore", "A", "minor"), ("in D minor", "D", "minor"), ("fa diesis minore", "F#", "minor"), ("in do maggiore", "C", "major"),
    ("la melodia fa così", None, None), ("il re della trap", None, None), ("a dark beat", None, None), ("mi piace così", None, None)])
def test_spoken_key(text, tonic, mode):
    said = voice_idea._spoken_key(text)
    assert (said[:2] if said else (None, None)) == (tonic, mode)


@pytest.mark.parametrize("cue, role", [
    ("il basso fa così", "bass"), ("la cassa è questa", "kick"), ("the drums go like this", "drums"), ("la melodia del ritornello", "lead"),
    ("senza basso, la melodia fa", "lead"), ("no hi hats, the melody goes", "lead"), ("una cosa triste", None)])
def test_role_from_the_cue(cue, role):
    assert voice_idea._role_said(cue) == role


def test_click_places_the_beats(tmp_path):
    path = _save(tmp_path, _rest(2.42), _hum([(b + 1, n, m) for b, n, m in TUNE], 100), _rest(.4))
    report = listen(path, words=False, click={"click_bpm": 100, "count_in_beats": 4, "first_beat_s": 2.4})
    assert (report["tempo"]["bpm"], report["tempo"]["source"], report["tempo"]["beat1_s"]) == (100, "click", 2.4)
    line = report["melodies"][0]
    assert line["start_beat"] + line["notes"][0][0] == 1
    with pytest.raises(RocciaError, match="click"):
        listen(path, words=False, click={"click_bpm": "fast"})


def test_a_line_in_the_wrong_octave_or_key_is_only_a_suggestion(tmp_path):
    path = _save(tmp_path, _rest(.4), _hum(TUNE, 100), _rest(.4))
    report = listen(path, words=False, bpm=100, key="Bb minor")
    assert [n[1] for n in report["melodies"][0]["notes"]] == [m for _, _, m in TUNE]
    assert any("+1 semitones" in row for row in report["uncertain"])
    line = [[0, 69, 1, 1], [1, 72, 1, 1], [2, 64, 1, 1]]
    assert voice_idea._octaves(line, "bass") < 0 and voice_idea._octaves(line, "lead") == 0


def test_poor_recordings(tmp_path):
    silent = listen(_write(tmp_path, np.zeros(2 * SR)))
    assert silent["segments"] == [] and silent["quality"]["warnings"] and silent["uncertain"]
    listen(_write(tmp_path, np.random.default_rng(1).normal(0, .1, SR // 5)))
    beat = np.concatenate([_rest(.4), _mouth(BEAT, 100), _rest(.3)])
    clean = listen(_write(tmp_path, beat), words=False)["drums"][0]["pattern16"]
    loud = listen(_write(tmp_path, np.clip(beat * 5, -1, 1)), words=False)
    assert loud["quality"]["clipped"] and loud["drums"][0]["pattern16"]["kick"] == clean["kick"]
    # Some laptops send the same voice upside down on the second channel.
    assert listen(_write(tmp_path, np.stack([beat, -beat], 1)), words=False)["drums"][0]["pattern16"]["kick"] == clean["kick"]


def _write(tmp_path, signal, sr=SR):
    path = tmp_path / "raw.wav"
    sf.write(path, signal, sr, subtype="FLOAT")
    return str(path)


def test_clear_errors(tmp_path):
    with pytest.raises(RocciaError, match="5 minutes"):
        listen(_write(tmp_path, np.zeros(8000 * 330), 8000))
    with pytest.raises(RocciaError, match="non-finite"):
        listen(_write(tmp_path, np.full(SR, np.nan)))
    with pytest.raises(RocciaError, match="empty"):
        listen(_write(tmp_path, np.zeros(0)))
    with pytest.raises(RocciaError, match="not found"):
        listen(str(tmp_path / "nothing.wav"))
    path = _write(tmp_path, np.zeros(SR))
    with pytest.raises(RocciaError, match="bpm"):
        listen(path, bpm=5)
    with pytest.raises(RocciaError, match="key"):
        listen(path, key="H dur")
