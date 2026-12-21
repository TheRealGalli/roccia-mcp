"""Where things live. Never hard-code a user path anywhere else: always go through these functions.

Overrides (env vars): ROCCIA_MUSIC_HOME (data root), ROCCIA_MUSIC_PACKS (pack dir), ROCCIA_MUSIC_PLUGINS (the
bundled plugins), ROCCIA_MUSIC_LOCK (lock file).
"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

from platformdirs import user_cache_dir, user_config_dir, user_data_dir

APP = "roccia-music"


def data_dir() -> Path:
    """Root for downloaded packs, indexes and user-sample registrations (platformdirs user data dir)."""
    p = Path(os.environ.get("ROCCIA_MUSIC_HOME") or user_data_dir(APP, appauthor=False))
    p.mkdir(parents=True, exist_ok=True)
    return p


def packs_dir() -> Path:
    """Unpacked sound packs: <data>/packs/<pack-name>-v<N>/ (each with index.sqlite + files/)."""
    p = Path(os.environ.get("ROCCIA_MUSIC_PACKS") or data_dir() / "packs")
    p.mkdir(parents=True, exist_ok=True)
    return p


def plugins_dir() -> Path:
    """The five free plugins that come with the package, unpacked by sounds_install() (install/plugins.py):
    <data>/plugins/{plugins.json, VST3/<Name>.vst3, VST3/SurgeXTData/, Dexed/Cartridges/}. Not created here."""
    return Path(os.environ.get("ROCCIA_MUSIC_PLUGINS") or data_dir() / "plugins")


def downloads_dir() -> Path:
    """Partial / verified downloads (.rmpack parts) before unpacking."""
    p = data_dir() / "downloads"
    p.mkdir(parents=True, exist_ok=True)
    return p


def user_index_path() -> Path:
    """SQLite index of user-registered sample folders (same schema as a pack index)."""
    return data_dir() / "user-samples.sqlite"


def cache_dir() -> Path:
    """Disposable cache (resampled audio, CLAP embeddings, rendered recipe previews)."""
    p = Path(os.environ.get("ROCCIA_MUSIC_CACHE") or user_cache_dir(APP, appauthor=False))
    p.mkdir(parents=True, exist_ok=True)
    return p


def config_dir() -> Path:
    p = Path(user_config_dir(APP, appauthor=False))
    p.mkdir(parents=True, exist_ok=True)
    return p


def lock_path() -> Path:
    """Shared heavy-job lock file (one per machine, shared by every agent/process)."""
    env = os.environ.get("ROCCIA_MUSIC_LOCK")
    return Path(env) if env else Path(tempfile.gettempdir()) / "roccia-music-heavy.lock"


def package_dir() -> Path:
    return Path(__file__).resolve().parent.parent


def skill_dir() -> Path:
    """The skill (SKILL.md + references). Installed wheel: roccia_music/_skill; editable checkout: <repo>/skill/roccia-music."""
    inside = package_dir() / "_skill"
    if inside.exists():
        return inside
    return package_dir().parent.parent / "skill" / "roccia-music"


def starter_dir() -> Path:
    """Small CC0 starter set shipped inside the package (works offline before the pack is downloaded)."""
    return package_dir() / "sounds" / "starter"


def vst3_dirs() -> list[Path]:
    """Where plugins are looked for: ROCCIA_MUSIC_VST3, then the plugins that come with the package (so every computer
    plays the same versions), then the standard VST3 folders of this OS, user folder first."""
    home = Path.home()
    if sys.platform == "darwin":
        c = [home / "Library/Audio/Plug-Ins/VST3", Path("/Library/Audio/Plug-Ins/VST3")]
    elif sys.platform.startswith("win"):
        pf = Path(os.environ.get("CommonProgramFiles", r"C:\Program Files\Common Files"))
        c = [Path(os.environ.get("LOCALAPPDATA", home)) / "Programs/Common/VST3", pf / "VST3"]
    else:
        c = [home / ".vst3", Path("/usr/lib/vst3"), Path("/usr/local/lib/vst3")]
    extra = os.environ.get("ROCCIA_MUSIC_VST3")
    return ([Path(extra)] if extra else []) + [plugins_dir() / "VST3"] + c


def surge_data_dirs() -> list[Path]:
    """Where Surge XT's factory/3rd-party patches are: the copy that comes with the package first, then where a
    Surge XT installed by hand keeps them on this OS (recipes reference patches relative to these)."""
    home = Path.home()
    if sys.platform == "darwin":
        c = [Path("/Library/Application Support/Surge XT"), home / "Library/Application Support/Surge XT", home / "Documents/Surge XT"]
    elif sys.platform.startswith("win"):
        c = [Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Surge XT", home / "Documents/Surge XT"]
    else:
        c = [Path("/usr/share/surge-xt"), Path("/usr/local/share/surge-xt"), home / ".local/share/surge-xt", home / "Documents/Surge XT"]
    extra = os.environ.get("ROCCIA_MUSIC_SURGE_DATA")
    return ([Path(extra)] if extra else []) + [plugins_dir() / "VST3" / "SurgeXTData"] + c


def dexed_cartridge_dirs() -> list[Path]:
    """Dexed's built-in cartridges: the copy that comes with the package first, then where a Dexed installed by hand
    unpacks them on its first run. Env override: ROCCIA_MUSIC_DEXED_CARTRIDGES."""
    home = Path.home()
    env = os.environ.get("ROCCIA_MUSIC_DEXED_CARTRIDGES")
    if sys.platform == "darwin":
        c = [home / "Library/Application Support/DigitalSuburban/Dexed/Cartridges"]
    elif sys.platform.startswith("win"):
        c = [Path(os.environ.get("APPDATA", home)) / "DigitalSuburban/Dexed/Cartridges"]
    else:
        c = [home / ".config/DigitalSuburban/Dexed/Cartridges", home / ".local/share/DigitalSuburban/Dexed/Cartridges"]
    return ([Path(env)] if env else []) + [plugins_dir() / "Dexed" / "Cartridges"] + c
