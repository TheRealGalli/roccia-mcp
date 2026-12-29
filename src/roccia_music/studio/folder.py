"""The studio folder (contract §3, §4): layout, safe relative paths, projects found by scanning, versions and their
renders, the `.studio/` files, and the cheap change snapshots behind /api/cambiamenti.

Every path that leaves this module towards the browser is RELATIVE (to the studio folder, or to a project for the
`Version` fields), with `/` separators.
"""
from __future__ import annotations

import contextlib
import datetime as _dt
import json
import os
import re
import secrets
import stat
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

from ..core.errors import RocciaError
from ..lock import _lock, _unlock
from .config import read_json, write_json_atomic

LAYOUT = ("progetti", "suoni-miei", ".studio")
SKIP_DIRS = {".studio", "interfaccia", "node_modules"}
MAX_DEPTH = 4
AUDIO_EXTS = (".wav", ".flac", ".mp3", ".ogg", ".aif", ".aiff")
REQ_SCHEMA = "roccia.studio.requests/1"
STATE_SCHEMA = "roccia.studio.state/1"
_VNUM = re.compile(r"^v(\d+)$")
IDEA_FILE = re.compile(r"idea-[1-9]\d*\.(?:wav|json)")   # a beat described by voice (voice_ideas.py)

LEGGIMI = """# Roccia MCP

Apri Roccia MCP nel browser e scegli questa cartella. In Tela puoi ascoltare il brano e selezionare le righe.
In Suono e Libreria prova le modifiche sulla base. Premi Tab per tenerle o Esc per scartarle.

Le nuove versioni appaiono nel browser.
Per rispondere, l’assistente deve avere accesso alla cartella o ricevere una richiesta copiata dallo Studio.

Con Codex o Claude collegati al server MCP, chiedi di usare guide(topic="studio") e di leggere le richieste aperte.
Con ChatGPT o un’altra chat, seleziona “Usa in chat”, copia la richiesta e incolla la risposta JSON nello Studio.
Quando la sessione è libera, lo Studio apre automaticamente la nuova versione. Lo Studio non invia automaticamente messaggi o registrazioni.

## Cosa c'è dentro

- **motore/** contiene il codice, le dipendenze e l’indice. Scegli la cartella che lo contiene in Apri cartella.
- **Roccia MCP.html** apre l’interfaccia locale quando è presente.
- **progetti/**: un brano per cartella. Dentro ogni brano:
  - `project.json`: titolo, BPM, tonalità e genere del brano.
  - `arrangements/`: le versioni del brano (`v1.json`, `v2.json`, ...). Ogni modifica diventa una versione nuova:
    le vecchie restano, così puoi sempre tornare indietro.
  - `parts/`: le parti suonate, registrate o lavorate (file audio). Ognuna ha accanto la sua scheda `.roccia.json`,
    che dice da dove vengono i suoni e con quale licenza: non cancellarla.
  - `compose/`: gli script con cui l’AI scrive le versioni.
  - `renders/`: il vinile di `vN` legge soltanto il master in `renders/vN/`. Ogni nuova versione parte senza master.
  - `references/`: brani di riferimento, solo da ascoltare e studiare. Non finiscono mai nella musica. Qui trovi anche
    le idee registrate a voce (`idea-1.wav`) con la loro analisi.
  - `export/`: i file da consegnare (MP3, WAV, tracce, MIDI, crediti).
  - `NOTES.md`: gli appunti del brano.
- **suoni-miei/**: i tuoi suoni. Mettili qui e chiedi all’AI di aggiungerli alla libreria: ti chiederà di chi
  sono e come si possono usare.
- **interfaccia/** (se c'è): la tua copia della pagina dello studio. I file che metti qui prendono il posto di quelli
  originali. Se qualcosa si rompe, aggiungi `?base=1` all'indirizzo dello studio e torni alla pagina originale.
- **.studio/**: i file dello studio (cartella nascosta): cosa stai guardando, cosa hai cambiato a mano e le richieste
  per l’AI. Non serve toccarli.

## Puoi riordinare

Rinomina e sposta brani e cartelle come vuoi: lo studio trova i brani ovunque siano qui dentro (fino a quattro
cartelle di profondità), cercando il file `project.json` di ognuno.

Questo file viene scritto una volta sola, quando la cartella nasce: puoi cambiarlo o cancellarlo.
"""

# real ids of the starter set shipped in the package (sounds/starter/index.sqlite): a "vuoto" piece validates with no
# pack installed
STARTER_DRUMS = (
    ("kick", "starter:drums/kick/retro-drum-kit-kick-1-real-layered-g1", "kick"),
    ("snare", "starter:drums/snare/retro-drum-kit-snare-3-tight-real", "snare"),
    ("hat", "starter:drums/hat-closed/renoise-forum-cc0-sample17-clsdhat1", "hat_closed"),
    ("clap", "starter:drums/clap/renoise-forum-cc0-sample13-clap1", "clap"),
)

