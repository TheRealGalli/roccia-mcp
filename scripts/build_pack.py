#!/usr/bin/env python3
"""Build a sound pack (.rmpack) or the starter set from staging folders (work package C). Rerunnable.

  python -I scripts/build_pack.py --staging "<staging dir>" [--items extra-items.json ...] --name core --version 1 \
      --out "<release dir>" [--split 1.9G] [--base-url https://github.com/<owner>/<repo>/releases/download/<tag>/]
  python -I scripts/build_pack.py --staging ... --items ... --starter          # the <= 50 MB starter set, in the package
  python -I scripts/build_pack.py --staging ... --dry-run                      # what would be included / refused

INPUTS
  --staging DIR   one folder per source: <DIR>/<source>/{LICENSE-SOURCE.txt, provenance.json, ...files}; optional
                  <DIR>/CATALOG-*.json files describe entries ({"entries": [{"path": "<source>/<rel>", "category",
                  "subcategory", "role", "genre_tags", "quality_notes", "star", "starter", ...}]}).
                  provenance.json: {"licence", "author", "credit_line" | "credit", "official_page" | "url", "notes",
                  optional "include": false, optional "category"}.
  --items FILE    already-curated items from elsewhere (same policy applies): {"sources": {key: {"name", "licence",
                  "author", "url", "credit", "licence_file" | "licence_text"}}, "items": [{"id", "src" (absolute file,
                  folder or .sfz), "root" (folder to copy with an .sfz), "kind", "category", "subcategory", "role",
                  "genre_tags", "mood_tags", "description", "quality_notes", "star", "starter", "source", "dest"}]}

POLICY (rule 1 of the project, enforced here, not left to the caller)
  * licence must be CC0-1.0, PD, Unlicense, CC-BY-3.0/4.0 or CC-BY-SA-3.0/4.0 (BY-SA kept in its own source folder
    with its licence); anything else is REFUSED and listed in the report (e.g. "personal use", NC, Sampling Plus,
    GPL, unknown);
  * a licence statement that itself says "not verified / pending / unclear" is refused;
  * a source without provenance.json is skipped (still being downloaded or never checked);
  * the starter set takes only CC0 / PD / Unlicense items marked "starter" and must stay <= 50 MB.

OUTPUT (pack)
  ZIP (stored): pack.json, index.sqlite, files/<source>/..., LICENSES/<source>.txt, CREDITS.md; audio converted to
  FLAC (lossless, original sample rate and bit depth; WAVs with embedded loop points and lossy originals are kept as
  they are); SFZ sample paths rewritten; name-mapped multisample folders get a generated SFZ. Written straight into
  <= --split sized parts (no second copy on disk). Then: sha256 per part and joined, roccia-sounds.json (release
  manifest, merged with an existing one), SHA256SUMS, credits-<name>.json; the repo CREDITS.md is regenerated.
Reads staged audio as data only (python -I, never executes anything from the staging dirs).
"""
from __future__ import annotations

import argparse
import datetime as _dt
import glob
import hashlib
import io
import json
import os
import posixpath
import re
import shutil
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(REPO, "src"))

from roccia_music.sounds import _measure as M  # noqa: E402
from roccia_music.sounds import index as IDX  # noqa: E402
from roccia_music.sounds.policy import FREE_LICENCES, PACK_ALLOWED, SHARE_ALIKE_LICENCES, has_doubt, music_use_for, normalize_licence  # noqa: E402
from roccia_music.sounds.user import AUDIO_EXT, guess_category, quick_analysis  # noqa: E402

GITHUB_REPO = "TheRealGalli/roccia-mcp"
DEFAULT_BASE_URL = f"https://github.com/{GITHUB_REPO}/releases/download/sounds-v{{version}}/"
STARTER_DIR = os.path.join(REPO, "src", "roccia_music", "sounds", "starter")
LOSSLESS_CONVERT = {".wav", ".aif", ".aiff"}
COLLECTION_THRESHOLD = 300        # more loose files than this in one folder -> one "collection" row
SOURCE_COLLECTION_THRESHOLD = 1500  # more loose files than this in a whole source -> one "collection" row per folder
DRUM_CATS = {"drums", "perc"}
NOTE_RX = re.compile(r"(?:^|[_\-\s.(])([A-Ga-g])(#|s|b)?(-?\d)(?=$|[_\-\s.)])")
VEL_RX = re.compile(r"(?:^|[_\-\s])v(?:el)?(\d{1,3})(?=$|[_\-\s.])", re.I)
DYN_RX = re.compile(r"(?:^|[_\-\s])(ppp|pp|p|mp|mf|f|ff|fff)(?=$|[_\-\s.])")
RR_RX = re.compile(r"(?:^|[_\-\s])rr(\d+)(?=$|[_\-\s.])", re.I)
DYN_ORDER = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"]
PCS = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}

THANKS = """## Thanks

- Every author and library whose free sounds are listed above: Versilian Studios (VCSL, VSCO 2 CE), Karoryfer Samples
  and the sfzinstruments community, the FreePats project, Adventure Kid (AKWF), and every public-domain and
  Creative Commons contributor named in this file.
- NOAA, the U.S. National Park Service, the U.S. Geological Survey and NASA for their public-domain recordings
  (no endorsement implied).
- The free tools some of our own sounds were made with (none are bundled): Surge XT (Surge Synth Team), Odin2,
  CHOW Tape Model, OTT, TDR Nova, Airwindows, Valhalla DSP.
- The Discord producer community, for inspiration: none of their sounds are included.
- Roccia MCP was built in collaboration with Claude by Anthropic.
"""


# ------------------------------------------------------------------------------------------------------------ helpers

def log(*a):
    print(*a, file=sys.stderr, flush=True)


def slug(s: str, keep_case: bool = False) -> str:
    s = s if keep_case else s.lower()
    s = re.sub(r"[^A-Za-z0-9#]+", "-", s).replace("#", "s").strip("-")
    return s or "x"


def parse_size(s: str) -> int:
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([KMG]?)B?", s.strip().upper())
    if not m:
        raise SystemExit(f"bad size {s!r}")
    return int(float(m.group(1)) * {"": 1, "K": 1 << 10, "M": 1 << 20, "G": 1 << 30}[m.group(2)])


def sha256_file(p: str) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def quick_hash(p: str) -> str:
    """Duplicate detection: size + head + tail."""
    st = os.path.getsize(p)
    h = hashlib.sha1(str(st).encode())
    with open(p, "rb") as f:
        h.update(f.read(1 << 20))
        if st > (1 << 20):
            f.seek(max(0, st - 65536))
            h.update(f.read())
    return h.hexdigest()


def wav_has_loop(p: str) -> bool:
    """True if a WAV has a 'smpl' chunk with loops (FLAC would drop it, so such files are kept as WAV)."""
    try:
        with open(p, "rb") as f:
            head = f.read(12)
            if head[:4] not in (b"RIFF", b"RF64") or head[8:12] != b"WAVE":
                return False
            while True:
                ch = f.read(8)
                if len(ch) < 8:
                    return False
                cid, size = ch[:4], int.from_bytes(ch[4:], "little")
                if cid == b"smpl":
                    data = f.read(min(size, 64))
                    return len(data) >= 32 and int.from_bytes(data[28:32], "little") > 0
                f.seek(size + (size & 1), 1)
    except OSError:
        return False


def convert_audio(src: str, dst_noext: str, decode_lossy: bool = False) -> str:
    """Lossless conversion to FLAC, streamed in blocks; returns the written path (with extension).
    decode_lossy (starter set): MP3/OGG are decoded to FLAC too, so git only ever sees FLAC/WAV."""
    import soundfile as sf
    ext = os.path.splitext(src)[1].lower()
    convertible = ext in LOSSLESS_CONVERT or (decode_lossy and ext in (".mp3", ".ogg"))
    if not convertible or (ext == ".wav" and wav_has_loop(src)):
        out = dst_noext + ext
        shutil.copyfile(src, out)
        return out
    try:
        info = sf.info(src)
    except Exception:
        out = dst_noext + ext
        shutil.copyfile(src, out)
        return out
    if info.channels > 8 or info.samplerate > 655350:
        out = dst_noext + ext
        shutil.copyfile(src, out)
        return out
    sub = "PCM_16" if info.subtype in ("PCM_16", "PCM_U8", "PCM_S8", "MPEG_LAYER_III", "VORBIS") else "PCM_24"
    out = dst_noext + ".flac"
    is_float = info.subtype in ("FLOAT", "DOUBLE")
    if is_float:
        # float samples must be read as float (libsndfile does not scale float -> int on read: everything under
        # 1.0 would become 0, i.e. silence); a float file that goes over full scale is turned down to fit
        peak = 0.0
        with sf.SoundFile(src) as fin:
            for b in fin.blocks(1 << 16, dtype="float64", always_2d=True):
                if len(b):
                    peak = max(peak, float(abs(b).max()))
        gain = 0.999 / peak if peak > 1.0 else 1.0
    with sf.SoundFile(src) as fin, sf.SoundFile(out, "w", info.samplerate, info.channels, subtype=sub, format="FLAC") as fo:
        dtype = "float64" if is_float else "int16" if sub == "PCM_16" else "int32"
        while True:
            b = fin.read(1 << 16, dtype=dtype, always_2d=True)
            if not len(b):
                break
            fo.write(b * gain if is_float and gain != 1.0 else b)
    return out


