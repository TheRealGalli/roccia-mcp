"""Environment report the AI reads before working: Python, OS, ffmpeg, libraries, whether the installation is complete
(the five free plugins, sound library, ear, separation and speech models), skill, heavy-job lock holder, RAM, disk, and
concrete next steps."""
from __future__ import annotations

import importlib.util as u
import os
import platform
import shutil
import subprocess
import sys

from .. import __version__
from ..core import paths, plugins
from ..core.errors import NotInstalled
from .complete import LIBRARIES as CORE_DEPS  # every library is a core dependency: nothing is optional


def ram_gb() -> dict:
    """{"total_gb", "available_gb"} (None when the OS does not tell us cheaply). No psutil dependency."""
    total = avail = None
    try:
        if sys.platform.startswith("win"):
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("sullAvailExtendedVirtual", ctypes.c_ulonglong)]
            m = MS()
            m.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))  # type: ignore[attr-defined]
            total, avail = m.ullTotalPhys, m.ullAvailPhys
        else:
            total = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
            if sys.platform.startswith("linux"):
                with open("/proc/meminfo") as f:
                    mi = {ln.split(":")[0]: int(ln.split()[1]) * 1024 for ln in f if ln.split()[1:2]}
                avail = mi.get("MemAvailable")
            elif sys.platform == "darwin":
                vm = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=5).stdout
                page = int(next((w for w in vm.split() if w.isdigit()), 4096))
                pages = {ln.split(":")[0].strip(): int(ln.split(":")[1].strip().rstrip(".")) for ln in vm.splitlines()[1:]
                         if ":" in ln and ln.split(":")[1].strip().rstrip(".").isdigit()}
                avail = page * sum(pages.get(k, 0) for k in ("Pages free", "Pages inactive", "Pages speculative", "Pages purgeable"))
    except Exception:
        pass
    g = (lambda b: round(b / 2**30, 1) if b else None)
    return {"total_gb": g(total), "available_gb": g(avail)}


def _lock() -> dict:
    from ..lock import holder
    out = {"path": str(paths.lock_path()), "disabled": bool(os.environ.get("ROCCIA_MUSIC_NO_LOCK"))}
    busy = None
    if not out["disabled"]:
        try:
            with open(paths.lock_path(), "a+") as f:
                from ..lock import _lock as lk
                from ..lock import _unlock as ul
                try:
                    lk(f)
                    ul(f)
                    busy = False
                except OSError:
                    busy = True
        except OSError:
            pass
    out["busy"] = busy
    out["holder" if busy else "last_holder"] = holder()
    return out


def _packs() -> dict:
    try:
        from ..sounds import pack
        st = pack.status()
        return {"installed": st.get("installed", []), "starter": st.get("starter"), "notes": st.get("notes", [])}
    except Exception as e:  # the sounds package must never break the doctor
        return {"error": f"{type(e).__name__}: {e}"}


def _installation() -> dict:
    try:
        from .complete import components
        return components()
    except Exception as e:  # must never break the doctor
        return {"complete": False, "missing": [], "error": f"{type(e).__name__}: {e}"}


def _node() -> dict:
    """Node.js runs the Studio planners (rows, shape, chain, automate, variations, constellation, montage, audition)."""
    from ..studio.multiverse import node_path
    try:
        if override := paths.configured_program("ROCCIA_NODE"):
            return {"path": override[0], "source": "environment", "version": override[1], "ok": True}
    except NotInstalled as error:
        return {"path": None, "version": None, "ok": False, "error": str(error)}
    path = node_path()
    version = None
    if path:
        try:
            version = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=5).stdout.strip().lstrip("v")
            major, minor = (int(n) for n in version.split(".")[:2])
        except (OSError, ValueError, subprocess.SubprocessError):
            major, minor = 0, 0
    return {"path": path, "version": version or None, "ok": bool(path) and (major, minor) >= (22, 12)}


def _ffmpeg_hint() -> str:
    if sys.platform == "darwin":
        return "brew install ffmpeg" if shutil.which("brew") else "install Homebrew (https://brew.sh) then: brew install ffmpeg"
    if sys.platform.startswith("win"):
        return "winget install --id Gyan.FFmpeg -e"
    for pm, cmd in (("apt-get", "sudo apt-get install ffmpeg"), ("dnf", "sudo dnf install ffmpeg"),
                    ("pacman", "sudo pacman -S ffmpeg")):
        if shutil.which(pm):
            return cmd
    return "install ffmpeg with your package manager"


