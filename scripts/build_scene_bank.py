"""Playable choir sustains, accents, textures and field recordings from local sources.

Reads the installed core, starter, textures-space and a local roccia-music-suoni
folder. No network or edits to existing packs. Only publishes to a fresh folder.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
import soundfile as sf

if __package__:
    from .build_live_bank import KEEP_FREE, fingerprint, index, measure, policy, sfz, slug
else:
    from build_live_bank import KEEP_FREE, fingerprint, index, measure, policy, sfz, slug

BUDGET = 80_000_000
LICENCES = {"CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
            "CC-BY-4.0": "https://creativecommons.org/licenses/by/4.0/"}
# Names describe what an accent does musically. Times isolate a single
# gesture in the original recording instead of replaying the whole sequence.
FIELD = {
    "Backyard_ambience": ("Ambiente di cortile", 3, 11),
    "Can_hits_2": ("Colpo di lattina", .19, .56),
    "Close_bathroom_door": ("Porta pesante", .98, 1.39),
    "Close_closet_door": ("Anta di armadio", .29, 1.65),
    "Close_door": ("Scatto della porta", .79, 1.44),
    "Close_squeaky_door": ("Cigolio della porta", 0, .77),
    "Cutlery_grasp": ("Tintinnio di posate", 0, .5),
    "Dropping_rolled_up_water_hose": ("Tonfo di gomma", .24, .98),
}
TEXTURES = {
    "ambient_choir_swell": "Coro in crescendo", "ambient_dark_woosh": "Soffio scuro",
    "ambient_drone_cluster": "Bordone dissonante", "ambient_glass_hum_a_major": "Vetro in La maggiore",
    "ambient_lunar_land": "Paesaggio lunare", "ambient_piano_low_rumble": "Piano profondo",
    "ambient_soft_buzz": "Ronzio sottile", "ambient_swoosh": "Scia di vento",
    "glitch_bass_g1": "Basso glitch G1", "glitch_robot_1": "Robot 1", "glitch_robot_2": "Robot 2",
    "tonal_highkey_bell_eb": "Campana Eb4", "tonal_glass_rub_fs5": "Vetro sfregato Fs5",
    "tonal_vocal_tone_d5": "Voce sintetica D5", "vinyl_fx_backspin": "Vinile in rotazione inversa",
    "vinyl_fx_rewind": "Vinile riavvolto",
    "pad_chord_g_minor": "Pad Sol minore", "pad_chord_eb_maj9": "Pad Mib maj9",
    "pad_chord_eb_maj7_high": "Pad Mib maj7 alto", "pad_chord_eb_maj9_open": "Pad Mib maj9 aperto",
    **{f"glitch_perc_{i}": f"Percussione glitch {i}" for i in range(1, 6)},
}


def read(p):
    return json.loads(p.read_text(encoding="utf-8"))


def verified(row, evidence):
    return (row.get("licence") in LICENCES and row.get("redistributable")
            and row.get("credit") and row.get("music_use") == policy.music_use_for(row["licence"])
            and policy.normalize_licence(evidence) == row["licence"]
            and not policy.has_doubt(evidence) and not policy.index_row_problems(row))


def records(ix, source):
    db = index.connect(ix["db"], readonly=True)
    try:
        for record in db.execute("SELECT * FROM sounds WHERE source = ? ORDER BY id", (source,)):
            yield index.decode_row(dict(record))
    finally:
        db.close()


def voices(staging, banks):
    for source, pack in (("epic-choir", "core"), ("hadzi-fia-voice", "starter")):
        ix = banks[pack]
        base = Path(ix["files_dir"]).resolve()
        solo = pack == "starter"
        if solo:
            proof = next(c for c in read(Path(ix["dir"]) / "credits.json")["sources"] if c["key"] == source)
        else:
            proof = read(staging / source / "provenance.json")
        for r in records(ix, source):
            if r["kind"] != "multisample" or r["category"] != "choir":
                continue
            if proof["url"] != r["source_url"] or not verified(r, proof["licence"]):
                raise ValueError(r["id"])
            vowel = "A" if solo else {"ah":"A", "eh":"E", "ee":"I", "oh":"O", "oo":"U"}[r["id"][-2:]]
            for zone in sfz.zone_dicts(str(base / r["path"])):
                key = zone["root"]
                if solo:
                    # Three distinct registers. Avoid the uncertain C2 octave.
                    if (key, zone["rr"]) not in {(43, 4), (48, 2), (55, 4)}:
                        continue
                elif zone["layer"] != 2 or key not in (60, 68, 76):
                    continue
                path = Path(zone["file"]).resolve()
                if not path.is_relative_to(base / source):
                    raise ValueError(path)
                label = ("Voce grave Ha " if solo else f"Coro lungo {vowel} ") + measure.midi_name(key)
                desc = "voce maschile breve, accento" if solo else "soprano, vocale tenuta, mezzoforte"
                row = dict(r, category="vocal" if solo else "choir", subcategory="shout" if solo else "sustain",
                           role="vocal" if solo else "choir", description=desc, root_midi=key)
                yield path, row, label, pack + "/" + path.relative_to(base).as_posix(), None


def textures(staging, banks):
    source = "lofi-textures"
    base = staging / "v2" / "textures-space"
    proof = read(base / source / "CREDITS.json")
    shots = {s["file"]: s for s in read(base / source / "oneshots.json")["oneshots"]}
    for r in records(banks["textures-space"], source):
        path = (base / r["path"]).resolve()
        if path.stem not in TEXTURES or not path.is_relative_to(base / source):
            continue
        shot = shots[path.relative_to(base / source).as_posix()]
        if (r["source_url"] not in proof["sources"] or proof["licence"] != shot["licence"]
                or not verified(r, shot["licence"]) or r["root_midi"] != shot["root_midi"]):
            raise ValueError(path)
        # Keep the actual sound family when borrowing the written melody.
        if path.stem.startswith("glitch_perc"):
            r.update(category="perc", role="perc")
        elif path.stem == "glitch_bass_g1":
            r.update(category="bass", role="bass")
        elif path.stem == "tonal_vocal_tone_d5":
            r.update(category="vocal", role="vocal")
        elif path.stem.startswith("tonal_"):
            r.update(category="keys", role="bell")
        yield path, r, TEXTURES[path.stem], shot["source_file"], None


def field(staging, banks):
    source = "gravity-sound-commons"
    doc = read(staging / source / "provenance.json")
    known = {f["file"]: f for f in doc["files"]}
    for r in records(banks["core"], source):
        path = (staging / r["path"]).with_suffix(".wav").resolve()
        if path.stem not in FIELD or not path.is_relative_to(staging / source):
            continue
        item = known[path.name]
        if (not verified(r, item["licence"]) or item["artist"] != doc["author"]
                or hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]):
            raise ValueError(path)
        label, start, end = FIELD[path.stem]
        r.update(source_url=item["page"], description=item["title"],
                 credit=r["credit"] + " · " + item["page"])
        yield path, r, label, item["file"], (start, end)


def prepare(x, sr, category, cut=None):
    """Apply one gain to both channels, with a stricter ceiling for sparse hits."""
    if cut:
        x = x[round(sr * cut[0]):round(sr * cut[1])]
    if not .055 * sr <= len(x) <= 10 * sr or not np.isfinite(x).all():
        raise ValueError("Invalid sample length or data")
    peak = float(np.max(np.abs(x)))
    if not .001 < peak <= 1.001:
        raise ValueError("Silent or overloaded source")
    onset = 0
    if category in ("foley", "choir", "vocal"):
        threshold = .06 if category == "foley" else .013
        onset = max(0, int(np.argmax(np.max(np.abs(x), axis=1) > threshold * peak)) - round(.004 * sr))
    x = x[onset:].copy()
    attack = min(len(x)//8, round(sr * (.06 if cut and category == "ambience" else .001)))
    release = min(len(x)//5, round(sr * (.22 if category in ("ambience", "choir") else .022)))
    x[:attack] *= np.linspace(0, 1, attack)[:, None]
    x[-release:] *= np.linspace(1, 0, release)[:, None]
    loud = measure.integrated_lufs(x.T, sr)
    target = {"ambience": -23, "foley": -22, "perc": -20, "choir": -18}.get(category, -17)
    gain = min(10 ** ((target - loud)/20), .68 / np.max(np.abs(x)), 5.)
    pcm = np.rint(x * gain * 32768).astype("<i2")
    return pcm, dict(gain_db=round(float(20*np.log10(gain)), 3), trim_frames=onset, cut_s=cut,
                     fade_frames=[attack, release], initial_lufs=loud)


def build(staging, dest):
    from itertools import chain
    banks = {ix["name"]: ix for ix in index.installed_indexes() if ix["kind"] in ("pack", "starter")}
    seen = set()
    for ix in banks.values():
        db = index.connect(ix["db"], readonly=True)
        try:
            for row in db.execute("SELECT path FROM sounds WHERE kind IN ('oneshot','loop','ambience','ir')"):
                path = Path(ix["files_dir"]) / row["path"]
                if not path.is_file():
                    continue
                try:
                    with sf.SoundFile(path) as f:
                        if f.frames <= 10 * f.samplerate:
                            seen.add(fingerprint(f.read(dtype="float32", always_2d=True), f.samplerate))
                except sf.LibsndfileError:
                    # Three unrelated legacy Opus field recordings cannot be
                    # decoded by all libsndfile builds. Report those explicitly.
                    if path.suffix != ".ogg":
                        raise
                    print("Not compared:", path.name)
        finally:
            db.close()
    rows, log, credits = [], {}, set()
    for path, r, label, original, cut in chain(voices(staging, banks), textures(staging, banks), field(staging, banks)):
        with sf.SoundFile(path) as f:
            if not (1 <= f.channels <= 2 and 16000 <= f.samplerate <= 96000 and f.frames <= f.samplerate * 60):
                raise ValueError(path)
            x, sr = f.read(dtype="float32", always_2d=True), f.samplerate
        src = fingerprint(x, sr)
        if src in seen:
            continue
        cat = r["category"]
        pcm, details = prepare(x, sr, cat, cut)
        x = pcm.astype(np.float32)/32768
        digest = fingerprint(x, sr)
        if digest in seen:
            continue
        seen.update((src, digest))
        if r["kind"] == "multisample":
            pitch = measure.detect_pitch(x.mean(axis=1), sr, max_s=.5)
            if pitch["confidence"] < .8 or abs(pitch["midi"] - r["root_midi"]) > .4:
                raise ValueError((path, pitch))
            details["sfz_key"] = r["root_midi"]
            r["root_midi"] = pitch["midi"]
        sid = "scene/" + cat + "/" + slug(label)
        if sid in log:
            raise ValueError(sid)
        out = dest / "files" / (sid + ".flac")
        out.parent.mkdir(parents=True, exist_ok=True)
        sf.write(out, pcm, sr, subtype="PCM_16")
        if r["music_use"] == "attribution":
            r["credit"] += " · Roccia Loops, estratto con livello e dissolvenze adattati · " + LICENCES[r["licence"]]
        credits.add(f"- {r['credit']} · {r['source_url']} · {r['licence']}")
        rows.append(dict(r, id=sid, kind="oneshot", path=sid + ".flac", clap=None, star=False,
                         sample_rate=sr, channels=x.shape[1], duration_s=round(len(x)/sr, 6),
                         description=label + " · " + r["description"], quality_notes="",
                         loudness_lufs=measure.integrated_lufs(x.T, sr), peak_db=round(measure.db(np.max(np.abs(x))), 2),
                         bands=measure.band_balance(x.mean(axis=1), sr)))
        log[sid] = dict(details, source=r["source"], original_id=r["id"], sample=original,
                        licence=r["licence"], url=r["source_url"], source_pcm=src, pcm_sha256=digest)
    if not rows:
        raise ValueError("No new sounds")
    meta = {"name":"scene", "version":"1", "count":len(rows)}
    db = str(dest / "index.sqlite")
    index.create(db, meta)
    index.add(db, rows)
    for name, data in [("samples",log), ("pack",meta)]:
        (dest / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2)+"\n")
    (dest / "CREDITS.md").write_text("# Roccia Loops · Scene\n\n" + "\n".join(sorted(credits)) + "\n")
    if sum(f.stat().st_size for f in dest.rglob("*") if f.is_file()) > BUDGET:
        raise ValueError("Pack too large")
    print(meta, Counter(r["category"] for r in rows))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--staging", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if args.out.exists() or shutil.disk_usage(args.out.parent).free < KEEP_FREE + BUDGET:
        parser.error("Choose a fresh path with free space")
    with tempfile.TemporaryDirectory(dir=args.out.parent) as temp:
        dest = Path(temp) / "scene-v1"
        dest.mkdir()
        build(args.staging.resolve(), dest)
        dest.rename(args.out)


if __name__ == "__main__":
    main()