class SpanningWriter(io.RawIOBase):
    """A seekable file that spreads its bytes over <base>.part1, .part2, ... of at most `part_size` bytes.
    zipfile can write to it directly, so a multi-GB pack never needs a second copy on disk."""

    def __init__(self, base: str, part_size: int):
        super().__init__()
        self.base, self.size_max = base, part_size
        self.files: list = []
        self.pos = 0
        self.end = 0

    def _part(self, i: int):
        while len(self.files) <= i:
            self.files.append(open(f"{self.base}.part{len(self.files) + 1}", "w+b"))
        return self.files[i]

    def writable(self):
        return True

    def seekable(self):
        return True

    def readable(self):
        return False

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else (self.pos + off if whence == 1 else self.end + off)
        return self.pos

    def write(self, b):
        mv = memoryview(b).cast("B")
        n = len(mv)
        while len(mv):
            i, o = divmod(self.pos, self.size_max)
            f = self._part(i)
            f.seek(o)
            k = min(len(mv), self.size_max - o)
            f.write(mv[:k])
            mv = mv[k:]
            self.pos += k
        self.end = max(self.end, self.pos)
        return n

    def flush(self):
        for f in self.files:
            if not f.closed:
                f.flush()

    def close(self):
        if not self.closed:
            for f in self.files:
                f.close()
        super().close()

    def part_paths(self) -> list[str]:
        return [f"{self.base}.part{i + 1}" for i in range(len(self.files))]


# ------------------------------------------------------------------------------------------------------------ SFZ

def _strip_comments(t: str) -> str:
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    return re.sub(r"//[^\n]*", "", t)


def sfz_samples(sfz_path: str, _depth: int = 0, _root_dir: str | None = None, _defines: dict | None = None) -> list[str]:
    """Absolute paths of the samples an SFZ references (handles #define, #include, default_path)."""
    root_dir = _root_dir or os.path.dirname(sfz_path)
    defines = _defines if _defines is not None else {"\0dp": ""}
    try:
        text = _strip_comments(open(sfz_path, encoding="utf-8", errors="replace").read())
    except OSError:
        return []
    out = []
    for line in text.splitlines():
        md = re.match(r"\s*#define\s+(\$\w+)\s+(.+?)\s*$", line)
        if md:
            defines[md.group(1)] = md.group(2)
            continue
        for k, v in sorted(defines.items(), key=lambda kv: -len(kv[0])):
            if k.startswith("$"):
                line = line.replace(k, v)
        mi = re.match(r'\s*#include\s+"(.+?)"', line)
        if mi and _depth < 8:
            inc = os.path.normpath(os.path.join(root_dir, mi.group(1).replace("\\", "/")))
            out += sfz_samples(inc, _depth + 1, root_dir, defines)
            continue
        for key, val in re.findall(r"(default_path|sample)=(.+?)(?=\s+[A-Za-z_][\w]*=|\s*<|\s*$)", line):
            val = val.strip().replace("\\", "/")
            if key == "default_path":
                defines["\0dp"] = val
            elif not val.startswith("*"):
                out.append(os.path.normpath(os.path.join(root_dir, defines["\0dp"], val)))
    return out


SAMPLE_RX = re.compile(r"(\bsample=)(.+?)(?=\s+[A-Za-z_][\w]*=|\s*<|\s*$)")
LAYER_RX = re.compile(r"(vl|rr|v)(\d+)", re.I)


def _variant(folder: str, base: str) -> str | None:
    """A sibling sample when a source was trimmed (e.g. velocity layers removed): same name, nearest vl/rr numbers."""
    try:
        names = os.listdir(folder)
    except OSError:
        return None
    stem, _ = os.path.splitext(base)
    pat = re.compile("^" + LAYER_RX.sub(lambda m: re.escape(m.group(1)) + r"(\d+)", re.escape(stem).replace("\\_", "_"))
                     + r"\.\w+$", re.I)
    want = [int(x) for _, x in LAYER_RX.findall(stem)]
    best = None
    for n in names:
        m = pat.match(n)
        if m and want:
            d = sum(abs(int(g) - w) for g, w in zip(m.groups(), want, strict=False))
            if best is None or d < best[0]:
                best = (d, n)
    return best[1] if best else None


def rewrite_sfz_paths(text: str, sfz_src: str, orig2final: dict[str, str], default_paths: list[str],
                      converted_ext: dict[str, str], stats: dict) -> str:
    """Rewrite every sample= to what the pack really contains: the converted extension of THAT file (WAVs with loop
    points stay .wav), the nearest existing layer when a trimmed source lost some, else the SFZ '*silence' generator.
    Sample paths are relative to the top-level SFZ, so the file's own folder and up to 3 parents are tried."""
    bases, d = [], os.path.dirname(sfz_src)
    for _ in range(4):
        bases.append(d)
        d = os.path.dirname(d)
    dps, own_dp = list(dict.fromkeys(default_paths + [""])), [None]
    by_name: dict[str, list[str]] = {}
    for k in orig2final:
        by_name.setdefault(os.path.basename(k).lower(), []).append(k)

    def fix_val(val: str) -> str:
        raw = val.strip()
        if raw.startswith("*") or "$" in raw:
            return val
        v = raw.replace("\\", "/")
        order = ([own_dp[0]] if own_dp[0] is not None else []) + dps
        for b in bases:
            for dp in order:
                f = os.path.normpath(os.path.join(b, dp.replace("\\", "/"), v))
                fin = orig2final.get(os.path.normcase(f))
                if fin is not None:
                    stats["ok"] = stats.get("ok", 0) + 1
                    return os.path.splitext(v)[0] + os.path.splitext(fin)[1]
        for b in bases:
            for dp in order:
                folder = os.path.normpath(os.path.join(b, dp.replace("\\", "/"), os.path.dirname(v)))
                alt = _variant(folder, os.path.basename(v)) if os.path.isdir(folder) else None
                fin = orig2final.get(os.path.normcase(os.path.join(folder, alt))) if alt else None
                if fin is not None:
                    stats["substituted"] = stats.get("substituted", 0) + 1
                    return posixpath.join(posixpath.dirname(v), os.path.splitext(alt)[0] + os.path.splitext(fin)[1])
        top = os.path.normcase(bases[-1]) + os.sep
        hits = [k for k in by_name.get(os.path.basename(v).lower(), []) if k.startswith(top)]
        if len(hits) == 1:                                  # the source was flattened: unique file name match
            stats["relocated"] = stats.get("relocated", 0) + 1
            here = os.path.normpath(os.path.join(os.path.dirname(sfz_src), (own_dp[0] or "").replace("\\", "/")))
            rel = os.path.relpath(hits[0], os.path.normcase(here)).replace(os.sep, "/")
            return os.path.splitext(rel)[0] + os.path.splitext(orig2final[hits[0]])[1]
        stats["silenced"] = stats.get("silenced", 0) + 1
        return "*silence"

    out = []
    for line in text.split("\n"):
        md = re.match(r"(\s*#define\s+\$\w+\s+)(\w+)(\s*)$", line)
        if md and "." + md.group(2).lower() in converted_ext:
            out.append(md.group(1) + converted_ext["." + md.group(2).lower()].lstrip(".") + md.group(3))
            continue
        code = line.split("//", 1)[0]
        mdp = re.search(r"\bdefault_path=(.+?)(?=\s+[A-Za-z_][\w]*=|\s*<|\s*$)", code)
        if mdp:
            own_dp[0] = mdp.group(1).strip()
        if "sample=" in code:
            line = SAMPLE_RX.sub(lambda m: m.group(1) + fix_val(m.group(2)), code) + line[len(code):]
        out.append(line)
    return "\n".join(out)


def rewrite_sfz(text: str, converted_ext: dict[str, str]) -> str:
    """Point sample= opcodes (and '#define $X wav' extension macros) to the converted file extensions.
    converted_ext: lower-case original extension -> new extension, e.g. {".wav": ".flac"}."""
    def fix_line(line: str) -> str:
        md = re.match(r"(\s*#define\s+\$\w+\s+)(\w+)(\s*)$", line)
        if md and "." + md.group(2).lower() in converted_ext:
            return md.group(1) + converted_ext["." + md.group(2).lower()].lstrip(".") + md.group(3)
        if "sample=" in line:
            for old, new in converted_ext.items():
                line = re.sub(re.escape(old) + r"(?=\s|$|\s*<)", new, line, flags=re.I)
        return line
    return "\n".join(fix_line(ln) for ln in text.split("\n"))


def parse_note_name(stem: str) -> int | None:
    found = NOTE_RX.findall(stem)
    if not found:
        return None
    letter, acc, octv = found[-1]
    pc = PCS[letter.lower()] + (1 if acc in ("#", "s") else -1 if acc == "b" else 0)
    return 12 * (int(octv) + 1) + pc


