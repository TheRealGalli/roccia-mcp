"""The complete installation, in one step.

Roccia Music MCP is one package and nothing in it is optional. `pip install` brings the code and every library (the
CLAP "artificial ear", Demucs stem separation, the Signalsmith time-stretch and an ffmpeg program included);
`install_all()` then downloads everything else: the whole free sound library (core + every section) and the two
listening models. The free synth and effect plugins are the last step of the same setup (install/plugins.py).
`components()` says what a complete installation is made of and what is still missing on this computer."""
from __future__ import annotations

import importlib.util as u

from ..core.errors import RocciaError

LIBRARIES = ("mcp", "numpy", "pedalboard", "soundfile", "soxr", "mido", "platformdirs",
             "torch", "transformers", "demucs", "python_stretch", "imageio_ffmpeg")
EAR_MODEL_GB = 0.6
SEPARATION_MODEL_GB = 0.1
LIBRARY_GB = 5.6          # the sound library, used only when the release manifest cannot be read (offline)


def _found(module: str) -> bool:
    try:
        return u.find_spec(module) is not None
    except Exception:
        return False


def components(check_remote: bool = False) -> dict:
    """{"complete": bool, "missing": [ids], "download_gb": float, "components": [{"id", "what", "ready", ...}]}.
    check_remote=True reads the release manifest (network) for the exact size of the missing sound parts."""
    from ..research import separate
    from ..sounds import ear, pack

    libs = {m: _found(m) for m in LIBRARIES}
    comps = [{"id": "libraries", "what": "Python libraries (ear, stem separation and time-stretch included)",
              "ready": all(libs.values()), **({} if all(libs.values()) else
                                             {"missing": [m for m, ok in libs.items() if not ok],
                                              "fix": "pip install -e . in the server's environment"})}]

    snd = {"id": "sounds", "what": "the whole free sound library (core + every section)"}
    try:
        parts = pack.list_parts(check_remote=check_remote)
        todo = [p for p in parts if p["status"] in ("available", "update")]
        installed = [p["name"] for p in parts if p["installed_version"]]
        snd["installed"] = installed
        if check_remote:
            snd["ready"] = not todo
            if todo:
                snd["missing"] = [p["name"] for p in todo]
                snd["download_gb"] = round(sum(float(p.get("size_gb") or 0) for p in todo), 1)
        else:                                  # offline view: a library with core and at least one section counts
            snd["ready"] = "core" in installed and len(installed) > 1
            if not snd["ready"]:
                snd["download_gb"] = LIBRARY_GB if not installed else None
    except RocciaError as e:
        snd.update(ready=False, note=str(e), download_gb=LIBRARY_GB)
    comps.append(snd)

    ear_ok = ear.model_ready()
    comps.append({"id": "ear_model", "what": f'CLAP "artificial ear" model ({ear.MODEL})', "ready": ear_ok,
                  **({} if ear_ok else {"download_gb": EAR_MODEL_GB})})
    sep_ok = separate.model_ready()
    comps.append({"id": "separation_model", "what": f"Demucs stem-separation model ({separate.MODEL})", "ready": sep_ok,
                  **({} if sep_ok else {"download_gb": SEPARATION_MODEL_GB})})

    missing = [c["id"] for c in comps if not c["ready"]]
    return {"complete": not missing, "missing": missing,
            "download_gb": round(sum(float(c.get("download_gb") or 0) for c in comps), 1), "components": comps}


def install_all(version: str | None = None, manifest_url: str | None = None, progress=None) -> dict:
    """Download everything that is not on this computer yet: every sound pack and section (one file at a time, disk
    space checked first), then the ear model and the stem-separation model. Safe to call again: it only fetches what
    is missing. A failed step is reported under its name and the others still run.
    -> {"installed": [...], "count", "size_bytes", "models": {...}, "complete": bool, "missing": [...]}"""
    from ..research import separate
    from ..sounds import ear, pack

    out: dict = {}
    try:
        out.update(pack.install("all", version, manifest_url, progress))
    except RocciaError as e:
        out["sounds_error"] = {"error": str(e), "hint": getattr(e, "hint", None)}
    models: dict = {}
    for key, fn in (("ear", ear.download_model), ("separation", separate.download_model)):
        try:
            models[key] = fn()
        except Exception as e:  # network or a broken torch install: say it, keep going
            models[key] = {"ready": False, "error": f"{type(e).__name__}: {e}",
                           "hint": getattr(e, "hint", None) or "check the internet connection and call sounds_install() again"}
    out["models"] = models
    st = components()
    out["complete"], out["missing"] = st["complete"], st["missing"]
    if not st["complete"]:
        out["next"] = "the installation is not complete yet: read the errors above, fix them and call sounds_install() again"
    return out
