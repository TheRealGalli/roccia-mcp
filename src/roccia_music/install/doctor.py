"""Environment report the AI reads before working: Python, OS, ffmpeg, libraries, optional extras, plugins, sound
packs + starter set, skill, heavy-job lock holder, RAM, disk, and concrete next steps."""
from __future__ import annotations

import importlib.util as u
import os
import platform
import shutil
import subprocess
import sys

from .. import __version__
from ..core import paths, plugins

CORE_DEPS = ("numpy", "pedalboard", "soundfile", "soxr", "mido", "platformdirs", "mcp")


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
    out = {
        "version": __version__,
        "python": sys.version.split()[0], "python_executable": sys.executable,
        "os": f"{platform.system()} {platform.release()} {platform.machine()}",
        "ffmpeg": shutil.which("ffmpeg"),
        "deps": {m: bool(u.find_spec(m)) for m in CORE_DEPS},
        "extras": {"analysis (CLAP)": bool(u.find_spec("torch") and u.find_spec("transformers")),
                   "separation (Demucs)": bool(u.find_spec("demucs"))},
        "plugins": found,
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
        ns.append("some core libraries are missing: run `pip install -e .` in the repo venv")
    if not out["ffmpeg"]:
        ns.append(f"install ffmpeg (needed only for MP3/M4A delivery): ask the user, then run `{_ffmpeg_hint()}`")
    snd = out["sounds"]
    if isinstance(snd, dict) and not snd.get("installed"):
        ns.append("sound library not installed: call sounds_status(check_updates=true), tell the user the download size "
                  "(about 5.6 GB), ask once, then sounds_install() installs all of it")
    missing = [k for k, v in found.items() if not v]
    if missing:
        ns.append(f"optional free plugins missing: {', '.join(missing)} -> plugins_install (plan first, user says yes)")
    if found.get("Dexed") and not out["dexed_cartridges"]:
        ns.append("Dexed is installed but its cartridges are not unpacked yet: ask the user to open Dexed once")
    ram = out["ram"].get("total_gb")
    if ram and ram <= 8.5:
        ns.append(f"{ram} GB RAM: run one heavy job (render, CLAP, Demucs) at a time; subagents share the heavy lock")
    if out["disk_free_gb"] < 5:
        ns.append(f"only {out['disk_free_gb']} GB free disk: the full sound pack needs ~2.2x its size while installing")
    if out["lock"].get("busy"):
        ns.append(f"a heavy job is running ({out['lock'].get('holder')}): renders will wait for it")
    return out
