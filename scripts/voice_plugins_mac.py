"""Fetch the tested VST3 builds directly from their projects on Apple Silicon. No system install."""
from __future__ import annotations

import argparse
import hashlib
import platform
import shutil
import subprocess
import tempfile
import urllib.request
from pathlib import Path

from roccia_music.core.paths import data_dir

SOURCES = [
    ("ZL-Audio/ZLEqualizer", "1.4.2", "ZL.Equalizer.2-1.4.2-macOS-arm64.dmg",
     "12122f35b25d3707aac19e83ee9d57a47e7257962c92e40650392bb2e1b95fff", ["ZL Equalizer 2"]),
    ("ZL-Audio/ZLCompressor", "0.6.1", "ZL.Compressor-0.6.1-macOS-arm64.dmg",
     "7a38ed5a54aea2300ee430decbd261d5c6539573ff6e7d56071bc49ce3d6df0d", ["ZL Compressor"]),
    ("DuckDSP/quackapella", "v0.1.0", "Quackapella-0.1.0-macos-vst3.zip",
     "de8c964f218153551b0f0b654441f1bd0597898b884ada22b397a957e0040662", ["Quackapella"]),
    ("michaelwillis/dragonfly-reverb", "3.2.10", "dragonfly-reverb-3.2.10-macos-universal.dmg",
     "e0b854b92a4e51ce5851320fb1a9f91ab1a4309f997de070e175b3e5cab4adaf",
     ["DragonflyHallReverb", "DragonflyRoomReverb", "DragonflyPlateReverb", "DragonflyEarlyReflections"]),
    ("Chowdhury-DSP/ChowMatrix", "v1.3.0", "ChowMatrix-Mac-1.3.0.dmg",
     "11705e4cfb023525e8b6830fb29feb046eac05688428a12a8fdad48dc9a9fdcf", ["ChowMatrix"]),
    ("Chowdhury-DSP/BYOD", "v1.3.0", "BYOD-Mac-1.3.0.dmg",
     "997a0508b00a583d8563eb0e330c7e318fe43e7f4f3b06ba3d389221aeb7254a", ["BYOD"]),
]


def unpack(archive, dest):
    if archive.suffix == ".zip":
        subprocess.run(["ditto", "-x", "-k", archive, dest], check=True)
        return
    mount = dest.parent / "image"
    subprocess.run(["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, archive], check=True)
    try:
        package, = mount.glob("*.pkg")
        subprocess.run(["pkgutil", "--expand-full", package, dest], check=True)
    finally:
        subprocess.run(["hdiutil", "detach", mount], check=True)


def install(apply=False, cache=None):
    if apply and (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise SystemExit("These downloads require macOS on Apple Silicon.")
    target = data_dir() / "voice-vst3"
    for repo, tag, file, digest, names in SOURCES:
        bundles = [n + ".vst3" for n in names if not (target / (n + ".vst3")).exists()]
        if not bundles:
            continue
        url = f"https://github.com/{repo}/releases/download/{tag}/{file}"
        print(url, "->", target, bundles, flush=True)
        if not apply:
            continue
        target.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=target) as temp:
            archive = (cache or Path(temp)) / file
            if not cache:
                with urllib.request.urlopen(url, timeout=90) as response, archive.open("xb") as out:
                    shutil.copyfileobj(response, out)
            if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
                raise ValueError(f"Unexpected SHA-256 for {file}")
            payload = Path(temp) / "expanded"
            unpack(archive, payload)
            for bundle in bundles:
                source, = [f for f in payload.rglob(bundle) if "AAX.pkg" not in f.parts]
                if not (source / "Contents/MacOS").is_dir():
                    raise ValueError(f"Invalid bundle {bundle}")
                source.rename(target / bundle)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Download and add missing bundles only (~170 MB download)")
    parser.add_argument("--cache", type=Path, help="Use verified release archives from this directory offline")
    args = parser.parse_args()
    install(args.apply, args.cache)