_io_lock = threading.RLock()     # read-modify-write of the .studio files and name allocation inside this process


def now_iso() -> str:
    return _dt.datetime.now().isoformat(timespec="seconds")


@contextlib.contextmanager
def file_lock(path: Path, timeout_s: float = 5.0, busy: str = "Another program is writing this file. Try again."):
    """One writer at a time across processes (browser server, MCP servers, loops.py). The system frees it on a crash."""
    if path.is_symlink():
        raise RocciaError("Invalid lock file")
    with path.open("a+b") as f:
        end = time.monotonic() + timeout_s
        while True:
            try:
                _lock(f)
                break
            except OSError:
                if time.monotonic() >= end:
                    raise RocciaError(busy) from None
                time.sleep(0.05)
        try:
            yield f
        finally:
            with contextlib.suppress(OSError):
                _unlock(f)


_WINDOWS_RENAME = os.name == "nt"


def move_guard(project: Path):
    """Serialize a Windows Studio directory move with LIVE writers outside the directory being moved."""
    if not _WINDOWS_RENAME or project.parent.name.casefold() != "progetti":
        return contextlib.nullcontext()
    # The directory identity is stable across case and short-name aliases. No revision data is stored here.
    identity = project.stat().st_ino
    guard = project.parent / f".roccia-move-{identity:x}.lock"
    return file_lock(guard, timeout_s=0, busy="Project busy. Refresh Studio before trying again.")


@contextlib.contextmanager
def move_lock(project: Path):
    """Check legacy writers too. On Windows close the inner handle before renaming its parent."""
    lock = project / "arrangements" / ".live.lock"
    with move_guard(project):
        with contextlib.ExitStack() as inner:
            if lock.exists():
                inner.enter_context(file_lock(lock, timeout_s=0))
                if _WINDOWS_RENAME:
                    inner.close()
            if (lock.parent / "live.json").exists():
                raise RocciaError("A LIVE draft is active.")
            yield


class PathError(ValueError):
    """A path from the browser that is empty, absolute or climbs out with `..`."""


# ------------------------------------------------------------------------------------------------ layout and paths

def create_layout(root: Path) -> list[str]:
    """Create the folder layout (idempotent). LEGGIMI.md only when missing: never rewritten. Returns what was made."""
    made = []
    if not root.exists():
        made.append(".")
    root.mkdir(parents=True, exist_ok=True)
    for d in LAYOUT:
        p = root / d
        if not p.exists():
            p.mkdir(parents=True, exist_ok=True)
            made.append(d)
    readme = root / "LEGGIMI.md"
    if not readme.exists():
        try:
            with open(readme, "x", encoding="utf-8") as f:
                f.write(LEGGIMI)
            made.append("LEGGIMI.md")
        except FileExistsError:
            pass
    return made


def safe_path(root: Path, rel: Any) -> Path:
    """A path from the browser, relative to `root` with `/`. Refuses empty, absolute, `~`, drive letters and any `..`
    segment (the query string is already percent-decoded, so `%2e%2e` arrives here as `..`). Symlinks are allowed:
    the result is normalised, never realpath-checked."""
    if not isinstance(rel, str) or not rel.strip():
        raise PathError("percorso vuoto")
    if "\x00" in rel:
        raise PathError("percorso non valido")
    r = rel.replace("\\", "/")
    if r.startswith(("/", "~")) or re.match(r"^[A-Za-z]:", r):
        raise PathError("percorso assoluto: usa un percorso relativo alla cartella dello studio")
    parts = [x for x in r.split("/") if x not in ("", ".")]
    if any(x == ".." for x in parts):
        raise PathError("percorso che esce dalla cartella ('..')")
    return root.joinpath(*parts) if parts else root


def inside(root: Path, path: str | os.PathLike) -> bool:
    """True if `path` (normalised, not realpath'd) is `root` or below it."""
    a = os.path.normpath(os.path.abspath(str(root)))
    b = os.path.normpath(os.path.abspath(str(path)))
    try:
        return os.path.commonpath([a, b]) == a
    except ValueError:
        return False


def rel_of(root: Path, path: str | os.PathLike) -> str:
    return os.path.relpath(os.path.abspath(str(path)), os.path.abspath(str(root))).replace(os.sep, "/")


def safe_name(name: Any, default: str = "senza-nome") -> str:
    """A file name typed by the user -> letters, digits, `-` and `_` only (no folders, no extension)."""
    from ..engine.project import slugify
    s = str(name or "").strip()
    s = re.sub(r"\.(wav|flac|aiff?|ogg|mp3)$", "", s, flags=re.I)
    s = slugify(s) if s else ""
    return s[:80] or default


