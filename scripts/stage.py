#!/usr/bin/env python3
"""Stage ONE sound source into a pack v2 part, within a small disk (pack v2, phase 0). Rerunnable and resumable.

  python -I scripts/stage.py --work "<work dir>" check scripts/sources/<id>.json            # licence policy only
  python -I scripts/stage.py --work "<work dir>" run scripts/sources/<id>.json --dry-run    # plan: files, sizes, disk
  python -I scripts/stage.py --work "<work dir>" run scripts/sources/<id>.json --fetch      # download + stage
  python -I scripts/stage.py --work "<work dir>" run scripts/sources/<id>.json              # stage <work>/raw/<id>/
  python -I scripts/stage.py --work "<work dir>" status
  FREESOUND_API_KEY=... python -I scripts/stage.py freesound-check 123 456                   # per-file licences
  then:  python -I scripts/build_pack.py --from-part-dir "<work>/parts/<part>" --name <part> --kind part ...

SOURCE MANIFEST  scripts/sources/<id>.json
  {"id", "name", "url" (download), "page_url" (source page; default: url), "licence", "licence_url", "credit",
   "author", "part" ("keys", "band", ...), "include": [globs], "exclude": [globs], "max_size_gb" (staged budget),
   "raw_size_gb" (expected download, for the disk guard), "sha256" (expected download, optional), "archive"
   ("zip" | "tar" | "none"; default from the url), "licence_file" (path in the source with the full licence text),
   "licence_text", "tail_s" (override), "kind" / "category" / "subcategory" / "role" (defaults),
   "mapping": [{"match": glob, "category", "subcategory", "role", "kind", "tail_s", "skip": bool, "genre_tags"}],
   "instruments": [{"id", "sfz": "<rel .sfz in the source>" | "folder": glob + "from_names": true, "category",
                    "subcategory", "role", "description"}],
   "freesound_ids": [ids]  (Freesound sources: every file's own licence is checked through the API first)}
  Globs match the path relative to the source root, lower-case; "**/" matches any folder depth (or none).

STEPS  fetch (only with --fetch: curl -L, resumable with -C -, sha256 recorded) -> verify the licence against
  sounds/policy.py (NC / ND / GPL / unknown / pending refused; credit needed for CC BY / BY-SA) -> per file, one at a
  time (8 GB RAM): read at most the tail limit, resample > 48 kHz sources to 48 kHz (44.1 kHz family to 44.1) with
  soxr, trim leading/trailing silence, cut the tail (pianos 12 s, others 8 s; loops are never cut), short fades,
  FLAC 24-bit -> loudness / peak / root pitch / bpm / key (sounds/analyze.py) -> optional quality gate (a pluggable
  scorer "module:function", e.g. Audiobox Aesthetics later) -> SFZ copied (paths rewritten to .flac) or generated
  from note names -> rows into <work>/parts/<part>/index.sqlite (each row checked: licence + source url + credit)
  -> LICENSES/<id>.txt, sources.json -> raw deleted.
DISK GUARD  aborts when free disk < raw still to download + 2 x projected part size (shutil.disk_usage).
STATE  <work>/state/<id>.json: step, sha256, files done (flushed to the index); a rerun continues where it stopped.
LAYOUT  <work>/raw/<id>/ (download, deleted at the end), <work>/state/, <work>/parts/<part>/{index.sqlite, files/<id>/,
  LICENSES/<id>.txt, sources.json} = the inside of a .rmpack (pack.json and CREDITS.md are added when packing).
Reads staged audio as data only (python -I; never executes anything from a source).
"""
from __future__ import annotations

import argparse
import datetime as _dt
import fnmatch
import hashlib
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.parse
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, "src"))
sys.path.insert(0, HERE)

import build_pack as BP  # noqa: E402

from roccia_music.sounds import index as IDX  # noqa: E402
from roccia_music.sounds.policy import (  # noqa: E402
    FREE_LICENCES,
    index_row_problems,
    music_use_for,
    normalize_licence,
    pack_licence_problems,
)
from roccia_music.sounds.user import guess_category  # noqa: E402

