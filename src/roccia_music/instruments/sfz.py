"""Minimal SFZ reader + generator (port of leggi_sfz/_sfz, extended). Text only, never executes anything."""
from __future__ import annotations

import os
import re

AUDIO_EXT = (".wav", ".flac", ".ogg", ".aif", ".aiff", ".mp3")
_PC = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
KEY_OPCODES = ("key", "lokey", "hikey", "pitch_keycenter", "sw_last", "sw_lokey", "sw_hikey", "sw_down", "sw_up")


def note_value(v: str | int | float) -> float:
    """SFZ key value (MIDI number or name like "Ab1", "c#4", "Ds2"; SFZ convention C4 = 60) -> MIDI."""
    if isinstance(v, (int, float)):
        return v
    s = str(v).strip()
    if re.fullmatch(r"-?\d+(\.\d+)?", s):
        return float(s) if "." in s else int(s)
    m = re.fullmatch(r"([A-Ga-g])([#sb]?)(-?\d+)", s)
    if not m:
        raise ValueError(f"not an SFZ note: {v!r}")
    pc = _PC[m.group(1).lower()] + {"#": 1, "s": 1, "b": -1, "": 0}[m.group(2)]
    return 12 * (int(m.group(3)) + 1) + pc


def _strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    return re.sub(r"//[^\n]*", "", text)


def _expand(path: str, defines: dict[str, str], stack: tuple[str, ...], root_dir: str) -> str:
    """Read a file, apply #define, inline #include (relative to the including file, then to the root file's folder).
    Include loops are cut (a file already on the include stack is skipped)."""
    path = os.path.normpath(path)
    if path in stack:
        return ""
    with open(path, encoding="utf-8", errors="replace") as f:
        text = _strip_comments(f.read())
    out = []
    for line in text.splitlines():
        s = line.strip()
        m = re.match(r'#define\s+(\$\w+)\s+(.*)$', s)
        if m:
            defines[m.group(1)] = m.group(2).strip()
            continue
        m = re.match(r'#include\s+"([^"]+)"', s)
        if m:
            rel = m.group(1).replace("\\", "/")
            for base in (os.path.dirname(path), root_dir):
                cand = os.path.normpath(os.path.join(base, rel))
                if os.path.exists(cand):
                    out.append(_expand(cand, defines, stack + (path,), root_dir))
                    break
            continue
        if "$" in line and defines:
            for k in sorted(defines, key=len, reverse=True):   # longest first: $EXT2 before $EXT
                line = line.replace(k, defines[k])
        out.append(line)
    return "\n".join(out)


def read_sfz(path: str) -> list[dict]:
    """Regions of an SFZ file: <control>/<global>/<master>/<group>/<region> with opcode inheritance and default_path.
    Supports #define and #include (relative, no recursion loops; the original did not). Each region dict has the
    effective opcodes plus "_file" (absolute sample path). Note names: C4 = 60 (SFZ convention).
    <control> note_offset / octave_offset are kept in each region as "_note_offset" (applied by zones()), and
    <control> set_ccN defaults as "_set_cc" ({N: value 0..127}) when the file has any."""
    path = os.path.abspath(path)
    text = _expand(path, {}, (), os.path.dirname(path))
    levels: dict[str, dict] = {"global": {}, "master": {}, "group": {}}
    ctrl: dict[str, str] = {}
    regions: list[tuple[dict, dict, dict]] = []
    cur: dict | None = None
    section = None
    for tok in re.split(r"(<\w+>)", text):
        h = re.fullmatch(r"<(\w+)>", tok)
        if h:
            section = h.group(1)
            if section == "region":
                cur = {}
                regions.append(({**levels["global"], **levels["master"], **levels["group"]}, cur, dict(ctrl)))
            elif section in levels:
                levels[section] = {}
                if section == "global":
                    levels["master"], levels["group"] = {}, {}
                if section == "master":
                    levels["group"] = {}
            elif section == "control":
                pass
            continue
        if section is None:
            continue
        # opcode=value; the value of sample= may contain spaces up to the next opcode
        for m in re.finditer(r"([A-Za-z_][\w]*)=(.*?)(?=\s+[A-Za-z_][\w]*=|\s*$)", tok.strip(), re.S):
            k, v = m.group(1), m.group(2).strip()
            if section == "region" and cur is not None:
                cur[k] = v
            elif section == "control":
                ctrl[k] = v
            elif section in levels:
                levels[section][k] = v
    base = os.path.dirname(path)
    out = []
    set_cc = {}
    for k, v in ctrl.items():
        m = re.fullmatch(r"set_cc(\d+)", k)
        if m:
            try:
                set_cc[int(m.group(1))] = min(127.0, max(0.0, float(v)))
            except ValueError:
                pass
    for inherited, r, c in regions:
        d = {**inherited, **r}
        if "sample" not in d or d["sample"].startswith("*"):
            continue
        rel = os.path.join(c.get("default_path", ""), d["sample"]).replace("\\", "/")
        d["_file"] = os.path.normpath(os.path.join(base, rel))
        try:
            off = int(float(c.get("note_offset", 0))) + 12 * int(float(c.get("octave_offset", 0)))
        except ValueError:
            off = 0
        if off:
            d["_note_offset"] = off
        if set_cc:
            d["_set_cc"] = set_cc
        out.append(d)
    return out


