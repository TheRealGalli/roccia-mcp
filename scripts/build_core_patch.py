#!/usr/bin/env python3
"""Build a small patch for an already released pack: the files that were packed wrong, converted again.

Why: core v1 was built with a converter that read 32-bit float WAVs as integers, so 197 samples (a double bass, a
909 kit, body percussion) became silent FLACs. A patch replaces just those files instead of a 2 GB re-release:
the manifest lists it under the pack's "patches" and sounds_install applies it over the installed pack.

  python scripts/build_core_patch.py --pack-files <installed core>/files --staging <dir> [--staging <dir> ...] \\
      --extra <file to add>=<path inside files/> --out roccia-sounds-core-v1-fix1.zip

It finds every silent audio file in --pack-files, looks for the same relative path (any lossless extension) in the
staging dirs, converts it with build_pack.convert_audio, checks that the result is not silent and zips it at the
same relative path. Prints the manifest entry (id, file, size, sha256).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
import zipfile

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_pack import convert_audio  # noqa: E402

AUDIO = (".flac", ".wav", ".aif", ".aiff")


def silent(path: str) -> bool:
    try:
        y, _ = sf.read(path, always_2d=True)
    except Exception:
        return False
    return y.size == 0 or float(np.abs(y).max()) < 1e-4


def find_source(rel: str, stagings: list[str], aliases: dict[str, str]) -> str | None:
    top, _, rest = rel.partition("/")
    stem = os.path.splitext(rest)[0]
    for st in stagings:
        for t in (top, aliases.get(top, top)):
            for ext in AUDIO:
                p = os.path.join(st, t, stem + ext)
                if os.path.exists(p):
                    return p
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pack-files", required=True)
    ap.add_argument("--staging", action="append", required=True)
    ap.add_argument("--alias", action="append", default=[], help="pack folder=staging folder")
    ap.add_argument("--extra", action="append", default=[], help="local file=path inside files/")
    ap.add_argument("--max-kb", type=int, default=3, help="only files up to this size are checked for silence")
    ap.add_argument("--id", default="fix1")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    aliases = dict(x.split("=", 1) for x in a.alias)
    todo, missing = [], []
    for dp, _, fns in os.walk(a.pack_files):
        for fn in fns:
            p = os.path.join(dp, fn)
            if fn.lower().endswith(AUDIO) and os.path.getsize(p) <= a.max_kb * 1024 and silent(p):
                rel = os.path.relpath(p, a.pack_files).replace(os.sep, "/")
                src = find_source(rel, a.staging, aliases)
                (todo if src else missing).append((rel, src))
    n = 0
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(a.out, "w", zipfile.ZIP_STORED) as z:
        for rel, src in sorted(todo):
            out = convert_audio(src, os.path.join(tmp, "x"))
            if os.path.splitext(out)[1].lower() != os.path.splitext(rel)[1].lower() or silent(out):
                missing.append((rel, src))
                os.remove(out)
                continue
            z.write(out, rel)
            os.remove(out)
            n += 1
        for x in a.extra:
            local, rel = x.split("=", 1)
            z.write(local, rel)
            n += 1
    h = hashlib.sha256(open(a.out, "rb").read()).hexdigest()
    print(json.dumps({"id": a.id, "file": os.path.basename(a.out), "size": os.path.getsize(a.out), "sha256": h,
                      "files": n, "not_fixed": [m[0] for m in missing]}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
