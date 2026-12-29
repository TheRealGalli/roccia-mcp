"""The /api/ routes of Roccia MCP (contract §5), independent of HTTP: `Studio.dispatch(method, path, query, body)`
returns (status, JSON-able dict) or a FileReply for raw bytes. Errors are ApiError -> {"errore": <Italian>, ...}.

Paths sent to the browser are relative (to the studio folder; `Version` fields to the project). The only absolute
path that leaves is the studio folder itself, in /api/stato. Error texts are scrubbed of absolute paths."""
from __future__ import annotations

import copy
import hashlib
import io
import json
import logging
import math
import os
import re
import secrets
import shutil
import stat
import threading
from collections import Counter, OrderedDict
from pathlib import Path
from typing import Any

from ..core.errors import RocciaError
from . import folder as F
from . import library
from .config import read_json, save_folder
from .jobs import JobQueue

log = logging.getLogger("roccia_music.studio")

WEB_DIR = Path(__file__).resolve().parent / "web"
LIB_PREFIXES = ("pack:", "starter:", "user:")
SOUND_EXTS = (".wav", ".flac", ".ogg", ".mp3", ".aif", ".aiff", ".m4a")
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".jsonl": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8",
    ".py": "text/plain; charset=utf-8", ".sfz": "text/plain; charset=utf-8", ".map": "application/json; charset=utf-8",
    ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".ico": "image/x-icon",
    ".wav": "audio/wav", ".flac": "audio/flac", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".aif": "audio/aiff",
    ".aiff": "audio/aiff", ".m4a": "audio/mp4", ".mid": "audio/midi", ".midi": "audio/midi",
    ".wasm": "application/wasm",
}
JSON_LIMIT = 32 * 1024 * 1024
UPLOAD_LIMIT = 1024 * 1024 * 1024


def content_type(name: str) -> str:
    return CONTENT_TYPES.get(os.path.splitext(str(name))[1].lower(), "application/octet-stream")


class ApiError(Exception):
    def __init__(self, status: int, errore: str, dettagli: Any = None, **extra: Any):
        super().__init__(errore)
        self.status, self.errore, self.dettagli, self.extra = status, errore, dettagli, extra

    def payload(self) -> dict:
        d = {"errore": self.errore}
        if self.dettagli is not None:
            d["dettagli"] = self.dettagli
        d.update(self.extra)
        return d


class FileReply:
    """Send this file's bytes (Range supported by the server)."""

    def __init__(self, path: str | os.PathLike, ctype: str | None = None):
        self.path = str(path)
        self.ctype = ctype or content_type(self.path)


def _int(v: Any, default: int, lo: int, hi: int) -> int:
    try:
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return default


