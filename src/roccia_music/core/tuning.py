"""Microtuning: Scala .scl scales, .kbm keyboard mappings, and built-in tunings (maqam, makam, shruti, gamelan).

A Tuning turns a MIDI key number into a fractional MIDI pitch: Tuning.pitch(64) -> 63.5 means "the E key sounds a
quarter tone flat". The engine plays sampler notes as float MIDI, and the MIDI export writes the fraction as pitch bend.

Scala semantics (own parser, text only; format described at huygens-fokker.org/scala/scl_format.html):
  * .scl: description line, number of degrees, then one pitch per line: a value with a "." is cents, otherwise a ratio
    "a/b" or an integer "a". The last pitch is the period (usually 2/1). Lines starting with "!" are comments.
  * .kbm: map size, first key, last key, middle key (where degree 0 sits), reference key, reference frequency,
    formal-octave degree, then `map size` entries (a degree number or "x" for an unmapped key).
  * No .kbm: linear mapping, degree 0 on the root key, and the root key keeps its 12-TET pitch (so tuning_root says
    which key is the tonic, and the tonic never moves).
Unmapped keys ("x") fall back to their 12-TET pitch (Scala would leave them silent).

Built-in tunings are written here from published theory (interval sizes in cents, commas or ratios), never copied
from the Scala archive. Most are "12-key" tunings: the scale's degrees replace the nearest chromatic keys relative to
the root and the other keys stay 12-TET, so a part written with ordinary note names (E4 in maqam rast on C) gets the
microtonal pitch (E half-flat) without remapping. "shruti-22" and "N-tet"/"N-edo" are linear (one degree per key).
"""
from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass, field
from fractions import Fraction

from .errors import RocciaError

# ------------------------------------------------------------------ data model


@dataclass
class Keymap:
    """A Scala .kbm keyboard mapping. size 0 = linear mapping."""
    size: int = 0
    first: int = 0
    last: int = 127
    middle: int = 60
    ref_key: int = 69
    ref_hz: float = 440.0
    octave_degree: int = 0
    mapping: list = field(default_factory=list)      # degree int or None ("x") for each of `size` keys

    def to_kbm(self, description: str = "") -> str:
        lines = ["! roccia-music keyboard mapping", f"! {description}".rstrip(), "!",
                 str(self.size), str(self.first), str(self.last), str(self.middle), str(self.ref_key),
                 f"{self.ref_hz:.6f}", str(self.octave_degree), "! mapping"]
        lines += ["x" if m is None else str(m) for m in self.mapping]
        return "\n".join(lines) + "\n"


def _fmt_pitch(cents: float, text: str | None) -> str:
    if text:
        return text
    return f"{cents:.6f}"


