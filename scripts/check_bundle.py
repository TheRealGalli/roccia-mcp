"""Compare a release workspace with its catalog, ZIP inputs and entry files."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile

from build import BASE, ENTRIES, ROOT, VISION, check_vision, metadata, verify, vision_entries


def check_bundle(audio, vision, bundle):
    pins = json.loads((ROOT / "catalog.json").read_bytes())["modules"]
    check_vision(pins["vision"])
    verify(audio, pins["audio"])
    verify(vision, pins["vision"], "Vision")
    expected = {BASE + name: (ROOT / "workspace" / name).read_bytes() for name in ENTRIES}
    version = pins["vision"]["version"]
    expected[BASE + "roccia.json"] = metadata(pins["audio"]["version"], version)
    expected[BASE + VISION] = b""
    with ZipFile(bundle) as out, ZipFile(audio) as sound, ZipFile(vision) as picture:
        names = set(expected)
        for name, data in expected.items():
            mode = out.getinfo(name).external_attr >> 16
            if mode != (0o40755 if name.endswith("/") else 0o100644) or out.read(name) != data:
                raise ValueError("Invalid workspace entry " + name)
        for src, items in ((sound, sound.infolist()), (picture, vision_entries(picture, version))):
            for item in items:
                name = BASE + item.filename
                if name in names or out.read(name) != src.read(item):
                    raise ValueError("Duplicate or changed module file " + name)
                names.add(name)
                entry = out.getinfo(name)
                if src is sound:
                    if entry.external_attr != item.external_attr or entry.create_system != item.create_system:
                        raise ValueError("Changed Audio permissions " + name)
                else:
                    mode = 0o40755 if item.is_dir() else (0o100755 if item.external_attr >> 16 & 0o111 else 0o100644)
                    if entry.external_attr >> 16 != mode:
                        raise ValueError("Changed Vision permissions " + name)
        if len(out.namelist()) != len(names) or set(out.namelist()) != names:
            raise ValueError("Unexpected workspace entries")
    digest = sha256(bundle.read_bytes()).hexdigest()
    if bundle.with_name("SHA256SUMS.txt").read_text(encoding="ascii") != f"{digest}  {bundle.name}\n":
        raise ValueError("Incorrect workspace checksum")
    print(f"{len(names)} entries verified · {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("audio", "vision", "bundle"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    check_bundle(args.audio, args.vision, args.bundle)