def unique_file(d: Path, stem: str, ext: str) -> Path:
    """d/stem.ext, or d/stem-2.ext, -3 ... : never an existing file (nor an existing manifest of that name)."""
    n = 1
    while True:
        name = stem if n == 1 else f"{stem}-{n}"
        p = d / (name + ext)
        if not p.exists() and not (d / (name + ".roccia.json")).exists():
            return p
        n += 1


@contextlib.contextmanager
def new_part(parts: Path, stem: str):
    """Reserve parts/<stem>.wav at once, then let the body write it without holding up the rest of Studio.
    A body that fails leaves nothing half written."""
    with _io_lock:
        parts.mkdir(parents=True, exist_ok=True)
        out = unique_file(parts, stem, ".wav")
        out.touch(exist_ok=False)
    try:
        yield out
    except BaseException:
        out.unlink(missing_ok=True)
        out.with_suffix(".roccia.json").unlink(missing_ok=True)
        raise


# ------------------------------------------------------------------------------------------------ projects

def scan_projects(root: Path, max_depth: int = MAX_DEPTH) -> list[Path]:
    """Every folder with a project.json, at most `max_depth` levels below `root`. Skips .studio, interfaccia,
    node_modules and hidden folders; does not look inside a project."""
    out: list[Path] = []

    def walk(d: str, depth: int) -> None:
        if depth == 1 and os.path.basename(d) == "motore" and os.path.isdir(os.path.join(d, "src", "roccia_music")):
            return
        if depth > 0 and os.path.isfile(os.path.join(d, "project.json")):
            out.append(Path(d))
            return
        if depth >= max_depth:
            return
        try:
            with os.scandir(d) as it:
                subs = sorted(e.path for e in it
                              if not e.name.startswith(".") and e.name not in SKIP_DIRS and e.is_dir())
        except OSError:
            return
        for s in subs:
            walk(s, depth + 1)

    if root.is_dir():
        walk(str(root), 0)
    return out


class ProjectCache:
    """The project list, rescanned at most every `ttl` seconds (or when invalidated after the studio writes)."""

    def __init__(self, ttl: float = 0.25):
        self.ttl = ttl
        self._root: Path | None = None
        self._at = 0.0
        self._dirs: list[Path] = []
        self._parent_stamp = None
        self._lock = threading.Lock()

    def get(self, root: Path) -> list[Path]:
        with self._lock:
            # project_new runs in another process. A new song must appear even
            # if the request immediately follows the last full scan.
            try:
                stamp = (root / "progetti").stat().st_mtime_ns
            except OSError:
                stamp = None
            if self._root != root or stamp != self._parent_stamp or time.monotonic() - self._at >= self.ttl:
                self._parent_stamp = stamp
                self._dirs = scan_projects(root)
                self._root, self._at = root, time.monotonic()
            return list(self._dirs)

    def invalidate(self) -> None:
        with self._lock:
            self._at = 0.0


def project_dir(root: Path, p: Any) -> Path:
    """Project path from the browser -> its folder. Raises PathError / FileNotFoundError."""
    d = safe_path(root, p)
    if not (d / "project.json").is_file():
        raise FileNotFoundError(str(p))
    return d


def _mtime(p: str | os.PathLike) -> float:
    try:
        return os.stat(p).st_mtime
    except OSError:
        return 0.0


def _stamp(st: os.stat_result) -> tuple[int, ...]:
    # Atomic replacement can preserve size and mtime. The inode and change
    # time distinguish successive publications without parsing any JSON.
    return st.st_mtime_ns, st.st_size, st.st_ino, st.st_ctime_ns


def live_info(pdir: Path) -> dict | None:
    """An ephemeral score, outside the immutable version list and render mapping."""
    path = pdir / "arrangements" / "live.json"
    try:
        st = path.lstat()
        if not stat.S_ISREG(st.st_mode) or path.parent.is_symlink():
            return None
    except OSError:
        return None
    return {"nome": "live", "file": "arrangements/live.json", "modificato": st.st_mtime,
            "rev": "-".join(map(str, _stamp(st))), "studio": None, "render": None}


def _arrangement_files(pdir: Path) -> list[os.DirEntry]:
    try:
        with os.scandir(pdir / "arrangements") as it:
            return [e for e in it if e.name.endswith(".json") and not e.name.startswith(".")
                    and e.name.lower() != "live.json" and e.is_file()]
    except OSError:
        return []


def _version_sort_key(name: str, mtime: float) -> tuple:
    m = _VNUM.match(name)
    return (0, int(m.group(1)), 0.0, "") if m else (1, 0, mtime, name)