class Tuning:
    """A scale (degree cents + period) with a keyboard mapping. pitch(key) -> fractional MIDI pitch."""

    def __init__(self, name: str, cents: list[float], keymap: Keymap | None = None, root: float = 60,
                 description: str = "", texts: list[str | None] | None = None, kind: str = "linear"):
        if not cents:
            raise RocciaError(f"tuning {name!r} has no degrees")
        if cents[-1] <= 0:
            raise RocciaError(f"tuning {name!r}: the period (last pitch) must be above 1/1")
        self.name = name
        self.description = description or name
        self.cents = [float(c) for c in cents]           # degrees 1..n, the last one is the period
        self.texts = list(texts) if texts else [None] * len(cents)
        self.root = int(round(root))
        self.kind = kind
        if keymap is None:
            r = self.root
            keymap = Keymap(size=0, middle=r, ref_key=r, ref_hz=440.0 * 2 ** ((r - 69) / 12), octave_degree=0)
        self.keymap = keymap

    # -------------------------------------------------- scale helpers
    @property
    def size(self) -> int:
        return len(self.cents)

    @property
    def period(self) -> float:
        return self.cents[-1]

    def degree_cents(self, degree: int) -> float:
        n = self.size
        o, r = divmod(int(degree), n)
        return o * self.period + (0.0 if r == 0 else self.cents[r - 1])

    def _degree_of_key(self, key: int) -> int | None:
        km = self.keymap
        d = key - km.middle
        if km.size == 0:
            return d
        o, i = divmod(d, km.size)
        m = km.mapping[i] if i < len(km.mapping) else None
        if m is None:
            return None
        octave = km.octave_degree or self.size
        return o * octave + int(m)

    def hz(self, key: float) -> float:
        """Frequency of a (possibly fractional) key. A fractional part is added on top in 12-TET semitones."""
        k = int(math.floor(key + 0.5))
        frac = float(key) - k
        km = self.keymap
        dk = self._degree_of_key(k)
        dr = self._degree_of_key(km.ref_key)
        if dk is None:
            return 440.0 * 2 ** ((key - 69) / 12)
        if dr is None:     # reference key unmapped: use it as if it were the root degree
            dr = 0
        c = self.degree_cents(dk) - self.degree_cents(dr) + 100.0 * frac
        return km.ref_hz * 2 ** (c / 1200.0)

    def pitch(self, midi_note: float) -> float:
        """MIDI key -> fractional MIDI pitch (e.g. 64 -> 63.5 for E half-flat)."""
        return 69.0 + 12.0 * math.log2(self.hz(midi_note) / 440.0)

    def cents_offsets(self) -> list[float]:
        """Deviation from 12-TET (cents) of the keys root .. root+11 (one octave from the root)."""
        return [round((self.pitch(self.root + k) - (self.root + k)) * 100.0, 4) for k in range(12)]

    def info(self) -> dict:
        return {"name": self.name, "description": self.description, "degrees": self.size, "period_cents": self.period,
                "root": self.root, "kind": self.kind, "cents": [round(c, 4) for c in self.cents],
                "offsets_cents": self.cents_offsets()}

    def to_scl(self) -> str:
        lines = [f"! {self.name}.scl", "!", self.description, f" {self.size}", "!"]
        lines += [" " + _fmt_pitch(c, t) for c, t in zip(self.cents, self.texts, strict=True)]
        return "\n".join(lines) + "\n"

    def __repr__(self) -> str:
        return f"Tuning({self.name!r}, {self.size} degrees, root {self.root})"


# ------------------------------------------------------------------ Scala parsing

def _pitch_to_cents(tok: str) -> float:
    if "." in tok:
        return float(tok)
    if "/" in tok:
        a, b = tok.split("/", 1)
        fr = Fraction(int(a), int(b))
    else:
        fr = Fraction(int(tok), 1)
    if fr <= 0:
        raise ValueError(f"non-positive ratio {tok}")
    return 1200.0 * math.log2(fr)


def parse_scl(text: str, name: str = "scale") -> tuple[str, list[float], list[str]]:
    """Scala .scl text -> (description, cents of degrees 1..n, original pitch tokens)."""
    rows = [ln.rstrip("\r\n") for ln in text.splitlines()]
    body = [ln for ln in rows if not ln.lstrip().startswith("!")]
    if len(body) < 2:
        raise RocciaError(f"{name}: not a Scala .scl file (needs a description and a count)")
    desc = body[0].strip()
    try:
        n = int(body[1].split()[0])
    except (ValueError, IndexError):
        raise RocciaError(f"{name}: second line must be the number of notes") from None
    cents, toks = [], []
    for ln in body[2:]:
        if len(cents) == n:
            break
        s = ln.strip()
        if not s:
            continue
        tok = s.split()[0]
        try:
            cents.append(_pitch_to_cents(tok))
        except (ValueError, ZeroDivisionError):
            raise RocciaError(f"{name}: bad pitch {tok!r}") from None
        toks.append(tok)
    if len(cents) != n:
        raise RocciaError(f"{name}: expected {n} pitches, found {len(cents)}")
    return desc, cents, toks


