"""Synthetic 137 ms cut. Both the score and floating-point WAV are temporary."""
import hashlib
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.lock import heavy_job
from roccia_music.studio.av_score import studio_av_score
from roccia_music.studio.multiverse import _hash

START, STOP = 6576, 30576  # [137, 637) ms at 48 kHz
ATTACKS = [7200, 12000, 16800, 21600, 26400]


def fixture(root):
    music, visual = root / "music", root / "visual"
    saved, mix = music / "arrangements/v1.json", music / "renders/v1/mix.wav"
    for folder in (saved.parent, mix.parent, visual / "assets", visual / "out", visual / "versions"):
        folder.mkdir(parents=True)
    (music / "project.json").write_text("{}")
    score = {"schema": "roccia.arrangement/1", "title": "Clock", "bpm": 120, "bars": 1,
             "end": {"bar": 1, "tail_s": 0}, "sounds": {"test": {"file": "absent.wav"}},
             "tracks": [{"id": "kick", "role": "kick", "sound": "test", "bus": "drums",
                         "parts": [{"hits": [[0, n / 6000, 1] for n in ATTACKS]}]}]}
    saved.write_text(json.dumps(score))
    x = np.zeros(2 * SR)
    x[ATTACKS] = .8
    sf.write(mix, x, SR, subtype="FLOAT")
    mix.with_name("report.json").write_text(json.dumps({
        "schema": "roccia.render/1", "variant": "normal", "factor": 1,
        "arrangement_fingerprint": _hash(score), "mix_sha256": hashlib.sha256(mix.read_bytes()).hexdigest()}))
    return music, visual


def frame_indices(samples, fps):
    return [(n - START) * fps // SR for n in samples if START <= n < STOP]


def peak_at(values, frame, fps):
    """Random access. Count each 60 Hz tick once on the absolute timeline."""
    def bound(i):
        numerator = min(START * fps + i * SR, STOP * fps) * 60
        return -(-numerator // (SR * fps))
    return max(values[bound(frame):bound(frame + 1)], default=0.)


def example():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        music, visual = fixture(root)
        with patch.dict(os.environ, VISIONS_HOME=str(root), ROCCIA_MUSIC_LOCK=str(root / "test.lock")):
            result = studio_av_score(str(music), "v1", "visual", action="export",
                                     controls="mix", signals=["attackFlux"])
        data = json.loads((visual / result["timing"]).read_bytes())
        samples = [round(t * SR) for t, _ in data["hits"]["kick"]]
        values = data["signals"]["attackFlux"]["values"]
        ticks = [i for i, v in enumerate(values) if v > 0]
        frames = {}
        for fps in (24, 30):
            # Probe in reverse order to rule out reliance on playback state.
            order = reversed(range((STOP - START) * fps // SR))
            frames[fps] = dict(hits=frame_indices(samples, fps),
                               timeline=frame_indices([i * SR // 60 for i in ticks], fps),
                               realtime=sorted(i for i in order if peak_at(values, i, fps)))
        return dict(samples=samples, ticks=ticks, frames=frames)


if __name__ == "__main__":
    with heavy_job("music/synthetic-clock", timeout_s=240):
        print(json.dumps(example()))
