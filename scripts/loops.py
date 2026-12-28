#!/usr/bin/env python3
"""Roccia MCP · file bridge. Run from the project's parent, without HTTP or an AI client."""
from __future__ import annotations

import argparse
import contextlib
import datetime
import json
import math
import os
import re
import shutil
import signal
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENGINE = HERE if (HERE / "src").is_dir() else HERE.parent
ROOT = ENGINE.parent if ENGINE.name == "motore" else Path.cwd()
REQUEST_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
VERSION = re.compile(r"v[1-9][0-9]*")


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def inside(root, name):
    """The bridge accesses only the selected studio and its immediate project files."""
    path = root / name
    if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink():
        raise ValueError("Percorso esterno alla cartella di lavoro.")
    return path


def studio():
    area = inside(ROOT, ".studio")
    if not area.is_dir():
        raise ValueError("Apri prima la cartella di Roccia MCP nel browser.")
    return area


def project(name):
    if not isinstance(name, str) or not re.fullmatch(r"progetti/[^./\\][^/\\]*", name):
        raise ValueError("Indica il progetto come progetti/nome.")
    path = inside(ROOT, name)
    if not inside(path, "project.json").is_file():
        raise ValueError("Progetto non trovato.")
    return path


def version_file(path, version):
    if not VERSION.fullmatch(version):
        raise ValueError("Indica una versione come v14.")
    dest = inside(inside(path, "arrangements"), version + ".json")
    if not dest.is_file():
        raise ValueError("Versione non trovata nel progetto.")
    return dest


def atomic(path, obj, previous=None):
    """Compare again immediately before publication, including writes by the browser."""
    with tempfile.NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(obj, f, ensure_ascii=False, indent=1)
            f.write("\n")
            f.flush()
            if previous is not None and path.read_bytes() != previous:
                return False
            os.replace(tmp, path)
            return True
        finally:
            tmp.unlink(missing_ok=True)


@contextlib.contextmanager
def lock(area, name, exclusive=False):
    # This bridge ships with the macOS launcher. Writers coordinate on a stable
    # sidecar, because replacing richieste.json also changes its inode.
    import fcntl
    with inside(area, name).open("a") as fp:
        try:
            fcntl.flock(fp, fcntl.LOCK_EX | (fcntl.LOCK_NB if exclusive else 0))
        except BlockingIOError:
            raise ValueError("Monitor già attivo in questa cartella.") from None
        yield


def requests(area):
    path = inside(area, "richieste.json")
    raw = path.read_bytes() if path.exists() else b'{"richieste":[]}'
    doc = json.loads(raw)
    if not isinstance(doc, dict) or not isinstance(doc.get("richieste"), list):
        raise ValueError("Formato della coda richieste non valido.")
    return path, raw, doc


def opened(doc):
    return [r for r in doc["richieste"] if isinstance(r, dict) and r.get("stato") == "aperta"
            and isinstance(r.get("id"), str) and REQUEST_ID.fullmatch(r["id"])]


def lookup(doc, rid):
    matches = [r for r in doc["richieste"] if isinstance(r, dict) and r.get("id") == rid]
    if len(matches) != 1 or matches[0].get("stato") != "aperta":
        raise ValueError("Richiesta mancante, duplicata o non più aperta.")
    return matches[0]


def watch(area):
    def stop(*_):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)
    live = inside(area, "claude-live.json")
    with lock(area, ".loops-watch.lock", exclusive=True):
        known = set()
        beat = 0.0
        try:
            while True:
                if time.monotonic() >= beat:
                    atomic(live, {"attivo": True, "ts": int(time.time())})
                    beat = time.monotonic() + 10
                try:
                    pending = opened(requests(area)[2])
                except (json.JSONDecodeError, UnicodeDecodeError, FileNotFoundError):
                    # Some editors temporarily truncate the file during a save.
                    time.sleep(1)
                    continue
                now = set()
                for row in pending:
                    rid = row["id"]
                    if rid not in known and rid not in now:
                        emit({"id": rid, "promemoria": "Roccia MCP · leggi con status e verifica che sia ancora aperta."})
                    now.add(rid)
                known = now
                time.sleep(1)
        finally:
            atomic(live, {"attivo": False, "ts": 0})


def status(area, rid):
    doc = requests(area)[2]
    items = [lookup(doc, rid)] if rid else opened(doc)
    path = inside(area, "stato.json")
    state = json.loads(path.read_bytes()) if path.exists() else {}
    return {"richieste": items, "vista_corrente": {k: state.get(k) for k in
            ("progetto", "versione", "vista", "selezione", "in_ascolto")}}


