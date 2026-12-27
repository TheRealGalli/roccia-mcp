"""The local speech model that writes down the words of a voice idea (faster-whisper, multilingual)."""
from __future__ import annotations

import os

MODEL = "small"
FILES = ("model.bin", "tokenizer.json", "config.json")


def model_path(name: str = MODEL) -> str | None:
    """Folder of the model when every file is on this computer. Never a download, no model is loaded."""
    try:
        from faster_whisper.utils import download_model as find
        path = name if os.path.isdir(name) else find(name, local_files_only=True)
        return path if all(os.path.isfile(os.path.join(path, f)) for f in FILES) else None
    except Exception:
        return None


def model_ready() -> bool:
    return model_path() is not None


def download_model() -> dict:
    """Make sure the speech model is on this computer (about 0.5 GB the first time; then it works offline)."""
    had = model_ready()
    if not had:
        from faster_whisper.utils import download_model as fetch
        fetch(MODEL)
    return {"model": f"faster-whisper-{MODEL}", "ready": model_ready(), "downloaded": not had}
