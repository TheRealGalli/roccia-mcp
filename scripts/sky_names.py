"""Append invented, permanent names to the bundled sound registry. Run before building the offline library."""
from __future__ import annotations

import hashlib
import json
import re
from contextlib import closing
from pathlib import Path

from roccia_music.sounds import index

BANKS = {"core", "crate", "drums-plus", "live", "presets", "scene", "synths-vintage", "textures-space", "winds-orch", "world"}
DEST = Path(__file__).resolve().parents[1] / "src/roccia_music/sounds/sky.json"

# Pulses have short, clear attacks. Sustained sounds favour vowels and liquids.
START = ("Al Am An Ar As Av El En Er Es Ev Il Ir Is Or Os Ul Ur Va Ve Vi Vo "
         "Sa Se Si So Na Ne Ni No La Le Li Lu Ly Ma Me Mi Mo Ra Re Ri Ro").split()
BEAT = "Ka Ko Ta Te To Tri Dra Dre Da Do Ky Tro Kry Ca Co Cae Bria Tor Ex Hex Az Ze Zy Ax".split()
SOFT = "Ae Eri Auri Eo Io Olo Lia Lua Lio Una Ora Aza Fio Vae Vie Nia Eli Lae Is Ori Sia".split()
MID = ("la le li lo lu ra re ri ro ru va ve vi vo sa se si so ta te ti to na ne ni no "
       "me ma mi mo di da de do ze za zi ca ce co ly ry").split()
END = ("a e o ia io ea eo ara era ira ora ura ari iri ori ana ena ina ona una ane ene ine one une "
       "as is os us um ix ex on en an yn es el il al or ar ir ur eis iel ian ion ioa ior eth ath oth "
       "ai ei oi au yx ynis enis alis elis oris iris eris ium eon aon").split()
FORMS = ("kick", "hat", "snare", "clap", "drums", "perc", "impact", "bass", "808")


def candidates(ref, family):
    starts = BEAT + START if family.startswith(FORMS) else SOFT + START
    for attempt in range(500):
        seed = hashlib.blake2s(f"{ref}|{attempt}".encode(), digest_size=12).digest()
        def pick(items, i, seed=seed):
            return items[int.from_bytes(seed[i:i+2], "big") % len(items)]
        name = pick(starts, 0) + pick(MID, 2)
        if seed[8] < 68:
            name += pick(MID, 4)
        tail = pick(END, 6)
        if tail[0] in "aeiouy" and name[-1] in "aeiouy" and seed[9] < 190:
            name = name[:-1]
        name += tail
        if not 5 <= len(name) <= 9 or re.search(r"([a-z])\1|[aeiouy]{3}|[^aeiouy]{4}|(..)\2", name.lower()):
            continue
        if not re.search("satan|cazz|fott|merd|porc|cess|figa|anus|pene|tett|piss|shit|fuck|dick|nigg|naz[iy]|sesso", name.lower()):
            yield name


def extend(names, refs):
    reserved = {n.casefold() for n in names.values()}
    for ref, family in sorted(refs.items()):
        if ref in names:
            continue
        chosen = next(name for name in candidates(ref, family) if name.casefold() not in reserved)
        names[ref] = chosen
        reserved.add(chosen.casefold())


if __name__ == "__main__":
    names = json.loads(DEST.read_text(encoding="utf-8")) if DEST.exists() else {}
    refs = {}
    for bank in index.installed_indexes():
        if bank["kind"] != "starter" and not (bank["kind"] == "pack" and bank["name"] in BANKS):
            continue
        with closing(index.connect(bank["db"], readonly=True)) as db:
            for row in db.execute("SELECT id, role, category FROM sounds"):
                ref = index.ref_for(bank, row["id"])
                refs[ref] = row["role"] or row["category"]
    extend(names, refs)
    if len({n.casefold() for n in names.values()}) != len(names):
        raise ValueError("Duplicate name in registry")
    DEST.write_text(json.dumps(names, sort_keys=True, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(len(names), "stable names")
