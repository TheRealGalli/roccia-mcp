"""Demucs source separation (optional extra `separation`). Runs `python -m demucs` as a subprocess inside
lock.heavy_job("demucs"), model htdemucs, segment limited for 8 GB RAM machines; CPU by default."""
from __future__ import annotations

import glob
import os
import subprocess
import sys
import time

from ..core.errors import NotInstalled, RocciaError
from ..lock import heavy_job


def available() -> bool:
    try:
        import demucs  # noqa: F401
        return True
    except Exception:
        return False


def separate(path: str, out_dir: str, model: str = "htdemucs", two_stems: str | None = None,
             device: str = "cpu", segment: int = 7, jobs: int = 0) -> dict:
    """{"stems": {"drums": path, "bass": path, "other": path, "vocals": path}, "seconds"}"""
    if not available():
        raise NotInstalled("Demucs is not installed", hint="pip install 'roccia-music-mcp[separation]' (large: torch + model "
                                                         "download ~80 MB on first use; ask the user first)")
    src = os.path.abspath(os.path.expanduser(path))
    if not os.path.exists(src):
        raise RocciaError(f"file not found: {path}", hint="pass a local audio file")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    cmd = [sys.executable, "-m", "demucs", "-n", model, "-d", device, "--segment", str(segment), "-j", str(jobs),
           "-o", out_dir]
    if two_stems:
        cmd += ["--two-stems", two_stems]
    cmd.append(src)
    t0 = time.time()
    with heavy_job("demucs"):
        r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RocciaError(f"demucs failed: {(r.stderr or r.stdout)[-800:]}", hint="check the file and free RAM; try two_stems='drums'")
    base = os.path.splitext(os.path.basename(src))[0]
    folder = os.path.join(out_dir, model, base)
    stems = {os.path.splitext(os.path.basename(p))[0]: p for p in sorted(glob.glob(os.path.join(folder, "*.*")))}
    if not stems:
        raise RocciaError("demucs produced no stems", hint=f"look in {out_dir}")
    return {"stems": stems, "seconds": round(time.time() - t0, 1), "model": model, "dir": folder}