def write_sfz_from_names(folder: str, files: list[str], out_path: str, octave_offset: int = 0) -> dict | None:
    """Generate an SFZ for a name-mapped multisample folder. Returns stats or None if names carry no notes."""
    zones = []
    for f in files:
        stem = os.path.splitext(os.path.basename(f))[0]
        n = parse_note_name(stem)
        if n is None:
            continue
        v = VEL_RX.search(stem)
        d = DYN_RX.search(stem)
        layer = int(v.group(1)) if v else (DYN_ORDER.index(d.group(1)) if d else 0)
        rr = RR_RX.search(stem)
        rrn = int(rr.group(1)) if rr else 1
        if not rr:
            tail = re.search(r"_(\d)$", stem)
            rrn = int(tail.group(1)) if tail and v else 1
        zones.append((n + octave_offset, layer, rrn, f))
    notes = sorted({z[0] for z in zones})
    if len(notes) < 3 or len(zones) < 0.6 * len(files):
        return None
    layers = sorted({z[1] for z in zones})
    vel_edges = [round(1 + i * 127 / len(layers)) for i in range(len(layers))] + [128]
    lines = [f"// generated by Roccia MCP build_pack.py from the file names (note, layer, round robin); "
             f"octave offset {octave_offset:+d}", "<control> default_path=", ""]
    for i, n in enumerate(notes):
        lo = 0 if i == 0 else (notes[i - 1] + n) // 2 + 1
        hi = 127 if i == len(notes) - 1 else (n + notes[i + 1]) // 2
        for li, layer in enumerate(layers):
            zs = sorted([z for z in zones if z[0] == n and z[1] == layer], key=lambda z: z[2])
            if not zs:
                continue
            for k, z in enumerate(zs):
                rel = os.path.relpath(z[3], os.path.dirname(out_path)).replace(os.sep, "/")
                seq = f" seq_length={len(zs)} seq_position={k + 1}" if len(zs) > 1 else ""
                lines.append(f"<group>{seq} lovel={vel_edges[li]} hivel={vel_edges[li + 1] - 1}")
                lines.append(f"<region> sample={rel} pitch_keycenter={n} lokey={lo} hikey={hi}")
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    return {"notes": len(notes), "layers": len(layers), "range": [M.midi_name(notes[0]), M.midi_name(notes[-1])],
            "zones": len(zones)}