AUDIO_EXT = (".wav", ".flac", ".aif", ".aiff", ".ogg", ".mp3")
DEFAULT_INCLUDE = ["**/*.wav", "**/*.flac", "**/*.aif", "**/*.aiff", "**/*.sfz"]
DEFAULT_TAILS = {"piano": 12.0, "default": 8.0}
NO_TAIL_KINDS = {"loop"}
TARGET_RATES = (48000, 44100)
PART_MAX_BYTES = int(1.9 * (1 << 30))
FLUSH_EVERY = 100
FREESOUND_OK = {"CC0-1.0", "CC-BY-3.0", "CC-BY-4.0"}
FREESOUND_API = "https://freesound.org/apiv2/sounds/{id}/?fields=id,name,username,license,url"


class StageError(RuntimeError):
    """A stop with a clear message (licence refused, disk guard, budget exceeded, checksum mismatch)."""


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ------------------------------------------------------------------------------------------------------- manifest

REQUIRED = ("id", "url", "licence", "part")


def load_manifest(path_or_dict) -> dict:
    m = dict(path_or_dict) if isinstance(path_or_dict, dict) else json.load(open(path_or_dict, encoding="utf-8"))
    missing = [k for k in REQUIRED if not m.get(k)]
    if missing:
        raise StageError(f"source manifest without {', '.join(missing)}")
    if BP.slug(m["id"]) != m["id"]:
        raise StageError(f"source id {m['id']!r} must be a lower-case slug (e.g. {BP.slug(m['id'])!r})")
    m.setdefault("name", m["id"])
    m.setdefault("page_url", m["url"])
    m.setdefault("include", DEFAULT_INCLUDE)
    m.setdefault("exclude", [])
    m.setdefault("mapping", [])
    m.setdefault("instruments", [])
    m.setdefault("max_size_gb", 1.0)
    m["licence_id"] = normalize_licence(m["licence"])
    return m


def verify_licence(m: dict) -> list[str]:
    """Policy problems of a source manifest ([] = may be packed)."""
    return pack_licence_problems(m.get("licence"), m.get("credit"), m.get("page_url") or m.get("url"),
                                 m.get("licence_url"), require_licence_url=True)


def glob_match(rel: str, pat: str) -> bool:
    r, p = rel.lower(), pat.lower()
    if fnmatch.fnmatchcase(r, p):
        return True
    while p.startswith("**/"):
        p = p[3:]
        if fnmatch.fnmatchcase(r, p):
            return True
    return False


def selected(rel: str, m: dict) -> bool:
    return any(glob_match(rel, g) for g in m["include"]) and not any(glob_match(rel, g) for g in m["exclude"])


def rule_for(rel: str, m: dict) -> dict:
    for r in m["mapping"]:
        if glob_match(rel, r.get("match", "")):
            return r
    return {}


def tail_for(cat: str | None, sub: str | None, m: dict, rule: dict, tails: dict) -> float | None:
    if rule.get("tail_s") is not None:
        return float(rule["tail_s"])
    if m.get("tail_s") is not None:
        return float(m["tail_s"])
    for k in (sub, cat):
        if k and k in tails:
            return tails[k]
    return tails.get("default")


# ------------------------------------------------------------------------------------------------------- disk / state

def dir_size(p: str) -> int:
    t = 0
    for dp, _, fs in os.walk(p):
        for f in fs:
            try:
                t += os.path.getsize(os.path.join(dp, f))
            except OSError:
                pass
    return t


def disk_guard(where: str, raw_bytes: int, part_bytes: int) -> dict:
    """Abort when free disk < raw + 2 x part (raw still to land on disk, projected part size)."""
    probe = os.path.abspath(where)
    while not os.path.isdir(probe) and os.path.dirname(probe) != probe:
        probe = os.path.dirname(probe)
    free = shutil.disk_usage(probe).free
    need = int(raw_bytes) + 2 * int(part_bytes)
    if free < need:
        raise StageError(f"disk guard: {free / 1e9:.2f} GB free < {need / 1e9:.2f} GB needed (raw {raw_bytes / 1e9:.2f} GB "
                         f"+ 2 x part {part_bytes / 1e9:.2f} GB); free some space or pack/upload the part first")
    return {"free_gb": round(free / 1e9, 2), "need_gb": round(need / 1e9, 2)}


class State:
    def __init__(self, work: str, sid: str):
        self.path = os.path.join(work, "state", f"{sid}.json")
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        try:
            self.d = json.load(open(self.path, encoding="utf-8"))
        except (OSError, ValueError):
            self.d = {"id": sid, "step": "new", "done": [], "rejected": {}, "rows": 0}

    def save(self, **kw) -> None:
        self.d.update(kw)
        self.d["updated"] = _dt.datetime.now(_dt.timezone.utc).replace(microsecond=0).isoformat()
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.d, f, indent=1)
        os.replace(tmp, self.path)