def doctor() -> dict:
    disk = shutil.disk_usage(paths.data_dir())
    found = plugins.available()
    skill = paths.skill_dir()
    from ..core.audio import ffmpeg_info
    try:
        _ff = ffmpeg_info()
    except NotInstalled as error:
        _ff = {"path": None, "source": None, "error": str(error)}
    out = {
        "version": __version__,
        "python": sys.version.split()[0], "python_executable": sys.executable,
        "os": f"{platform.system()} {platform.release()} {platform.machine()}",
        "ffmpeg": _ff["path"], "ffmpeg_source": _ff["source"],
        "node": _node(),
        "deps": {m: bool(u.find_spec(m)) for m in CORE_DEPS},
        "installation": _installation(),
        "plugins": found,
        "plugins_dir": str(paths.plugins_dir()),
        "surge_data": next((str(d) for d in paths.surge_data_dirs() if d.exists()), None),
        "dexed_cartridges": next((str(d) for d in paths.dexed_cartridge_dirs() if d.exists()), None),
        "sounds": _packs(),
        "skill": str(skill) if (skill / "SKILL.md").exists() else None,
        "lock": _lock(),
        "ram": ram_gb(),
        "data_dir": str(paths.data_dir()),
        "disk_free_gb": round(disk.free / 1e9, 1),
        "next_steps": [],
    }
    ns = out["next_steps"]
    if not all(out["deps"].values()):
        ns.append("some libraries are missing (" + ", ".join(m for m, ok in out["deps"].items() if not ok)
                  + "): run `pip install -e .` in the repo venv; every library is part of the package")
    inst = out["installation"]
    todo = [m for m in inst.get("missing", []) if m != "libraries"]
    if todo:
        names = {"plugins": "the five free plugins", "sounds": "the sound library", "ear_model": "the ear model",
                 "separation_model": "the stem-separation model", "speech_model": "the speech model for voice ideas"}
        gb = inst.get("download_gb")
        ns.append("the installation is not complete (missing: " + ", ".join(names.get(m, m) for m in todo) + "): tell the "
                  f"user the download size (about {gb} GB; sounds_status(check_updates=true) gives the exact figure), ask "
                  "once, then sounds_install() downloads everything for this computer, with no installer to click "
                  "through. It is one package: nothing in it is optional")
    lib = next((c for c in inst.get("components", []) if c.get("id") == "sounds"), {})
    if lib.get("ready") and (lib.get("missing_files") or lib.get("not_installed")):
        gone = [f"{n} files of {name}" for name, n in (lib.get("missing_files") or {}).items()]
        ns.append("the sound library works but is not whole (" + ", ".join([*gone, *(f"section {s}" for s in lib.get("not_installed", []))])
                  + " not on this disk). Search shows only what can be played: cast from it, not from fixed names. It may be the "
                  "user's choice to save space. Only if they want the rest, tell the size and use sounds_install(repair=true)")
    if "error" in _ff:
        ns.append(_ff["error"])
    elif not out["ffmpeg"]:
        ns.append("ffmpeg is missing (MP3/M4A delivery) although it is part of the package: run `pip install -e .` again in "
                  f"the repo venv, or install the system one with `{_ffmpeg_hint()}`")
    if "error" in out["node"]:
        ns.append(out["node"]["error"])
    elif not out["node"]["ok"]:
        ns.append(("Node.js " + str(out["node"]["version"]) + " is too old" if out["node"]["path"] else "Node.js is missing")
                  + ": the Studio editing tools (studio_rows, studio_shape, studio_chain...) need 22.12 or newer. Ask the user to "
                  "install it from https://nodejs.org, then restart the client. Composing, recording and rendering work without it")
    plug = next((c for c in inst.get("components", []) if c.get("id") == "plugins"), {})
    if plug.get("unsupported"):
        ns.append(plug["unsupported"] + ": tell the user the synth recipes and the plugin colours of the mix are skipped "
                  "on this computer (everything else works)")
    elif plug.get("missing") and "plugins" in todo:
        from .plugins import WHY
        ns.append(f"the free plugins are part of the package and are not here yet ({', '.join(plug['missing'])}): {WHY}. "
                  "sounds_install() brings them with everything else (plugins_install() alone repairs just them)")
    ram = out["ram"].get("total_gb")
    if ram and ram <= 8.5:
        ns.append(f"{ram} GB RAM: run one heavy job (render, CLAP, Demucs) at a time; subagents share the heavy lock")
    if out["disk_free_gb"] < 5:
        ns.append(f"only {out['disk_free_gb']} GB free disk: the sound library is about 5.6 GB and each part needs ~2.2x "
                  "its size while it unpacks")
    if out["lock"].get("busy"):
        ns.append(f"a heavy job is running ({out['lock'].get('holder')}): renders will wait for it")
    return out