def reply(area, rid, text, version):
    if not text.strip() or len(text) > 500:
        raise ValueError("Risposta richiesta, massimo 500 caratteri.")
    with lock(area, ".loops-reply.lock"):
        for _ in range(5):
            path, raw, doc = requests(area)
            row = lookup(doc, rid)
            if version:
                version_file(project(row.get("progetto")), version)
                base = row.get("versione") or ""
                if VERSION.fullmatch(base) and int(version[1:]) <= int(base[1:]):
                    raise ValueError("La proposta richiede una versione nuova.")
            row.update(stato="fatta", risposta=text.strip(), versione_risposta=version,
                       aggiornata=datetime.datetime.now().isoformat(timespec="seconds"))
            if atomic(path, doc, raw):
                return {"id": rid, "stato": "fatta", "versione_risposta": version}
    raise ValueError("Coda modificata contemporaneamente. Rileggi con status e riprova.")


def configure_engine():
    sys.path.insert(0, str(ENGINE / "src"))
    for var, subdir in (("ROCCIA_MUSIC_HOME", "home"), ("ROCCIA_MUSIC_PACKS", "packs")):
        if (ENGINE / subdir).is_dir():
            os.environ[var] = str(ENGINE / subdir)


def production(args):
    p = project(args.project)
    configure_engine()
    if args.cmd == "versione":
        from roccia_music.engine import arrangement
        from roccia_music.studio.folder import list_versions, write_new_version
        inside(p, "arrangements")
        arr = json.loads(inside(ROOT, args.file).read_bytes())
        if not isinstance(arr, dict) or not isinstance(arr.get("meta", {}), dict):
            raise ValueError("Arrangiamento non valido.")
        arr.pop("_loaded", None)
        arr.setdefault("meta", {}).pop("studio", None)
        check = arrangement.validate(arrangement.load(arr, str(p)), str(p))
        if check["errors"]:
            raise ValueError(" · ".join(check["errors"][:5]))
        base = getattr(args, "base", None)
        separate = getattr(args, "new_variant", False)
        if base:
            version_file(p, base)
        elif not separate:
            # Older clients supply a proposal copied from a numbered revision. Use an
            # unambiguous source only. Never infer lineage from the proposal's title.
            rows = [r for r in list_versions(p) if r.get("variant")]
            origin = arr["meta"].get("roccia_variant")
            if rows:
                matching = [r for r in rows if r["variant"] == origin]
                if len(matching) == 1:
                    base = matching[0]["nome"]
                elif len(rows) == 1 and origin is None:
                    base = rows[0]["nome"]
                else:
                    raise ValueError("Indica la versione di partenza con --base vN o usa --new-variant.")
        version, _ = write_new_version(p, arr, base=base, new_variant=separate or base is None)
        return {"versione": version, "variant": arr["meta"]["roccia_variant"], "avvisi": check["warnings"]}
    version = args.version
    src = version_file(p, version)
    if args.cmd == "voce":
        from roccia_music.engine.vocal_finish import vocal_finish
        return vocal_finish(str(src), style=args.style, bars=args.bars,
                            voice_ids=args.voice, backing_ids=args.backing)
    target = inside(inside(p, "renders"), version)
    if args.cmd == "render":
        from roccia_music.engine.render import render
        from roccia_music.studio.folder import rendering
        with rendering(target, fresh=True):
            result = render(str(src), str(target), project_dir=str(p), stems=True)
        return {"versione": version, "cartella": f"renders/{version}", "avvisi": result["warnings"]}
    # Reuse the studio's audited DAW export (including unique destination selection).
    from roccia_music.studio.api import Studio
    inside(p, "export")
    app = Studio(ROOT, configured=True)
    job = app.r_esporta({}, {"p": args.project, "versione": version})
    app.jobs.wait()
    done = app.jobs.get(job["id"])
    if done["stato"] != "fatto":
        raise ValueError(done["errore"] or "Esportazione non riuscita.")
    return done["risultato"]


