"""Reclassify the legacy Epic Choir "oh" rows in a NEW COPY of a core index.

The original pack mistook a vowel for a drum abbreviation. Preserve the old
refs for compatibility and use the exact SFZ zone, verified against the file.
"""
import argparse
import sqlite3
from pathlib import Path

import soundfile as sf

from roccia_music.instruments import sfz
from roccia_music.sounds import _measure as measure
from roccia_music.sounds import index


def repair(pack, dest):
    if dest.exists():
        raise FileExistsError(dest)
    base = (pack / 'files' / 'epic-choir').resolve()
    zones = sfz.zone_dicts(str(base / 'roccia-S_oh.sfz'))
    by_path = {Path(z['file']).resolve(): z for z in zones}
    src = index.connect(pack / 'index.sqlite', readonly=True)
    try:
        corrections = []
        for sid, rel in src.execute("""SELECT id,path FROM sounds
                WHERE kind='oneshot' AND source='epic-choir' AND role='hat_open'"""):
            path = (pack / 'files' / rel).resolve()
            if not path.is_relative_to(base) or path not in by_path:
                raise ValueError(rel)
            z = by_path[path]
            data, sr = sf.read(path, always_2d=True)
            estimate = measure.detect_pitch(data.mean(axis=1), sr, max_s=.5)
            if estimate["confidence"] < .6 or abs(estimate["midi"]-z["root"]) > .4:
                raise ValueError((rel, estimate))
            layer = {1:'piano', 2:'mezzoforte', 3:'forte'}[z['layer']]
            name = f"Coro O {layer} {measure.midi_name(z['root'])} · soprano, vocale tenuta"
            corrections.append((estimate["midi"], name, sid))
        if not corrections:
            raise ValueError("No matching rows")
        out = sqlite3.connect(dest)
        try:
            src.backup(out)
            with out:
                out.executemany("""UPDATE sounds SET category='choir', subcategory='sustain',
                    role='choir', root_midi=?, description=? WHERE id=?""", corrections)
                out.execute("INSERT INTO sounds_fts(sounds_fts) VALUES('rebuild')")
            if out.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("Invalid copy")
        finally:
            out.close()
        return len(corrections)
    finally:
        src.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path)
    parser.add_argument("dest", type=Path)
    args = parser.parse_args()
    print(repair(args.pack, args.dest), "corrected rows")
