"""Small score-only oracle for contact times. All indices are zero-based."""
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from roccia_music.core.audio import SR
from roccia_music.studio.av_score import studio_av_score

START, STOP = 6576, 30576  # [137, 637) ms at 48 kHz
FPS = (24, 30, 60)
STEP_HZ = 120
CONTACT = START + 16000  # Shared boundary for all four clocks.
SAMPLES = [edge + d for edge in (START, START + 400, START + 800, START + 1000, CONTACT, STOP)
           for d in (-1, 0, 1)]


def exported_timing():
    def track(name, role, samples, velocity):
        # A sixteenth note at 120 BPM lasts 6000 samples.
        return {"id": name, "role": role, "sound": "probe", "bus": "drums", "choke": False,
                "parts": [{"hits": [[0, n / 6000, velocity] for n in samples]}]}

    score = {"schema": "roccia.arrangement/1", "title": "Contact", "bpm": 120, "bars": 1,
             "end": {"bar": 1, "tail_s": 0}, "sounds": {"probe": {"file": "absent.wav"}},
             "tracks": [track("kickA", "kick", SAMPLES, .8), track("kickB", "kick", [CONTACT], .4),
                        track("snare", "snare", [CONTACT], .6)]}
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        music, visual = root / "music", root / "visual"
        for folder in (music / "arrangements", visual / "assets", visual / "out", visual / "versions"):
            folder.mkdir(parents=True)
        (music / "project.json").write_text("{}")
        (music / "arrangements/v1.json").write_text(json.dumps(score))
        with patch.dict(os.environ, VISIONS_HOME=str(root)):
            result = studio_av_score(str(music), "v1", "visual", action="export",
                                     controls="score", signals=["scorePulse"])
        return json.loads((visual / result["timing"]).read_bytes())


def contacts(hits, start=START, stop=STOP):
    """Use exact written hits. scorePulse is an envelope, not a contact list."""
    rows = []
    for role, events in hits.items():
        for index, (time, _) in enumerate(events):
            sample = round(time * SR)
            if start <= sample < stop:
                r = sample - start
                frames = [r * f // SR for f in FPS]
                # JS Math.round for nonnegative sample offsets. No end clamp.
                nearest = [(r * f + SR // 2) // SR for f in FPS]
                rows.append([role, index, sample, r, r * STEP_HZ // SR, frames, nearest])
    return sorted(rows, key=lambda row: (row[2], row[0], row[1]))


def example():
    data = exported_timing()
    return dict(sr=SR, start=START, stop=STOP, fps=FPS, hits=data["hits"],
                columns=["role", "index", "absolute", "relative", "step120", "frame", "nearest"],
                rows=contacts(data["hits"]))


if __name__ == "__main__":
    # Pipe --timing into an independent reader. The default prints its test oracle.
    data = exported_timing() if "--timing" in sys.argv else example()
    print(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
