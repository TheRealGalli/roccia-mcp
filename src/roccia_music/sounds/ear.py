"""CLAP "artificial ear" (always installed with the package: torch + transformers, model laion/clap-htsat-unfused).
The model itself (about 0.6 GB) is downloaded by the complete installation (`sounds_install()` /
`python -m roccia_music install --apply`) into the Hugging Face cache, or on first use if that step was skipped.
Every call runs inside lock.heavy_job("clap"). Embeddings cached in core.paths.cache_dir()/clap/ keyed by
(path, mtime, seconds).

What it is good at (measured on our kits: 78 % of roles recognised vs 12 % by chance): "does this sound belong to the
family of X", "which of these candidates is closest to the reference/description", "is this kit coherent".
It does NOT judge the quality of a mix: use the measurements for that, and the user's ears for the final word."""
from __future__ import annotations

import hashlib
import math
import os

import numpy as np

from ..core import paths
from ..core.errors import RocciaError
from ..lock import heavy_job

MODEL = "laion/clap-htsat-unfused"
SR = 48000
_model = None
_proc = None


def available() -> bool:
    """True if torch + transformers import (they are part of the package; False means a broken installation)."""
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
        return True
    except Exception:
        return False


BROKEN_HINT = "the ear is part of the package: reinstall it in the server's environment (pip install -e .), then doctor()"


def model_ready() -> bool:
    """True if the CLAP model files are already on this computer (file check only: no network, no torch import)."""
    try:
        from huggingface_hub import try_to_load_from_cache
    except Exception:
        return False

    def has(name: str) -> bool:
        try:
            p = try_to_load_from_cache(MODEL, name)
        except Exception:
            return False
        return isinstance(p, str) and os.path.exists(p)

    return has("config.json") and (has("model.safetensors") or has("pytorch_model.bin"))


def download_model() -> dict:
    """Make sure the CLAP model is on this computer (about 0.6 GB the first time; then it works offline)."""
    had = model_ready()
    with heavy_job("clap"):
        _load_model()
    return {"model": MODEL, "ready": model_ready(), "downloaded": not had}


def _load_model():
    global _model, _proc
    if _model is None:
        import torch
        from transformers import ClapModel, ClapProcessor
        torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
        _model = ClapModel.from_pretrained(MODEL).eval()
        _proc = ClapProcessor.from_pretrained(MODEL)
    return _model, _proc


def _cache_file(path: str, seconds: float) -> str:
    st = os.stat(path)
    k = hashlib.sha1(f"fold2|{os.path.abspath(path)}|{st.st_mtime_ns}|{st.st_size}|{seconds}|{MODEL}".encode()).hexdigest()
    d = paths.cache_dir() / "clap"
    d.mkdir(parents=True, exist_ok=True)
    return str(d / f"{k}.npy")


def _audio(path: str, seconds: float) -> np.ndarray:
    from ..core.audio import load_prefix
    if not math.isfinite(seconds) or seconds < 1 / SR:
        raise RocciaError("Choose a positive listening duration")
    stereo = load_prefix(path, int(seconds * SR), SR)
    if not stereo.size:
        raise RocciaError("No audio to compare")
    mono = stereo.mean(axis=0)
    power = np.mean(stereo**2, axis=1)
    # Near-opposite channels can erase the sound in a mono embedding.
    # Select a real channel only for severe cancellation (>18 dB loss).
    if np.mean(mono**2) < power.mean() * 10**(-18/10):
        mono = stereo[int(np.argmax(power))]
    return mono.astype(np.float32)


def _features(out) -> np.ndarray:
    """transformers >= 5 may return a model output object instead of a tensor."""
    t = getattr(out, "pooler_output", None)
    t = out if t is None else t
    return t.detach().cpu().numpy() if hasattr(t, "detach") else np.asarray(t)


