"""Process-local cache of track contributions, before sidechain, tape, buses and master.

Preserve each add in its original order, including overlapping notes on the same
track. A single stereo sum per dry track would change floating-point rounding.
Large arrays live in private temporary backing files, never inside projects.
"""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
from collections import OrderedDict
from threading import RLock

import numpy as np

MIB = 1024 * 1024
MAX_TRACK = 192 * MIB


def fingerprint(path, track, sound, events, bar, frames):
    # Include expanded events: a changed .scl can change pitches without changing the JSON.
    # An external impulse response can be a named space or a file. Bypass that track.
    # Installed plugin binaries and state can change independently of the arrangement.
    if any(step.get("effect") == "plugin" for step in track.get("inserts") or []):
        return None
    if any((au.get("reverb") or {}).get("ir") for au in track.get("automation") or []):
        return None
    try:
        params = json.dumps([os.fspath(path), track, sound, events, bar, frames], sort_keys=True, separators=(",", ":"))
    except (TypeError, ValueError):
        return None  # non-JSON parameters supplied by a Python caller
    h = hashlib.sha256(params.encode())
    # Files can be replaced while keeping their timestamps and length.
    with open(path, "rb") as f:
        while chunk := f.read(MIB):
            h.update(chunk)
    return h.digest()


class TrackAudio:
    """The same hit played at the same level and length shares one waveform."""
    def __init__(self):
        self.clips = []
        self._indices = {}
        self.steps = []
        self.size = 0
        self.full = False

    def record_repeat(self, start, token, nbytes):
        """Check the budget before allocating a clip. Record and return a matching repeat."""
        if self.full:
            return None
        i = self._indices.get(token)
        if len(self.steps) >= 16384 or (i is None and self.size + nbytes > MAX_TRACK):
            # A partial contribution would play differently on the next cache hit.
            self.clips.clear()
            self.steps.clear()
            self._indices.clear()
            self.size = 0
            self.full = True
            return None
        if i is not None:
            self.steps.append((start, i))
            return self.clips[i]
        return None

    def append(self, start, samples, token=None):
        if self.record_repeat(start, token, samples.nbytes) is not None or self.full:
            return
        i = len(self.clips)
        self._indices[token] = i
        self.clips.append(samples)
        self.size += samples.nbytes
        self.steps.append((start, i))

    def seal(self, backed):
        self._indices.clear()
        if not backed:
            return
        # The mapping retains the file until this entry is evicted. Write the
        # data before mapping so a full temp drive causes a normal cache miss.
        with tempfile.TemporaryFile() as f:
            for clip in self.clips:
                clip.tofile(f)
            f.flush()
            data = np.memmap(f, mode="r", dtype=np.float64, shape=(self.size // 8,))
            i = 0
            for j, clip in enumerate(self.clips):
                self.clips[j] = data[i:i + clip.size].reshape(clip.shape)
                i += clip.size

    def mix_into(self, bus):
        for start, i in self.steps:
            clip = self.clips[i]
            bus[:, start:start + clip.shape[1]] += clip


class TrackCache:
    """Bounded LRU, reused across versions in the same studio or MCP process."""
    def __init__(self, ram=96 * MIB, backing=768 * MIB):
        self._items = OrderedDict()
        self._budget = (ram, backing)
        self._used = [0, 0]
        self._lock = RLock()

    def get(self, key):
        with self._lock:
            if key in self._items:
                self._items.move_to_end(key)
                return self._items[key][0]
        return None

    def put(self, key, audio):
        tier = int(audio.size > 4 * MIB)
        if not audio.steps or audio.size > self._budget[tier]:
            return
        with self._lock:
            if key in self._items:
                return
            try:
                audio.seal(tier)
            except (OSError, MemoryError, ValueError):
                return  # cache availability must not affect audio delivery
            while self._used[tier] + audio.size > self._budget[tier] or len(self._items) >= 128:
                victim = next(k for k, (_, t) in self._items.items() if t == tier or len(self._items) >= 128)
                old, t = self._items.pop(victim)
                self._used[t] -= old.size
            self._items[key] = (audio, tier)
            self._used[tier] += audio.size


render_cache = TrackCache()