def version_names(pdir: Path) -> list[str]:
    files = [(e.name[:-5], e.stat().st_mtime) for e in _arrangement_files(pdir)]
    return [n for n, _ in sorted(files, key=lambda t: _version_sort_key(*t))]


def trashed_versions(pdir: Path) -> list[str]:
    trash = pdir / "arrangements" / ".cestino"
    if trash.is_symlink() or not trash.is_dir():
        return []
    return sorted((f.stem for f in trash.iterdir() if f.suffix == ".json" and _VNUM.fullmatch(f.stem)
                   and not f.is_symlink() and f.is_file()), key=lambda n: int(n[1:]), reverse=True)


def next_version_name(pdir: Path) -> str:
    nums = [int(m.group(1)) for e in _arrangement_files(pdir) if (m := _VNUM.match(e.name[:-5]))]
    nums.extend(int(n[1:]) for n in trashed_versions(pdir))
    return f"v{max(nums, default=0) + 1}"


_version_cache: dict[str, tuple[int, int, dict]] = {}


def _variant(meta, title, number):
    """The technical vN stays the primary key. Never infer lineage from similar titles."""
    data = meta.get("roccia_variant") if isinstance(meta, dict) else None
    if isinstance(data, dict) and all(type(data.get(k)) is int and 0 < data[k] < 2**53 for k in ("id", "revision")):
        ident, revision, label = data["id"], data["revision"], data.get("title")
    else:
        ident, revision, label = number, 1, None
    label = next((v.strip() for v in (label, title) if isinstance(v, str) and v.strip()), f"V{ident}")
    return dict(id=ident, revision=revision, title=label)


def _version_fields(path: str) -> dict:
    """Read title and provenance together. Large arrangements stay off the polling path."""
    try:
        st = os.stat(path)
    except OSError:
        return {"studio": False}
    key = st.st_mtime_ns, st.st_size
    old = _version_cache.get(path)
    if old and old[:2] == key:
        return old[2]
    arr = read_json(path, {})
    if not isinstance(arr, dict):
        arr = {}
    meta = arr.get("meta")
    record = meta.get("studio") if isinstance(meta, dict) else None
    title = next((v.strip() for v in (arr.get("title"), arr.get("titolo")) if isinstance(v, str) and v.strip()), None)
    fields = {"studio": isinstance(meta, dict) and "studio" in meta,
              "titolo": title if isinstance(title, str) else None,
              "da": record.get("da") if isinstance(record, dict) else None}
    name = Path(path).stem
    if re.fullmatch(r"v[1-9][0-9]*", name):
        fields["variant"] = _variant(meta, title, int(name[1:]))
    _version_cache[path] = (*key, fields)
    return fields


def _trash_rows(pdir):
    rows = []
    for name in trashed_versions(pdir):
        path = pdir / "arrangements" / ".cestino" / f"{name}.json"
        try:
            stamp = path.stat().st_mtime
        except OSError:
            continue
        rows.append(dict(nome=name, file=f"arrangements/.cestino/{name}.json", modificato=stamp, **_version_fields(str(path))))
    return rows


def assign_variant(pdir, arr, base=None, *, new_variant=False):
    """Allocate at publication time, including recoverable revisions. Ignore inherited or edited counters."""
    adir = pdir / "arrangements"
    if adir.is_symlink() or (adir / ".cestino").is_symlink():
        raise ValueError("Percorso delle versioni non valido")
    active = {entry.name[:-5]: entry.path for entry in _arrangement_files(pdir) if not entry.is_symlink()}
    if base is not None and (not isinstance(base, str) or base not in active):
        raise ValueError("La versione di partenza non è disponibile. Riapri il progetto.")
    variants = {name: _version_fields(path).get("variant") for name, path in active.items() if _VNUM.fullmatch(name)}
    history = [v for v in list(variants.values()) + [r.get("variant") for r in _trash_rows(pdir)] if v]
    parent = variants.get(base)
    if parent and not new_variant:
        latest = max(v["revision"] for v in history if v["id"] == parent["id"])
        variant = {**parent, "revision": latest + 1}
    else:
        ident = max((v["id"] for v in history), default=0) + 1
        variant = _variant(None, arr.get("title") or arr.get("titolo"), ident)
    if max(variant["id"], variant["revision"]) >= 2**53:
        raise ValueError("Numero di variante o revisione troppo grande")
    arr["meta"] = {**(arr.get("meta") or {}), "roccia_variant": variant}
    return variant


# ------------------------------------------------------------------------------------------------ renders being written

RENDERING = ".studio-render"          # hides a render from the page until it is complete, locked while it is written
_PARTIAL = ("mix.wav", "mix.mp3", "mix.roccia.json", "report.json", "measurements.json")


