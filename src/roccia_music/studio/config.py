"""Where Roccia Studio keeps its two small files, and which studio folder it uses (contract §2).

    <config_dir>/studio.json       {"folder": "<abs path>"}                 the folder the user chose
    <config_dir>/studio-run.json   {"port", "key", "pid", "folder", "started", "avviato_da"}   the running server

<config_dir> is core.paths.config_dir(), or ROCCIA_STUDIO_CONFIG_DIR (tests use it). The folder is, in order:
ROCCIA_STUDIO_DIR, the folder saved in studio.json, ~/Desktop/Roccia Studio (not "configured" yet).
"""
from __future__ import annotations

import contextlib
import json
import os
import tempfile
from pathlib import Path
from typing import Any

ENV_CONFIG = "ROCCIA_STUDIO_CONFIG_DIR"
ENV_FOLDER = "ROCCIA_STUDIO_DIR"
ENV_PORT = "ROCCIA_STUDIO_PORT"          # default port for guide(topic="studio"); tests set 0 (any free port)
DEFAULT_PORT = 8765


def config_dir() -> Path:
    env = os.environ.get(ENV_CONFIG)
    if env:
        p = Path(env).expanduser()
        p.mkdir(parents=True, exist_ok=True)
        return p
    from ..core.paths import config_dir as _cd
    return _cd()


def run_path() -> Path:
    return config_dir() / "studio-run.json"


def config_path() -> Path:
    return config_dir() / "studio.json"


def default_folder() -> Path:
    return Path.home() / "Desktop" / "Roccia Studio"


def default_port() -> int:
    try:
        return int(os.environ.get(ENV_PORT, DEFAULT_PORT))
    except ValueError:
        return DEFAULT_PORT


def read_json(path: str | os.PathLike, default: Any = None) -> Any:
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json_atomic(path: str | os.PathLike, obj: Any, indent: int | None = 1) -> None:
    """Write a temp file next to `path`, then rename it over `path` (readers never see half a file)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix="." + path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, indent=indent, ensure_ascii=False)
            f.write("\n")
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


def folder() -> tuple[Path, bool]:
    """(studio folder, configured). Not configured = the default, nobody chose it yet."""
    env = os.environ.get(ENV_FOLDER)
    if env:
        return Path(os.path.abspath(os.path.expanduser(env))), True
    c = read_json(config_path(), {})
    f = c.get("folder") if isinstance(c, dict) else None
    if isinstance(f, str) and f.strip():
        return Path(os.path.abspath(os.path.expanduser(f))), True
    return default_folder(), False


def save_folder(path: str | os.PathLike) -> None:
    c = read_json(config_path(), {})
    c = c if isinstance(c, dict) else {}
    c["folder"] = str(path)
    write_json_atomic(config_path(), c)


def read_run() -> dict | None:
    r = read_json(run_path(), None)
    return r if isinstance(r, dict) and r.get("port") and r.get("key") else None


def write_run(info: dict) -> None:
    write_json_atomic(run_path(), info)


def clear_run(pid: int, port: int) -> None:
    """Remove the run file only if it still describes this server."""
    r = read_run()
    if r and r.get("pid") == pid and r.get("port") == port:
        with contextlib.suppress(OSError):
            run_path().unlink()


def pid_alive(pid: Any) -> bool:
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True