def parse_kbm(text: str, name: str = "mapping") -> Keymap:
    """Scala .kbm text -> Keymap."""
    vals = []
    for ln in text.splitlines():
        s = ln.strip()
        if not s or s.startswith("!"):
            continue
        vals.append(s.split()[0])
    if len(vals) < 7:
        raise RocciaError(f"{name}: not a Scala .kbm file (needs 7 header values)")
    try:
        size, first, last, middle, ref_key = (int(v) for v in vals[:5])
        ref_hz = float(vals[5])
        octave = int(vals[6])
    except ValueError:
        raise RocciaError(f"{name}: bad .kbm header") from None
    mapping: list = []
    for v in vals[7:7 + size]:
        mapping.append(None if v.lower() == "x" else int(v))
    mapping += [None] * (size - len(mapping))
    return Keymap(size, first, last, middle, ref_key, ref_hz, octave, mapping)


# ------------------------------------------------------------------ built-in tunings

HOLDRIAN_COMMA = 1200.0 / 53.0          # Turkish theory: the octave in 53 commas


def _keys12(degrees: list[float]) -> list[float]:
    """Scale degrees (cents from the tonic, < 1200) -> 12 chromatic keys: each degree replaces the nearest chromatic
    key; the other keys stay 12-TET. Returns the 12-degree .scl list (keys 1..11 plus the 1200 period)."""
    keys = [100.0 * k for k in range(12)]
    for c in degrees:
        k = int(math.floor(c / 100.0 + 0.5)) % 12
        if k:
            keys[k] = float(c)
    for a, b in zip(keys, keys[1:], strict=False):
        if b <= a:
            raise ValueError("degrees collide on the 12-key mapping")
    return keys[1:] + [1200.0]


def _ratios(rs: list[str]) -> tuple[list[float], list[str]]:
    return [_pitch_to_cents(r) for r in rs], list(rs)


_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}

# name -> (description, scale degrees in cents from the tonic (12-key) or a full linear .scl list, kind, tonic pc)
# Arabic maqamat in the 24-tone theoretical system (quarter tone = 50 cents; real intonation varies by region).
_MAQAM = {
    "rast": ("Maqam Rast (24-TET): C D E-half-flat F G A B-half-flat", [0, 200, 350, 500, 700, 900, 1050], "C"),
    "bayati": ("Maqam Bayati (24-TET): D E-half-flat F G A Bb C", [0, 150, 300, 500, 700, 800, 1000], "D"),
    "hijaz": ("Maqam Hijaz (24-TET): D Eb F# G A Bb C", [0, 100, 400, 500, 700, 800, 1000], "D"),
    "saba": ("Maqam Saba (24-TET): D E-half-flat F Gb A Bb C", [0, 150, 300, 400, 700, 800, 1000], "D"),
    "nahawand": ("Maqam Nahawand (24-TET): C D Eb F G Ab B", [0, 200, 300, 500, 700, 800, 1100], "C"),
    "kurd": ("Maqam Kurd (24-TET): D Eb F G A Bb C", [0, 100, 300, 500, 700, 800, 1000], "D"),
}
# Turkish makamlar, Arel-Ezgi-Uzdilek theory in Holdrian commas (whole tone 9, bakiye 4, kucuk mucenneb 5,
# buyuk mucenneb 8, artik ikili 12). Step sizes per degree:
_MAKAM = {
    "makam-rast": ("Makam Rast (53-TET commas 9 8 5 9 9 8 5): G A B-segah C D E F#-evic", [9, 8, 5, 9, 9, 8, 5], "G"),
    "makam-hicaz": ("Makam Hicaz (53-TET commas 5 12 5 9 8 5 9): A Bb C# D E F#-evic G", [5, 12, 5, 9, 8, 5, 9], "A"),
    "makam-ussak": ("Makam Ussak (53-TET commas 8 5 9 9 4 9 9): A B-segah C D E F G", [8, 5, 9, 9, 4, 9, 9], "A"),
}
# 22 shrutis as just ratios (the common modern reading of the Natyashastra/Sangita Ratnakara shrutis).
_SHRUTI22 = ["256/243", "16/15", "10/9", "9/8", "32/27", "6/5", "5/4", "81/64", "4/3", "27/20", "45/32", "729/512",
             "3/2", "128/81", "8/5", "5/3", "27/16", "16/9", "9/5", "15/8", "243/128", "2/1"]
