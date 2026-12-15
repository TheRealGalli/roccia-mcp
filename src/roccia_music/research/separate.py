"""Demucs source separation (always installed with the package). Runs `python -m demucs` as a subprocess inside
lock.heavy_job("demucs"), model htdemucs, segment limited for 8 GB RAM machines; CPU by default. The model (about
0.1 GB) is downloaded by the complete installation (`sounds_install()`), or on first use if that step was skipped."""
from __future__ import annotations

import glob
import importlib.util
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from ..core.errors import NotInstalled, RocciaError
from ..lock import heavy_job

MODEL = "htdemucs"
BROKEN_HINT = "Demucs is part of the package: reinstall it in the server's environment (pip install -e .), then doctor()"


def available() -> bool:
    try:
        import demucs  # noqa: F401
        return True
    except Exception:
        return False


def _hf_repo(model: str) -> str:
    """Demucs >= 4.1 keeps each model in its own Hugging Face repository (same naming rule as demucs.hf)."""
    if model == "htdemucs":
        return "HTDemucs"
    return "HTDemucs-" + model[len("htdemucs_"):] if model.startswith("htdemucs_") else "Demucs-" + model


def model_ready(model: str = MODEL) -> bool:
    """True if the model files are already on this computer (file check only: no network, no torch import).
    Demucs >= 4.1 stores them in the Hugging Face cache, Demucs 4.0 in the torch hub cache."""
    try:
        from huggingface_hub.constants import HF_HUB_CACHE
        snaps = Path(HF_HUB_CACHE) / f"models--adefossez--{_hf_repo(model)}" / "snapshots"
        if any(snaps.glob("*/*.safetensors")):
            return True
    except Exception:
        pass
    try:                                                         # Demucs 4.0: <torch hub>/checkpoints/<signature>-<hash>.th
        spec = importlib.util.find_spec("demucs")
        bag = Path(list(spec.submodule_search_locations)[0]) / "remote" / f"{model}.yaml"
        sigs = re.findall(r"[0-9a-f]{8}", bag.read_text().split("models:")[1].split("]")[0])
        hub = Path(os.environ.get("TORCH_HOME") or Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "torch")
        ck = hub / "hub" / "checkpoints"
        return bool(sigs) and all(any(ck.glob(f"{sig}-*.th")) for sig in sigs)
    except Exception:
        return False


def download_model(model: str = MODEL) -> dict:
    """Make sure the Demucs model is on this computer (about 0.1 GB the first time; then it works offline)."""
    if not available():
        raise NotInstalled("Demucs did not import", hint=BROKEN_HINT)
    had = model_ready(model)
    if not had:
        with heavy_job("demucs"):
            r = subprocess.run([sys.executable, "-c", "import sys; from demucs.pretrained import get_model; "
                                "get_model(sys.argv[1])", model], capture_output=True, text=True)
        if r.returncode != 0:
            raise RocciaError(f"could not download the Demucs model: {(r.stderr or r.stdout)[-600:]}",
                              hint="check the internet connection and call sounds_install() again")
    return {"model": model, "ready": model_ready(model), "downloaded": not had}


def separate(path: str, out_dir: str, model: str = MODEL, two_stems: str | None = None,
             device: str = "cpu", segment: int = 7, jobs: int = 0) -> dict:
    """{"stems": {"drums": path, "bass": path, "other": path, "vocals": path}, "seconds"}"""
    if not available():
        raise NotInstalled("Demucs did not import", hint=BROKEN_HINT)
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
