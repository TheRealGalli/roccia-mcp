"""Note names, MIDI numbers, frequencies, keys. Convention: C4 = 60 = middle C, A4 = 440 Hz."""
from __future__ import annotations

import math
import re

_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
_MODES = {"major": 0, "maj": 0, "ionian": 0, "minor": 9, "min": 9, "aeolian": 9, "m": 9,
          "dorian": 2, "phrygian": 4, "lydian": 5, "mixolydian": 7, "locrian": 11}


def note_to_midi(name: str | int | float) -> float:
    """'G1' -> 31, 'Eb4' -> 63, 'F#2' -> 42, 'Bb-1' -> 10; numbers pass through. Accepts 's' for sharp ('Fs2')."""
    if isinstance(name, (int, float)):
        return name
    s = name.strip()
    if re.fullmatch(r"-?\d+(\.\d+)?", s):
        return float(s) if "." in s else int(s)
    m = re.fullmatch(r"([A-Ga-g])([#sb]?)(-?\d+)", s)
    if not m:
        raise ValueError(f"not a note name: {name!r}")
    pc = _PC[m.group(1).upper()] + {"#": 1, "s": 1, "b": -1, "": 0}[m.group(2)]
    return 12 * (int(m.group(3)) + 1) + pc


def midi_to_note(midi: float) -> str:
    """31 -> 'G1'; non-integer values are rounded to the nearest note."""
    n = int(round(midi))
    return f"{_NAMES[n % 12]}{n // 12 - 1}"


def midi_to_hz(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def hz_to_midi(hz: float) -> float:
    return 69 + 12 * math.log2(hz / 440.0)


def parse_key(key: str) -> tuple[int, str, list[int]]:
    """'G minor' / 'Gm' / 'F# dorian' -> (tonic pitch class, mode, scale pitch classes)."""
    s = key.strip().replace("♯", "#").replace("♭", "b")
    m = re.fullmatch(r"([A-Ga-g])([#b]?)\s*(\w*)", s)
    if not m:
        raise ValueError(f"not a key: {key!r}")
    tonic = (_PC[m.group(1).upper()] + {"#": 1, "b": -1, "": 0}[m.group(2)]) % 12
    mode = (m.group(3) or "major").lower()
    if mode not in _MODES:
        raise ValueError(f"unknown mode {mode!r}")
    major = [0, 2, 4, 5, 7, 9, 11]
    rot = _MODES[mode]
    i = major.index(rot)
    steps = [(major[(i + k) % 7] - rot) % 12 for k in range(7)]
    return tonic, {"maj": "major", "min": "minor", "m": "minor", "ionian": "major", "aeolian": "minor"}.get(mode, mode), \
        [(tonic + x) % 12 for x in steps]