def measured_octave_offset(files: list[str]) -> int:
    """Compare the note in the file name with the measured pitch of up to 3 samples; return 0, +12 or -12."""
    import soundfile as sf
    diffs = []
    named = [(parse_note_name(os.path.splitext(os.path.basename(f))[0]), f) for f in files]
    named = [(n, f) for n, f in named if n is not None]
    named.sort()
    for n, f in [named[len(named) // 4], named[len(named) // 2], named[(3 * len(named)) // 4]] if len(named) >= 4 else named:
        try:
            x, sr = sf.read(f, dtype="float64", always_2d=True, frames=int(sf.info(f).samplerate * 2.5))
        except Exception:
            continue
        p = M.detect_pitch(x.T.mean(axis=0), sr, max_s=1.2)
        if p["midi"] is not None and p["confidence"] >= 0.5:
            diffs.append(p["midi"] - n)
    if len(diffs) < 2:
        return 0
    import statistics
    d = statistics.median(diffs)
    for off in (12, -12, 24, -24):
        if abs(d - off) < 1.5:
            return off
    return 0


# ------------------------------------------------------------------------------------------------------------ sources

class Source:
    def __init__(self, key, name, licence_raw, author="", url="", credit="", licence_file=None, licence_text="",
                 notes="", folder=None, category=None, include=True):
        self.key, self.name = key, name
        self.licence_raw = licence_raw or ""
        self.licence = normalize_licence(licence_raw)
        self.author, self.url, self.credit = author or "", url or "", credit or ""
        from roccia_music.sounds import policy
        if key == policy.ORKS:
            self.url = policy.ORKS_URL
        elif key == "discordgm-sitar-shanai":
            self.url, self.credit = policy.SITAR_URL, policy.SITAR_CREDIT
        self.licence_file, self.licence_text, self.notes = licence_file, licence_text or "", notes or ""
        self.folder, self.category, self.include = folder, category, include
        self.refused = self._check()

    def _check(self) -> str | None:
        if not self.include:
            return "marked include=false in its provenance"
        if self.licence not in PACK_ALLOWED:
            return f"licence {self.licence_raw!r} -> {self.licence} is not redistributable under the project rules"
        if has_doubt(self.licence_raw):
            return f"licence statement not verified: {self.licence_raw!r}"
        if self.licence not in FREE_LICENCES and not self.credit:
            self.credit = f"{self.name} by {self.author or 'its authors'}, {self.licence}" + (f", {self.url}" if self.url else "")
        return None

    @property
    def music_use(self):
        return music_use_for(self.licence)

    def to_json(self):
        return {"key": self.key, "name": self.name, "licence": self.licence, "author": self.author, "url": self.url,
                "credit": self.credit, "music_use": self.music_use}


def load_staging_source(d: str) -> Source | dict:
    key = os.path.basename(d.rstrip("/"))
    pj = os.path.join(d, "provenance.json")
    if not os.path.exists(pj):
        return {"source": key, "refused": "no provenance.json (download not finished or never checked)"}
    try:
        p = json.load(open(pj, encoding="utf-8"))
    except ValueError as e:
        return {"source": key, "refused": f"provenance.json unreadable: {e}"}
    lic_file = None
    for cand in ("LICENSE-SOURCE.txt", "LICENSE", "LICENSE.txt", "LICENSE.md"):
        if os.path.exists(os.path.join(d, cand)):
            lic_file = os.path.join(d, cand)
            break
    include = p.get("include", True) is not False and not p.get("exclude")
    return Source(key, p.get("name") or p.get("source") or key, p.get("licence") or p.get("license"), p.get("author", ""),
                  p.get("official_page") or p.get("url") or p.get("page") or "", p.get("credit_line") or p.get("credit") or "", lic_file,
                  "", p.get("notes", ""), folder=d, category=p.get("category"), include=include)


def load_catalogs(staging: str) -> dict[str, dict]:
    """path (relative to the staging root, POSIX) -> catalog entry."""
    out = {}
    for f in sorted(glob.glob(os.path.join(staging, "CATALOG-*.json"))):
        try:
            data = json.load(open(f, encoding="utf-8"))
        except ValueError:
            log(f"  ! unreadable catalog {f}")
            continue
        entries = (data.get("entries") or data.get("instruments") or data.get("items") or []) if isinstance(data, dict) else data
        for e in entries:
            if isinstance(e, dict) and e.get("path"):
                out[e["path"].replace("\\", "/").rstrip("/")] = e
    return out


def catalog_for(rel: str, catalogs: dict[str, dict]) -> dict | None:
    """Most specific catalog entry whose path is rel or a parent folder of rel."""
    parts = rel.split("/")
    for i in range(len(parts), 0, -1):
        e = catalogs.get("/".join(parts[:i]))
        if e:
            return e
    return None


# ------------------------------------------------------------------------------------------------------------ items

def _norm_cat(cat: str | None, sub: str | None = None) -> tuple[str, str | None]:
    if not cat:
        return "unknown", sub
    c = cat.lower().strip()
    if "/" in c:
        c, s2 = c.split("/", 1)
        sub = sub or s2
    c = {"percussion": "perc", "choir": "choir", "vocals": "vocal", "voice": "vocal", "fx": "fx", "keys": "keys",
         "orchestral": "strings", "drum": "drums", "impulse_response": "ir", "impulse-response": "ir",
         "foley": "foley", "field": "ambience", "field-recording": "ambience"}.get(c, c)
    return c, (sub or None)


ORCH = [("string", "strings"), ("violin", "strings"), ("viol", "strings"), ("cello", "strings"), ("bass", "strings"),
        ("brass", "brass"), ("horn", "brass"), ("trumpet", "brass"), ("trombone", "brass"), ("tuba", "brass"),
        ("wood", "woodwinds"), ("flute", "woodwinds"), ("clarinet", "woodwinds"), ("oboe", "woodwinds"), ("bassoon", "woodwinds"),
        ("choir", "choir"), ("voice", "choir"), ("perc", "perc"), ("timpani", "perc"), ("drum", "perc"), ("harp", "strings"),
        ("piano", "keys"), ("organ", "keys"), ("celesta", "keys")]
DRUM_ROLES = {"hihat_closed": "hat_closed", "hihat_open": "hat_open", "crash": "cymbal", "ride": "cymbal", "china": "cymbal"}


#: index categories (see sounds/index.py); anything else is normalised by _fix_category()
CATEGORIES = {"drums", "bass", "keys", "strings", "brass", "woodwinds", "choir", "guitar", "synth", "fx", "foley",
              "ambience", "ir", "perc", "vocal", "world"}
#: genre-named catalogue folders (e.g. our own kits "trap-drill/kick") -> real category by subcategory/role
_GENRE_SUB = [("break", "drums"), ("808", "bass"), ("kick", "drums"), ("snare", "drums"), ("clap", "drums"),
              ("hihat", "drums"), ("hat", "drums"), ("cymbal", "drums"), ("crash", "drums"), ("ride", "drums"),
              ("rim", "perc"), ("perc", "perc"), ("cowbell", "perc"), ("shaker", "perc"), ("timbale", "perc"),
              ("log-drum", "perc"), ("riser", "fx"), ("downlifter", "fx"), ("impact", "fx"), ("hit", "fx"),
              ("boom", "fx"), ("sub-drop", "fx")]
#: unknown category: keywords in the path/id (instrument or file names) -> category
_KEYWORDS = [("sitar", "world"), ("shanai", "world"), ("shehnai", "world"), ("erhu", "world"), ("bagpipe", "world"),
             ("darbouka", "perc"), ("djembe", "perc"), ("cajon", "perc"), ("bobobo", "perc"), ("hang", "perc"),
             ("steeldrum", "perc"), ("steel", "perc"), ("accordion", "keys"), ("organ", "keys"), ("unitra", "keys"),
             ("caveman-cosmonaut", "keys"), ("clarinet", "woodwinds"), ("flute", "woodwinds"),
             ("trompette", "brass"), ("trumpet", "brass"), ("guitar", "guitar"), ("ukulele", "guitar"),
             ("kit", "drums"), ("drum", "drums"), ("sonor", "drums")]
_ROLE_ALIASES = {"hihat-closed": "hat_closed", "hihat_closed": "hat_closed", "hihat-open": "hat_open",
                 "hihat_open": "hat_open", "hard-kick": "kick_hard", "noise-hat": "hat_closed",
                 "sub-drop": "sub_drop", "log-drum": "log_drum"}


def _fix_category(cat: str | None, sub: str | None, role: str | None, rel: str, genre_tags=None):
    """-> (category, subcategory, role, genre_tags): only index categories; genre folders become genre tags."""
    role = _ROLE_ALIASES.get(role or "", role)
    if cat in CATEGORIES:
        return cat, sub, role, genre_tags
    tags = list(genre_tags or [])
    if cat and cat != "unknown":
        key = f"{sub or ''} {role or ''}".lower()
        c2 = next((c for k, c in _GENRE_SUB if k in key), None)
        if c2:
            if cat not in tags and cat not in ("cinematic", "breaks"):
                tags.insert(0, cat)
            if cat == "cinematic" and "cinematic" not in tags:
                tags.insert(0, "cinematic")
            return c2, sub, role, tags
    low = rel.lower().replace("_", "-").replace(" ", "-")
    c2 = next((c for k, c in _KEYWORDS if k in low), "unknown")
    if c2 != "unknown" and not sub:
        sub = next((k for k, c in _KEYWORDS if k in low), None)
    return c2, sub, role, tags or genre_tags


def item_from_catalog(e: dict | None, fallback_rel: str) -> dict:
    meta = _item_from_catalog(e, fallback_rel)
    meta["category"], meta["subcategory"], meta["role"], meta["genre_tags"] = _fix_category(
        meta["category"], meta["subcategory"], meta["role"], fallback_rel, meta.get("genre_tags"))
    if meta["category"] == "drums" and (meta["subcategory"] or "") in ("boombap", "funk", "jungle") and meta["role"] == "break":
        meta["kind_hint"] = "loop"
    return meta


def _item_from_catalog(e: dict | None, fallback_rel: str) -> dict:
    cat, sub, role = guess_category(fallback_rel)
    if e:
        c2, s2 = _norm_cat(e.get("category"), e.get("subcategory"))
        if c2 in ("strings", "orchestral", "world") and (e.get("category") or "").lower() in ("orchestral", "world"):
            key = f"{e.get('subcategory') or ''} {e.get('id') or ''}".lower()
            c2 = next((c for k, c in ORCH if k in key), "world" if (e.get("category") or "").lower() == "world" else "strings")
        if c2 != "unknown":
            cat, sub = c2, s2 or sub
        role = e.get("role") or role
        if cat in DRUM_CATS and e.get("role"):
            sub = DRUM_ROLES.get(e["role"], e["role"])
            role = sub
    qn0 = (e or {}).get("quality_notes") or ""
    desc = (e or {}).get("description") or _strip_dirs(qn0.split(". ")[0])[:200]
    qn = _strip_dirs((e or {}).get("quality_notes") or "")
    return {"category": cat, "subcategory": sub, "role": role, "genre_tags": (e or {}).get("genre_tags"),
            "mood_tags": (e or {}).get("mood_tags"), "description": desc, "quality_notes": qn,
            "star": bool((e or {}).get("star")), "starter": bool((e or {}).get("starter")),
            "skip": (e or {}).get("ship") is False, "bpm": (e or {}).get("bpm"),
            "kind_hint": "loop" if (e or {}).get("role") == "loop" else None, **_item_licence(e)}


def _item_licence(e: dict | None) -> dict:
    """Per-file licence/credit from a catalogue entry, when it differs from the source's:
    "item_licence" / "pattern_licence" (e.g. audio ours = CC0 but the drum performance is CC BY: the stricter one
    wins) and "item_credit" / "credit_line" (per-file credit, e.g. the measurement team of one OpenAIR space)."""
    if not e:
        return {}
    out = {}
    lic = e.get("item_licence") or e.get("pattern_licence")
    if lic:
        out["licence_override"] = lic
    cred = e.get("item_credit") or e.get("credit_line")
    if cred:
        out["credit_override"] = cred
    return out


def _strip_dirs(text: str) -> str:
    """Drop folder prefixes from file paths quoted in catalogue notes (local working folders never go in the index)."""
    return re.sub(r"\b(?:[\w.\-]+/)+(?=[\w.\-]+\.(?:wav|flac|aiff?|ogg|mp3|sfz)\b)", "", text)


def scan_staging_source(src: Source, staging: str, catalogs: dict) -> tuple[list[dict], list[dict]]:
    """-> (items, copies). items = index rows to be; copies = [{"src", "dest"}] files to copy (with SFZ rewrite)."""
    d = src.folder
    items, copies = [], []
    sfzs, audio = [], []
    for dp, dns, fns in os.walk(d):
        dns[:] = sorted(x for x in dns if not x.startswith("."))
        for fn in sorted(fns):
            if fn.startswith("."):
                continue
            p = os.path.join(dp, fn)
            ext = os.path.splitext(fn)[1].lower()
            if ext == ".sfz":
                sfzs.append(p)
            elif ext in AUDIO_EXT:
                audio.append(p)
    # main SFZ programs: skip helper "mappings"/"modules" SFZs when top-level programs exist
    helpers = [s for s in sfzs if re.search(r"/(mappings?|maps?|modules|includes?)/", s.replace(os.sep, "/"), re.I)
               or re.search(r"[_\-]map([_\-]|$)", os.path.splitext(os.path.basename(s))[0], re.I)]
    mains = [s for s in sfzs if s not in helpers] or sfzs
    referenced = set()
    for s in sfzs:
        referenced.update(os.path.normcase(x) for x in sfz_samples(s))
    rel_root = os.path.relpath(d, staging).replace(os.sep, "/")
    for s in mains:
        rel = os.path.relpath(s, d).replace(os.sep, "/")
        e = catalog_for(f"{rel_root}/{rel}", catalogs)
        meta = item_from_catalog(e, f"{src.key}/{rel}")
        if meta.get("skip"):
            continue
        if src.category and meta["category"] == "unknown":
            meta["category"], meta["subcategory"] = _norm_cat(src.category)
        n_samples = sum(1 for x in sfz_samples(s) if os.path.exists(x))
        if n_samples == 0:
            continue
        name = slug(f"{src.key}-{os.path.splitext(os.path.basename(s))[0]}")
        items.append({**meta, "id": f"instruments/{name}", "kind": "multisample", "dest": f"{src.key}/{rel}",
                      "dest_root": src.key, "source": src.key, "description": meta["description"] or
                      f"{os.path.splitext(os.path.basename(s))[0]} ({src.name}), SFZ instrument, {n_samples} samples"})
    for s in sfzs:
        copies.append({"src": s, "dest": f"{src.key}/{os.path.relpath(s, d).replace(os.sep, '/')}", "sfz": True})
    # loose audio and drum samples
    curated_src = any(k.startswith(rel_root + "/") and os.path.splitext(k)[1].lower() in AUDIO_EXT for k in catalogs)
    if curated_src and not sfzs:
        # the hunter picked the best files of a big source without instruments: ship exactly those
        audio = [a for a in audio if f"{rel_root}/{os.path.relpath(a, d).replace(os.sep, '/')}" in catalogs]
    by_dir: dict[str, list[str]] = {}
    for a in audio:
        copies.append({"src": a, "dest": f"{src.key}/{os.path.relpath(a, d).replace(os.sep, '/')}"})
        by_dir.setdefault(os.path.dirname(a), []).append(a)
    total_loose = sum(1 for a in audio if os.path.normcase(a) not in referenced)
    for dirp, files in by_dir.items():
        loose = [a for a in files if os.path.normcase(a) not in referenced]
        if total_loose > SOURCE_COLLECTION_THRESHOLD and loose:
            loose_dir_count = len(loose) + COLLECTION_THRESHOLD   # many tiny files (e.g. single cycles): one row per folder
        else:
            loose_dir_count = len(loose)
        rel_dir = os.path.relpath(dirp, d).replace(os.sep, "/")
        e_dir = catalog_for(f"{rel_root}/{rel_dir}".rstrip("/."), catalogs)
        if loose_dir_count > COLLECTION_THRESHOLD:
            meta = item_from_catalog(e_dir, f"{src.key}/{rel_dir}")
            items.append({**meta, "id": f"collections/{slug(src.key + '-' + rel_dir)}", "kind": "collection",
                          "dest": f"{src.key}/{rel_dir}", "dest_root": f"{src.key}/{rel_dir}", "source": src.key,
                          "description": meta["description"] or
                          f"folder of {len(loose)} related samples from {src.name}"})
            loose = []
        drum_like = []
        curated = any(k.startswith(rel_root + "/") and os.path.splitext(k)[1].lower() in AUDIO_EXT for k in catalogs)
        for a in files:
            if os.path.normcase(a) in referenced:
                relp = os.path.relpath(a, d).replace(os.sep, "/")
                if curated:          # the hunter listed the best hits: index exactly those
                    if f"{rel_root}/{relp}" in catalogs:
                        drum_like.append(a)
                    continue
                cat = guess_category(relp)[0]
                if cat in DRUM_CATS or (src.category or "").lower() in ("drums", "percussion", "perc"):
                    drum_like.append(a)
        for a in loose + drum_like:
            rel = os.path.relpath(a, d).replace(os.sep, "/")
            e = catalog_for(f"{rel_root}/{rel}", catalogs)
            meta = item_from_catalog(e, f"{src.key}/{rel}")
            if meta.get("skip"):
                continue
            if src.category and meta["category"] == "unknown":
                meta["category"], meta["subcategory"] = _norm_cat(src.category)
            stem = os.path.splitext(os.path.basename(a))[0]
            sub = meta["subcategory"] or meta["category"]
            items.append({**meta, "id": f"{meta['category']}/{slug(sub)}/{slug(src.key + '-' + stem)}",
                          "kind": meta.get("kind_hint") or ("ir" if meta["category"] == "ir" else "oneshot"),
                          "dest": f"{src.key}/{rel}", "source": src.key, "_src": a,
                          "description": meta["description"] or f"{sub} sample '{stem}' from {src.name}"})
    return items, copies


def load_items_file(path: str) -> tuple[dict[str, Source], list[dict]]:
    data = json.load(open(path, encoding="utf-8"))
    sources = {}
    for k, s in data.get("sources", {}).items():
        sources[k] = Source(k, s.get("name", k), s.get("licence"), s.get("author", ""), s.get("url", ""),
                            s.get("credit", ""), s.get("licence_file"), s.get("licence_text", ""), s.get("notes", ""),
                            include=s.get("include", True) is not False)
    return sources, data.get("items", [])


def renamed(it: dict, rel: str) -> str:
    """Optional per-item file renames for folders of our own renders ("file_rename": [[regex, replacement], ...]),
    applied to the file name only."""
    rules = it.get("file_rename") or []
    if not rules:
        return rel
    d, b = posixpath.split(rel)
    for pat, repl in rules:
        b = re.sub(pat, repl, b)
    return posixpath.join(d, b) if d else b


def expand_external(items: list[dict], sources: dict[str, Source]) -> tuple[list[dict], list[dict], list[dict]]:
    """External curated items -> (items, copies, generated SFZ jobs)."""
    out, copies, gen = [], [], []
    roots_done = set()
    for it in items:
        src = sources.get(it.get("source"))
        if src is None:
            raise SystemExit(f"item {it.get('id')} has unknown source {it.get('source')!r}")
        p = it["src"]
        if not os.path.exists(p):
            log(f"  ! missing {p}: skipped")
            continue
        base = {k: it.get(k) for k in ("id", "kind", "category", "subcategory", "role", "genre_tags", "mood_tags",
                                       "description", "quality_notes", "star", "starter", "root_midi", "bpm", "key", "file_rename")}
        base["category"], base["subcategory"] = _norm_cat(base["category"], base["subcategory"])
        base["source"] = src.key
        if it.get("licence"):
            base["licence_override"] = it["licence"]
            base["credit_override"] = it.get("credit")
        if p.lower().endswith(".sfz"):
            root = it.get("root") or os.path.dirname(p)
            rel_sfz = os.path.relpath(p, root).replace(os.sep, "/")
            dest_root = it.get("dest") or f"{src.key}/{slug(os.path.basename(root))}"
            if dest_root.endswith("/" + rel_sfz):           # dest given as the SFZ's own path
                dest_root = dest_root[: -len(rel_sfz) - 1]
            if root not in roots_done:
                roots_done.add(root)
                for dp, dns, fns in os.walk(root):
                    dns[:] = sorted(x for x in dns if not x.startswith("."))
                    for fn in sorted(fns):
                        ext = os.path.splitext(fn)[1].lower()
                        if ext in AUDIO_EXT or ext == ".sfz":
                            fp = os.path.join(dp, fn)
                            copies.append({"src": fp, "dest": f"{dest_root}/{os.path.relpath(fp, root).replace(os.sep, '/')}",
                                           "sfz": ext == ".sfz"})
            out.append({**base, "kind": "multisample", "dest_root": dest_root,
                        "dest": f"{dest_root}/{os.path.relpath(p, root).replace(os.sep, '/')}"})
        elif os.path.isdir(p):
            files = sorted(os.path.join(dp, f) for dp, dns, fns in os.walk(p) for f in fns
                           if os.path.splitext(f)[1].lower() in AUDIO_EXT and not f.startswith("."))
            dest_root = it.get("dest") or f"{src.key}/{slug(os.path.basename(p))}"
            for fp in files:
                copies.append({"src": fp, "dest": f"{dest_root}/{renamed(base, os.path.relpath(fp, p).replace(os.sep, '/'))}"})
            if base.get("kind") in ("multisample", "instrument"):
                gen.append({"item": {**base, "kind": "multisample"}, "folder": p, "files": files, "dest_root": dest_root})
            else:
                out.append({**base, "kind": base.get("kind") or "collection", "dest": dest_root, "dest_root": dest_root})
        else:
            dest = it.get("dest") or f"{src.key}/{os.path.basename(p)}"
            copies.append({"src": p, "dest": dest})
            out.append({**base, "kind": base.get("kind") or "oneshot", "dest": dest, "_src": p, "_own_copy": True})
    return out, copies, gen


# ------------------------------------------------------------------------------------------------------------ build

def final_dest(dest: str, src: str) -> str:
    """Destination after conversion (extension may change)."""
    ext = os.path.splitext(src)[1].lower()
    if ext in LOSSLESS_CONVERT and not (ext == ".wav" and wav_has_loop(src)):
        return os.path.splitext(dest)[0] + ".flac"
    return dest


def plan(args) -> dict:
    """Collect sources, refusals, items and copy jobs (no writing)."""
    sources: dict[str, Source] = {}
    refused: list[dict] = []
    items: list[dict] = []
    copies: list[dict] = []
    gens: list[dict] = []
    excl = set(args.exclude_source or [])
    for staging in args.staging or []:
        catalogs = load_catalogs(staging)
        for d in sorted(glob.glob(os.path.join(staging, "*"))):
            if not os.path.isdir(d) or os.path.basename(d).startswith((".", "_")):
                continue
            key = os.path.basename(d)
            if key in excl:
                refused.append({"source": key, "refused": "excluded on the command line"})
                continue
            s = load_staging_source(d)
            if isinstance(s, dict):
                refused.append(s)
                continue
            if s.refused:
                refused.append({"source": key, "refused": s.refused, "licence": s.licence_raw})
                continue
            if key in sources:
                raise SystemExit(f"duplicate source key {key}")
            sources[key] = s
            it, cp = scan_staging_source(s, staging, catalogs)
            items += it
            copies += cp
    for f in args.items or []:
        srcs, its = load_items_file(f)
        ok = {}
        for k, s in srcs.items():
            if k in excl:
                refused.append({"source": k, "refused": "excluded on the command line"})
            elif s.refused:
                refused.append({"source": k, "refused": s.refused, "licence": s.licence_raw})
            else:
                if k in sources:
                    raise SystemExit(f"duplicate source key {k}")
                ok[k] = s
        sources.update(ok)
        its = [i for i in its if i.get("source") in ok]
        it, cp, gen = expand_external(its, ok)
        items += it
        copies += cp
        gens += gen
    # per-item licence overrides must still be allowed
    for it in items + [g["item"] for g in gens]:
        lo = it.get("licence_override")
        if lo and normalize_licence(lo) not in PACK_ALLOWED:
            refused.append({"item": it["id"], "refused": f"licence {lo}"})
            it["_refused"] = True
    items = [i for i in items if not i.get("_refused")]
    gens = [g for g in gens if not g["item"].get("_refused")]
    # duplicates (identical audio already included): drop the later one-shot row (and its copy if nothing else needs it)
    seen_hash, dups = {}, 0
    copies = list({c["dest"]: c for c in reversed(copies)}.values())[::-1]
    drop_dest = set()
    final_items = []
    for it in items:
        if it["kind"] == "oneshot" and it.get("_src"):
            h = quick_hash(it["_src"])
            if h in seen_hash:
                dups += 1
                if it.get("_own_copy"):
                    drop_dest.add(it["dest"])
                continue
            seen_hash[h] = it["id"]
        final_items.append(it)
    copies = [c for c in copies if c["dest"] not in drop_dest]
    # unique ids
    used = set()
    for it in final_items + [g["item"] for g in gens]:
        base, k = it["id"], 2
        while it["id"] in used:
            it["id"] = f"{base}-{k}"; k += 1
        used.add(it["id"])
    size = sum(os.path.getsize(c["src"]) for c in copies)
    return {"sources": sources, "refused": refused, "items": final_items, "copies": copies, "gens": gens,
            "duplicates_skipped": dups, "input_bytes": size}


def analyse_item(path: str, item: dict) -> dict:
    a = quick_analysis(path, max_s=20.0)
    row = {k: a.get(k) for k in ("duration_s", "sample_rate", "channels", "loudness_lufs", "peak_db", "bands")}
    pitched_drum = (item.get("subcategory") or "") in ("kick", "tom", "808")
    if item.get("root_midi") is None and a.get("root_midi") is not None and (item["category"] != "drums" or pitched_drum):
        row["root_midi"] = a.get("root_midi")
    return row


def make_row(it: dict, src: Source, path_rel: str, analysed: dict | None) -> dict:
    lic = normalize_licence(it["licence_override"]) if it.get("licence_override") else src.licence
    credit = it.get("credit_override") or (src.credit if lic == src.licence else "") or ""
    if lic not in FREE_LICENCES and not credit:
        credit = src.credit or f"{src.name} by {src.author}, {lic}"
    row = {"id": it["id"], "path": path_rel, "kind": it["kind"], "category": it["category"] or "unknown",
           "subcategory": it.get("subcategory"), "role": it.get("role"), "genre_tags": it.get("genre_tags") or [],
           "mood_tags": it.get("mood_tags") or [], "root_midi": it.get("root_midi"), "key": it.get("key"),
           "bpm": it.get("bpm"), "licence": lic, "redistributable": 1, "music_use": music_use_for(lic),
           "author": src.author, "source_url": src.url, "credit": credit if lic not in FREE_LICENCES else (credit or ""),
           "description": (it.get("description") or "")[:400], "quality_notes": it.get("quality_notes") or "",
           "star": it.get("star"), "source": src.key}
    if analysed:
        for k, v in analysed.items():
            if v is not None and row.get(k) is None:
                row[k] = v
    return row


def per_sound_credits(rows: list[dict], sources: dict) -> list[dict]:
    """Credit lines of single sounds that differ from their source's line (CC BY / CC BY-SA only), with counts."""
    out: dict[str, dict] = {}
    for r in rows:
        if r["licence"] in FREE_LICENCES or not r.get("credit"):
            continue
        src = sources.get(r["source"])
        if src is not None and r["credit"] == src.credit:
            continue
        d = out.setdefault(r["credit"], {"credit": r["credit"], "licence": r["licence"], "source": r["source"], "count": 0})
        d["count"] += 1
    return sorted(out.values(), key=lambda d: (d["source"], d["credit"].lower()))


def credits_markdown(sources: list[dict], title: str, counts: dict[str, int], extra: list[dict] | None = None) -> str:
    by = {"attribution": [], "share-alike": [], "free": []}
    for s in sorted(sources, key=lambda s: s["name"].lower()):
        by.setdefault(s["music_use"], []).append(s)
    out = [f"### {title}", ""]
    if by["attribution"] or by["share-alike"]:
        out.append("Credit required (CC BY / CC BY-SA): include these lines when you redistribute the samples, and in "
                   "the credits of music that uses them.")
        out.append("")
        for s in by["attribution"] + by["share-alike"]:
            note = (" (share-alike: the samples stay in their own folder under the same licence)"
                    if s["licence"] in SHARE_ALIKE_LICENCES else "")
            out.append(f"- {s['credit']}{note} ({counts.get(s['key'], 0)} entries)")
        out.append("")
    if extra:
        out.append("Per-sound credit lines (these sounds carry their own line in the index; credit them as written):")
        out.append("")
        for d in extra:
            out.append(f"- {d['credit']} ({d['licence']}; {d['count']} entr{'y' if d['count'] == 1 else 'ies'})")
        out.append("")
    if by["free"]:
        out.append("CC0 / public domain (no credit required, gladly given):")
        out.append("")
        for s in by["free"]:
            line = s.get("credit") or f"{s['name']} by {s['author']}"
            out.append(f"- {line}, {s['licence']}" + (f", {s['url']}" if s.get("url") and s["url"] not in line else "")
                       + f" ({counts.get(s['key'], 0)} entries)")
        out.append("")
    return "\n".join(out)


def write_repo_credits(pack_credits: dict | None, starter_credits: dict | None) -> str:
    path = os.path.join(REPO, "CREDITS.md")
    old = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
    head = old.split("## Sounds")[0] if old else "# Credits\n\n"
    # the pack v2 parts block (written by scripts/build_parts_v2.py --repo-credits) is kept as it is
    b, e = "<!-- pack-v2-parts:begin -->", "<!-- pack-v2-parts:end -->"
    parts_block = old[old.index(b):old.index(e) + len(e)] if b in old and e in old else ""
    parts = [head.rstrip() + "\n", "## Sounds", "",
             "> **Legacy packs under review.** Historical labels below are retained for attribution.\n"
             "> Music excludes the Discord GM Shanai, OpenAIR York, self-rendered plates and the\n"
             "> Basel, Natalie, AWI, NPS, NASA and NOAA field recordings listed in the\n"
             "> [review policy](src/roccia_music/core/sound_holds.py) pending evidence for the specific files.\n"
             "> Run `scripts/audit_library.py` on older installations to identify affected entries.", "",
             "Every sound shipped in this repository (the starter set) or in a release sound pack is listed in its index "
             "(`index.sqlite`) with its licence, author, source URL and credit line. Our own sounds (sound design, drum "
             "kits, synth renders and one-shots made for this project, made with Claude) are released under **CC0 1.0**. "
             "Music you make with these sounds is yours; CC BY sounds only ask for the credit line.", ""]
    if starter_credits:
        parts.append(credits_markdown(starter_credits["sources"], f"Starter set (in this repository, {starter_credits['count']} "
                                      f"sounds, {starter_credits['size_mb']} MB)", starter_credits["counts"]))
    if pack_credits:
        parts.append(credits_markdown(pack_credits["sources"], f"Sound pack `{pack_credits['name']}` v{pack_credits['version']} "
                                      f"(GitHub Release, {pack_credits['count']} entries, {pack_credits['size_gb']} GB)",
                                      pack_credits["counts"], pack_credits.get("per_sound")))
    if parts_block:
        parts += [parts_block, ""]
    parts.append(THANKS)
    txt = "\n".join(parts)
    with open(path, "w", encoding="utf-8") as f:
        f.write(txt)
    return path


def check_disk(where: str, need_bytes: int, min_free_gb: float) -> None:
    free = shutil.disk_usage(where).free
    if free - need_bytes < min_free_gb * 1e9:
        raise SystemExit(f"STOP: writing ~{need_bytes / 1e9:.2f} GB would leave {(free - need_bytes) / 1e9:.1f} GB free "
                         f"(< {min_free_gb} GB). Free some space and rerun.")


def build(args) -> dict:
    P = plan(args)
    sources, items, copies, gens = P["sources"], P["items"], P["copies"], P["gens"]
    if args.starter:
        allowed_ids = None
        if args.starter_ids:
            allowed_ids = set(json.load(open(args.starter_ids, encoding="utf-8")))
        def starter_ok(it):
            src = sources[it["source"]]
            lic = normalize_licence(it["licence_override"]) if it.get("licence_override") else src.licence
            from roccia_music.sounds.policy import licence_hold
            return (lic in FREE_LICENCES and not licence_hold(it["source"], it.get("dest"))
                    and (it.get("starter") or (allowed_ids and it["id"] in allowed_ids)))
        items = [i for i in items if starter_ok(i)]
        gens = [g for g in gens if starter_ok(g["item"])]
        need_dest = {i["dest"] for i in items}
        roots = {i["dest_root"] for i in items if i.get("dest_root")} | {g["dest_root"] for g in gens}
        copies = [c for c in copies if c["dest"] in need_dest or any(c["dest"].startswith(r + "/") for r in roots)]
    report = {"sources": {k: v.to_json() for k, v in sources.items()}, "refused": P["refused"],
              "items": len(items) + len(gens), "copies": len(copies),
              "input_mb": round(sum(os.path.getsize(c["src"]) for c in copies) / 1e6, 1),
              "duplicates_skipped": P["duplicates_skipped"]}
    if args.dry_run:
        report["by_source"] = {}
        for it in items + [g["item"] for g in gens]:
            report["by_source"][it["source"]] = report["by_source"].get(it["source"], 0) + 1
        return report

    work = tempfile.mkdtemp(prefix="roccia-build-", dir=args.work_dir)
    rows: list[dict] = []
    created = _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        if args.starter:
            out_dir = args.starter_out or STARTER_DIR
            files_dir = os.path.join(out_dir, "files")
            if os.path.exists(files_dir):
                shutil.rmtree(files_dir)
            for f in ("index.sqlite", "credits.json"):
                if os.path.exists(os.path.join(out_dir, f)):
                    os.remove(os.path.join(out_dir, f))
            os.makedirs(files_dir, exist_ok=True)
            sink = _DirSink(out_dir)
        else:
            os.makedirs(args.out, exist_ok=True)
            check_disk(args.out, int(report["input_mb"] * 1e6 * 0.8), args.min_free_gb)
            fname = f"roccia-sounds-{args.name}-v{args.version}.rmpack"
            for old in glob.glob(os.path.join(args.out, fname + ".part*")) + glob.glob(os.path.join(args.out, fname)):
                os.remove(old)
            sink = _ZipSink(os.path.join(args.out, fname), parse_size(args.split))
        rows = _write_all(items, gens, copies, sources, sink, work, args)
        used_sources = sorted({r["source"] for r in rows})
        counts = {k: sum(1 for r in rows if r["source"] == k) for k in used_sources}
        src_json = [sources[k].to_json() for k in used_sources]
        db = os.path.join(work, "index.sqlite")
        IDX.create(db, {"name": "starter" if args.starter else args.name, "version": str(args.version), "created": created,
                        "count": len(rows), "sources": used_sources})
        IDX.add(db, rows)
        if args.starter:
            shutil.copyfile(db, os.path.join(out_dir, "index.sqlite"))
            size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out_dir) for f in fs
                       if not f.endswith((".py", ".pyc")))
            cred = {"count": len(rows), "size_mb": round(size / 1e6, 1), "sources": src_json, "counts": counts}
            with open(os.path.join(out_dir, "credits.json"), "w", encoding="utf-8") as f:
                json.dump(cred, f, indent=1)
            if size > args.starter_max_mb * 1e6:
                raise SystemExit(f"starter set is {size / 1e6:.1f} MB > {args.starter_max_mb} MB: remove items and rebuild")
            report.update(starter_dir=out_dir, count=len(rows), size_mb=cred["size_mb"])
            pack_cred = None
            pc = glob.glob(os.path.join(args.out or "", "credits-*.json")) if args.out else []
            if pc:
                pack_cred = json.load(open(sorted(pc)[-1], encoding="utf-8"))
            if not args.no_repo_credits:
                report["credits_md"] = write_repo_credits(pack_cred, cred)
            return report
        # pack: index, licences, credits, pack.json
        sink.add_file(db, "index.sqlite")
        for k in used_sources:
            s = sources[k]
            text = ""
            if s.licence_file and os.path.exists(s.licence_file):
                text = open(s.licence_file, encoding="utf-8", errors="replace").read()
            text = (f"Source: {s.name}\nLicence: {s.licence}\nAuthor: {s.author}\nURL: {s.url}\nCredit: {s.credit or '-'}\n\n"
                    + (text or s.licence_text or f"Licence: {s.licence} (see the official licence text online)."))
            sink.add_bytes(text.encode("utf-8"), f"LICENSES/{k}.txt")
        lic_counts: dict[str, int] = {}
        for r in rows:
            lic_counts[r["licence"]] = lic_counts.get(r["licence"], 0) + 1
        unpacked = sink.bytes_written
        per_sound = per_sound_credits(rows, sources)
        credits_md = ("# Credits for this sound pack\n\n" + credits_markdown(src_json, f"{args.name} v{args.version}", counts,
                                                                             per_sound)
                      + "\n" + THANKS)
        sink.add_bytes(credits_md.encode("utf-8"), "CREDITS.md")
        pj = {"schema": "roccia.pack/1", "name": args.name, "version": int(args.version) if str(args.version).isdigit() else args.version,
              "created": created, "description": args.description, "count": len(rows), "size_bytes": unpacked,
              "licences": lic_counts, "sources": used_sources, "min_roccia_version": "0.1.0"}
        sink.add_bytes(json.dumps(pj, indent=1).encode("utf-8"), "pack.json")
        parts = sink.close()
        entry = _release_entry(args, parts, pj, unpacked)
        _write_manifest(args.out, entry)
        cred = {"name": args.name, "version": args.version, "count": len(rows), "size_gb": round(entry["size"] / 1e9, 2),
                "sources": src_json, "counts": counts, "per_sound": per_sound}
        with open(os.path.join(args.out, f"credits-{args.name}.json"), "w", encoding="utf-8") as f:
            json.dump(cred, f, indent=1)
        with open(os.path.join(args.out, f"build-report-{args.name}.json"), "w", encoding="utf-8") as f:
            json.dump({**report, "refused": P["refused"], "sfz_samples": getattr(args, "_sfz_stats", {})}, f, indent=1)
        if not args.no_repo_credits:
            sc = os.path.join(STARTER_DIR, "credits.json")
            report["credits_md"] = write_repo_credits(cred, json.load(open(sc, encoding="utf-8")) if os.path.exists(sc) else None)
        report.update(pack=entry, count=len(rows), licences=lic_counts)
        return report
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _check_pack_file(path, arc):
    from roccia_music.sounds.policy import licence_hold
    if reason := licence_hold(path, arc):
        raise SystemExit(f"STOP: {arc}: {reason}")