# ------------------------------------------------------------------------------------------------------- fetch

def sha256_file(p: str) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def fetch(m: dict, raw_dir: str, st: State, runner=subprocess.run) -> str:
    """curl -L, resumable (-C -), into <raw>/.download/<file>; sha256 recorded (and checked if the manifest has one);
    archives are extracted safely (no absolute paths, '..' or links) and then deleted."""
    url = m["url"]
    if urllib.parse.urlparse(url).scheme not in ("https", "http"):
        raise StageError(f"unsupported url {url!r}")
    dl = os.path.join(raw_dir, ".download")
    os.makedirs(dl, exist_ok=True)
    name = os.path.basename(urllib.parse.urlparse(url).path) or f"{m['id']}.bin"
    dest = os.path.join(dl, name)
    if st.d.get("step") not in ("fetched", "staging", "files-done") or not os.path.exists(dest):
        r = runner(["curl", "-L", "--fail", "--retry", "3", "-C", "-", "-A", "roccia-music-stage", "-o", dest, url])
        if getattr(r, "returncode", 0) != 0:
            raise StageError(f"download failed ({getattr(r, 'returncode', '?')}): rerun to resume")
    digest = sha256_file(dest)
    if m.get("sha256") and digest != m["sha256"].lower():
        os.remove(dest)
        raise StageError(f"sha256 mismatch for {name}: expected {m['sha256'][:12]}..., got {digest[:12]}... (deleted)")
    st.save(step="fetched", sha256=digest, download=name, download_bytes=os.path.getsize(dest))
    kind = m.get("archive") or ("zip" if name.lower().endswith(".zip") else
                                "tar" if name.lower().endswith((".tar", ".tar.gz", ".tgz", ".tar.xz", ".tar.bz2")) else "none")
    if kind == "zip":
        _extract_zip(dest, raw_dir)
        os.remove(dest)
    elif kind == "tar":
        _extract_tar(dest, raw_dir)
        os.remove(dest)
    else:
        os.replace(dest, os.path.join(raw_dir, name))
    return digest