class Studio:
    def __init__(self, folder: str | os.PathLike, configured: bool, avviato_da: str = "cli"):
        self.root = Path(os.path.abspath(os.path.expanduser(str(folder))))
        self.configured = bool(configured)
        self.avviato_da = avviato_da
        self.projects = F.ProjectCache()
        self._writers: Counter[str] = Counter()
        self.jobs = JobQueue(on_done=lambda job: self.projects.invalidate(), scrub=self.scrub)
        self.on_folder_change = None          # set by the server: rewrites studio-run.json
        self._tokens: OrderedDict[str, tuple[str, dict]] = OrderedDict()
        self._tlock = threading.Lock()
        self.routes = {
            ("GET", "/api/stato"): self.r_stato,
            ("POST", "/api/cartella"): self.r_cartella,
            ("GET", "/api/progetti"): self.r_progetti,
            ("POST", "/api/progetti"): self.r_nuovo_progetto,
            ("GET", "/api/progetto"): self.r_progetto,
            ("POST", "/api/diagnosi"): self.r_diagnosi,
            ("GET", "/api/prove-master"): self.r_prove_master,
            ("POST", "/api/prove-master"): self.r_prepara_master,
            ("POST", "/api/titolo"): self.r_titolo,
            ("POST", "/api/cestino"): self.r_cestino,
            ("POST", "/api/cestino-progetti"): self.r_cestino_progetti,
            ("GET", "/api/file"): self.r_file,
            ("GET", "/api/suono"): self.r_suono,
            ("GET", "/api/onda"): self.r_onda,
            ("POST", "/api/valida"): self.r_valida,
            ("POST", "/api/versione"): self.r_versione,
            ("POST", "/api/finale"): self.r_finale,
            ("POST", "/api/proposta"): self.r_proposta,
            ("GET", "/api/richieste"): self.r_richieste,
            ("POST", "/api/richieste"): self.r_nuova_richiesta,
            ("PATCH", "/api/richieste"): self.r_aggiorna_richiesta,
            ("GET", "/api/bozza"): self.r_bozza,
            ("PUT", "/api/bozza"): self.r_scrivi_bozza,
            ("GET", "/api/stato-studio"): self.r_stato_studio,
            ("PUT", "/api/stato-studio"): self.r_scrivi_stato_studio,
            ("POST", "/api/registro"): self.r_registro,
            ("POST", "/api/registrazione"): self.r_registrazione,
            ("POST", "/api/idea"): self.r_idea,
            ("GET", "/api/idee"): self.r_idee,
            ("POST", "/api/idea/ascolta"): self.r_ascolta_idea,
            ("POST", "/api/idea/bozza"): self.r_bozza_idea,
            ("GET", "/api/suoni"): self.r_suoni,
            ("GET", "/api/suoni/mappa"): self.r_mappa,
            ("GET", "/api/suoni/simili"): self.r_simili,
            ("GET", "/api/suoni/categorie"): self.r_categorie,
            ("POST", "/api/render"): self.r_render,
            ("POST", "/api/esporta"): self.r_esporta,
            ("POST", "/api/scolpisci"): self.r_scolpisci,
            ("POST", "/api/timbro"): self.r_timbro,
            ("GET", "/api/lavori"): self.r_lavori,
            ("GET", "/api/cambiamenti"): self.r_cambiamenti,
            ("POST", "/api/interfaccia/copia"): self.r_copia_interfaccia,
        }
        self.raw_body = {("POST", "/api/registrazione"), ("POST", "/api/idea")}

    # ------------------------------------------------------------------------------------------ plumbing
    def body_limit(self, method: str, path: str) -> int:
        return UPLOAD_LIMIT if (method, path) in self.raw_body else JSON_LIMIT

    def dispatch(self, method: str, path: str, query: dict[str, str], body: bytes) -> tuple[int, Any] | FileReply:
        if method == "HEAD":
            method = "GET"
        h = self.routes.get((method, path))
        if h is None:
            if any(p == path for _, p in self.routes):
                raise ApiError(405, "Metodo non permesso su questo percorso")
            raise ApiError(404, "Percorso sconosciuto", path)
        if method in ("POST", "PUT", "PATCH"):
            data = body if (method, path) in self.raw_body else self._json(body)
            # Uploads and job submission can outlive project lookup. Keep them concurrent
            # but prevent a project move in the gap between lookup and publication.
            p = (data if isinstance(data, dict) else query).get("p")
            if path in ("/api/cartella", "/api/progetti"):
                p = ""
            if isinstance(p, str) and path != "/api/cestino-progetti":
                key = self._writer_key(p)
                with F._io_lock:
                    self._writers[key] += 1
                try:
                    res = h(query, data)
                finally:
                    with F._io_lock:
                        self._writers[key] -= 1
                        if not self._writers[key]:
                            del self._writers[key]
            else:
                res = h(query, data)
        else:
            res = h(query)
        if isinstance(res, FileReply):
            return res
        return 200, res

    @staticmethod
    def _writer_key(p: str) -> str:
        # Also recognize equivalent spellings on case-insensitive macOS volumes.
        return os.path.normpath(p.replace("\\", "/")).casefold() if p else ""

    @staticmethod
    def _json(body: bytes) -> Any:
        if not body:
            return {}
        try:
            return json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as e:
            raise ApiError(400, "Richiesta non valida: il JSON non si legge", str(e)) from None

    @staticmethod
    def _obj(b: Any) -> dict:
        if not isinstance(b, dict):
            raise ApiError(400, "Richiesta non valida: serve un oggetto JSON")
        return b

    def scrub(self, s: Any) -> str:
        """Text for the browser: the studio folder becomes relative, other absolute paths keep only their last part."""
        s = str(s)
        root = str(self.root)
        s = s.replace(root + os.sep, "").replace(root, ".")
        s = s.replace(str(Path.home()), "~")
        return re.sub(r"(?:~|(?<![\w.]))/(?:[^\s/'\"(),:;]+/)+(?=[^\s/'\"(),:;]+)", "…/", s)

    def _need_folder(self) -> None:
        if not self.root.is_dir():
            raise ApiError(409, "La cartella dello studio non c'è ancora: creala prima", {"cartella": self.root.name})

    def _project(self, p: Any) -> Path:
        self._need_folder()
        try:
            return F.project_dir(self.root, p)
        except F.PathError as e:
            raise ApiError(403, f"Percorso non permesso: {e}") from None
        except FileNotFoundError:
            raise ApiError(404, "Brano non trovato", self.scrub(p)) from None

    def set_folder(self, path: Path, configured: bool = True) -> None:
        self.root = Path(os.path.abspath(str(path)))
        self.configured = configured
        self.projects.invalidate()
        if self.on_folder_change:
            try:
                self.on_folder_change(self.root)
            except Exception as e:
                log.warning("studio: could not update the run file: %s", e)

    # ------------------------------------------------------------------------------------------ folder and status
    def r_timbro(self, q: dict, b: Any) -> dict:
        from . import timbre
        try:
            return timbre.preview(self._obj(b)) or {}
        except (ValueError, TypeError, OverflowError):
            raise ApiError(400, "Parametri del preset non validi") from None

    def r_stato(self, q: dict) -> dict:
        inter = self.root / "interfaccia"
        pers = False
        if inter.is_dir():
            for _d, _sub, files in os.walk(inter):
                if any(not f.startswith(".") for f in files):
                    pers = True
                    break
        return {"cartella": {"path": str(self.root), "nome": self.root.name, "esiste": self.root.is_dir(),
                             "configurata": self.configured},
                "mcp": library.mcp_info(), "capacita": library.capabilities(), "interfaccia": {"personalizzata": pers},
                "avviato_da": self.avviato_da}

    def r_cartella(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        azione = b.get("azione")
        if azione == "crea":
            target = self.root
        elif azione == "usa":
            path = b.get("path")
            if not isinstance(path, str) or not path.strip():
                raise ApiError(400, "Manca il percorso della cartella")
            path = os.path.expanduser(path.strip())
            if not os.path.isabs(path):
                raise ApiError(400, "Serve un percorso completo (che inizia con /)")
            target = Path(os.path.normpath(path))
            if target.exists() and not target.is_dir():
                raise ApiError(400, "Quel percorso è un file, non una cartella")
        else:
            raise ApiError(400, "azione deve essere 'crea' o 'usa'")
        try:
            F.create_layout(target)
        except OSError as e:
            raise ApiError(400, "Non riesco a creare la cartella", self.scrub(e)) from None
        try:
            save_folder(target)
        except OSError as e:
            log.warning("studio: could not save studio.json: %s", e)
        self.set_folder(target, configured=True)
        return self.r_stato({})

    # ------------------------------------------------------------------------------------------ projects
    def r_progetti(self, q: dict) -> dict:
        if not self.root.is_dir():
            return {"progetti": []}
        return {"progetti": F.list_projects(self.root, self.projects.get(self.root))}

    def r_nuovo_progetto(self, q: dict, b: Any) -> dict:
        from ..engine.project import new_project
        b = self._obj(b)
        self._need_folder()
        nome = str(b.get("nome") or "").strip()
        if not nome:
            raise ApiError(400, "Dai un nome al brano")
        inizio = b.get("inizio") or "claude"
        if inizio not in ("claude", "vuoto"):
            raise ApiError(400, "inizio deve essere 'claude' o 'vuoto'")
        bpm = b.get("bpm")
        if bpm in ("", None):
            bpm = None
        else:
            try:
                bpm = float(bpm)
                bpm = int(bpm) if bpm.is_integer() else bpm
            except (TypeError, ValueError):
                raise ApiError(400, "Il BPM deve essere un numero") from None
            if not 20 <= bpm <= 400:
                raise ApiError(400, "Il BPM deve essere tra 20 e 400")
        if inizio == "vuoto" and bpm is None:
            bpm = 120
        key = str(b.get("tonalita") or "").strip() or None
        genre = str(b.get("genere") or "").strip() or None
        idea = str(b.get("idea") or "").strip()
        language = str(b.get("language") or "it").strip()
        if not re.fullmatch(r"[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8}){0,6}", language):
            raise ApiError(400, "Invalid language tag")
        lang = language.split("-")[0].lower()
        parent = self.root / "progetti"
        with F._io_lock:
            try:
                res = new_project(nome, str(parent), bpm=bpm, key=key, genre=genre, language=language, force_new=True)
            except RocciaError as e:
                raise ApiError(400, "Non riesco a creare il brano", self.scrub(e)) from None
        pdir = Path(res["project_dir"])
        p = F.rel_of(self.root, pdir)
        if inizio == "vuoto":
            F.write_new_version(pdir, F.empty_arrangement(nome, bpm, key, genre, language=lang), new_variant=True)
        if idea:
            prefix = {"it": "prima bozza: ", "en": "first draft: "}.get(lang, "")
            F.add_request(self.root, p, "v1" if inizio == "vuoto" else None, prefix + idea, {})
        self.projects.invalidate()
        return F.project_info(self.root, pdir)

    def r_progetto(self, q: dict) -> dict:
        return F.project_info(self.root, self._project(q.get("p")))

    def r_diagnosi(self, q: dict, b: Any) -> dict:
        from .mix_review import review_request
        return review_request(self.root, self._obj(b))

    def _master_project(self, p: Any) -> Path:
        # The general project browser permits linked folders. Native auditions must stay inside this Studio.
        root = self.root
        try:
            project = F.safe_path(root, p)
        except F.PathError as exc:
            raise ApiError(403, str(exc)) from None
        current = root
        for part in project.relative_to(root).parts:
            current /= part
            if current.is_symlink():
                raise ApiError(403, "Le prove di master richiedono un progetto locale.")
        if not project.resolve().is_relative_to(root.resolve()) or any(
                (project / name).is_symlink() for name in ("project.json", "arrangements", "auditions", "auditions/masters")):
            raise ApiError(403, "Percorso delle prove di master non valido.")
        if not (project / "project.json").is_file():
            raise ApiError(404, "Brano non trovato.")
        return project

    def r_prove_master(self, q: dict):
        from .master_files import read_trial
        project = self._master_project(q.get("p"))
        try:
            candidate = read_trial(project, q.get("version"), q.get("preview"), q.get("key"))
        except ValueError as exc:
            raise ApiError(400, str(exc)) from None
        if "key" not in q:
            return {"manifest": candidate}
        if not candidate:
            raise ApiError(404, "Prova scaduta o incompleta. Chiedi un nuovo confronto.")
        return FileReply(candidate)

    def r_prepara_master(self, q: dict, b: Any) -> dict:
        from .jobs import ProjectBusy
        from .master_files import PROFILES, _digest, read_trial

        b = self._obj(b)
        version, source, save = b.get("version"), b.get("source_bytes_sha256"), b.get("save", False)
        if not isinstance(version, str) or not re.fullmatch(r"v[1-9][0-9]*", version):
            raise ApiError(400, "Seleziona una versione numerata.")
        if not isinstance(source, str) or not re.fullmatch("[0-9a-f]{64}", source):
            raise ApiError(400, "Manca l’impronta della versione aperta.")
        fields = {"preview_id", "choice", "title"} if save else {"from_bar", "to_bar"}
        if type(save) is not bool or set(b) - fields - {"p", "version", "source_bytes_sha256", "save"}:
            raise ApiError(400, "Usa solo i parametri della prova o quelli della conferma.")
        if save:
            preview, choice, title = b.get("preview_id"), b.get("choice"), b.get("title", "")
            if not isinstance(preview, str) or not re.fullmatch("[0-9a-f]{24}", preview) or choice not in PROFILES:
                raise ApiError(400, "Conferma una delle tre prove ascoltate.")
            if not isinstance(title, str) or len(title) > 120 or (title and not title.isprintable()):
                raise ApiError(400, "Titolo non valido.")
        else:
            lo, hi = b.get("from_bar"), b.get("to_bar")
            if lo is not None or hi is not None:
                if not all(type(v) in (float, int) and 0 <= v < math.inf for v in (lo, hi)) or hi <= lo:
                    raise ApiError(400, "Scegli un intervallo di battute valido.")

        root = self.root
        project = self._master_project(b.get("p"))
        p = F.rel_of(root, project)
        workspace, original = root.resolve(), project.stat()
        score = project / "arrangements" / f"{version}.json"

        def verify():
            if self.root is not root or root.resolve() != workspace or not os.path.samestat(original, self._master_project(p).stat()):
                raise ApiError(409, "La cartella di Studio è cambiata. Riapri il progetto.")
            if score.is_symlink() or not score.is_file() or _digest(score) != source:
                raise ApiError(409, "La versione è cambiata. Riaprila prima di preparare o salvare il master.")

        verify()
        if save and not read_trial(project, version, preview, choice):
            raise ApiError(409, "La prova è scaduta o incompleta. Richiedi un nuovo confronto.")
        options = {k: b[k] for k in fields if k in b}

        def job():
            from .master_trials import masters
            verify()
            result = masters(str(project), version, save=save, verify=verify, **options)
            return {key: result[key] for key in ("version", "preview_id", "saved")}

        try:
            # The native audition already holds heavy_job. A second lock here would deadlock.
            return self.jobs.submit("prove-master", p, job, require_idle=True)
        except ProjectBusy:
            raise ApiError(409, "Attendi la fine del lavoro in corso su questo brano.") from None

    def r_cestino_progetti(self, q: dict, b: Any) -> dict:
        """Move one confirmed project intact. Do not copy and erase if rename cannot succeed."""
        from ..engine.project import SCHEMA

        b = self._obj(b)
        p = b.get("p")
        if (not isinstance(p, str) or not re.fullmatch(r"progetti/[^ ./\\:\x00][^/\\:\x00]*", p)
                or p.endswith((" ", "."))):
            raise ApiError(403, "Puoi spostare solo un progetto direttamente nella cartella progetti.")
        if (not isinstance(b.get("titolo"), str) or not b["titolo"].strip() or "creato" not in b
                or not isinstance(b["creato"], (str, type(None)))
                or type(b.get("versioni")) is not int or type(b.get("modificato")) not in (int, float)):
            raise ApiError(400, "Seleziona un progetto dall’elenco aggiornato.")

        def ordinary(entry: Path | os.DirEntry) -> int:
            st = entry.lstat() if isinstance(entry, Path) else entry.stat(follow_symlinks=False)
            if (not (stat.S_ISDIR(st.st_mode) or stat.S_ISREG(st.st_mode))
                    or getattr(st, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise ApiError(403, "Sposta manualmente i progetti con collegamenti o file speciali.")
            return st.st_mode

        root = self.root
        project = root / p
        trash = root / ".studio" / "cestino-progetti"
        try:
            with F._io_lock:
                self._need_folder()
                key = self._writer_key(p)
                if (self._writers[""] or self._writers[key] or
                        any(self._writer_key(j["p"]) == key and j["stato"] in ("in coda", "in corso")
                            for j in self.jobs.list())):
                    raise ApiError(409, "Attendi la fine del lavoro in corso prima di spostare il progetto.")
                for d in (project.parent, project):
                    if not stat.S_ISDIR(ordinary(d)):
                        raise ApiError(404, "Progetto non trovato.")
                original = project.stat()
                if not stat.S_ISREG(ordinary(project / "project.json")):
                    raise ApiError(409, "Cartella progetto non valida.")

                # Never follow links or silently move a second project along with the first.
                pending = [project]
                while pending:
                    directory = pending.pop()
                    with os.scandir(directory) as entries:
                        for entry in entries:
                            mode = ordinary(entry)
                            if directory != project and entry.name.lower() == "project.json":
                                raise ApiError(409, "Questa cartella contiene altri progetti.")
                            if (entry.name == F.RENDERING or entry.name.endswith(".crswap")
                                    or (directory.name.lower() == "arrangements" and directory.parent == project
                                        and entry.name.lower() == "live.json")):
                                raise ApiError(409, "Termina la composizione o il render prima di spostare il progetto.")
                            if stat.S_ISDIR(mode):
                                pending.append(Path(entry.path))

                with F.move_lock(project):
                    # The list can fall back to a directory name for incomplete projects.
                    # Moving one requires a real title in the manifest.
                    manifest = read_json(project / "project.json")
                    if not isinstance(manifest, dict) or manifest.get("title") != b["titolo"]:
                        raise ApiError(409, "Il progetto è cambiato. Aggiorna l’elenco e riprova.")
                    current = F.project_summary(root, project)
                    if current["schema"] != SCHEMA or any(b[k] != current[k] for k in (
                            "titolo", "creato", "modificato", "versioni")):
                        raise ApiError(409, "Il progetto è cambiato. Aggiorna l’elenco e riprova.")
                    for d in (trash.parent, trash):
                        d.mkdir(exist_ok=True)
                        if not stat.S_ISDIR(ordinary(d)):
                            raise ApiError(403, "Percorso del cestino non valido.")
                    target = trash / f"{F.safe_name(project.name)}-{secrets.token_hex(8)}"
                    if (self.root is not root or not os.path.samestat(original, project.lstat())
                            or target.exists() or target.is_symlink()):
                        raise ApiError(409, "La cartella è cambiata. Aggiorna l’elenco e riprova.")
                    project.rename(target)
                self.projects.invalidate()
                return {"cestino": F.rel_of(root, target)}
        except FileNotFoundError:
            raise ApiError(404, "Progetto non trovato. Aggiorna l’elenco.") from None
        except RocciaError:
            raise ApiError(409, "Il progetto è in modifica. Riprova tra poco.") from None
        except OSError as e:
            raise ApiError(409, "Non riesco a spostare la cartella del progetto.", self.scrub(e)) from None

    def r_cestino(self, q: dict, b: Any) -> dict:
        """Move one score. Keep recordings, shared assets and renders in place for recovery."""
        b = self._obj(b)
        project = self._project(b.get("p"))
        name, restore = b.get("nome"), b.get("ripristina", False)
        if not isinstance(name, str) or not re.fullmatch(r"v[0-9]+", name) or not isinstance(restore, bool):
            raise ApiError(400, "Versione non valida")
        if any(j["p"] == b["p"] and j["stato"] in ("in coda", "in corso") for j in self.jobs.list()):
            raise ApiError(409, "Attendi la fine del lavoro in corso prima di spostare la versione.")
        active = project / "arrangements"
        trash = active / ".cestino"
        with F._io_lock:
            if any(d.is_symlink() or not d.resolve().is_relative_to(project.resolve()) for d in (active, trash)):
                raise ApiError(409, "Percorso delle versioni non valido")
            src, dst = (trash, active) if restore else (active, trash)
            original, target = src / (name + ".json"), dst / (name + ".json")
            if original.is_symlink() or not original.is_file() or target.exists() or target.is_symlink():
                raise ApiError(409, "Versione cambiata altrove. Riapri il progetto.")
            if not restore:
                marker = project / ".studio-final.json"
                keep = read_json(marker, None) if marker.exists() else {}
                if not isinstance(keep, dict) or name in (keep.get("base"), keep.get("final")):
                    raise ApiError(409, "Versione protetta")
                if len(F.version_names(project)) <= 1:
                    raise ApiError(409, "Conserva almeno una versione")
                if original.stat().st_mtime != b.get("modificato"):
                    raise ApiError(409, "Versione modificata altrove. Riapri il progetto.")
                trash.mkdir(exist_ok=True)
            # Never replace an existing score, even if another editor just saved it.
            try:
                os.link(original, target)
            except FileExistsError:
                raise ApiError(409, "Il numero è già in uso") from None
            try:
                original.unlink()
            except OSError:
                target.unlink()
                raise
        return {"nome": name, "ripristinata": restore}

    def r_titolo(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        path = self._project(b.get("p")) / "project.json"
        title = b.get("title")
        if not isinstance(title, str) or not 1 <= len(title.strip()) <= 120 or not title.strip().isprintable():
            raise ApiError(400, "Scegli un titolo da 1 a 120 caratteri")
        with F._io_lock:
            doc = read_json(path, None)
            if not isinstance(doc, dict) or doc.get("schema") != "roccia.project/1" or path.is_symlink():
                raise ApiError(409, "Controlla il file del progetto")
            if doc.get("title") != b.get("previous"):
                raise ApiError(409, "Titolo cambiato altrove. Riapri il progetto.")
            doc["title"] = title.strip()
            F.write_json_atomic(path, doc)
        return doc

    def r_file(self, q: dict) -> FileReply:
        self._need_folder()
        root = self.root
        try:
            path = F.safe_path(root, q.get("p"))
        except F.PathError as e:
            raise ApiError(403, f"Percorso non permesso: {e}") from None
        if any(part.casefold() == "auditions" for part in path.relative_to(root).parts) and not F.local_audition_path(root, path):
            raise ApiError(403, "Le prove devono essere file locali del progetto.")
        if not path.is_file():
            raise ApiError(404, "File non trovato", self.scrub(q.get("p")))
        if path.parent.name == "auditions" and re.fullmatch(r"latest-v[0-9]+\.json", path.name) and path.stat().st_size > 16384:
            raise ApiError(422, "Indice delle prove troppo grande.")
        if (path.parent.parent.name == "auditions" and path.parent.name.startswith("ab-")
                and path.suffix == ".wav" and path.stat().st_size > 3 * 1024 * 1024):
            raise ApiError(422, "File di confronto troppo grande.")
        return FileReply(path)

    def _sound_path(self, q: dict) -> str:
        """The file behind ?ref=&p= : a library ref (pack:/starter:/user:, no `..`), or a path relative to project p
        (or to the folder) that must stay inside the studio folder. Audio files only."""
        from ..core.errors import MissingSound
        from ..engine.arrangement import resolve_ref
        ref = q.get("ref")
        if not isinstance(ref, str) or not ref.strip():
            raise ApiError(400, "Manca il suono (ref)")
        if ref.startswith(LIB_PREFIXES):
            if "\\" in ref or ".." in ref.split("/"):
                raise ApiError(403, "Riferimento al suono non permesso")
            try:
                path = resolve_ref(ref)
            except MissingSound as e:
                raise ApiError(404, "Suono non trovato nella libreria", self.scrub(e)) from None
        else:
            self._need_folder()
            base = self._project(q.get("p")) if q.get("p") else self.root
            if ".." in ref.replace("\\", "/").split("/"):
                from ..engine.arrangement import LOOP_REF
                if not LOOP_REF.fullmatch(ref) or base.parent != self.root / "progetti":
                    raise ApiError(403, "Riferimento alla libreria non permesso")
                try:
                    path = resolve_ref(ref, str(base))
                except MissingSound as e:
                    raise ApiError(404, "Suono non disponibile nella libreria", self.scrub(e)) from None
            else:
                raw = os.path.expanduser(ref)
                candidate = Path(raw) if os.path.isabs(raw) else base / raw
                if not candidate.resolve().is_relative_to(self.root.resolve()):
                    raise ApiError(403, "Il suono è fuori dalla cartella dello studio")
                if not candidate.is_file():
                    raise ApiError(404, "Suono non trovato", self.scrub(ref))
                path = str(candidate)
        if not str(path).lower().endswith(SOUND_EXTS):
            raise ApiError(415, "Non è un file audio")
        return str(path)

    def r_suono(self, q: dict) -> FileReply:
        return FileReply(self._sound_path(q))

    def r_onda(self, q: dict) -> dict:
        """{"durata_s", "sr", "hop_s", "db": base64 uint8 per hop (0 = -60 dB or less, 255 = 0 dB)}."""
        from . import onda
        path = self._sound_path(q)
        try:
            hop_ms = float(q.get("hop_ms") or 10)
        except ValueError:
            raise ApiError(400, "hop_ms deve essere un numero") from None
        if not 1 <= hop_ms <= 1000:
            raise ApiError(400, "hop_ms deve essere tra 1 e 1000")
        try:
            return onda.envelope(path, hop_ms)
        except Exception as e:
            raise ApiError(422, "Non riesco a leggere questo audio", self.scrub(e)) from None

    # ------------------------------------------------------------------------------------------ versions
    def _validate(self, pdir: Path, arr: Any) -> tuple[list[str], list[str]]:
        from ..engine import arrangement as A
        if not isinstance(arr, dict):
            return ["l'arrangiamento deve essere un oggetto JSON"], []
        try:
            a = A.load(arr, str(pdir))
            v = A.validate(a, str(pdir))
        except RocciaError as e:
            return [self.scrub(f"{e} ({e.hint})" if getattr(e, "hint", None) else e)], []
        except Exception as e:
            return [self.scrub(f"{type(e).__name__}: {e}")], []
        return [self.scrub(x) for x in v["errors"]], [self.scrub(x) for x in v["warnings"]]

    def r_valida(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        errs, warns = self._validate(pdir, b.get("arrangement"))
        return {"errori": errs, "avvisi": warns}

    def r_versione(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        arr = b.get("arrangement")
        if b.get("da") == "live":
            raise ApiError(409, "Attendi la pubblicazione della versione in lavorazione.")
        if not isinstance(arr, dict):
            raise ApiError(400, "Manca l'arrangiamento")
        errs, warns = self._validate(pdir, arr)
        if errs:
            raise ApiError(422, "La versione ha errori: non l'ho salvata", errori=errs, avvisi=warns)
        mods = b.get("modifiche") or []
        mods = [str(m) for m in mods] if isinstance(mods, list) else [str(mods)]
        out = copy.deepcopy(arr)
        out.pop("_loaded", None)
        meta = out.get("meta")
        if meta is None:
            meta = {}
        elif not isinstance(meta, dict):
            meta = {"valore": meta}
        meta["studio"] = {"da": b.get("da"), "modifiche": mods, "quando": F.now_iso()}
        out["meta"] = meta
        p = F.rel_of(self.root, pdir)
        separate = b.get("new_variant", False)
        if type(separate) is not bool:
            raise ApiError(400, "new_variant deve essere un valore booleano")
        try:
            if b.get("lavoro") is True or b.get("modificato") is not None:
                if any(j["p"] == p and j["stato"] in ("in coda", "in corso") for j in self.jobs.list()):
                    raise ApiError(409, "Attendi la fine del lavoro in corso prima di salvare.")
                name, _path = F.save_working(pdir, out, b.get("da"), b.get("modificato"), new_variant=separate)
            else:
                name, _path = F.write_new_version(pdir, out, base=b.get("da"), new_variant=separate or b.get("da") is None)
        except ValueError as exc:
            raise ApiError(409, str(exc)) from exc
        F.append_log(self.root, {"azione": "versione", "progetto": p, "da": b.get("da"), "a": name, "modifiche": mods})
        return {"nome": name, "file": f"arrangements/{name}.json", "avvisi": warns,
                "modificato": _path.stat().st_mtime, "variant": out["meta"]["roccia_variant"]}

    def r_finale(self, q: dict, b: Any) -> dict:
        from .revisions import project_finalize
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        if any(j["p"] == b["p"] and j["stato"] in ("in coda", "in corso") for j in self.jobs.list()):
            raise ApiError(409, "Attendi la fine del lavoro in corso.")
        try:
            result = project_finalize(str(pdir), b.get("final"), b.get("base"),
                                      b.get("apply") is True, b.get("preview_id"))
        except (RocciaError, TimeoutError) as error:
            raise ApiError(409, self.scrub(str(error))) from error
        if result["applied"]:
            self.projects.invalidate()
            F.append_log(self.root, {"azione": "finale", "progetto": b["p"], "versione": result["final"],
                                     "base": result["base"], "rimosse": result["remove"]})
        return result

    def r_proposta(self, q: dict, b: Any) -> dict:
        """Store an AI reply as a V5 proposal, never as the user's kept version."""
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        p = F.rel_of(self.root, pdir)
        arr = b.get("arrangement")
        if b.get("da") == "live":
            raise ApiError(409, "Attendi la pubblicazione della versione in lavorazione.")
        if not isinstance(arr, dict) or not isinstance(arr.get("meta", {}), dict):
            raise ApiError(400, "Arrangiamento della proposta non valido")
        out = copy.deepcopy(arr)
        out.pop("_loaded", None)
        meta = out.setdefault("meta", {})
        meta.pop("studio", None)
        meta["proposta"] = {"richiesta": b.get("id"), "da": b.get("da")}
        errors, warnings = self._validate(pdir, out)
        if errors:
            raise ApiError(422, "Proposta non valida", errori=errors, avvisi=warnings)
        with F.requests_lock(self.root):
            doc = F.read_requests(self.root)
            req = next((r for r in doc["richieste"] if isinstance(r, dict) and r.get("id") == b.get("id")), None)
            if not req or req.get("progetto") != p or req.get("stato") != "aperta":
                raise ApiError(409, "La richiesta non è più aperta per questo brano")
            if req.get("versione") != b.get("da"):
                raise ApiError(409, "La richiesta appartiene a un’altra versione")
            versions = F.list_versions(pdir)
            if (versions[-1]["nome"] if versions else None) != b.get("ultima"):
                raise ApiError(409, "È arrivata una nuova versione. Controllala prima di proseguire.")
            try:
                name, _ = F.write_new_version(pdir, out, base=b.get("da"), new_variant=b.get("da") is None)
            except ValueError as exc:
                raise ApiError(409, str(exc)) from exc
            req.update(stato="fatta", risposta=str(b.get("risposta") or "Proposta pronta")[:500],
                       versione_risposta=name, aggiornata=F.now_iso())
            F.write_json_atomic(F.studio_dir(self.root) / "richieste.json", doc)
        return {"nome": name, "avvisi": warnings}

    # ------------------------------------------------------------------------------------------ .studio files
    def r_richieste(self, q: dict) -> dict:
        if not self.root.is_dir():
            return {"richieste": []}
        return {"richieste": F.read_requests(self.root)["richieste"]}

    def r_nuova_richiesta(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        self._need_folder()
        testo = str(b.get("testo") or "").strip()
        if not testo:
            raise ApiError(400, "Scrivi cosa chiedere all’AI")
        try:
            return F.add_request(self.root, b.get("progetto"), b.get("versione"), testo, b.get("contesto"))
        except RocciaError as e:
            raise ApiError(409, "Richieste non aggiornate", self.scrub(e)) from None

    def r_aggiorna_richiesta(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        self._need_folder()
        if b.get("stato") != "annullata":
            raise ApiError(400, "Dal browser una richiesta si può solo annullare (stato 'annullata')")
        try:
            r = F.update_request(self.root, str(b.get("id") or ""), "annullata")
        except F.RequestClosed:
            raise ApiError(409, "La richiesta ha già ricevuto risposta") from None
        except RocciaError as e:
            raise ApiError(409, "Richieste non aggiornate", self.scrub(e)) from None
        if r is None:
            raise ApiError(404, "Richiesta non trovata")
        return r

    def _draft_file(self, data: dict) -> Path:
        version = data.get("versione")
        if not isinstance(version, str) or not re.fullmatch(r"v[1-9][0-9]*", version):
            raise ApiError(400, "Serve una versione numerata.")
        project = self._project(data.get("p"))
        target = project / ".studio" / f"bozza-{version}.json"
        if target.is_symlink() or target.parent.is_symlink() or not project.resolve().is_relative_to(self.root.resolve()):
            raise ApiError(403, "Percorso bozza non valido.")
        if not (project / "arrangements" / f"{version}.json").is_file():
            raise ApiError(404, "Versione non trovata.")
        return target

    def r_bozza(self, q: dict) -> dict:
        path = self._draft_file(q)
        return {"bozza": self._read_draft(path)}

    @staticmethod
    def _read_draft(path: Path) -> dict | None:
        current = F.read_json(path) if path.exists() else None
        if current is None and path.exists() and path.stat().st_size:
            raise ApiError(409, "Bozza illeggibile. Conservo il file precedente.")
        return current

    def r_scrivi_bozza(self, q: dict, b: Any) -> dict:
        data = self._obj(b)
        if "bozza" not in data or "precedente" not in data:
            raise ApiError(400, "Manca la bozza o il riferimento precedente.")
        draft = data["bozza"]
        if draft is not None:
            draft = self._obj(draft)
            if (draft.get("schema") != "roccia.studio.draft/1" or draft.get("versione") != data.get("versione")
                    or not isinstance(draft.get("id"), str) or not draft["id"]
                    or not isinstance(draft.get("modificato"), (float, int))
                    or not isinstance(self._obj(draft.get("arrangement")).get("tracks"), list)):
                raise ApiError(400, "Bozza non valida.")
        with F._io_lock:
            path = self._draft_file(data)
            current = self._read_draft(path)
            if current is not None and (not isinstance(current, dict) or not current.get("id")):
                raise ApiError(409, "Conservo il file precedente.")
            if (current or {}).get("id") != data["precedente"]:
                raise ApiError(409, "La bozza è cambiata in un’altra sessione.")
            if draft is None:
                path.unlink(missing_ok=True)
            else:
                F.write_json_atomic(path, draft, indent=None)
        return {"ok": True}

    def r_stato_studio(self, q: dict) -> dict:
        if not self.root.is_dir():
            return {"schema": F.STATE_SCHEMA}
        return F.read_state(self.root)

    def r_scrivi_stato_studio(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        self._need_folder()
        return F.write_state(self.root, b)

    def r_registro(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        self._need_folder()
        F.append_log(self.root, b)
        return {"ok": True}

    # ------------------------------------------------------------------------------------------ recording
    def r_registrazione(self, q: dict, body: bytes) -> dict:
        pdir = self._project(q.get("p"))
        if not body:
            raise ApiError(400, "La registrazione è vuota")
        try:
            import soundfile as sf

            from ..core.audio import SR, resample, to_stereo
            from ..fx._io import write_part
        except ImportError as e:
            raise ApiError(501, "Registrare non è disponibile su questa installazione", str(e)) from None
        try:
            data, sr = sf.read(io.BytesIO(body), dtype="float64", always_2d=True)
        except Exception as e:
            raise ApiError(400, "Il file non è un WAV leggibile", str(e)) from None
        if data.shape[0] == 0:
            raise ApiError(400, "La registrazione è vuota")
        params = {"nome": F.safe_name(q.get("nome"), "registrazione"),
                  "sample_rate_in": int(sr), "canali_in": int(data.shape[1])}
        if q.get("capture"):
            try:
                capture = json.loads(q["capture"])
                start, stop, bpm = (capture[k] for k in ("from", "to", "bpm"))
                if not (0 <= start < stop and 0 < bpm and all(math.isfinite(v) for v in (start, stop, bpm))
                        and math.isclose(capture["start_s"], start * 240 / bpm, abs_tol=1e-8)
                        and capture["frames"] == len(data) and capture["sample_rate"] == sr):
                    raise ValueError
                params["capture"] = {k: capture[k] for k in ("version", "bpm", "from", "to", "start_s",
                                                              "frames", "sample_rate")}
            except (TypeError, KeyError, ValueError, OverflowError):
                raise ApiError(400, "Posizione della registrazione non valida") from None
        data = to_stereo(data.T)          # one copy at a time: a long take is hundreds of MB
        x = resample(data, int(sr), SR)
        del data
        with F.new_part(pdir / "parts", params["nome"]) as out:
            res = write_part(x, str(out), "studio-record",
                             params,
                             [{"id": f"studio-record:{out.name}", "licence": "user-declared:own-recording",
                               "music_use": "free", "credit": "", "redistributable": True,
                               "note": "own recording, made by the user in Roccia MCP"}])
        return {"file": f"parts/{out.name}", "durata_s": res["duration_s"]}

    # ------------------------------------------------------------------------------------------ ideas by voice
    def _idea(self, b: dict) -> tuple[Path, int, float | None, str | None]:
        pdir = self._project(b.get("p"))
        n, bpm, key = b.get("n"), b.get("bpm"), str(b.get("tonalita") or "").strip() or None
        if type(n) is not int or n < 1:
            raise ApiError(400, "Scegli un’idea registrata")
        if bpm is not None and (type(bpm) not in (int, float) or not 40 <= bpm <= 240):
            raise ApiError(400, "Il BPM deve essere tra 40 e 240")
        if key:
            from ..core.notes import parse_key
            try:
                parse_key(key)
            except ValueError:
                raise ApiError(400, "Tonalità non riconosciuta. Prova A minor o G major") from None
        return pdir, n, bpm, key

    def r_idea(self, q: dict, body: bytes) -> dict:
        from . import voice_ideas
        pdir = self._project(q.get("p"))
        if not body:
            raise ApiError(400, "La registrazione è vuota")
        try:
            click = json.loads(q["click"]) if q.get("click") else None
            res = voice_ideas.store(pdir, body, click)
        except ValueError:
            raise ApiError(400, "Dati del clic non validi") from None
        except RocciaError as e:
            raise ApiError(400, "Registrazione non salvata", self.scrub(e)) from None
        F.append_log(self.root, {"azione": "idea", "progetto": F.rel_of(self.root, pdir), **res})
        return res

    def r_idee(self, q: dict) -> dict:
        from . import voice_ideas
        return {"idee": voice_ideas.listing(self._project(q.get("p")))}

    def r_ascolta_idea(self, q: dict, b: Any) -> dict:
        from . import voice_ideas
        pdir, n, bpm, key = self._idea(self._obj(b))
        # listen() takes the machine-wide lock itself, and only while it transcribes the words
        return self.jobs.submit("idea", F.rel_of(self.root, pdir),
                                lambda: voice_ideas.analyse(pdir, n, bpm=bpm, key=key), heavy=False, label=f"idea {n}")

    def r_bozza_idea(self, q: dict, b: Any) -> dict:
        from . import voice_ideas
        b = self._obj(b)
        pdir, n, bpm, key = self._idea(b)
        roles = b.get("ruoli") or {}
        if not isinstance(roles, dict) or not all(str(k).isdigit() and v in ("lead", "bass") for k, v in roles.items()):
            raise ApiError(400, "Ruoli delle parti cantate non validi")
        try:
            res = voice_ideas.draft(pdir, n, genre=str(b.get("genere") or "").strip() or None, bpm=bpm, key=key,
                                    choices={"roles": roles} if roles else None, save=True)
        except RocciaError as e:
            raise ApiError(409, "Non riesco a creare la base", self.scrub(e)) from None
        self.projects.invalidate()
        F.append_log(self.root, {"azione": "bozza da voce", "progetto": F.rel_of(self.root, pdir), "a": res["version"], "idea": n})
        return {"versione": res["version"], "bozza": {k: res[k] for k in (
            "bpm", "key", "genre", "bars", "tracks", "from_voice", "added", "assumptions", "next", "warnings")}}

    # ------------------------------------------------------------------------------------------ library
    def r_suoni(self, q: dict) -> dict:
        try:
            return library.search(q.get("q"), q.get("categoria"), q.get("ruolo"), q.get("tipo"), q.get("genere"),
                                  _int(q.get("limite"), 60, 1, 500))
        except Exception as e:
            raise ApiError(500, "La ricerca non è riuscita", self.scrub(e)) from None

    def r_mappa(self, q: dict) -> dict:
        # Match the spectral features used by the local MCP variation planner.
        return library.sound_map(q.get("categoria"), q.get("ruolo"), q.get("q"),
                                 _int(q.get("limite"), 400, 1, 20000), include_bands=True)

    def r_simili(self, q: dict) -> dict:
        ref = q.get("ref")
        if not ref:
            raise ApiError(400, "Manca il suono (ref)")
        r = library.similar(ref, _int(q.get("limite"), 12, 1, 200))
        if r is None:
            raise ApiError(404, "Suono non trovato nella libreria (i simili valgono solo per i suoni della libreria)")
        return r

    def r_categorie(self, q: dict) -> dict:
        return library.categories()

    # ------------------------------------------------------------------------------------------ jobs
    def r_esporta(self, q: dict, b: Any) -> dict:
        """Use V5's audited delivery path, with a new destination for every export."""
        import tempfile
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        p = F.rel_of(self.root, pdir)
        v = b.get("versione")
        version = next((item for item in F.list_versions(pdir) if item["nome"] == v), None)
        if not version or not version["render"]:
            raise ApiError(400, "Prima prepara il render della versione da esportare")
        rd = pdir / version["render"]["dir"]
        if not (rd / "mix.wav").is_file():
            raise ApiError(400, "Per esportare serve un render WAV")
        path = pdir / version["file"]
        arr = read_json(path, {})
        meta = read_json(pdir / "project.json", {})

        def job() -> dict:
            from ..export.deliver import export_track
            parent = pdir / "export"
            parent.mkdir(exist_ok=True)
            # A copied project can still carry absolute paths to the old folder in report.json.
            # Use local audio and a private copy of the report for the licence and MIDI lookup.
            with tempfile.TemporaryDirectory(dir=parent, prefix=".studio-") as tmp:
                work = Path(tmp)
                try:
                    os.link(rd / "mix.wav", work / "mix.wav")
                except OSError:
                    shutil.copyfile(rd / "mix.wav", work / "mix.wav")
                if (rd / "stems").is_dir():
                    shutil.copytree(rd / "stems", work / "stems", copy_function=shutil.copyfile)
                report = read_json(rd / "report.json", {})
                report.update(project_dir=str(pdir), arrangement=str(path))
                F.write_json_atomic(work / "report.json", report)
                result = export_track(str(work), str(work / "out"), arr.get("title") or meta.get("title") or pdir.name,
                                      arr.get("genre") or meta.get("genre") or "mix", float(arr["bpm"]),
                                      arrangement=str(path), stems=True, daw_pack=True)
                if result["audit"].get("available") is False:
                    raise ValueError("Impossibile verificare le licenze")
                dest = parent / v
                n = 1
                while dest.exists():
                    n += 1
                    dest = parent / f"{v}-{n}"
                (work / "out").rename(dest)
            return {"versione": v, "cartella": F.rel_of(pdir, dest), "file": len(result["files"]),
                    "avvisi": [self.scrub(w) for w in result["warnings"]]}

        return self.jobs.submit("esporta", p, job, heavy=True, label=f"esporta {v}")

    def r_render(self, q: dict, b: Any) -> dict:
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        v = b.get("versione")
        if not isinstance(v, str) or v.lower() in (".", "..", "live") or not re.fullmatch(r"[\w.\-]+", v):
            raise ApiError(400, "Versione non valida")
        arr_path = pdir / "arrangements" / f"{v}.json"
        if not arr_path.is_file():
            raise ApiError(404, "Versione non trovata")
        out_dir = pdir / "renders" / v
        p = F.rel_of(self.root, pdir)
        root = self.root
        checked = "source_bytes_sha256" in b

        def verify():
            if not checked:
                return
            from .master_files import _digest
            source = b["source_bytes_sha256"]
            if not isinstance(source, str) or not re.fullmatch(r"[a-f0-9]{64}", source) or not re.fullmatch(r"v[1-9][0-9]*", v):
                raise ApiError(400, "Verifica la versione scelta.")
            if root != self.root or self._master_project(p) != pdir or arr_path.is_symlink() or _digest(arr_path) != source:
                raise ApiError(409, "Il progetto è cambiato. Riapri la versione.")
            if out_dir.parent.is_symlink() or out_dir.is_symlink():
                raise ApiError(403, "Destinazione del master non valida.")

        verify()
        if checked and not F.recover_render(out_dir):
            raise ApiError(409, "Il render di questa versione è già in corso.")
        if checked and out_dir.exists():
            raise ApiError(409, "La cartella del master esiste già. Conserva i file e scegli una nuova versione.")

        def job() -> dict:
            from ..engine.render import render
            # Only publish a complete render. The page polls while ffmpeg is still writing.
            # Keep previous mixes intact, even if the same version was queued twice.
            verify()
            F.recover_render(out_dir)
            previous = F._render_info(pdir, out_dir)
            if previous:
                return {"versione": v, "render": previous, "avvisi": ["Il mix di questa versione è già pronto."]}
            with F.rendering(out_dir, fresh=checked):
                r = render(str(arr_path), str(out_dir), variant="normal", project_dir=str(pdir), stems=True)
                verify()
            return {"versione": v, "render": F._render_info(pdir, out_dir),
                    "avvisi": [self.scrub(w) for w in (r.get("warnings") or [])]}
        # engine.render.render takes heavy_job("render") itself
        from .jobs import ProjectBusy
        try:
            return self.jobs.submit("render", p, job, heavy=False, label=f"render {v}", require_idle=checked)
        except ProjectBusy:
            raise ApiError(409, "Attendi la fine del lavoro in corso su questo brano.") from None

    def r_scolpisci(self, q: dict, b: Any) -> dict:
        """Effects on the wave: {"p", "ref", "nome", "taglio"?: {"inizio_s", "fine_s"}, "catena"?: [{"effetto",
        "parametri"}] | "effetto" + "parametri"} -> Job; result {"file": "parts/<nome>.wav", "durata_s"}."""
        from . import sculpt as SC
        b = self._obj(b)
        pdir = self._project(b.get("p"))
        ref = b.get("ref")
        if not isinstance(ref, str) or not ref.strip():
            raise ApiError(400, "Manca il suono da scolpire (ref)")
        try:
            catena = SC.parse_chain(b)
            taglio = SC.parse_cut(b.get("taglio"))
        except SC.SculptError as e:
            raise ApiError(400, str(e)) from None
        if not catena and not taglio:
            raise ApiError(400, "Scegli almeno un effetto o un taglio")
        if ref.startswith(LIB_PREFIXES):
            if "\\" in ref or ".." in ref.split("/"):
                raise ApiError(403, "Riferimento al suono non permesso")
            source, label = ref, ref
        else:
            source = self._sound_path({"ref": ref, "p": b.get("p")})
            label = F.rel_of(pdir, source) if F.inside(pdir, source) else F.rel_of(self.root, source)
        first = catena[0]["effetto"] if catena else "taglio"
        stem = F.safe_name(b.get("nome"), first.replace("_", "-"))
        meta = read_json(pdir / "project.json", {})
        meta = meta if isinstance(meta, dict) else {}
        bpm = meta.get("bpm") if isinstance(meta.get("bpm"), (int, float)) else None
        p = F.rel_of(self.root, pdir)

        def job() -> dict:
            with F.new_part(pdir / "parts", stem) as out:      # the effects may take a while
                r = SC.sculpt(source, label, catena, taglio, bpm, str(out))
            return {"file": f"parts/{out.name}", "durata_s": r.get("duration_s")}
        # the effects run in memory (not through fx_apply), so the queue takes heavy_job for the whole job
        return self.jobs.submit("scolpisci", p, job, heavy=True, label=f"scolpisci {first}")

    def r_lavori(self, q: dict) -> dict:
        jobs = self.jobs.list()
        if q.get("senza_idee") == "1":
            jobs = [job for job in jobs if job.get("tipo") != "idea"]
        return {"lavori": jobs}

    # ------------------------------------------------------------------------------------------ changes
    def r_cambiamenti(self, q: dict) -> dict:
        snap = F.snapshot(self.root, self.projects.get(self.root)) if self.root.is_dir() else {}
        h = hashlib.blake2s(digest_size=9)
        h.update(str(self.root).encode())
        for k in sorted(snap):
            h.update(f"{k}\0{snap[k]}\n".encode())
        token = h.hexdigest()
        dopo = q.get("dopo")
        with self._tlock:
            old = self._tokens.get(dopo) if dopo else None
            self._tokens[token] = (str(self.root), snap)
            self._tokens.move_to_end(token)
            while len(self._tokens) > 64:
                self._tokens.popitem(last=False)
        if not dopo:
            return {"token": token, "cambiati": []}
        if old is None:
            return {"token": token, "cambiati": [], "reset": True}
        if old[0] != str(self.root):
            return {"token": token, "cambiati": [], "reset": True}
        return {"token": token, "cambiati": F.diff_snapshots(old[1], snap)}

    # ------------------------------------------------------------------------------------------ interface copy
    def r_copia_interfaccia(self, q: dict, b: Any) -> dict:
        self._need_folder()
        dst = self.root / "interfaccia"
        n = 0
        for dirpath, dirs, files in os.walk(WEB_DIR):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d != "__pycache__"]
            for f in files:
                if f.startswith("."):
                    continue
                src = Path(dirpath) / f
                target = dst / src.relative_to(WEB_DIR)
                if target.exists():
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, target)
                n += 1
        return {"copiati": n}
