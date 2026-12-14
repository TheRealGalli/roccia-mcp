"""Shared primitives used by every package. FROZEN after the skeleton: builders import, never edit.

Conventions used everywhere in Roccia Music:
  * audio arrays are float64 numpy arrays shaped (2, n) (stereo, channel-first) at SR = 48000 Hz;
  * notes are tuples (t_s, midi, dur_s, vel) with vel in 0..1 (MIDI velocity = round(vel * 127));
  * bars are counted from 0; a bar is 16 steps (sixteenth notes) in 4/4;
  * every function that writes a file returns the absolute path it wrote;
  * every tool returns a JSON-serialisable dict.
"""
from .audio import SR, db, load, peak_db, resample, rms_db, save, silence, to_stereo, undb
from .errors import LicenceError, MissingSound, NotImplementedYet, NotInstalled, RocciaError
from .notes import hz_to_midi, midi_to_hz, midi_to_note, note_to_midi, parse_key

__all__ = [
    "SR", "load", "save", "to_stereo", "resample", "db", "undb", "rms_db", "peak_db", "silence",
    "note_to_midi", "midi_to_note", "midi_to_hz", "hz_to_midi", "parse_key",
    "RocciaError", "NotInstalled", "MissingSound", "LicenceError", "NotImplementedYet",
]
