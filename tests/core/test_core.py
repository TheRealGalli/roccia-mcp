import os

import numpy as np

from roccia_music.core import SR, load, midi_to_note, note_to_midi, parse_key, save
from roccia_music.core.manifest import read_manifest, write_manifest
from roccia_music.lock import heavy_job


def test_notes():
    assert note_to_midi("G1") == 31 and note_to_midi("Eb4") == 63 and note_to_midi("Fs2") == 42
    assert midi_to_note(60) == "C4"
    assert parse_key("G minor")[2] == [7, 9, 10, 0, 2, 3, 5]


def test_audio_roundtrip(tmp_path):
    x = np.stack([np.sin(np.arange(SR) * 2 * np.pi * 440 / SR)] * 2) * 0.5
    p = save(x, str(tmp_path / "a.wav"))
    y = load(p, cache=False)
    assert y.shape == x.shape and np.max(np.abs(x - y)) < 1e-4
    write_manifest(p, "test", params={"a": 1}, notes=[(0, 60, 1, 0.8)])
    assert read_manifest(p)["notes"] == [[0, 60, 1, 0.8]]


def test_decoded_audio_stays_within_its_limit(tmp_path, monkeypatch):
    from roccia_music.core import audio
    second = 48000 * 2 * 8
    monkeypatch.setattr(audio, "CACHE_BYTES", 3 * second)
    monkeypatch.setattr(audio, "_cache", type(audio._cache)())
    files = [save(np.full((2, 48000), n / 10), str(tmp_path / f"{n}.wav")) for n in range(5)]
    first = [load(f) for f in files[:3]]
    assert load(files[0]) is first[0]                      # used again: the next eviction takes another file
    load(files[3])
    assert [k[0] for k in audio._cache] == [files[2], files[0], files[3]]
    load(save(np.zeros((2, 48000 * 4)), str(tmp_path / "long.wav")))
    assert len(audio._cache) == 3                          # too big to keep, and it does not push the others out
    os.utime(files[0], (1, 1))
    load(files[0])
    assert sum(k[0] == files[0] for k in audio._cache) == 1 and sum(a.nbytes for a in audio._cache.values()) <= 3 * second


def test_lock(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_MUSIC_LOCK", str(tmp_path / "l.lock"))
    with heavy_job("t"):
        pass