def metadata(name, category, midi):
    if not isinstance(name, str) or not name.strip() or len(name) > 160:
        raise ValueError("Nome richiesto, massimo 160 caratteri.")
    if not isinstance(category, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", category):
        raise ValueError("Usa una categoria breve, per esempio kick, bass, synth o fx.")
    if midi is not None and (type(midi) not in (int, float) or not 0 <= midi <= 127):
        raise ValueError("La nota di base deve essere un numero MIDI da 0 a 127.")
    return {"name": name.strip(), "category": category, "root_midi": midi}


def provenance(sources):
    from roccia_music.sounds.policy import PACK_ALLOWED, music_use_for
    if not isinstance(sources, list) or not sources:
        raise ValueError("Indica almeno una fonte e la relativa licenza.")
    uses = []
    for row in sources:
        lic = row.get("licence") if isinstance(row, dict) else None
        if not isinstance(lic, str) or not (row.get("file") or row.get("id") or row.get("ref")):
            raise ValueError("Fonte o licenza mancante.")
        if lic not in {"user-declared:own-recording", "user-declared:ours"} and lic.removeprefix("user-declared:") not in PACK_ALLOWED:
            raise ValueError("Licenza assente o non ammessa.")
        use = music_use_for(lic)
        if use != "free" and not str(row.get("credit") or "").strip():
            raise ValueError("Aggiungi i crediti richiesti dalla licenza.")
        if row.get("music_use", use) != use:
            raise ValueError("Dichiarazione d’uso incoerente con la licenza.")
        uses.append(use)
    return max(uses, key=("free", "attribution", "share-alike").index)


def features(path):
    # Keep index rebuilds bounded. Evaluate hue from a short high-energy excerpt.
    import numpy as np
    import soundfile as sf
    with sf.SoundFile(path) as audio:
        if audio.format not in {"WAV", "WAVEX"} or audio.channels not in (1, 2) or not audio.frames:
            raise ValueError("Serve un WAV mono o stereo.")
        duration = audio.frames / audio.samplerate
        excerpt = audio.read(min(audio.frames, audio.samplerate), always_2d=True)
        if not np.isfinite(excerpt).all():
            raise ValueError("Campioni non validi.")
        anchor = int(np.argmax(np.abs(excerpt))) // audio.channels
        data = excerpt[max(0, anchor - 2048):anchor + 6144]
        power = np.abs(np.fft.rfft(data * np.hanning(len(data))[:, None], axis=0)).sum(axis=1)
        hz = np.fft.rfftfreq(len(data), 1 / audio.samplerate)
        centroid = float(power @ hz / max(power.sum(), 1e-10))
    return duration, centroid


def library_row(wav, previous):
    from roccia_music.engine.arrangement import LOOP_REF
    rel = "suoni-miei/loops/" + wav.name
    if not LOOP_REF.fullmatch("../../" + rel) or wav.is_symlink() or not wav.is_file():
        raise ValueError("Nome WAV non valido.")
    man = json.loads(inside(wav.parent, wav.stem + ".roccia.json").read_bytes())
    if not isinstance(man, dict) or man.get("schema") != "roccia.part/1" or not isinstance(man.get("params"), dict):
        raise ValueError("Manifest non riconosciuto.")
    params = man["params"]
    meta = metadata(params.get("name"), params.get("category"), params.get("root_midi"))
    if man.get("generator") == "roccia-cinematic":
        from roccia_music.core.errors import LicenceError
        from roccia_music.sounds.generated import _rights
        try:
            rights = _rights(man.get("sources"))
        except LicenceError as exc:
            raise ValueError(str(exc)) from exc
    else:
        rights = {"music_use": provenance(man.get("sources")),
                  "licence": " · ".join(dict.fromkeys(r["licence"] for r in man["sources"])),
                  "credit": " · ".join(dict.fromkeys(str(r["credit"]) for r in man["sources"] if r.get("credit")))}
    duration, centroid = features(wav)
    # Match the dark/bright and short/long axes of the local constellation.
    x = .1 + .8 * min(1., math.log1p(centroid / 50) / math.log(201))
    y = .1 + .8 * min(1., math.log1p(duration / .035) / math.log(401))
    # Preserve browser labels, tags and synthesis controls across a CLI reindex.
    ref = "../../" + rel
    extra = {}
    if man.get("generator") in ("loops-browser", "roccia-cinematic"):
        extra = {**previous.get(ref, {}), **params}
        for key in ("x", "y"):
            if type(extra.get(key)) not in (int, float) or not .1 <= extra[key] <= .9:
                extra.pop(key, None)
        x, y = extra.get("x", x), extra.get("y", y)
    return {**extra, **meta, "ref": ref, "file": rel, "role": extra.get("role") or meta["category"], "kind": "oneshot",
            "description": extra.get("description") or meta["name"], "duration_s": round(duration, 6), **rights,
            "redistributable": False, "x": round(x, 6), "y": round(y, 6)}


def import_wav(folder, args):
    from roccia_music.engine.project import slugify
    src = Path(args.file).expanduser().resolve(strict=True)
    if src.suffix.lower() != ".wav":
        raise ValueError("Sono accettati soltanto file WAV.")
    features(src)
    params = metadata(args.name, args.category, args.root_midi)
    if not args.source.strip():
        raise ValueError("Documenta la provenienza con --source.")
    params["origin"] = args.source.strip()
    original = src.with_suffix(".roccia.json")
    if original.exists():
        doc = json.loads(original.read_bytes())
        if not isinstance(doc, dict) or doc.get("schema") != "roccia.part/1":
            raise ValueError("Il manifest originale non è valido.")
        sources = doc.get("sources")
        if args.licence or args.credit:
            raise ValueError("Il WAV ha già un manifest. Ometti --licence e --credit per conservare le fonti originali.")
    else:
        if not args.licence:
            raise ValueError("Il WAV non ha un manifest. Indica la licenza documentata con --licence.")
        sources = [{"id": "loops:" + args.source.strip(), "licence": args.licence,
                    "credit": args.credit.strip(), "redistributable": False}]
    provenance(sources)
    payload = {"schema": "roccia.part/1", "generator": "loops-import", "params": params, "sources": sources}
    base = slugify(params["name"])[:72]
    dest = folder / (base + ".wav")
    seq = 1
    while dest.exists() or dest.with_suffix(".roccia.json").exists():
        seq += 1
        dest = folder / f"{base}-{seq}.wav"
    # Publish both completed files without replacing a concurrent browser import.
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        data, manifest = Path(temp) / "clip.wav", Path(temp) / "clip.roccia.json"
        shutil.copyfile(src, data)
        manifest.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
        os.link(manifest, dest.with_suffix(".roccia.json"))
        try:
            os.link(data, dest)
        except OSError:
            dest.with_suffix(".roccia.json").unlink()
            raise
    return "../../suoni-miei/loops/" + dest.name


def library(args):
    configure_engine()
    folder = inside(inside(ROOT, "suoni-miei"), "loops")
    folder.mkdir(parents=True, exist_ok=True)
    with lock(folder, ".loops-library.lock"):
        added = import_wav(folder, args) if args.cmd == "add" else None
        index = inside(folder, "indice.json")
        previous = {}
        if index.is_file():
            try:
                doc = json.loads(index.read_bytes())
            except (UnicodeDecodeError, json.JSONDecodeError):
                doc = {}
            if isinstance(doc, dict) and doc.get("schema") == "roccia.library/1" and isinstance(doc.get("suoni"), list):
                previous = {s["ref"]: s for s in doc["suoni"] if isinstance(s, dict) and isinstance(s.get("ref"), str)}
        sounds, skipped = [], []
        for path in sorted(folder.glob("*.wav")):
            try:
                sounds.append(library_row(path, previous))
            except (OSError, ValueError, RuntimeError) as exc:
                skipped.append({"file": path.name, "motivo": str(exc)})
        atomic(index, {"schema": "roccia.library/1", "suoni": sounds})
        if added and not any(s["ref"] == added for s in sounds):
            raise ValueError("WAV copiato ma non indicizzato. Controlla gli avvisi di library.")
        return {"indice": "suoni-miei/loops/indice.json", "totale": len(sounds), "ref": added, "esclusi": skipped}


def main():
    parser = argparse.ArgumentParser(description="Roccia MCP · richieste e produzione locale")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("watch", help="Segnala gli ID aperti a Monitor")
    sub.add_parser("status", help="Leggi richieste aperte e selezione").add_argument("id", nargs="?")
    answer = sub.add_parser("reply", help="Rispondi a una richiesta aperta")
    answer.add_argument("id")
    answer.add_argument("testo")
    answer.add_argument("--versione")
    for cmd in ("versione", "render", "export"):
        p = sub.add_parser(cmd)
        p.add_argument("project")
        p.add_argument("file" if cmd == "versione" else "version")
        if cmd == "versione":
            p.add_argument("--base", help="File di partenza nel progetto, per esempio v3")
            p.add_argument("--new-variant", action="store_true", help="Apri una variante musicale con la sua prima revisione")
    voice = sub.add_parser("voce", help="Analizza le voci e suggerisci dove alleggerire la base, senza modifiche")
    voice.add_argument("project")
    voice.add_argument("version")
    voice.add_argument("--style", choices=("auto", "pop", "rap", "reggaeton", "intimate"), default="auto")
    voice.add_argument("--bars", type=int, nargs=2, metavar=("DA", "A"))
    voice.add_argument("--voice", action="append", help="ID della voce, ripetibile")
    voice.add_argument("--backing", action="append", help="ID di una traccia di accompagnamento, ripetibile")
    sub.add_parser("library", help="Aggiorna l’indice dei suoni di Roccia MCP")
    add = sub.add_parser("add", help="Importa una copia WAV con provenienza e licenza")
    add.add_argument("file")
    add.add_argument("--name", required=True)
    add.add_argument("--category", required=True)
    add.add_argument("--root-midi", type=int)
    add.add_argument("--source", required=True)
    add.add_argument("--licence")
    add.add_argument("--credit", default="")
    args = parser.parse_args()
    if args.cmd in {"library", "add"}:
        emit(library(args))
    elif args.cmd == "watch":
        watch(studio())
    elif args.cmd == "status":
        emit(status(studio(), args.id))
    elif args.cmd == "reply":
        emit(reply(studio(), args.id, args.testo, args.versione))
    else:
        emit(production(args))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        print(f"Roccia MCP · {exc}", file=sys.stderr)
        sys.exit(1)