def region_root(d: dict) -> float:
    """Effective pitch the sample plays at, in MIDI: pitch_keycenter (or key / lokey) + note offsets, corrected by
    tune (cents) and transpose (semitones) so that playing note N transposes by N - root."""
    v = d.get("pitch_keycenter", d.get("key", d.get("lokey", "60")))
    root = float(note_value(v)) + d.get("_note_offset", 0)
    root -= float(d.get("tune", 0)) / 100.0 + float(d.get("transpose", 0))
    return root


def zone_dicts(path: str, keep=None, regions: list[dict] | None = None) -> list[dict]:
    """Like zones() but returns dicts: {"root", "layer", "rr", "file", "region"} (region = the opcodes).
    `regions`: the output of read_sfz(path) when the caller already has it (avoids parsing twice)."""
    regs = []
    for d in (read_sfz(path) if regions is None else regions):
        if d.get("trigger", "attack") in ("attack", "first", "legato") and not any(k in d for k in ("sw_last", "sw_down", "sw_up")) \
                and (keep is None or keep(d)):
            try:                                   # malformed numbers: skip the region, never crash
                region_root(d)
                float(d.get("lovel", 1)), float(d.get("lorand", 0)), float(d.get("seq_position", 1))
            except (ValueError, TypeError):
                continue
            regs.append(d)
    lovels = sorted({int(float(d.get("lovel", 1))) for d in regs})
    groups: dict[tuple, list] = {}
    for d in regs:
        root = region_root(d)
        layer = lovels.index(int(float(d.get("lovel", 1)))) + 1
        groups.setdefault((root, layer), []).append(d)
    out, seen = [], set()
    for (root, layer), ds in groups.items():
        ds.sort(key=lambda d: (float(d.get("lorand", 0)), int(float(d.get("seq_position", 1)))))
        rr = 0
        for d in ds:
            if (root, layer, d["_file"]) in seen:      # same take mapped twice in the same layer
                continue
            seen.add((root, layer, d["_file"]))
            if os.path.exists(d["_file"]):
                rr += 1
                r = int(root) if float(root).is_integer() else root
                out.append({"root": r, "layer": layer, "rr": rr, "file": d["_file"], "region": d})
    out.sort(key=lambda z: (z["root"], z["layer"], z["rr"]))
    return out


def zones(path: str, keep=None) -> list[tuple[int, int, int, str]]:
    """Playable zones (root_midi, velocity_layer 1..N, round_robin 1..M, file) from an SFZ: root = pitch_keycenter
    (or key / lokey), layer = rank of lovel, round robin = rank of lorand / seq_position within the same root+layer.
    Release-trigger and keyswitch regions are skipped; `keep(region) -> bool` filters further. Missing files are
    skipped. Roots corrected by tune/transpose may be non-integer floats."""
    return [(z["root"], z["layer"], z["rr"], z["file"]) for z in zone_dicts(path, keep)]


