"""Find and load free audio plugins (VST3) through pedalboard. Missing plugin -> NotInstalled with an install hint.

Known free plugins (official sources are in install/plugins.py, owned by package E):
  "Surge XT", "Dexed", "Odin2", "CHOWTapeModel", "OTT", "TDR Nova", "Airwindows Consolidated".
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from .errors import NotInstalled
from .paths import vst3_dirs
from .stdio import quiet_stdout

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


@lru_cache(maxsize=32)
def _load_cached(path: str, key: str):
    from pedalboard import load_plugin
    with quiet_stdout():   # native plugin code may print while loading: never on the MCP channel
        return load_plugin(path)


def load(name: str, key: str = ""):
    """Load (and cache per `key`) a plugin instance. Raises NotInstalled with a hint if missing.
    Use different keys when you need independent instances of the same plugin (e.g. two synth layers)."""
    p = find(name)
    if p is None:
        raise NotInstalled(f"plugin {name!r} not installed",
                           hint=f"call the `plugins_install` tool to install {name} from its official site (asks the user first)")
    return _load_cached(str(p), key or name)