def _discard_partial(d: Path, keep: frozenset[Path] | None = None) -> None:
    """After a crash there is no inventory of pre-existing files. Set suspected partials aside intact."""
    if d.parent.is_symlink() or d.is_symlink() or (d / "stems").is_symlink():
        return
    stems = [f for f in (d / "stems").glob("*") if f.name.endswith((".wav", ".roccia.json")) and "-slowed" not in f.name]
    backup = None
    for f in (*(d / n for n in _PARTIAL), *stems):
        if f.is_symlink() or not f.is_file():
            continue
        if keep is None:
            if backup is None:
                backup = Path(tempfile.mkdtemp(prefix=f".interrotto-{d.name}-", dir=d.parent))
            dest = backup / f.relative_to(d)
            dest.parent.mkdir(exist_ok=True)
            f.rename(dest)
        elif f not in keep:
            f.unlink(missing_ok=True)
    for folder_ in (d / "stems", d):
        with contextlib.suppress(OSError):          # not empty: something else lives there
            folder_.rmdir()


@contextlib.contextmanager
def rendering(d: Path, fresh: bool = False):
    """Keep a render hidden while the body writes it. If the body fails, its partial files go and the version is free."""
    if not recover_render(d):
        raise RocciaError("Il render di questa versione è già in corso.")
    d.mkdir(parents=True, exist_ok=not fresh)
    before = frozenset(d.rglob("*"))
    marker = d / RENDERING
    # Checking for a stale marker and reserving the name are separate operations.
    # A writer that loses the race must never clean up the winner's files.
    try:
        handle = marker.open("x+b")
    except FileExistsError:
        raise RocciaError("Il render di questa versione è già in corso.") from None
    try:
        with handle:
            _lock(handle)
            handle.write(b"locked")
            handle.flush()
            yield
    except BaseException:
        try:
            _discard_partial(d, before)
        finally:
            marker.unlink(missing_ok=True)
            with contextlib.suppress(OSError):
                d.rmdir()
        raise
    marker.unlink(missing_ok=True)


def _render_running(d: Path) -> bool:
    try:
        with (d / RENDERING).open("r+b") as f:
            _lock(f)
            _unlock(f)
            quiet_s = 5 if os.fstat(f.fileno()).st_size else 900     # V10 and older left an empty marker and no lock
        newest = max(e.stat().st_mtime for e in (d / RENDERING, *d.iterdir()))
    except FileNotFoundError:
        return False
    except OSError:
        return True
    return time.time() - newest < quiet_s


def recover_render(d: Path) -> bool:
    """Free a version whose render was interrupted by a crash. A finished render only loses its marker, its files stay.
    False: a render is still being written."""
    if any(p.is_symlink() for p in (d.parent, d, d / "stems", d / RENDERING)):
        raise RocciaError("Il render richiede una cartella locale senza collegamenti.")
    if not (d / RENDERING).exists():
        return True
    if _render_running(d):
        return False
    # Two processes can notice the same crash. Recheck under a shared lock before
    # moving files: the other process may have recovered and restarted by now.
    with file_lock(d.parent / ".studio-recovery.lock"):
        if not (d / RENDERING).exists():
            return True
        if _render_running(d):
            return False
        report = read_json(d / "report.json")
        if not (isinstance(report, dict) and (d / "mix.wav").is_file() and read_json(d / "mix.roccia.json")):
            _discard_partial(d)
        (d / RENDERING).unlink(missing_ok=True)
        with contextlib.suppress(OSError):
            d.rmdir()
        return True


def _render_info(pdir: Path, d: Path) -> dict | None:
    if (d / RENDERING).exists():
        return None  # V5 writes the WAV and MP3 before finishing the report and manifest
    mix = next((d / n for n in ("mix.mp3", "mix.wav") if (d / n).is_file()), None)
    if mix is None:
        return None
    base = f"renders/{d.name}"
    stems = {}
    sd = d / "stems"
    if sd.is_dir():
        for f in sorted(sd.iterdir()):
            if f.suffix.lower() == ".wav" and not f.stem.endswith("-slowed") and not f.name.startswith("."):
                stems[f.stem] = f"{base}/stems/{f.name}"
    report = f"{base}/report.json" if (d / "report.json").is_file() else None
    return {"dir": base, "mix": f"{base}/{mix.name}", "stems": stems, "report": report, "modificato": _mtime(mix)}