def _extract_zip(path: str, out: str) -> None:
    from roccia_music.sounds.pack import _safe_members
    root = os.path.realpath(out)
    with zipfile.ZipFile(path) as z:
        for zi in _safe_members(z):
            target = os.path.realpath(os.path.join(out, *zi.filename.split("/")))
            if not target.startswith(root + os.sep):
                raise StageError(f"unsafe path in archive: {zi.filename!r}")
            if zi.is_dir():
                os.makedirs(target, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with z.open(zi) as s, open(target, "wb") as d:
                shutil.copyfileobj(s, d, 1 << 20)


def _extract_tar(path: str, out: str) -> None:
    root = os.path.realpath(out)
    with tarfile.open(path) as t:
        for ti in t:
            if not (ti.isfile() or ti.isdir()):
                continue      # links, devices: skipped
            target = os.path.realpath(os.path.join(out, ti.name))
            if not target.startswith(root + os.sep) or os.path.isabs(ti.name) or ".." in ti.name.split("/"):
                raise StageError(f"unsafe path in archive: {ti.name!r}")
            if ti.isdir():
                os.makedirs(target, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with t.extractfile(ti) as s, open(target, "wb") as d:
                shutil.copyfileobj(s, d, 1 << 20)


# ------------------------------------------------------------------------------------------------------- Freesound

def _freesound_get(url: str, headers: dict) -> dict:
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310 (fixed https API url)
        return json.loads(r.read().decode("utf-8"))


def freesound_licences(ids, api_key: str | None = None, get=None) -> dict:
    """Per-file licence check of Freesound sounds. The key comes from FREESOUND_API_KEY (never stored in the repo)
    and is sent as an Authorization header, never in the url. Only CC0 and CC BY 3.0/4.0 pass; NC, Sampling+ and
    anything else are rejected. Returns {"ok": [{id, name, author, licence, url, credit}], "rejected": [...]}."""
    key = api_key or os.environ.get("FREESOUND_API_KEY")
    if not key:
        raise StageError("FREESOUND_API_KEY is not set: create a Freesound API key and export it in the shell")
    get = get or _freesound_get
    ok, rejected = [], []
    for sid in ids:
        sid = int(sid)
        try:
            d = get(FREESOUND_API.format(id=sid), {"Authorization": f"Token {key}", "User-Agent": "roccia-music-stage"})
        except Exception as e:  # network / 404: not verified -> refused
            rejected.append({"id": sid, "licence": "unknown", "reason": f"cannot read: {type(e).__name__}"})
            continue
        lic = normalize_licence(d.get("license"))
        url = d.get("url") or f"https://freesound.org/s/{sid}/"
        rec = {"id": sid, "name": d.get("name") or str(sid), "author": d.get("username") or "", "licence": lic, "url": url,
               "licence_raw": d.get("license")}
        if lic not in FREESOUND_OK:
            rejected.append({**rec, "reason": f"licence {lic} is not CC0 / CC BY"})
            continue
        rec["credit"] = "" if lic in FREE_LICENCES else f"\"{rec['name']}\" by {rec['author']} ({url}), {lic}"
        ok.append(rec)
    return {"ok": ok, "rejected": rejected}


# ------------------------------------------------------------------------------------------------------- audio

def load_scorer(spec: str | None):
    """"module:function" -> callable(path, x (channels, n) float32, sr, row) -> float | {"score": float, ...}."""
    if not spec:
        return None
    mod, _, fn = spec.partition(":")
    return getattr(importlib.import_module(mod), fn or "score")


def _target_rate(sr: int) -> int:
    if sr <= 48000:
        return sr
    return 44100 if sr % 44100 == 0 else 48000


def _first_above(a, thr) -> int | None:
    import numpy as np
    idx = np.flatnonzero(a > thr)
    return int(idx[0]) if len(idx) else None


def process_audio(src: str, dst: str, kind: str, tail_s: float | None, lead_db: float = -50.0, end_db: float = -60.0,
                  fade_in_ms: float = 1.0, fade_out_ms: float = 30.0, cut_fade_ms: float = 250.0):
    """Read (at most the tail limit + 1 s), resample > 48 kHz, trim, fade, write FLAC 24-bit. Returns (x, sr, info)
    or (None, sr, info) when the file is silent."""
    import numpy as np
    import soundfile as sf
    info = sf.info(src)
    sr = info.samplerate
    limit = None if kind in NO_TAIL_KINDS or not tail_s else int((tail_s + 1.0) * sr)
    frames = info.frames if limit is None else min(info.frames, limit)
    x, sr = sf.read(src, frames=frames, dtype="float32", always_2d=True)
    note = {"orig_sr": sr, "orig_s": round(info.frames / sr, 3)}
    tsr = _target_rate(sr)
    if tsr != sr:
        try:
            import soxr
        except ImportError as e:  # pragma: no cover - soxr is a core dependency
            raise StageError("soxr is needed to resample > 48 kHz sources") from e
        x = soxr.resample(x, sr, tsr, quality="VHQ").astype(np.float32)
        sr = tsr
        note["resampled_to"] = sr
    x = x.T                                         # (channels, n)
    env = np.abs(x).max(axis=0) if x.size else np.zeros(0)
    peak = float(env.max()) if env.size else 0.0
    if peak < 1e-6:
        return None, sr, {**note, "silent": True}
    if kind not in NO_TAIL_KINDS:
        a = _first_above(env, peak * 10 ** (lead_db / 20)) or 0
        a = max(0, a - int(0.001 * sr))            # keep 1 ms before the attack
        last = len(env) - 1 - (_first_above(env[::-1], peak * 10 ** (end_db / 20)) or 0)
        b = min(len(env), last + int(0.05 * sr))
        cut = False
        if tail_s and (b - a) > tail_s * sr:
            b = a + int(tail_s * sr)
            cut = True
        x = x[:, a:b]
        note.update(trimmed_lead_s=round(a / sr, 4), cut_at_tail=cut)
        if a > 0:
            n = min(x.shape[1], int(fade_in_ms * sr / 1000))
            if n > 1:
                x[:, :n] *= np.linspace(0.0, 1.0, n, dtype=np.float32)
        n = min(x.shape[1], int((cut_fade_ms if cut else fade_out_ms) * sr / 1000))
        if n > 1:
            x[:, -n:] *= (np.cos(np.linspace(0, np.pi / 2, n)) ** 2).astype(np.float32)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + ".tmp.flac"
    sf.write(tmp, np.clip(x.T, -1.0, 1.0), sr, subtype="PCM_24", format="FLAC")
    os.replace(tmp, dst)
    return x, sr, note


def measure(x, sr: int, kind: str, category: str) -> dict:
    from roccia_music.sounds.analyze import analyze_array
    a = analyze_array(x, sr)
    out = {"duration_s": a.get("duration_s"), "sample_rate": sr, "channels": a.get("channels"),
           "loudness_lufs": a.get("lufs"), "peak_db": a.get("peak_db"), "bands": a.get("bands")}
    if category not in ("drums", "fx", "foley", "ambience", "ir"):
        out["root_midi"] = a.get("root_midi")
    if kind == "loop":
        out["bpm"] = a.get("bpm_guess")
        out["key"] = a.get("key_guess")
    return out


# ------------------------------------------------------------------------------------------------------- staging

def part_dir(work: str, part: str) -> str:
    return os.path.join(work, "parts", BP.slug(part))


def _raw_dir(work: str, m: dict, raw: str | None) -> str:
    return os.path.abspath(raw) if raw else os.path.join(work, "raw", m["id"])


def scan(m: dict, raw_dir: str) -> tuple[list[str], list[str]]:
    """(audio rel paths, sfz rel paths) selected by the manifest, sorted, POSIX separators."""
    audio, sfz = [], []
    for dp, dns, fs in os.walk(raw_dir):
        dns[:] = sorted(d for d in dns if not d.startswith("."))
        for f in sorted(fs):
            rel = os.path.relpath(os.path.join(dp, f), raw_dir).replace(os.sep, "/")
            if not selected(rel, m):
                continue
            ext = os.path.splitext(f)[1].lower()
            if ext == ".sfz":
                sfz.append(rel)
            elif ext in AUDIO_EXT:
                audio.append(rel)
    return audio, sfz


def _instrument_of(rel: str, m: dict) -> dict | None:
    for ins in m["instruments"]:
        if ins.get("folder") and glob_match(rel, ins["folder"]):
            return ins
        if ins.get("sfz"):
            base = os.path.dirname(ins["sfz"]).lower()
            if not base or rel.lower().startswith(base + "/"):
                return ins
    return None


def _row(m: dict, rid: str, path: str, kind: str, cat: str, sub, role, extra: dict) -> dict:
    lic = m["licence_id"]
    credit = m.get("credit") or ""
    return {"id": rid, "path": path, "kind": kind, "category": cat or "unknown", "subcategory": sub or None,
            "role": role or None, "genre_tags": extra.pop("genre_tags", None) or [], "mood_tags": [],
            "licence": lic, "redistributable": 1, "music_use": music_use_for(lic), "author": m.get("author") or "",
            "source_url": m.get("page_url") or m["url"], "credit": credit, "source": m["id"], **extra}


def stage(m: dict, work: str, *, fetch_it: bool = False, raw: str | None = None, dry_run: bool = False,
          keep_raw: bool = False, delete_raw: bool | None = None, tails: dict | None = None, scorer=None,
          min_score: float | None = None, part_max_bytes: int = PART_MAX_BYTES, runner=subprocess.run) -> dict:
    """Run the pipeline for one source manifest. Returns a report; raises StageError on a policy/disk/budget stop."""
    m = load_manifest(m)
    tails = {**DEFAULT_TAILS, **(tails or {})}
    work = os.path.abspath(work)
    problems = verify_licence(m)
    if problems:
        raise StageError(f"source {m['id']} refused by the licence policy: " + "; ".join(problems))
    raw_dir = _raw_dir(work, m, raw)
    pdir = part_dir(work, m["part"])
    budget = int(float(m["max_size_gb"]) * 1e9)
    raw_have = dir_size(raw_dir) if os.path.isdir(raw_dir) else 0
    raw_expected = int(float(m.get("raw_size_gb") or 0) * 1e9)
    part_now = dir_size(pdir) if os.path.isdir(pdir) else 0
    guard = disk_guard(work, max(0, raw_expected - raw_have) if fetch_it else 0, part_now + budget)
    report = {"id": m["id"], "part": m["part"], "licence": m["licence_id"], "disk": guard, "dry_run": dry_run}

    if dry_run:
        sp = os.path.join(work, "state", f"{m['id']}.json")
        done_before = set(json.load(open(sp, encoding="utf-8")).get("done", [])) if os.path.exists(sp) else set()
        if os.path.isdir(raw_dir):
            audio, sfz = scan(m, raw_dir)
            report.update(files=len(audio), sfz=len(sfz), raw_bytes=raw_have, would_skip_done=len(done_before & set(audio)))
        else:
            report.update(files=None, note="raw not on disk yet: run with --fetch to download it")
        if m.get("freesound_ids"):
            report["freesound_ids"] = len(m["freesound_ids"])
        return report

    st = State(work, m["id"])
    fs_info = {}
    if m.get("freesound_ids"):
        chk = freesound_licences(m["freesound_ids"])
        if chk["rejected"]:
            log(f"freesound: {len(chk['rejected'])} sounds rejected by their own licence")
        fs_info = {str(r["id"]): r for r in chk["ok"]}
        report["freesound_rejected"] = chk["rejected"]

    if fetch_it and st.d.get("step") in ("new", "fetched") and not (st.d.get("step") == "fetched" and raw_have):
        os.makedirs(raw_dir, exist_ok=True)
        report["sha256"] = fetch(m, raw_dir, st, runner=runner)
    if not os.path.isdir(raw_dir):
        raise StageError(f"raw folder {raw_dir} not found: run with --fetch, or pass --raw <folder>")
    # once the raw is on disk only the part still has to fit
    disk_guard(work, 0, part_now + budget)

    os.makedirs(os.path.join(pdir, "files", m["id"]), exist_ok=True)
    db = os.path.join(pdir, "index.sqlite")
    IDX.create(db, {"name": BP.slug(m["part"]), "kind": "part"})
    audio, sfz_files = scan(m, raw_dir)
    done = set(st.d.get("done", []))
    rejected = dict(st.d.get("rejected", {}))
    st.save(step="staging")
    pending_rows: list[dict] = []
    pending_done: list[str] = []
    staged_bytes = dir_size(os.path.join(pdir, "files", m["id"]))
    out_ext: dict[str, str] = {}
    n_rows = int(st.d.get("rows", 0))

    def flush():
        nonlocal n_rows
        if pending_rows:
            bad = [p for r in pending_rows for p in index_row_problems(r)]
            if bad:
                raise StageError("index rows break the licence policy: " + "; ".join(bad[:5]))
            IDX.add(db, pending_rows)
            n_rows += len(pending_rows)
        done.update(pending_done)
        st.save(done=sorted(done), rejected=rejected, rows=n_rows)
        pending_rows.clear()
        pending_done.clear()

    for rel in audio:
        stem_rel = os.path.splitext(rel)[0]
        out_rel = f"{m['id']}/{stem_rel}.flac"
        out_ext[rel.lower()] = out_rel
        if rel in done or rel in rejected:
            continue
        rule = rule_for(rel, m)
        if rule.get("skip"):
            rejected[rel] = "skipped by mapping"
            continue
        ins = _instrument_of(rel, m)
        g = guess_category(rel)
        cat = rule.get("category") or (ins or {}).get("category") or m.get("category") or g[0]
        sub = rule.get("subcategory") or (ins or {}).get("subcategory") or m.get("subcategory") or g[1]
        role = rule.get("role") or (ins or {}).get("role") or m.get("role") or g[2]
        kind = rule.get("kind") or m.get("kind") or "oneshot"
        fs_id = None
        if fs_info or m.get("freesound_ids"):
            mm = re.match(r"^(\d+)[_\-]", os.path.basename(rel))
            fs_id = mm.group(1) if mm else None
            if fs_id not in fs_info:
                rejected[rel] = "freesound file without a verified per-file licence"
                continue
        dst = os.path.join(pdir, "files", *out_rel.split("/"))
        x, sr, note = process_audio(os.path.join(raw_dir, *rel.split("/")), dst, kind,
                                    tail_for(cat, sub, m, rule, tails))
        if x is None:
            rejected[rel] = "silent"
            continue
        meas = measure(x, sr, kind, cat)
        qn = [f"staged from {rel}"] + (["tail cut"] if note.get("cut_at_tail") else []) + \
             ([f"resampled {note['orig_sr']}->{sr}"] if note.get("resampled_to") else [])
        extra = {**meas, "genre_tags": rule.get("genre_tags"), "description": rule.get("description") or ""}
        if fs_id:
            fr = fs_info[fs_id]
            extra.update(author=fr["author"], source_url=fr["url"])
        row = None
        if ins is None:
            rid = "/".join(p for p in (cat or "unknown", sub or "misc", BP.slug(f"{m['id']}-{os.path.basename(stem_rel)}")))
            row = _row(m, rid, out_rel, kind, cat, sub, role, extra)
            if fs_id:
                fr = fs_info[fs_id]
                row.update(licence=fr["licence"], music_use=music_use_for(fr["licence"]), credit=fr.get("credit", ""),
                           author=fr["author"], source_url=fr["url"])
        if scorer is not None:
            sc = scorer(dst, x, sr, row or {"path": out_rel})
            score = float(sc["score"] if isinstance(sc, dict) else sc)
            qn.append(f"quality={score:.3f}")
            if min_score is not None and score < min_score:
                os.remove(dst)
                rejected[rel] = f"quality gate: {score:.3f} < {min_score}"
                continue
        del x
        staged_bytes += os.path.getsize(dst)
        if staged_bytes > budget:
            os.remove(dst)
            flush()
            raise StageError(f"source {m['id']} exceeds its budget max_size_gb={m['max_size_gb']}: curate harder "
                             "(include/exclude/mapping skip) and rerun; progress is saved")
        if row is not None:
            row["quality_notes"] = "; ".join(qn)
            pending_rows.append(row)
        pending_done.append(rel)
        if len(pending_done) >= FLUSH_EVERY:
            flush()
    flush()
    st.save(step="files-done")

    # SFZ: copied with sample paths pointing at the FLACs, or generated from note names
    inst_rows = []
    for rel in sfz_files:
        text = open(os.path.join(raw_dir, *rel.split("/")), encoding="utf-8", errors="replace").read()
        text = BP.rewrite_sfz(text, {".wav": ".flac", ".aif": ".flac", ".aiff": ".flac"})
        dst = os.path.join(pdir, "files", m["id"], *rel.split("/"))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "w", encoding="utf-8") as f:
            f.write(text)
    for ins in m["instruments"]:
        iid = BP.slug(ins.get("id") or m["id"])
        if ins.get("sfz"):
            path = f"{m['id']}/{ins['sfz']}"
            if not os.path.exists(os.path.join(pdir, "files", *path.split("/"))):
                raise StageError(f"instrument {iid}: {ins['sfz']} not found among the staged SFZ files")
        elif ins.get("from_names"):
            files = sorted(os.path.join(pdir, "files", *v.split("/")) for k, v in out_ext.items()
                           if glob_match(k, ins["folder"]) and k not in rejected)
            folder = os.path.dirname(files[0]) if files else os.path.join(pdir, "files", m["id"])
            out = os.path.join(folder, f"{iid}.sfz")
            if not files or BP.write_sfz_from_names(folder, files, out) is None:
                raise StageError(f"instrument {iid}: no note names found in {ins['folder']}")
            path = os.path.relpath(out, os.path.join(pdir, "files")).replace(os.sep, "/")
        else:
            continue
        inst_rows.append(_row(m, f"instruments/{iid}", path, "multisample", ins.get("category") or m.get("category") or "keys",
                              ins.get("subcategory") or m.get("subcategory"), ins.get("role") or m.get("role"),
                              {"description": ins.get("description") or "", "quality_notes": f"staged from {m['id']}"}))
    if inst_rows:
        bad = [p for r in inst_rows for p in index_row_problems(r)]
        if bad:
            raise StageError("instrument rows break the licence policy: " + "; ".join(bad))
        IDX.add(db, inst_rows)
        n_rows += len(inst_rows)

    # licence text + source record
    os.makedirs(os.path.join(pdir, "LICENSES"), exist_ok=True)
    lic_text = m.get("licence_text") or ""
    if m.get("licence_file") and os.path.exists(os.path.join(raw_dir, *m["licence_file"].split("/"))):
        lic_text = open(os.path.join(raw_dir, *m["licence_file"].split("/")), encoding="utf-8", errors="replace").read()
    header = (f"{m['name']}\nLicence: {m['licence_id']} ({m.get('licence_url', '')})\nSource: {m.get('page_url')}\n"
              + (f"Credit: {m['credit']}\n" if m.get("credit") else ""))
    with open(os.path.join(pdir, "LICENSES", f"{m['id']}.txt"), "w", encoding="utf-8") as f:
        f.write(header + ("\n" + lic_text if lic_text else ""))
    sp = os.path.join(pdir, "sources.json")
    sources = json.load(open(sp, encoding="utf-8")) if os.path.exists(sp) else {}
    sources[m["id"]] = {"name": m["name"], "author": m.get("author", ""), "licence": m["licence_id"],
                        "licence_url": m.get("licence_url", ""), "credit": m.get("credit", ""),
                        "url": m.get("page_url"), "sha256": st.d.get("sha256"), "count": n_rows,
                        "staged_bytes": staged_bytes, "staged": _dt.date.today().isoformat()}
    with open(sp, "w", encoding="utf-8") as f:
        json.dump(sources, f, indent=1)

    # raw is deleted once everything is indexed (kept when it is a folder we were pointed at, unless asked)
    if delete_raw is None:
        delete_raw = raw is None
    if delete_raw and not keep_raw:
        shutil.rmtree(raw_dir, ignore_errors=True)
    st.save(step="done", rows=n_rows)
    part_bytes = dir_size(pdir)
    report.update(rows=n_rows, staged_bytes=staged_bytes, rejected=rejected, part_dir=pdir,
                  part_size_gb=round(part_bytes / 1e9, 3), raw_deleted=bool(delete_raw and not keep_raw))
    if part_bytes > part_max_bytes:
        report["warning"] = f"part {m['part']} is {part_bytes / 1e9:.2f} GB: over the 1.9 GB part limit, move a source"
    return report


def status(work: str) -> dict:
    out = {"sources": [], "parts": []}
    sd = os.path.join(work, "state")
    for f in sorted(os.listdir(sd)) if os.path.isdir(sd) else []:
        if f.endswith(".json"):
            d = json.load(open(os.path.join(sd, f), encoding="utf-8"))
            out["sources"].append({k: d.get(k) for k in ("id", "step", "rows", "sha256", "updated")} |
                                  {"done": len(d.get("done", [])), "rejected": len(d.get("rejected", {}))})
    pd = os.path.join(work, "parts")
    for p in sorted(os.listdir(pd)) if os.path.isdir(pd) else []:
        out["parts"].append({"part": p, "size_gb": round(dir_size(os.path.join(pd, p)) / 1e9, 3),
                             "count": IDX._count(os.path.join(pd, p, "index.sqlite"))})
    if os.path.isdir(work):
        out["disk_free_gb"] = round(shutil.disk_usage(work).free / 1e9, 2)
    return out


def _parse_tails(s: str | None) -> dict:
    out = {}
    for kv in (s or "").split(","):
        if "=" in kv:
            k, v = kv.split("=", 1)
            out[k.strip()] = float(v)
    return out


def main(argv=None) -> dict:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--work", default=None, help="work dir (raw/, state/, parts/); outside the repo")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="licence policy check of a source manifest")
    c.add_argument("manifest")
    r = sub.add_parser("run", help="stage one source")
    r.add_argument("manifest")
    r.add_argument("--fetch", action="store_true", help="download the source (otherwise <work>/raw/<id>/ or --raw)")
    r.add_argument("--raw", default=None, help="use this already downloaded folder (kept unless --delete-raw)")
    r.add_argument("--dry-run", action="store_true", help="plan only: licence, files, disk; writes nothing")
    r.add_argument("--keep-raw", action="store_true")
    r.add_argument("--delete-raw", action="store_true")
    r.add_argument("--tail", default=None, help="tail limits, e.g. piano=12,default=8,strings=10")
    r.add_argument("--scorer", default=None, help="quality gate 'module:function' (path, x, sr, row) -> score")
    r.add_argument("--min-score", type=float, default=None)
    sub.add_parser("status")
    f = sub.add_parser("freesound-check", help="per-file Freesound licences (needs FREESOUND_API_KEY)")
    f.add_argument("ids", nargs="+")
    a = ap.parse_args(argv)
    try:
        if a.cmd == "check":
            m = load_manifest(a.manifest)
            p = verify_licence(m)
            rep = {"id": m["id"], "licence": m["licence_id"], "ok": not p, "problems": p}
        elif a.cmd == "freesound-check":
            rep = freesound_licences(a.ids)
        else:
            if not a.work:
                ap.error("--work is required")
            if a.cmd == "status":
                rep = status(a.work)
            else:
                rep = stage(a.manifest, a.work, fetch_it=a.fetch, raw=a.raw, dry_run=a.dry_run, keep_raw=a.keep_raw,
                            delete_raw=True if a.delete_raw else None, tails=_parse_tails(a.tail),
                            scorer=load_scorer(a.scorer), min_score=a.min_score)
    except StageError as e:
        log(f"STOP: {e}")
        raise SystemExit(2) from None
    print(json.dumps(rep, indent=1, default=str))
    return rep


if __name__ == "__main__":
    main()