def write_sfz_from_names(folder: str, pattern: str, out_path: str, octave_offset: int = 0,
                         pitch_map: dict[str, float] | None = None) -> str:
    """Generate an SFZ for a folder of samples named by note (e.g. VSCO-2 `_(?P<n>[A-G]#?\\d)_v(?P<v>\\d)_(?P<rr>\\d)`).
    octave_offset fixes libraries whose names are an octave off; pitch_map gives measured pitches per file (Hadzi-Fia).
    Used by scripts/build_pack.py (package C) so that every pack instrument is an SFZ. Returns out_path.

    pattern: regex searched in each file's path relative to `folder` (POSIX separators); group `n` = note name
    (C4 = 60; sharps "#" or "s", flats "b"), optional `v` = velocity layer (any sortable number), optional `rr` =
    round robin. Files are searched recursively. pitch_map keys: relative path or basename -> measured MIDI pitch
    (float); a mapped file does not need a note name. The SFZ uses numeric keys, splits the keyboard between sampled
    roots (ties go to the upper sample, i.e. transposing down), splits velocity evenly between layers and uses
    seq_length/seq_position for round robins; measured pitches become pitch_keycenter + tune (cents)."""
    folder = os.path.abspath(folder)
    out_path = os.path.abspath(out_path)
    rx = re.compile(pattern)
    pitch_map = pitch_map or {}
    items = []
    for dp, _, fns in os.walk(folder):
        for fn in sorted(fns):
            if not fn.lower().endswith(AUDIO_EXT):
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, folder).replace(os.sep, "/")
            m = rx.search(rel)
            measured = pitch_map.get(rel, pitch_map.get(fn))
            if measured is None and not (m and m.groupdict().get("n")):
                continue
            gd = m.groupdict() if m else {}
            root = float(measured) if measured is not None else float(note_value(gd["n"])) + 12 * octave_offset
            v = gd.get("v")
            rr = gd.get("rr")
            items.append({"rel": rel, "root": root, "v": float(v) if v not in (None, "") else 1.0,
                          "rr": float(rr) if rr not in (None, "") else 1.0})
    if not items:
        raise ValueError(f"no sample in {folder} matches {pattern!r}")
    layers = sorted({it["v"] for it in items})
    L = len(layers)
    vel_edges = [round(127 * k / L) for k in range(L + 1)]
    out_dir = os.path.dirname(out_path)
    default_path = os.path.relpath(folder, out_dir).replace(os.sep, "/")
    lines = ["// Generated by Roccia Music (instruments.sfz.write_sfz_from_names). CC0.",
             f"// source folder: {os.path.basename(folder)}  pattern: {pattern}  octave_offset: {octave_offset}",
             "<control>", f"default_path={'' if default_path == '.' else default_path + '/'}", ""]
    for li, lv in enumerate(layers):
        lay = [it for it in items if it["v"] == lv]
        keys = sorted({round(it["root"]) for it in lay})
        bounds = {}
        for i, k in enumerate(keys):
            lo = 0 if i == 0 else bounds[keys[i - 1]][1] + 1
            hi = 127 if i == len(keys) - 1 else int(-(-(k + keys[i + 1]) // 2)) - 1
            hi = max(hi, k)
            bounds[k] = (max(0, lo), min(127, hi))
        for k in keys:
            takes = sorted([it for it in lay if round(it["root"]) == k], key=lambda it: (it["rr"], it["rel"]))
            lo, hi = bounds[k]
            lines += ["<group>", f"lokey={lo} hikey={hi} pitch_keycenter={k} lovel={vel_edges[li] + 1} hivel={vel_edges[li + 1]}"
                      + (f" seq_length={len(takes)}" if len(takes) > 1 else "")]
            for j, it in enumerate(takes, 1):
                tune = round((k - it["root"]) * 100, 1)
                extra = (f" seq_position={j}" if len(takes) > 1 else "") + (f" tune={tune:g}" if abs(tune) >= 0.1 else "")
                lines.append(f"<region> sample={it['rel']}{extra}")
            lines.append("")
    os.makedirs(out_dir, exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines))
    return out_path
