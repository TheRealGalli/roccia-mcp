"""Find and load audio plugins (VST3) through pedalboard. Missing plugin -> NotInstalled with an install hint.

BUNDLED: the five free, open-source plugins that come with the package (sounds_install() unpacks them into
core.paths.plugins_dir(); install/plugins.py): "Surge XT", "Dexed", "Odin2", "CHOWTapeModel", "Airwindows Consolidated".
Also known, used only when the user already has them (closed-source freeware we may not redistribute): "OTT" (without
it the mix uses our own multiband, fx/multiband.py) and "TDR Nova" (no recipe needs it).
"""
from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

from .errors import NotInstalled
from .paths import plugins_dir, vst3_dirs
from .stdio import quiet_stdout

BUNDLED = ("Surge XT", "Dexed", "Odin2", "CHOWTapeModel", "Airwindows Consolidated")

# canonical name -> bundle file names seen in the wild
ALIASES = {
    "Surge XT": ["Surge XT.vst3"],
    "Dexed": ["Dexed.vst3"],
    "Odin2": ["Odin2.vst3"],
    "CHOWTapeModel": ["CHOWTapeModel.vst3"],
    "OTT": ["OTT.vst3"],
    "TDR Nova": ["TDR Nova.vst3"],
    "Airwindows Consolidated": ["Airwindows Consolidated.vst3", "AirwindowsConsolidated.vst3"],
}


def find(name: str) -> Path | None:
    """Path of the plugin bundle or None."""
    for d in vst3_dirs():
        for fn in ALIASES.get(name, [name if name.endswith(".vst3") else name + ".vst3"]):
            p = d / fn
            if p.exists():
                return p
    return None


def available() -> dict[str, str | None]:
    """{canonical name: path or None} for every known plugin."""
    return {k: (str(p) if (p := find(k)) else None) for k in ALIASES}


def bundled(path: Path | str | None) -> bool:
    """True when this plugin path is one of the plugins that came with the package."""
    if not path:
        return False
    try:
        return (plugins_dir() / "VST3").resolve() in Path(path).resolve().parents
    except OSError:
        return False


def _surge_data_for(path: Path) -> None:
    """Surge XT on macOS looks for its patches and wavetables only in Application Support, unless SURGE_DATA_HOME says
    where they are (Windows and Linux also find them beside the plugin). Point it at the copy that came with the package,
    unless the user set the variable."""
    data = path.parent / "SurgeXTData"
    if "SURGE_DATA_HOME" not in os.environ and data.is_dir():
        os.environ["SURGE_DATA_HOME"] = str(data)


def _inner_module(path: Path) -> Path | None:
    """The plugin module inside a VST3 bundle folder on Windows (Contents/x86_64-win/<name>.vst3), or None."""
    inner = path / "Contents" / "x86_64-win" / path.name
    return inner if inner.is_file() else None


@lru_cache(maxsize=32)
def _load_cached(path: str, key: str):
    from pedalboard import load_plugin
    with quiet_stdout():   # native plugin code may print while loading: never on the MCP channel
        try:
            return load_plugin(path)
        except ImportError:
            # pedalboard on Windows cannot scan VST3 bundle folders ("unable to scan plugin"), while the module inside
            # the bundle loads like a single-file VST3: checked on Windows Server 2022 with all five package plugins
            inner = _inner_module(Path(path)) if sys.platform == "win32" else None
            if inner is None:
                raise
            return load_plugin(str(inner))


def load(name: str, key: str = ""):
    """Load (and cache per `key`) a plugin instance. Raises NotInstalled with a hint if missing.
    Use different keys when you need independent instances of the same plugin (e.g. two synth layers)."""
    p = find(name)
    if p is None:
        if name in BUNDLED:
            hint = (f"{name} comes with the package: call sounds_install() (or plugins_install()) to download the "
                    "plugins for this computer, no installer and no clicks")
        elif name == "OTT":
            hint = "Xfer OTT is not installed: the mix uses Roccia's own multiband instead (fx multiband preset 'ott')"
        else:
            hint = f"{name} is not part of the package: install it from its maker's site if the user wants it"
        raise NotInstalled(f"plugin {name!r} not installed", hint=hint)
    if name == "Surge XT" and bundled(p):
        _surge_data_for(p)
    return _load_cached(str(p), key or name)


def clear_cache() -> None:
    """Forget loaded instances (after the bundled plugins are installed or replaced)."""
    _load_cached.cache_clear()