class _DirSink:
    decode_lossy = True     # the starter set goes into git: FLAC only
    def __init__(self, root):
        self.root, self.bytes_written = root, 0

    def add_file(self, path, arc):
        _check_pack_file(path, arc)
        dst = os.path.join(self.root, *arc.split("/"))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(path, dst)
        self.bytes_written += os.path.getsize(dst)

    def add_bytes(self, data, arc):
        _check_pack_file(None, arc)
        dst = os.path.join(self.root, *arc.split("/"))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst, "wb") as f:
            f.write(data)
        self.bytes_written += len(data)


class _ZipSink:
    def __init__(self, path, part_size):
        self.path, self.part_size = path, part_size
        self.w = SpanningWriter(path, part_size)
        self.z = zipfile.ZipFile(self.w, "w", zipfile.ZIP_STORED, allowZip64=True)
        self.bytes_written = 0

    def add_file(self, path, arc):
        _check_pack_file(path, arc)
        comp = zipfile.ZIP_DEFLATED if arc.endswith((".sfz", ".txt", ".json", ".md", ".sqlite")) else zipfile.ZIP_STORED
        self.z.write(path, arc, compress_type=comp)
        self.bytes_written += os.path.getsize(path)

    def add_bytes(self, data, arc):
        _check_pack_file(None, arc)
        self.z.writestr(zipfile.ZipInfo(arc, date_time=(2026, 1, 1, 0, 0, 0)), data, compress_type=zipfile.ZIP_DEFLATED)
        self.bytes_written += len(data)

    def close(self) -> list[str]:
        self.z.close()
        self.w.close()
        parts = self.w.part_paths()
        if len(parts) == 1:          # small pack: a single .rmpack, no .part suffix
            os.replace(parts[0], self.path)
            return [self.path]
        return parts