def _render_target(d: Path, names: set[str]) -> tuple[str | None, bool]:
    """(version name the render belongs to, exact folder-name match)."""
    if d.name in names:
        return d.name, True
    man = read_json(d / "mix.roccia.json", {})
    arr = None
    if isinstance(man, dict):
        arr = man.get("arrangement")
        if not isinstance(arr, str) and isinstance(man.get("params"), dict):
            arr = man["params"].get("arrangement")
    if isinstance(arr, str) and arr:
        stem = re.split(r"[\\/]", arr)[-1]
        stem = stem[:-5] if stem.lower().endswith(".json") else stem
        if stem in names:
            return stem, False
    return None, False


def renders_by_version(pdir: Path, names: list[str]) -> dict[str, dict]:
    """version name -> render info. A folder named like the version wins; otherwise the newest render whose
    mix.roccia.json names that arrangement file."""
    out: dict[str, tuple[bool, float, dict]] = {}
    rdir = pdir / "renders"
    if not rdir.is_dir():
        return {}
    nameset = set(names)
    for d in sorted(rdir.iterdir()):
        if not d.is_dir() or d.name.startswith("."):
            continue
        target, exact = _render_target(d, nameset)
        if target is None:
            continue
        info = _render_info(pdir, d)
        if info is None:
            continue
        prev = out.get(target)
        if prev is None or (exact, info["modificato"]) > (prev[0], prev[1]):
            out[target] = (exact, info["modificato"], info)
    return {k: v[2] for k, v in out.items()}


def list_versions(pdir: Path) -> list[dict]:
    files = {e.name[:-5]: (e.path, e.stat().st_mtime) for e in _arrangement_files(pdir)}
    names = [n for n, _ in sorted(((n, t[1]) for n, t in files.items()), key=lambda t: _version_sort_key(*t))]
    renders = renders_by_version(pdir, names)
    return [{"nome": n, "file": f"arrangements/{n}.json", "modificato": files[n][1], **_version_fields(files[n][0]),
             "render": renders.get(n)} for n in names]


def _parts(pdir: Path) -> list[str]:
    d = pdir / "parts"
    try:
        with os.scandir(d) as it:
            return sorted(f"parts/{e.name}" for e in it
                          if e.name.lower().endswith(AUDIO_EXTS) and not e.name.startswith(".") and e.is_file())
    except OSError:
        return []


def project_summary(root: Path, pdir: Path) -> dict:
    meta = read_json(pdir / "project.json", {})
    meta = meta if isinstance(meta, dict) else {}
    files = _arrangement_files(pdir)
    names = sorted(((e.name[:-5], e.stat().st_mtime) for e in files), key=lambda t: _version_sort_key(*t))
    live = live_info(pdir)
    mod = max([_mtime(pdir / "project.json"), _mtime(pdir / "arrangements"),
               live["modificato"] if live else 0] + [t for _, t in names])
    return {"p": rel_of(root, pdir), "titolo": meta.get("title") or pdir.name, "bpm": meta.get("bpm"),
            "tonalita": meta.get("key"), "genere": meta.get("genre"), "creato": meta.get("created"),
            "schema": meta.get("schema"), "live": live,
            "versioni": len(names), "ultima": names[-1][0] if names else None, "modificato": mod}


def list_projects(root: Path, dirs: list[Path]) -> list[dict]:
    out = [project_summary(root, d) for d in dirs if (d / "project.json").is_file()]
    out.sort(key=lambda r: -r["modificato"])
    return out


def local_audition_path(root: Path, path: Path) -> bool:
    """Audition pointers and media are local even when the general browser allows linked projects."""
    current = root
    for part in path.relative_to(root).parts:
        current /= part
        if current.is_symlink():
            return False
    return path.resolve().is_relative_to(root.resolve())


def _effect_trials(root: Path, project: Path) -> dict[str, tuple[int, ...]]:
    directory = project / "auditions"
    stamps = {}
    try:
        if not directory.is_dir() or not local_audition_path(root, directory):
            return {}
        with os.scandir(directory) as entries:
            for entry in entries:
                match = re.fullmatch(r"latest-(v[1-9][0-9]*)\.json", entry.name)
                if match and entry.is_file(follow_symlinks=False):
                    stamps[match[1]] = _stamp(entry.stat(follow_symlinks=False))
    except OSError:
        pass
    return stamps


def project_info(root: Path, pdir: Path) -> dict:
    meta = read_json(pdir / "project.json", {})
    versions = list_versions(pdir)
    trials = _effect_trials(root, pdir)
    for version in versions:
        version["prove_effetti"] = version["nome"] in trials
    notes = None
    try:
        notes = (pdir / "NOTES.md").read_text(encoding="utf-8")
    except OSError:
        pass
    confirmed = read_json(pdir / ".studio-final.json", {})
    trash = _trash_rows(pdir)
    return {"p": rel_of(root, pdir), "progetto": meta if isinstance(meta, dict) else {}, "versioni": versions,
            "live": live_info(pdir),
            "cestino": [row["nome"] for row in trash], "trashed_versions": trash,
            "base": confirmed.get("base") if isinstance(confirmed, dict) else None,
            "finale": confirmed.get("final") if isinstance(confirmed, dict) else None,
            "ultima": versions[-1]["nome"] if versions else None, "parti": _parts(pdir), "note": notes}