# 5-limit just chromatic scale (also the usual just reading of the 12 swaras: Sa, komal Re ... Ni).
_JUST12 = ["16/15", "9/8", "6/5", "5/4", "4/3", "45/32", "3/2", "8/5", "5/3", "9/5", "15/8", "2/1"]
_PYTHAGOREAN12 = ["256/243", "9/8", "32/27", "81/64", "4/3", "729/512", "3/2", "128/81", "27/16", "16/9", "243/128", "2/1"]
# Javanese gamelan: APPROXIMATIONS. Every gamelan ensemble has its own tuning (embat); these are typical averages of
# published measurements, for flavour only. Slendro ~ 5 nearly equal steps; pelog 7 unequal steps.
_GAMELAN = {
    "slendro": ("Slendro (approximation; real gamelan tunings vary by ensemble)", [0, 240, 480, 720, 960], "C"),
    "pelog": ("Pelog (approximation; real gamelan tunings vary by ensemble)", [0, 120, 270, 540, 670, 785, 950], "C"),
}

_ALIASES = {"12tet": "12-tet", "12-edo": "12-tet", "12edo": "12-tet", "equal": "12-tet", "et": "12-tet",
            "ji": "just", "just-intonation": "just", "5-limit": "just", "hicaz": "makam-hicaz", "ussak": "makam-ussak",
            "uşşak": "makam-ussak", "rast-makam": "makam-rast", "shruti": "shruti-22", "shrutis": "shruti-22",
            "22-shruti": "shruti-22", "bayyati": "bayati", "nahawend": "nahawand", "hejaz": "hijaz"}


def list_tunings() -> list[dict]:
    """Built-in tunings: [{"name", "description", "kind", "default_root"}]. Also accepted: "N-tet"/"N-edo", .scl paths."""
    out = [{"name": "12-tet", "description": "12-tone equal temperament (no change)", "kind": "keys12", "default_root": "C"},
           {"name": "just", "description": "5-limit just intonation, 12 keys from the root", "kind": "keys12",
            "default_root": "C"},
           {"name": "pythagorean", "description": "Pythagorean (3-limit), 12 keys from the root", "kind": "keys12",
            "default_root": "C"}]
    for k, (d, _, pc) in {**_MAQAM, **_MAKAM, **_GAMELAN}.items():
        out.append({"name": k, "description": d, "kind": "keys12", "default_root": pc})
    out.append({"name": "shruti-22", "description": "22 shrutis as just ratios, one shruti per key (linear)",
                "kind": "linear", "default_root": "C"})
    out.append({"name": "N-tet", "description": "any equal temperament, e.g. 24-tet (quarter tones), 53-tet; linear",
                "kind": "linear", "default_root": "C"})
    return out


def _root_midi(root, default_pc: str) -> int:
    if root is None:
        return 60 + _PC[default_pc]
    if isinstance(root, (int, float)):
        return int(round(root))
    s = str(root).strip()
    m = re.fullmatch(r"([A-Ga-g])([#sb]?)", s)
    if m:
        return 60 + (_PC[m.group(1).upper()] + {"#": 1, "s": 1, "b": -1, "": 0}[m.group(2)]) % 12
    from .notes import note_to_midi
    try:
        return int(round(float(note_to_midi(s))))
    except ValueError:
        raise RocciaError(f"bad tuning root {root!r}", hint='a MIDI number, a note ("D4") or a pitch class ("D")') from None