def _write_all(items, gens, copies, sources, sink, work, args) -> list[dict]:
    rows = []
    item_by_dest = {}
    for it in items:
        item_by_dest.setdefault(it["dest"], []).append(it)
    conv_ext = {".wav": ".flac", ".aif": ".flac", ".aiff": ".flac"}
    sfz_copies = [c for c in copies if c.get("sfz")]
    audio_copies = [c for c in copies if not c.get("sfz")]
    dest_map = {}
    n = len(audio_copies)
    for i, c in enumerate(audio_copies):
        if i % 200 == 0:
            log(f"  audio {i}/{n}")
        src = c["src"]
        tmp_noext = os.path.join(work, "f")
        for old in glob.glob(tmp_noext + ".*"):
            os.remove(old)
        written = convert_audio(src, tmp_noext, decode_lossy=getattr(sink, "decode_lossy", False))
        dest = os.path.splitext(c["dest"])[0] + os.path.splitext(written)[1]
        dest_map[c["dest"]] = dest
        for it in item_by_dest.get(c["dest"], []):
            if it["kind"] in ("oneshot", "loop", "ir", "ambience"):
                rows.append(make_row(it, sources[it["source"]], dest, analyse_item(src, it)))
        sink.add_file(written, "files/" + dest)
        os.remove(written)
    orig2final = {os.path.normcase(os.path.normpath(c["src"])): dest_map[c["dest"]] for c in audio_copies}
    dps_by_source: dict[str, list[str]] = {}
    for c in sfz_copies:
        t = open(c["src"], encoding="utf-8", errors="replace").read()
        dps_by_source.setdefault(c["dest"].split("/")[0], []).extend(
            m.strip() for m in re.findall(r"\bdefault_path=(.+?)(?=\s+[A-Za-z_][\w]*=|\s*<|\s*$)", t, re.M))
    sfz_stats: dict = {}
    for c in sfz_copies:
        txt = open(c["src"], encoding="utf-8", errors="replace").read()
        new = rewrite_sfz_paths(txt, c["src"], orig2final, dps_by_source.get(c["dest"].split("/")[0], []),
                                {k: v for k, v in conv_ext.items()
                                 if any(d.lower().endswith(k) and dest_map[d].endswith(v) for d in dest_map)}, sfz_stats)
        sink.add_bytes(new.encode("utf-8"), "files/" + c["dest"])
    log(f"  SFZ sample references: {sfz_stats}")
    args._sfz_stats = sfz_stats
    for it in items:
        if it["kind"] == "multisample":
            rows.append(make_row(it, sources[it["source"]], it["dest"], None))
        elif it["kind"] == "collection":
            rows.append(make_row(it, sources[it["source"]], it["dest"], None))
    for g in gens:
        it = g["item"]
        off = measured_octave_offset(g["files"])
        tmp_sfz = os.path.join(work, "gen.sfz")
        # write the SFZ as if it sat in dest_root, with converted names
        fake_dir = os.path.join(work, "gen")
        os.makedirs(fake_dir, exist_ok=True)
        mapped = []
        for fp in g["files"]:
            rel = renamed(it, os.path.relpath(fp, g["folder"]).replace(os.sep, "/"))
            d0 = f"{g['dest_root']}/{rel}"
            d1 = dest_map.get(d0, final_dest(d0, fp))
            mapped.append((fp, os.path.join(fake_dir, *d1[len(g['dest_root']) + 1:].split("/"))))
        stats = write_sfz_from_names(fake_dir, [m for _, m in mapped], tmp_sfz.replace("gen.sfz", "gen/x.sfz"), off) \
            if mapped else None
        if stats is None:
            # no note names: every file becomes a one-shot
            for fp, m in mapped:
                d1 = g["dest_root"] + "/" + os.path.relpath(m, fake_dir).replace(os.sep, "/")
                stem = os.path.splitext(os.path.basename(fp))[0]
                sub = it.get("subcategory") or it["category"]
                one = {**it, "kind": "oneshot", "id": f"{it['category']}/{slug(sub)}/{slug(it['id'].split('/')[-1] + '-' + stem)}",
                       "description": f"{it.get('description') or sub} ({stem})"}
                rows.append(make_row(one, sources[it["source"]], d1, analyse_item(fp, one)))
            continue
        name = it["id"].split("/")[-1]
        sfz_dest = f"{g['dest_root']}/{name}.sfz"
        sink.add_file(os.path.join(fake_dir, "x.sfz"), "files/" + sfz_dest)
        desc = it.get("description") or ""
        desc = (desc + " " if desc else "") + (f"[SFZ: {stats['range'][0]}-{stats['range'][1]}, {stats['notes']} sampled notes, "
                                              f"{stats['layers']} layer(s)]")
        rows.append(make_row({**it, "description": desc}, sources[it["source"]], sfz_dest, None))
    # ids must be unique (one-shots generated from folders may collide)
    seen = set()
    for r in rows:
        base, k = r["id"], 2
        while r["id"] in seen:
            r["id"] = f"{base}-{k}"; k += 1
        seen.add(r["id"])
    return rows