def empty_arrangement(title: str, bpm: float, key: str | None = None, genre: str | None = None, *, language="it") -> dict:
    """The "vuoto" start: 8 bars, kick/snare/hat/clap from the starter set, empty tracks (they validate: an empty
    track is only a warning), studio-made."""
    a: dict[str, Any] = {"schema": "roccia.arrangement/1", "title": title, "bpm": bpm, "bars": 8}
    if key:
        a["key"] = key
    if genre:
        a["genre"] = genre
    a["sounds"] = {sid: {"file": ref, "role": role} for sid, ref, role in STARTER_DRUMS}
    a["tracks"] = [{"id": sid, "bus": "drums", "sound": sid, "parts": []} for sid, _, _ in STARTER_DRUMS]
    a["master"] = {"lufs": -9.0, "ceiling_db": -1.0}
    a["end"] = {"bar": 8, "tail_s": 1.5}
    changes = {"it": ["brano nuovo, vuoto"], "en": ["new empty song"]}
    a["meta"] = {"studio": {"da": None, "modifiche": changes.get(language, []), "quando": now_iso()}}
    return a


def save_working(pdir: Path, arr: dict, source: str, modified: float, *, new_variant=False) -> tuple[str, Path]:
    """Legacy working-save clients also append. Previous revisions always remain selectable."""
    with _io_lock:
        adir = pdir / "arrangements"
        if adir.is_symlink() or not isinstance(source, str) or source not in version_names(pdir):
            raise ValueError("Versione di lavoro non valida")
        path = adir / f"{source}.json"
        if path.is_symlink() or not path.is_file() or path.stat().st_mtime != modified:
            raise ValueError("La versione è cambiata su disco. Riaprila prima di salvare.")
        return write_new_version(pdir, arr, base=source, new_variant=new_variant)


def write_new_version(pdir: Path, arr: dict, *, base=None, new_variant=False) -> tuple[str, Path]:
    """Publish a complete arrangements/v<max+1>.json without replacing another writer."""
    from ..engine.project import publish_json

    adir = pdir / "arrangements"
    adir.mkdir(parents=True, exist_ok=True)
    with _io_lock:
        for _ in range(1000):
            name = next_version_name(pdir)
            path = adir / f"{name}.json"
            if base is not None or new_variant:
                assign_variant(pdir, arr, base, new_variant=new_variant)
            try:
                publish_json(path, arr)
                return name, path
            except FileExistsError:
                continue
    raise OSError("no free version name")


# ------------------------------------------------------------------------------------------------ the .studio files

def studio_dir(root: Path) -> Path:
    return root / ".studio"


def read_requests(root: Path, *, for_update: bool = False) -> dict:
    path = studio_dir(root) / "richieste.json"
    d = read_json(path, None)
    if for_update and path.exists() and (not isinstance(d, dict) or not isinstance(d.get("richieste"), list)):
        raise RocciaError("Cannot read richieste.json. Existing file preserved.",
                          hint="Check that the file is readable and contains a list named richieste, then retry")
    if not isinstance(d, dict):
        d = {"schema": REQ_SCHEMA, "richieste": []}
    if not isinstance(d.get("richieste"), list):
        d["richieste"] = []
    d.setdefault("schema", REQ_SCHEMA)
    return d


def _new_request_id(existing: set[str]) -> str:
    stamp = _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    while True:
        rid = f"r-{stamp}-{secrets.token_hex(1)}"
        if rid not in existing:
            return rid


class RequestClosed(RocciaError):
    """The request was already answered, or cancelled by the user."""


@contextlib.contextmanager
def requests_lock(root: Path):
    """Hold richieste.json for one read and write. loops.py uses the same sidecar, because the file itself is replaced."""
    studio_dir(root).mkdir(parents=True, exist_ok=True)
    with _io_lock, file_lock(studio_dir(root) / ".loops-reply.lock", busy="The requests are being updated. Try again."):
        yield


def add_request(root: Path, progetto: Any, versione: Any, testo: str, contesto: Any) -> dict:
    with requests_lock(root):
        doc = read_requests(root, for_update=True)
        ids = {r.get("id") for r in doc["richieste"] if isinstance(r, dict)}
        req = {"id": _new_request_id(ids), "creata": now_iso(), "progetto": progetto, "versione": versione,
               "testo": testo, "contesto": contesto if contesto is not None else {}, "stato": "aperta",
               "risposta": None, "versione_risposta": None}
        doc["richieste"].append(req)
        write_json_atomic(studio_dir(root) / "richieste.json", doc)
        return req


