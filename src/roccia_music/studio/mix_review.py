"""Small Italian listening notes tied to the exact bytes of a saved Studio arrangement."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from ..core.errors import RocciaError
from . import folder
from .config import read_json, write_json_atomic

SCHEMA = "roccia.mix-review/1"
VERSION = re.compile(r"v[1-9][0-9]*")
HOLDS = {
    "locked": "Controlli bloccati",
    "auto": "Auto attivo o già incorporato",
    "printed_or_edited": "Modifiche della sorgente da preservare",
    "check_parallel_layers": "Sorgente in parallelo su più tracce",
    "review_existing_sidechain": "Sidechain già presente",
    "review_existing_processing": "Trattamento già presente",
    "check_source_first": "Verifica prima la sorgente",
}


class Changed(RocciaError):
    def __init__(self):
        super().__init__("La versione su disco è cambiata. Riaprila prima di ripetere il controllo.")


def _bytes(root, version):
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise RocciaError("Scegli una versione numerata.")
    path = root / "arrangements" / f"{version}.json"
    if path.parent.is_symlink() or path.is_symlink() or not path.is_file() or path.stat().st_size > 32 * 1024**2:
        raise RocciaError("Arrangiamento non disponibile.")
    return path.read_bytes()


def snapshot(root, version, expected=None):
    raw = _bytes(root, version)
    digest = hashlib.sha256(raw).hexdigest()
    if expected is not None and digest != expected:
        raise Changed()
    score = json.loads(raw.decode("utf-8"))
    if not isinstance(score, dict) or score.get("schema") != "roccia.arrangement/1" or not score.get("tracks"):
        raise RocciaError("Scegli una versione salvata con almeno una traccia.")
    return score, digest


def verify(root, review):
    if hashlib.sha256(_bytes(root, review["version"])).hexdigest() != review["sha256"]:
        raise Changed()


def publish_review(root, review):
    """Only our own report may be replaced. The browser has no write route."""
    if review.get("schema") != SCHEMA or not VERSION.fullmatch(review.get("version", "")):
        raise RocciaError("Diagnosi non valida.")
    relative = Path(".studio") / "diagnosi" / (review["version"] + ".json")
    target = root / relative
    with folder._io_lock:
        if any(p.is_symlink() for p in (target.parent.parent, target.parent, target)):
            raise RocciaError("Collegamento non permesso nella cartella della diagnosi.")
        if target.exists():
            old = read_json(target) if target.is_file() and target.stat().st_size <= 1024**2 else None
            if not isinstance(old, dict) or old.get("schema") != SCHEMA or old.get("version") != review["version"]:
                raise RocciaError("Il percorso della diagnosi contiene già un altro file.")
        verify(root, review)
        write_json_atomic(target, review)
    return relative.as_posix()


def review_request(studio, body):
    """Accept only a server-relative project, a saved version and its byte digest."""
    from .api import ApiError
    from .diagnosis import diagnose

    if (set(body) != {"p", "versione", "sha256"} or not isinstance(body["versione"], str)
            or not VERSION.fullmatch(body["versione"]) or not isinstance(body["sha256"], str)
            or not re.fullmatch("[a-f0-9]{64}", body["sha256"])):
        raise ApiError(400, "Indica il progetto, la versione salvata e la sua impronta.")
    try:
        project = folder.safe_path(studio, body["p"])
        root = studio.resolve()
        if project.resolve() != root / project.relative_to(studio) or any(
            (project / p).is_symlink() for p in ("project.json", "arrangements", f"arrangements/{body['versione']}.json")
        ):
            raise ApiError(403, "Il progetto deve essere nella cartella dello studio.")
        if not (project / "project.json").is_file() or not (project / "arrangements" / (body["versione"] + ".json")).is_file():
            raise ApiError(404, "Brano o versione non trovati.")
        data = diagnose(project, body["versione"], expected_sha256=body["sha256"], studio_root=root)
        return data["review"]
    except folder.PathError:
        raise ApiError(403, "Percorso del progetto non consentito.") from None
    except Changed as exc:
        raise ApiError(409, str(exc)) from None
    except (RocciaError, OSError, ValueError, TypeError, ArithmeticError, LookupError, AttributeError, RuntimeError):
        raise ApiError(422, "Non riesco ad analizzare questa versione. Controlla l’arrangiamento e i file audio.") from None


def _issue(code, title, reason, action, tracks=(), holds=None, location=None, warning=False):
    location = location or {}
    reasons = {k: HOLDS.get(v, "Verifica il trattamento esistente") for k, v in (holds or {}).items() if v}
    return dict(code=code, title=title, reason=reason, action=action, severity="warning" if warning else "review",
                tracks=list(tracks), protected=bool(reasons), holds=reasons,
                **{k: location.get(k) for k in ("seconds", "bars", "section", "band_hz", "overlap_ms")})


def _mono(row, **kwargs):
    if "mono_loss" in row["flags"]:
        reason = f"In mono l’energia scende di {abs(row['mono_vs_stereo_db']):g} dB."
    else:
        reason = f"I canali sinistro e destro hanno una correlazione bassa ({row['correlation']:g})."
    return _issue("mono_loss", "Controlla in mono", reason,
                  "Alterna stereo e mono. Ascolta se una parte si assottiglia o sparisce.", **kwargs)


def _mix(render):
    flags = render.get("flags", [])
    if "above_ceiling" in flags:
        yield 0, _issue("above_ceiling", "Picco oltre il limite",
                        f"Il master arriva a {render['true_peak_db']:g} dBTP. Il limite scelto è {render['ceiling_db']:g} dBTP.",
                        "Verifica il livello in uscita sul WAV prima della consegna.", warning=True)
    if "gated_or_silent" in flags:
        explanation = {
            "too_short": ("Estratto breve", "Il segnale dura meno di 400 ms.",
                          "Controlla il picco. Per confrontare i LUFS scegli un passaggio più lungo."),
            "silent": ("Master silenzioso", "Il master non contiene segnale.",
                       "Controlla i collegamenti e le tracce in muto."),
            "below_gate": ("LUFS non misurabili", "Il segnale è presente ma nessun blocco completo supera la soglia.",
                           "Controlla i picchi e scegli un passaggio continuo per confrontare i livelli."),
        }.get(render.get("lufs_status"), ("LUFS non disponibili", "La misura integrata non è disponibile.",
                                         "Verifica la durata, il segnale e il picco del master."))
        yield 0, _issue("gated_or_silent", *explanation, warning=True)
    if {"mono_loss", "low_correlation"} & set(flags):
        yield 1, _mono(render, warning=True)
    if "off_target_lufs" in flags:
        yield 4, _issue("off_target_lufs", "Volume del master",
                        f"Il mix misura {render['lufs']:g} LUFS. L’obiettivo salvato è {render['target_lufs']:g} LUFS.",
                        "Controlla se lo scarto è intenzionale e confronta il risultato a pari volume.")
    if "wide_lows" in flags:
        yield 5, _issue("wide_lows", "Basse frequenze laterali",
                        f"Sotto 150 Hz il rapporto fra lati e centro è {render['side_below_150_db']:g} dB.",
                        "Confronta le basse in stereo e in mono, ascoltando soprattutto il centro.")


def _source(row):
    tid = row["id"]
    args = dict(tracks=[tid], holds={tid: row.get("hold")}, location=row.get("location"))
    flags = row.get("flags", [])
    if row["status"] == "unavailable":
        return 1, _issue("unavailable", "Sorgente non verificata", "Il file manca o l’estratto non è leggibile.",
                         "Controlla il collegamento al file della traccia.", warning=True, **args)
    if "possible_clipping" in flags or "intersample_peak" in flags:
        return 2, _issue("possible_clipping", "Picchi sulla sorgente",
                         f"L’estratto raggiunge {row['true_peak_db']:g} dBTP prima degli effetti di mix.",
                         "Ascolta l’originale e controlla se gli attacchi distorcono.", warning=True, **args)
    if "mono_loss" in flags or "low_correlation" in flags:
        return 3, _mono(row, **args)
    if "vocal_level_range" in flags:
        return 6, _issue("vocal_level_range", "Dinamica della voce",
                         f"Fra le parti deboli e forti dell’estratto ci sono {row['active_spread_db']:g} dB.",
                         "Verifica insieme alla base se si perdono parole.", **args)
    if "possible_resonance" in flags:
        return 7, _issue("possible_resonance", "Frequenza in evidenza",
                         f"La voce ha un picco intorno a {row['resonance_hz']} Hz.",
                         "Ascolta se il picco resta anche quando la nota cambia.", **args)


def _pair(finding):
    kick = finding["goal"] == "kick_bass"
    title = "Cassa e basso" if kick else "Voce e accompagnamento"
    low, high = finding["band_hz"]
    reason = f"Le due parti condividono la zona fra {low} e {high} Hz per circa {finding['overlap_ms']} ms."
    action = ("Ascolta se la cassa perde l’attacco quando entra il basso." if kick else
              "Ascolta se le parole restano chiare quando suona anche la base.")
    return _issue(finding["goal"], title, reason, action, [finding["focus"], finding["competing"]], finding.get("holds"), finding)


def summarize(result, digest):
    context, render = result["context"], result["render"]
    candidates = list(_mix(render))
    rows = [r for r in result["sources"] if r["status"] not in ("muted", "empty")]
    candidates.extend(item for r in rows if (item := _source(r)))
    candidates.extend((3, _pair(f)) for f in context["findings"])
    issues, seen = [], set()
    for _, issue in sorted(candidates, key=lambda x: x[0]):
        if issue["code"] in seen:
            continue
        issues.append(issue)
        seen.add(issue["code"])
        if len(issues) == 3:
            break
    measured = sum(r["status"] == "measured" for r in rows)
    coverage = dict(measured=measured, active=len(rows), windows=sum(x["windows"] for x in context["pairs"]),
                    limited=bool(context["limited"] or context["partial_tracks"] or measured < len(rows)))
    summary = ("Un punto da riascoltare." if len(issues) == 1 else f"{len(issues)} punti da riascoltare.") if issues else (
        "Nessuna criticità emersa negli estratti misurati." if measured else "Nessun estratto attivo misurabile.")
    return dict(schema=SCHEMA, version=result["version"], sha256=digest, issues=issues, summary=summary, coverage=coverage,
                render={k: render[k] for k in ("status", "lufs", "true_peak_db", "target_lufs", "ceiling_db") if k in render})