def _release_entry(args, parts: list[str], pj: dict, unpacked: int) -> dict:
    base = (args.base_url if args.base_url is not None else DEFAULT_BASE_URL).format(version=args.version)
    h = hashlib.sha256()
    plist = []
    for p in parts:
        hp = hashlib.sha256()
        with open(p, "rb") as f:
            for b in iter(lambda: f.read(1 << 20), b""):
                hp.update(b); h.update(b)
        plist.append({"url": base + os.path.basename(p), "file": os.path.basename(p), "sha256": hp.hexdigest(),
                      "size": os.path.getsize(p)})
    kind = getattr(args, "kind", None) or ("core" if args.name == "core" else "part")
    extra = {"kind": kind}
    if getattr(args, "title", None):
        extra["title"] = args.title
    if getattr(args, "requires", None):
        extra["requires"] = list(args.requires)
    return {"name": args.name, "version": pj["version"], "file": f"roccia-sounds-{args.name}-v{args.version}.rmpack",
            **extra, "parts": plist, "sha256": h.hexdigest(), "size": sum(p["size"] for p in plist), "unpacked_size": unpacked,
            "count": pj["count"], "licences": pj["licences"], "description": pj["description"], "created": pj["created"]}


def _write_manifest(out: str, entry: dict) -> None:
    mp = os.path.join(out, "roccia-sounds.json")
    data = {"schema": "roccia.release/1", "packs": []}
    if os.path.exists(mp):
        try:
            data = json.load(open(mp, encoding="utf-8"))
        except ValueError:
            pass
    data["packs"] = [p for p in data.get("packs", []) if not (p.get("name") == entry["name"])] + [entry]
    # v2 (named optional parts) only once a non-core part is listed: a core-only manifest stays v1 for old clients
    data["schema"] = ("roccia.release/2" if any((p.get("kind") or ("core" if p.get("name") == "core" else "part")) != "core"
                                                for p in data["packs"]) else data.get("schema", "roccia.release/1"))
    data["updated"] = entry["created"]
    with open(mp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    lines = []
    for p in data["packs"]:
        for part in p["parts"]:
            lines.append(f"{part['sha256']}  {part['file']}")
    with open(os.path.join(out, "SHA256SUMS"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--staging", action="append", help="staging root (repeatable)")
    ap.add_argument("--items", action="append", help="curated items JSON (repeatable)")
    ap.add_argument("--name", default="core")
    ap.add_argument("--version", default="1")
    ap.add_argument("--out", help="output dir for the pack (outside the repo)")
    ap.add_argument("--split", default="1.9G")
    ap.add_argument("--base-url", default=None, help="release download URL prefix; {version} is substituted")
    ap.add_argument("--description", default="Roccia MCP core sound pack: free-licence instruments, drums, FX and textures")
    ap.add_argument("--kind", choices=("core", "part"), default=None,
                    help="release manifest v2: 'core' or an optional named 'part' (default: core if --name core)")
    ap.add_argument("--title", default=None, help="human title of the part in the release manifest")
    ap.add_argument("--requires", action="append", help="part this one is meant to be used with (repeatable)")
    ap.add_argument("--from-part-dir", default=None,
                    help="pack an already staged part dir (scripts/stage.py output: index.sqlite, files/, LICENSES/, "
                         "sources.json) instead of --staging/--items")
    ap.add_argument("--starter", action="store_true")
    ap.add_argument("--starter-out", default=None)
    ap.add_argument("--starter-ids", default=None, help="JSON list of ids to put in the starter set")
    ap.add_argument("--starter-max-mb", type=float, default=50.0)
    ap.add_argument("--exclude-source", action="append")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--min-free-gb", type=float, default=5.0)
    ap.add_argument("--work-dir", default=None)
    ap.add_argument("--no-repo-credits", action="store_true", help="do not regenerate the repository CREDITS.md")
    a = ap.parse_args(argv)
    if not a.staging and not a.items and not a.from_part_dir:
        ap.error("give at least one --staging or --items (or --from-part-dir)")
    if not a.starter and not a.dry_run and not a.out:
        ap.error("--out is required to build a pack")
    return a


def pack_part_dir(args) -> dict:
    """Zip a part dir staged by scripts/stage.py (already converted, curated and indexed) into split .rmpack parts and
    merge its entry into roccia-sounds.json. Every index row is re-checked against the pack licence policy first."""
    from roccia_music.sounds.policy import index_row_problems
    src = os.path.abspath(args.from_part_dir)
    db = os.path.join(src, "index.sqlite")
    if not os.path.exists(db):
        raise SystemExit(f"STOP: {db} not found: stage at least one source into this part first")
    con = IDX.connect(db, readonly=True)
    try:
        rows = [dict(r) for r in con.execute("SELECT id, licence, music_use, credit, source_url, source FROM sounds")]
    finally:
        con.close()
    bad = [p for r in rows for p in index_row_problems(r)]
    if bad:
        raise SystemExit("STOP: index rows break the licence policy:\n" + "\n".join(bad[:20]))
    srcs = json.load(open(os.path.join(src, "sources.json"), encoding="utf-8")) if os.path.exists(
        os.path.join(src, "sources.json")) else {}
    lic_counts: dict[str, int] = {}
    counts: dict[str, int] = {}
    for r in rows:
        lic_counts[r["licence"]] = lic_counts.get(r["licence"], 0) + 1
        counts[r["source"] or ""] = counts.get(r["source"] or "", 0) + 1
    unpacked = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(src) for f in fs)
    os.makedirs(args.out, exist_ok=True)
    check_disk(args.out, unpacked, args.min_free_gb)
    now = _dt.datetime.now(_dt.timezone.utc).replace(microsecond=0).isoformat()
    pj = {"schema": "roccia.pack/1", "name": args.name, "version": str(args.version), "created": now,
          "description": args.description, "count": len(rows), "size_bytes": unpacked, "licences": lic_counts,
          "kind": getattr(args, "kind", None) or ("core" if args.name == "core" else "part")}
    slist = [{"key": k, "name": v.get("name", k), "author": v.get("author", ""), "licence": v["licence"],
              "music_use": music_use_for(v["licence"]), "credit": v.get("credit", ""), "url": v.get("url", "")}
             for k, v in srcs.items()]
    credits = credits_markdown(slist, f"Sound pack `{args.name}` v{args.version}", counts)
    if getattr(args, "dry_run", False):
        return {"dry_run": True, "count": len(rows), "licences": lic_counts, "unpacked_size": unpacked}
    base = os.path.join(args.out, f"roccia-sounds-{args.name}-v{args.version}.rmpack")
    sink = _ZipSink(base, parse_size(args.split))
    sink.add_bytes(json.dumps(pj, indent=1).encode(), "pack.json")
    sink.add_bytes(credits.encode(), "CREDITS.md")
    for dp, _, fs in os.walk(src):
        for f in sorted(fs):
            full = os.path.join(dp, f)
            arc = os.path.relpath(full, src).replace(os.sep, "/")
            if arc in ("pack.json", "CREDITS.md") or arc.startswith(("state/", "raw/")):
                continue
            sink.add_file(full, arc)
    parts = sink.close()
    entry = _release_entry(args, parts, pj, unpacked)
    _write_manifest(args.out, entry)
    return {"pack": entry, "count": len(rows), "licences": lic_counts}


def main(argv=None) -> dict:
    args = parse_args(argv)
    rep = pack_part_dir(args) if args.from_part_dir else build(args)
    print(json.dumps(rep, indent=1, default=str))
    return rep


if __name__ == "__main__":
    main()
