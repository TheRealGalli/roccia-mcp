"""The loudness envelope of a sound file for the page (contract §10.8, GET /api/onda), so the browser does not decode
whole stems just to draw them.

One byte per hop: the RMS of both channels together, in dB, mapped -60 dB (or less) -> 0 and 0 dB -> 255. The file is
read in blocks (never whole), and the answer is cached on disk under cache_dir()/studio-onda/ (or
ROCCIA_STUDIO_CACHE_DIR, for tests) with a key of path + mtime + size + hop."""
from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
import tempfile
import threading
from pathlib import Path

FLOOR_DB = -60.0
BLOCK_HOPS = 1024                     # hops per read block (10 ms hops at 48 kHz: ~1 M samples per channel)
_busy = threading.BoundedSemaphore(2)  # at most two files decoded at once (the page asks for ~20 together)


def cache_dir() -> Path:
    env = os.environ.get("ROCCIA_STUDIO_CACHE_DIR")
    if env:
        p = Path(env).expanduser() / "studio-onda"
    else:
        from ..core.paths import cache_dir as _cd
        p = _cd() / "studio-onda"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _key(path: str, hop_ms: float) -> str:
    st = os.stat(path)
    raw = f"{os.path.abspath(path)}|{st.st_mtime_ns}|{st.st_size}|{hop_ms:g}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def to_bytes(ms, floor_db: float = FLOOR_DB):
    """Mean squares per hop -> uint8 (0 = floor_db or less, 255 = 0 dB)."""
    import numpy as np
    db = 10.0 * np.log10(np.maximum(np.asarray(ms, dtype=np.float64), 1e-20))
    return np.clip(np.round((db - floor_db) / -floor_db * 255.0), 0, 255).astype(np.uint8)


def _mean_squares(x, hop: int):
    """(frames, channels) float -> mean square per hop over every channel (a short last hop is averaged alone)."""
    import numpy as np
    n = x.shape[0]
    full = n // hop
    sq = (x.astype(np.float64) ** 2).mean(axis=1)
    out = sq[:full * hop].reshape(full, hop).mean(axis=1) if full else np.zeros(0)
    if n > full * hop:
        out = np.append(out, sq[full * hop:].mean())
    return out


def compute(path: str, hop_ms: float) -> dict:
    import numpy as np
    try:
        import soundfile as sf
        with sf.SoundFile(path) as f:
            sr, frames = f.samplerate, f.frames
            hop = max(1, int(round(sr * hop_ms / 1000.0)))
            chunks = [_mean_squares(b, hop) for b in f.blocks(blocksize=hop * BLOCK_HOPS, dtype="float32",
                                                             always_2d=True)]
    except Exception:     # a format libsndfile cannot read (m4a ...): decode it the slow way
        from ..core.audio import SR, load
        x = load(path, cache=False).T
        sr, frames = SR, x.shape[0]
        hop = max(1, int(round(sr * hop_ms / 1000.0)))
        chunks = [_mean_squares(x, hop)]
    ms = np.concatenate(chunks) if chunks else np.zeros(0)
    return {"durata_s": round(frames / sr, 4) if sr else 0.0, "sr": int(sr), "hop_s": hop / sr,
            "db": base64.b64encode(to_bytes(ms).tobytes()).decode("ascii")}


def envelope(path: str, hop_ms: float = 10.0) -> dict:
    """{"durata_s", "sr", "hop_s", "db": base64 of uint8}, from the disk cache when the file has not changed."""
    key = _key(path, hop_ms)
    cached = cache_dir() / f"{key}.json"
    try:
        with open(cached, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        pass
    with _busy:
        out = compute(path, hop_ms)
    with contextlib.suppress(OSError):
        fd, tmp = tempfile.mkstemp(prefix=".onda-", suffix=".tmp", dir=str(cached.parent))
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(out, f)
        os.replace(tmp, cached)
    return out