def _embed_audio_unlocked(path: str, seconds: float) -> np.ndarray:
    cf = _cache_file(path, seconds)
    if os.path.exists(cf):
        return np.load(cf)
    import torch
    m, p = _load_model()
    x = _audio(path, seconds)
    import inspect
    kw = "audios" if "audios" in inspect.signature(p.__call__).parameters else "audio"   # renamed in transformers 5
    inp = p(**{kw: [x]}, sampling_rate=SR, return_tensors="pt")
    with torch.no_grad():
        e = _features(m.get_audio_features(**inp))[0]
    e = (e / (np.linalg.norm(e) + 1e-12)).astype(np.float32)
    np.save(cf, e)
    return e


def embed_audio(path: str, seconds: float = 4.0) -> np.ndarray:
    """Unit-norm 512-d CLAP embedding of the first `seconds` of a file (cached)."""
    from .index import resolve
    path = resolve(path)
    cf = _cache_file(path, seconds)
    if os.path.exists(cf):
        return np.load(cf)
    with heavy_job("clap"):
        return _embed_audio_unlocked(path, seconds)


def embed_text(texts: list[str]) -> np.ndarray:
    import torch
    with heavy_job("clap"):
        m, p = _load_model()
        with torch.no_grad():
            t = _features(m.get_text_features(**p(text=list(texts), return_tensors="pt", padding=True)))
    return (t / (np.linalg.norm(t, axis=1, keepdims=True) + 1e-12)).astype(np.float32)


def similarity(files: list[str], texts: list[str] | None = None, references: list[str] | None = None, seconds: float = 4.0) -> list[dict]:
    """Per file: cosine to each text and mean/max cosine to the reference files (port of clap_testo/clap_rif)."""
    from .index import resolve
    files_abs = [resolve(f) for f in files]
    refs_abs = [resolve(r) for r in references or []]
    with heavy_job("clap"):
        E = [_embed_audio_unlocked(f, seconds) for f in files_abs]
        R = np.stack([_embed_audio_unlocked(r, seconds) for r in refs_abs]) if refs_abs else None
        T = None
        if texts:
            import torch
            m, p = _load_model()
            with torch.no_grad():
                T = _features(m.get_text_features(**p(text=list(texts), return_tensors="pt", padding=True)))
            T = T / (np.linalg.norm(T, axis=1, keepdims=True) + 1e-12)
    out = []
    for f, e in zip(files, E, strict=True):
        d: dict = {"file": f}
        if T is not None:
            d["texts"] = {t: round(float(s), 4) for t, s in zip(texts, T @ e, strict=True)}
            d["best_text"] = texts[int(np.argmax(T @ e))]
        if R is not None:
            s = R @ e
            d["ref_mean"] = round(float(s.mean()), 4)
            d["ref_max"] = round(float(s.max()), 4)
            d["closest_ref"] = references[int(np.argmax(s))]
        out.append(d)
    return out


def kit_coherence(files_by_role: dict[str, list[str]]) -> dict:
    """Port of orecchio.famiglia/coerenza: does a kit sound like one family?
    Returns the mean pairwise similarity of the whole kit, per-role means, and per-file "fit" (mean similarity to the
    rest of the kit) with the weakest files listed first as outliers."""
    from .index import resolve
    items = [(role, f, resolve(f)) for role, fs in files_by_role.items() for f in fs]
    if len(items) < 2:
        return {"n": len(items), "mean": None, "note": "need at least two files"}
    with heavy_job("clap"):
        E = np.stack([_embed_audio_unlocked(p, 4.0) for _, _, p in items])
    S = E @ E.T
    n = len(items)
    mean = float((S.sum() - n) / (n * n - n))
    fit = [(float((S[i].sum() - 1) / (n - 1)), items[i][0], items[i][1]) for i in range(n)]
    roles = {}
    for role in files_by_role:
        idx = [i for i, it in enumerate(items) if it[0] == role]
        if len(idx) > 1:
            sub = S[np.ix_(idx, idx)]
            roles[role] = round(float((sub.sum() - len(idx)) / (len(idx) ** 2 - len(idx))), 3)
    fit.sort()
    return {"n": n, "mean": round(mean, 3), "roles": roles,
            "files": [{"file": f, "role": r, "fit": round(s, 3)} for s, r, f in fit],
            "outliers": [{"file": f, "role": r, "fit": round(s, 3)} for s, r, f in fit if s < mean - 0.1]}