def update_request(root: Path, rid: str, stato: str, **fields) -> dict | None:
    """None: no such request. An answer never replaces another one or a cancelled request."""
    with requests_lock(root):
        doc = read_requests(root, for_update=True)
        for r in doc["richieste"]:
            if isinstance(r, dict) and r.get("id") == rid:
                if r.get("stato") == "fatta" or (stato == "fatta" and r.get("stato") != "aperta"):
                    raise RequestClosed(f"Request {rid} is already {r.get('stato')}")
                r.update(stato=stato, aggiornata=now_iso(), **fields)
                write_json_atomic(studio_dir(root) / "richieste.json", doc)
                return r
    return None


def open_requests(root: Path) -> list[dict]:
    return [r for r in read_requests(root)["richieste"] if isinstance(r, dict) and r.get("stato") == "aperta"]


def read_state(root: Path) -> dict:
    s = read_json(studio_dir(root) / "stato.json", None)
    return s if isinstance(s, dict) else {"schema": STATE_SCHEMA}


def write_state(root: Path, s: dict) -> dict:
    s = dict(s)
    s.setdefault("schema", STATE_SCHEMA)
    s.setdefault("aggiornato", now_iso())
    with _io_lock:
        write_json_atomic(studio_dir(root) / "stato.json", s)
    return s


def append_log(root: Path, entry: dict) -> dict:
    e = dict(entry)
    e.setdefault("quando", now_iso())
    line = json.dumps(e, ensure_ascii=False)
    with _io_lock:
        studio_dir(root).mkdir(parents=True, exist_ok=True)
        with open(studio_dir(root) / "registro.jsonl", "a", encoding="utf-8") as f:
            f.write(line + "\n")
    return e


def recent_log(root: Path, n: int = 15) -> list[dict]:
    p = studio_dir(root) / "registro.jsonl"
    try:
        with open(p, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - 65536))
            data = f.read().decode("utf-8", "replace")
    except OSError:
        return []
    out = []
    for line in data.splitlines()[-n:]:
        try:
            v = json.loads(line)
        except ValueError:
            continue
        if isinstance(v, dict):
            out.append(v)
    return out


# ------------------------------------------------------------------------------------------------ change snapshots

def _add_entries(snap: dict, root: Path, d: Path, keep) -> None:
    try:
        with os.scandir(d) as it:
            for e in it:
                if e.name.startswith(".") or not keep(e.name):
                    continue
                try:
                    st = e.stat()
                except OSError:
                    continue
                if not e.is_file():
                    continue
                snap[rel_of(root, e.path)] = _stamp(st)
    except OSError:
        pass


def snapshot(root: Path, project_dirs: list[Path]) -> dict[str, tuple[int, ...]]:
    """Stat only, interesting files only: project.json, arrangements/*.json, renders/*/mix.*, renders/*/report.json,
    parts/*.wav|flac and references/idea-N.wav|json of every project, .studio/*.json|jsonl, both sound indexes and LEGGIMI.md."""
    snap: dict[str, tuple[int, ...]] = {}
    for rel in ("LEGGIMI.md", "suoni-miei/loops/indice.json", "motore/libreria.json"):
        try:
            snap[rel] = _stamp((root / rel).stat())
        except OSError:
            pass
    _add_entries(snap, root, studio_dir(root), lambda n: n.endswith((".json", ".jsonl")))
    for pdir in project_dirs:
        try:
            st = (pdir / "project.json").stat()
            snap[rel_of(root, pdir / "project.json")] = _stamp(st)
        except OSError:
            continue
        _add_entries(snap, root, pdir / "arrangements", lambda n: n.endswith(".json"))
        for version, stamp in _effect_trials(root, pdir).items():
            snap[rel_of(root, pdir / "auditions" / f"latest-{version}.json")] = stamp
        _add_entries(snap, root, pdir / "parts", lambda n: n.lower().endswith((".wav", ".flac")))
        _add_entries(snap, root, pdir / "references", IDEA_FILE.fullmatch)
        try:
            with os.scandir(pdir / "renders") as it:
                rdirs = [e.path for e in it if not e.name.startswith(".") and e.is_dir()]
        except OSError:
            rdirs = []
        for rd in rdirs:
            if not (Path(rd) / RENDERING).exists():
                _add_entries(snap, root, Path(rd), lambda n: n.startswith("mix.") or n == "report.json")
    return snap


def diff_snapshots(old: dict, new: dict) -> list[str]:
    changed = [k for k, v in new.items() if old.get(k) != v]
    changed += [k for k in old if k not in new]
    return sorted(changed)
