"""Build the local, playable Live bank from already downloaded sources.

    python scripts/build_live_bank.py --staging /path/to/roccia-music-suoni --out out/live-v1

Read-only inputs: core index, installed pack audio, source provenance and V2 staging.
Writes into a fresh output directory only. No fetching, installer or CLAP dependency.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "src"), str(ROOT / "scripts")]
import build_parts_v2  # noqa: E402

from roccia_music.instruments import sfz  # noqa: E402
from roccia_music.sounds import _measure as measure  # noqa: E402
from roccia_music.sounds import index, policy  # noqa: E402

PARTS = ("keys", "band", "world", "synths-vintage", "winds-orch")
LICENCES = {"CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
            "Unlicense": "https://unlicense.org/"}
KEEP_FREE = 5 * 1024**3
# Some core kits contain dozens of microphone positions / velocity layers per hit.
# Keep the instrument families, but avoid flooding the map with almost identical hits.
KITS = {"karoryfer-big-rusty-drums", "karoryfer-frankensnare", "karoryfer-swirly-drums"}
SOURCES = KITS | {"roccia-originals", "roccia-synth-fx", "dsmolken-double-bass",
                  "freepats-eguitar-fsbs-jazz", "freepats-synth-percussion", "freepats-world-percussion",
                  "karoryfer-gogodze-phu-vol-ii", "renoise-forum-cc0", "sonic-pi-samples", "virtuosity-drums"}


def approved(row, statement):
    return (row.get("licence") in LICENCES and not policy.has_doubt(statement)
            and policy.normalize_licence(statement) == row["licence"]
            and row.get("music_use") == "free" and row.get("redistributable") == 1
            and not policy.index_row_problems(row))


def slug(label):
    return re.sub("[^a-z0-9]+", "-", label.lower().replace("#", "s")).strip("-")


def samples(path, seconds=None):
    with sf.SoundFile(path) as f:
        if f.channels not in (1, 2) or not 16000 <= f.samplerate <= 96000:
            return None
        if len(f) < f.samplerate * .055 or (not seconds and len(f) > f.samplerate * 15):
            return None
        x = f.read(int(seconds * f.samplerate) if seconds else -1, dtype="float32", always_2d=True)
        peak = np.max(np.abs(x))
        if not np.isfinite(peak) or peak < .008 or peak > 1.01:
            return None
        return x, f.samplerate


def fingerprint(x, sr):
    # Compare decoded audio, not file metadata, formats or filenames.
    h = hashlib.sha256(f"{sr}/{x.shape[1]}".encode())
    h.update(np.ascontiguousarray(np.rint(x * 32768).clip(-32768, 32767), dtype="<i2"))
    return h.hexdigest()


def registers(zones):
    """Three native pitches, close to the quartiles of the actual instrument range."""
    best = {}
    for z in zones:
        r = z["region"]
        if r.get("trigger", "attack") in ("release", "release_key") or not 0 <= z["root"] <= 127:
            continue
        lo, hi = int(r.get("lovel", 1)), int(r.get("hivel", 127))
        rank = (max(0, lo - 96, 96 - hi), z["rr"], z["file"])
        pitch = round(z["root"])
        if pitch not in best or rank < best[pitch][0]:
            best[pitch] = rank, z
    pitches = sorted(best)
    if pitches:
        for i in dict.fromkeys(round((len(pitches) - 1) * q) for q in (.5, .2, .8)):
            yield best[pitches[i]][1]


def instruments(staging):
    for part in PARTS:
        folder = staging / "v2" / part
        if not folder.is_dir():
            continue
        plan = build_parts_v2.plan_part(str(staging / "v2"), part)
        if plan["problems"]:
            raise ValueError(plan["problems"][:3])
        for r in plan["rows"]:
            if r["kind"] != "multisample":
                continue
            instrument = r["id"].split("/")[-1]
            if instrument.startswith("osc_") or instrument == "concert_bass_drum":
                continue
            credit = plan["sources"].get(r["source"], {})
            base = (folder / Path(r["path"]).parts[0]).resolve()
            evidence = base / "CREDITS.json"
            if not evidence.is_file() or not approved(r, credit.get("licence")):
                continue
            # Refuse fallback sources guessed by plan_part for undocumented folders.
            docs = build_parts_v2.credit_sources(json.loads(evidence.read_text()), base.name)
            if not any(approved(r, d["licence_raw"]) for d in docs):
                continue
            if len({d["licence"] for d in docs}) != 1:
                continue  # mixed-license sources need a manual per-sample review
            zones = sfz.zone_dicts(str(folder / r["path"]))
            role = next((t for t in ("piano", "organ", "bass", "guitar", "pad", "lead", "pluck", "sax",
                                     "strings", "brass", "bell") if t in instrument), r["category"])
            for z in registers(zones):
                path = Path(z["file"]).resolve()
                if not path.is_relative_to(base) or not path.is_file():
                    continue
                note = measure.midi_name(z["root"])
                label = instrument.replace("_", " ").capitalize() + " " + note
                desc = f"{label} · {r['category']} · {r['credit'] or r['source']}"
                yield path, dict(r, role=role, subcategory=role, root_midi=z["root"], description=desc), label, evidence


def core_shots(staging, rows):
    metadata = {}
    for row in sorted(rows, key=lambda r: (not r["star"], r["source"] or "", r["path"])):
        source = row["source"]
        if source not in SOURCES or Path(row["path"]).parts[0] != source:
            continue
        base = (staging / source).resolve()
        evidence = base / "provenance.json"
        if not evidence.exists():
            continue
        if source not in metadata:
            metadata[source] = json.loads(evidence.read_text())
        if not approved(row, metadata[source].get("licence")):
            continue
        path = (staging / row["path"]).resolve()
        if not path.exists():
            path = path.with_suffix(".wav").resolve()
        if not path.is_relative_to(base) or not path.is_file() or "breaks" in path.parts:
            continue
        if source in KITS and not row["star"]:
            if re.search(r"rr[2-9]|rear|room", path.stem, flags=re.I):
                continue
            vel = re.search(r"vl(\d+)", path.stem, flags=re.I)
            if vel and int(vel[1]) not in (2, 5, 8, 10, 12, 16):
                continue
        label = path.stem
        if source == "freepats-world-percussion":
            label = path.parent.name + " " + label
        elif source == "renoise-forum-cc0":
            label = path.relative_to(base).parts[0] + " " + label
        elif source in KITS:
            label = path.relative_to(base).parts[1] + " " + label
        label = re.sub(r"[_\s]+", " ", label).strip()
        note = measure.midi_name(row["root_midi"])
        desc = " · ".join(v for v in (label, row["role"], note, row["author"] or source) if v)
        yield path, dict(row, description=desc), label, evidence


def scan_installed():
    seen, missing = set(), []
    for ix in index.installed_indexes():
        if ix["kind"] not in ("pack", "starter") or ix["name"] == "live":
            continue
        db = index.connect(ix["db"], readonly=True)
        try:
            for r in db.execute("SELECT * FROM sounds WHERE kind IN ('oneshot','ambience','ir','loop')"):
                path = Path(ix["files_dir"]) / r["path"]
                if not path.is_file():
                    if ix["name"] == "core" and r["kind"] == "oneshot":
                        missing.append(index.decode_row(dict(r)))
                    continue
                try:
                    audio = samples(path)
                except sf.LibsndfileError:
                    continue  # Some installed ambience files use unsupported Opus/OGG.
                if audio:
                    seen.add(fingerprint(*audio))
        finally:
            db.close()
    return seen, missing


def size(folder):
    return sum(f.stat().st_size for f in folder.rglob("*") if f.is_file())


def build(staging, dest, limit):
    from itertools import chain
    staging = staging.resolve()
    seen, missing = scan_installed()
    rows, provenance, sources, ids = [], {}, {}, set()
    skipped = Counter()
    used = 0
    for path, r, label, evidence in chain(instruments(staging), core_shots(staging, missing)):
        melodic = r["kind"] == "multisample"
        try:
            audio = samples(path, 5 if melodic else None)
        except sf.LibsndfileError:
            skipped[r["source"]] += 1
            continue
        if not audio:
            continue
        x, sr = audio
        original = fingerprint(x, sr)
        if original in seen:
            continue
        if melodic:
            # Give sustained notes a release and safe headroom outside the SFZ engine.
            x *= min(8.0, .707 / np.max(np.abs(x)))
            n = min(len(x) // 5, int(.1 * sr))
            x[-n:] *= np.linspace(1, 0, n)[:, None]
        pcm = np.rint(x * 32768).clip(-32768, 32767).astype(np.int16)
        x = pcm.astype(np.float32) / 32768
        digest = fingerprint(x, sr)
        if digest in seen:
            continue
        source = r["source"]
        sid = "live/" + slug(source) + "/" + slug(label)
        if sid in ids:
            sid += "-" + digest[:8]
        output = dest / "files" / (sid[5:] + ".flac")
        output.parent.mkdir(exist_ok=True, parents=True)
        sf.write(output, pcm, sr, subtype="PCM_16")
        if used + output.stat().st_size > limit - 8_000_000:
            output.unlink()
            continue
        used += output.stat().st_size
        seen.update((original, digest))
        ids.add(sid)
        if melodic or not r.get("bands"):
            r.update(bands=measure.band_balance(x.mean(axis=1), sr),
                     loudness_lufs=measure.integrated_lufs(x.T, sr))
        rows.append(dict(r, id=sid, kind="oneshot", path=output.relative_to(dest / "files").as_posix(),
                         clap=None, duration_s=round(len(x)/sr, 5), sample_rate=sr, channels=x.shape[1],
                         peak_db=round(measure.db(np.max(np.abs(x))), 2)))
        provenance[sid] = {"sample": path.relative_to(staging).as_posix(), "original_id": r["id"],
                           "pcm_sha256": digest, "source": source}
        sources[source] = {"licence": r["licence"], "url": r["source_url"],
                           "credit": r["credit"] or r["author"] or source,
                           "evidence": evidence.relative_to(staging).as_posix()}
    if not rows:
        raise ValueError("No eligible local audio found")
    meta = {"name": "live", "version": "1", "count": len(rows)}
    db = str(dest / "index.sqlite")
    index.create(db, meta)
    index.add(db, rows)
    (dest / "pack.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n")
    write_credits(dest, rows, sources, provenance)
    if size(dest) > limit or shutil.disk_usage(dest).free < KEEP_FREE:
        raise ValueError("Disk budget exceeded")
    if skipped:
        print("Skipped unreadable files", skipped)
    print(meta, size(dest), "bytes", Counter(r["category"] for r in rows))


def write_credits(dest, rows, sources, provenance):
    # A source folder can group multiple authors and instruments.
    for source, data in sources.items():
        lines = {r["credit"] for r in rows if r["source"] == source and r["credit"]}
        if lines:
            data["credit"] = " · ".join(sorted(lines))
    for name, data in [("sources", sources), ("samples", provenance)]:
        (dest / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    credits = ["# Roccia Live", "", "FLAC 16 bit. Note SFZ estratte a intonazione originale, massimo 5 secondi, "
               "con dissolvenza finale. Campioni e provenienza in samples.json e sources.json.", ""]
    for name, s in sorted(sources.items()):
        licence = s["licence"]
        credits.append(f"- [{name}]({s['url']}) · {s['credit']} · [{licence}]({LICENCES[licence]})")
    (dest / "CREDITS.md").write_text("\n".join(credits) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--staging", required=True, type=Path)
    parser.add_argument("--out", type=Path, default=Path("out/live-v1"))
    parser.add_argument("--max-mb", type=int, default=500, choices=range(10, 501), metavar="10..500")
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    if args.out.exists():
        parser.error("Choose a fresh destination")
    limit = args.max_mb * 1_000_000
    if shutil.disk_usage(args.out.parent).free < KEEP_FREE + limit:
        parser.error("Insufficient free space")
    with tempfile.TemporaryDirectory(dir=args.out.parent) as temp:
        dest = Path(temp) / "bank"
        dest.mkdir()
        build(args.staging, dest, limit)
        dest.rename(args.out)


if __name__ == "__main__":
    main()