def _builtin(key: str, root) -> Tuning | None:
    if key == "12-tet":
        return Tuning("12-tet", [100.0 * k for k in range(1, 13)], root=_root_midi(root, "C"),
                      description="12-tone equal temperament", kind="keys12")
    if key in ("just", "pythagorean"):
        rs = _JUST12 if key == "just" else _PYTHAGOREAN12
        c, t = _ratios(rs)
        return Tuning(key, c, root=_root_midi(root, "C"), texts=t, kind="keys12",
                      description="5-limit just intonation" if key == "just" else "Pythagorean tuning")
    if key in _MAQAM or key in _GAMELAN:
        d, deg, pc = (_MAQAM.get(key) or _GAMELAN[key])
        return Tuning(key, _keys12(deg), root=_root_midi(root, pc), description=d, kind="keys12")
    if key in _MAKAM:
        d, steps, pc = _MAKAM[key]
        if sum(steps) != 53:
            raise AssertionError(key)
        acc, deg = 0, [0.0]
        for s in steps[:-1]:
            acc += s
            deg.append(acc * HOLDRIAN_COMMA)
        return Tuning(key, _keys12(deg), root=_root_midi(root, pc), description=d, kind="keys12")
    if key == "shruti-22":
        c, t = _ratios(_SHRUTI22)
        return Tuning(key, c, root=_root_midi(root, "C"), texts=t, kind="linear",
                      description="22 shrutis (just ratios), one per key")
    m = re.fullmatch(r"(\d+)-?(tet|edo|et)", key)
    if m:
        n = int(m.group(1))
        if not 1 <= n <= 1000:
            raise RocciaError(f"{key}: 1..1000 divisions")
        return Tuning(f"{n}-tet", [1200.0 * k / n for k in range(1, n + 1)], root=_root_midi(root, "C"),
                      description=f"{n}-tone equal temperament", kind="keys12" if n == 12 else "linear")
    return None


def get_tuning(name_or_path: str, root=None, kbm: str | None = None, base_dir: str | None = None) -> Tuning:
    """A built-in name (see list_tunings; "24-tet" etc. too) or a path to a .scl file (relative to base_dir).
    root: the tonic key (MIDI number, "D4" or pitch class "D"; default: the tuning's usual tonic, octave 4).
    kbm: optional .kbm path (replaces the default linear mapping; then root is ignored)."""
    if isinstance(name_or_path, Tuning):
        return name_or_path
    if not isinstance(name_or_path, str) or not name_or_path.strip():
        raise RocciaError("tuning must be a name or a .scl path", hint=f"names: {[t['name'] for t in list_tunings()]}")
    s = name_or_path.strip()
    key = s.lower().replace("_", "-").replace(" ", "-")
    key = _ALIASES.get(key, key)
    if key.startswith("maqam-"):
        key = key[6:]
    t = None if s.lower().endswith(".scl") else _builtin(key, root)
    if t is None:
        path = s if os.path.isabs(s) or not base_dir else os.path.join(base_dir, s)
        path = os.path.abspath(os.path.expanduser(path))
        if not os.path.exists(path):
            raise RocciaError(f"unknown tuning {name_or_path!r}",
                              hint=f"built-ins: {[x['name'] for x in list_tunings()]}, or the path of a .scl file")
        with open(path, encoding="utf-8", errors="replace") as f:
            desc, cents, toks = parse_scl(f.read(), os.path.basename(path))
        name = os.path.splitext(os.path.basename(path))[0]
        t = Tuning(name, cents, root=_root_midi(root, "C"), description=desc, texts=toks,
                   kind="keys12" if len(cents) == 12 else "linear")
    if kbm:
        kp = kbm if os.path.isabs(kbm) or not base_dir else os.path.join(base_dir, kbm)
        kp = os.path.abspath(os.path.expanduser(kp))
        if not os.path.exists(kp):
            raise RocciaError(f".kbm file not found: {kbm}")
        with open(kp, encoding="utf-8", errors="replace") as f:
            t.keymap = parse_kbm(f.read(), os.path.basename(kp))
        t.root = t.keymap.middle
    return t
