#!/usr/bin/env python3
"""Build the plugin part of Roccia Music for one operating system: the five open-source plugins the recipes and the mix
use, taken unchanged from their authors' official release files, plus the content they need (Surge XT's patches and
wavetables, Dexed's built-in cartridges). The result is one zip per OS, installed by `sounds_install()` with the rest of
the package (no installers, no clicks, no admin rights):

  roccia-plugins-<os>-v<N>.zip
    plugins.json            {"schema": "roccia.plugins/1", "os", "arch", "version", "plugins": {name: {...}}}
    VST3/<Name>.vst3        the plugin bundles exactly as their authors ship them (code signatures intact)
    VST3/SurgeXTData/       Surge XT's portable content: found beside the plugin on Windows and Linux, and through
                            SURGE_DATA_HOME on macOS (core/plugins.py sets it when it loads the bundled Surge XT)
    Dexed/Cartridges/       Dexed_01.syx + SynprezFM/*.syx (Dexed's own assets/builtin_pgm.zip, the cartridges the
                            official Dexed unpacks on its first run)
    LICENSES/               GPL-3.0 (Surge XT, Dexed, Odin2, CHOW Tape Model) and MIT (Airwindows Consolidated)
    SOURCES.md              where every binary comes from and where its exact source code is

Every download is checked against the sha256 pinned below. Run it on the OS being built (CI does it on macOS,
Windows and Linux runners, then tests the result with the real plugins before publishing):

  python scripts/build_plugins.py --out dist/plugins [--work build/plugins] [--version 1]
  python scripts/build_plugins.py --pin           # print the sha256 of every source file (to update the pins)

Tools it uses: macOS hdiutil + pkgutil; Linux dpkg-deb (or ar + tar); Windows: the two Inno Setup installers (Odin2,
CHOW Tape Model) are run silently, which installs them into Program Files: on Windows it refuses to run outside CI
unless --allow-installers is given.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import plistlib
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

VERSION = 1
UA = "roccia-music-mcp-build"
_SURGE = "https://github.com/surge-synthesizer/releases-xt/releases/download/1.3.4/"
_DEXED = "https://github.com/asb2m10/dexed/releases/download/v1.1.1/"
_ODIN = "https://github.com/TheWaveWarden/odin2/releases/download/v2.4.2/"
_CHOW = "https://github.com/jatinchowdhury18/AnalogTapeModel/releases/download/v2.11.4/"
_AIR = "https://github.com/baconpaul/airwin2rack/releases/download/DAWPlugin/"
_AIR_BUILD = "2026-12-13-c20efdd"

# name -> metadata + per-OS official file: (url, sha256, how to unpack)
PLUGINS: dict[str, dict] = {
    "Surge XT": {
        "version": "1.3.4", "licence": "GPL-3.0-or-later", "home": "https://surge-synthesizer.github.io/",
        "authors": "the Surge Synth Team", "repo": "https://github.com/surge-synthesizer/surge",
        "source": (_SURGE + "surge-src-1.3.4.tar.gz", "surge-xt-1.3.4-source.tar.gz"),
        "files": {
            "mac": (_SURGE + "surge-xt-macos-1.3.4-pluginsonly.zip",
                    "37d8d809693adc86587b7bc75a2384fc4e905f259aa9b9a21777749d36fbf8aa", "zip"),
            "win": (_SURGE + "surge-xt-win64-1.3.4-pluginsonly.zip",
                    "564e162c560af07ad4ed47fe1bfcd827cf97a575de30d06c48249aad2e7c35e6", "zip"),
            "linux": (_SURGE + "surge-xt-linux-1.3.4-pluginsonly.tar.gz",
                      "dd431b75f5fa197c4bffa6ca27ca46970f0a94c834119bb1db7decdeec4c28db", "tar"),
        },
    },
    "Dexed": {
        "version": "1.1.1", "licence": "GPL-3.0-or-later", "home": "https://asb2m10.github.io/dexed/",
        "authors": "Pascal Gauthier and the Dexed contributors", "repo": "https://github.com/asb2m10/dexed",
        "source": (_DEXED + "dexed-source-c314161.tar.gz", "dexed-1.1.1-source.tar.gz"),
        "files": {
            "mac": (_DEXED + "Dexed-1.1.1-macOS.zip", "d65ec1deea4172dc993aa60e5a96e439702be19e18b72050c4a2243bc7e1fba6", "zip"),
            "win": (_DEXED + "Dexed-1.1.1-win.zip", "567eabcfd15674aaae51ca8cbe30b003c6562aeb18ee5bef1f86249cbb3e319c", "zip"),
            "linux": (_DEXED + "Dexed-1.1.1-lnx.zip", "54127bb66a88e5dff23001d2c4141b47da233f71290b02be070e3f7326cb7ba6", "zip"),
        },
    },
    "Odin2": {
        "version": "2.4.2", "licence": "GPL-3.0-or-later", "home": "https://thewavewarden.com/odin2",
        "authors": "TheWaveWarden", "repo": "https://github.com/TheWaveWarden/odin2", "source_tag": "v2.4.2",
        "files": {
            # the signed and notarized macOS installer from the author's site (the GitHub one is not code-signed)
            "mac": ("https://www.dropbox.com/scl/fi/buhprw1901ex3ljjwwtrb/Odin2.4.2MacInstaller.pkg"
                    "?rlkey=n2u0lcaetxdau5oc7arf24ybu&dl=1",
                    "a91b9bb46aca384a240c7419f5f6e150b3b962d81c485e80fabafff07eb1e01a", "pkg"),
            "win": (_ODIN + "Odin2.4.2WinInstaller.exe", "492178a13e9f4c88704b7d68fc23c946f9fb295d6b3499beae7acf4a35e994d1", "inno"),
            "linux": (_ODIN + "Odin2.4.2Linux.zip", "003839477e43ccaf84fe49df6e7f76c83c7978f99a612ec2d6d97c5bea62cd4e", "zip"),
        },
    },
    "CHOWTapeModel": {
        "version": "2.11.4", "licence": "GPL-3.0", "home": "https://chowdsp.com/products.html#tape",
        "authors": "Jatin Chowdhury (chowdsp)", "repo": "https://github.com/jatinchowdhury18/AnalogTapeModel",
        "source_tag": "v2.11.4",
        "files": {
            "mac": (_CHOW + "ChowTapeModel-Mac-2.11.4.dmg", "9b37e2b6cb6c0a839ee9c65e1a958834ca647b3edfc4bd144115c483b4d64f82", "dmg"),
            "win": (_CHOW + "ChowTapeModel-Win-64bit-2.11.4.exe",
                    "8ba6e91196067244837877d9ca4a8e4a1f5bfad60cf33fa699c8a5b41f1211bf", "inno"),
            "linux": (_CHOW + "ChowTapeModel-Linux-x64-2.11.4.deb",
                      "71aaae1c454ac83ac16b248d4cc99c12bf6d11452a87376fcb6b1e79060e3a5c", "deb"),
        },
    },
    "Airwindows Consolidated": {
        "version": _AIR_BUILD, "licence": "MIT", "home": "https://www.airwindows.com/consolidated/",
        "authors": "Chris Johnson (Airwindows), Paul Walker (Consolidated)", "repo": "https://github.com/baconpaul/airwin2rack",
        "source": (_AIR + "airwin2rack-source-c20efdd.tar.gz", "airwindows-consolidated-c20efdd-source.tar.gz"),
        "files": {
            "mac": (_AIR + f"airwindows-consolidated-macOS-{_AIR_BUILD}.dmg",
                    "41a82991d637795aed65d227e104225eb9159b8b9b5e7c6b66b83cd33b1bb17f", "dmg"),
            "win": (_AIR + f"AirwindowsConsolidated-{_AIR_BUILD}-Windows.zip",
                    "2b6dc729d352f5217391a45d8769ae7f2a66ce2348cef20677513f54f53eff4d", "zip"),
            "linux": (_AIR + f"AirwindowsConsolidated-{_AIR_BUILD}-Linux.zip",
                      "6a3d307445bb05f7f91b5a9b2bd2f0b34c2688a1402fcc3e384b98e7ca127868", "zip"),
        },
    },
}
SURGE_DATA = (_SURGE + "surge-xt-portable-content-1.3.4.tar.gz", "7ed24822eab69f73101d8558222979b1bceb4882a780292bb7087309b7b101bd")
DEXED_CARTRIDGES = ("https://raw.githubusercontent.com/asb2m10/dexed/v1.1.1/assets/builtin_pgm.zip",
                    "6ab2487b1e76f58ba748858ecf0867b7cc91708cfc46a0dcec6f2922bf9cbb8d")
GPL = ("https://www.gnu.org/licenses/gpl-3.0.txt", "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986")
BUNDLE = {"Airwindows Consolidated": ("Airwindows Consolidated.vst3", "AirwindowsConsolidated.vst3")}


def os_key() -> str:
    return "mac" if sys.platform == "darwin" else "win" if sys.platform.startswith("win") else "linux"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def fetch(url: str, want: str, cache: Path) -> Path:
    """Download url into cache (kept between runs) and check its sha256 against the pin (empty pin: printed, accepted
    only with --unpinned)."""
    name = url.split("?")[0].rsplit("/", 1)[-1]
    dest = cache / name
    if not dest.exists():
        tmp = dest.with_name(name + ".part")
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:  # noqa: S310 (pinned https URLs)
            shutil.copyfileobj(r, f, 1 << 20)
        tmp.replace(dest)
    got = sha256(dest)
    if want and got != want:
        dest.unlink()
        raise SystemExit(f"sha256 mismatch for {name}: got {got}, pinned {want}")
    if not want:
        print(f"UNPINNED {name} sha256={got}", file=sys.stderr)
        if not ARGS.unpinned:
            raise SystemExit(f"{name} has no pinned sha256 (run with --pin, add it, or pass --unpinned to accept it once)")
    return dest


def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    print("+", " ".join(cmd), file=sys.stderr)
    return subprocess.run(cmd, check=True, **kw)


def unpack(src: Path, how: str, into: Path) -> Path:
    """Unpack an official file into `into` (a fresh folder) and return it. Never runs anything from it, except the
    Windows Inno Setup installers on a CI runner (see the module docstring)."""
    if into.exists():
        shutil.rmtree(into)
    into.mkdir(parents=True)
    if how == "zip":
        if sys.platform == "win32":
            with zipfile.ZipFile(src) as z:
                z.extractall(into)
        else:
            run(["unzip", "-q", str(src), "-d", str(into)])          # keeps permissions and symlinks
    elif how == "tar":
        with tarfile.open(src) as t:
            t.extractall(into, filter="data") if hasattr(tarfile, "data_filter") else t.extractall(into)  # noqa: S202
    elif how == "pkg":
        run(["pkgutil", "--expand-full", str(src), str(into / "pkg")])
    elif how == "dmg":
        mnt = into.with_name(into.name + "-mnt")
        mnt.mkdir(exist_ok=True)
        run(["hdiutil", "attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", str(mnt), str(src)],
            stdout=subprocess.DEVNULL)
        try:
            for item in mnt.iterdir():
                if item.suffix == ".pkg":
                    run(["pkgutil", "--expand-full", str(item), str(into / item.stem)])
                elif item.suffix in (".vst3", ".app", ".component", ".clap") or item.is_dir():
                    if not item.is_symlink():
                        shutil.copytree(item, into / item.name, symlinks=True)
        finally:
            run(["hdiutil", "detach", str(mnt), "-quiet"])
    elif how == "deb":
        if shutil.which("dpkg-deb"):
            run(["dpkg-deb", "-x", str(src), str(into)])
        else:
            run(["ar", "x", str(src.resolve())], cwd=into)
            data = next(into.glob("data.tar.*"))
            run(["tar", "-xf", data.name], cwd=into)
    elif how == "inno":
        if not (os.environ.get("CI") or ARGS.allow_installers):
            raise SystemExit("refusing to run a Windows installer outside CI (pass --allow-installers to do it here)")
        run([str(src), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", f"/DIR={into / 'app'}"])
        cf = Path(os.environ.get("CommonProgramFiles", r"C:\Program Files\Common Files")) / "VST3"
        local = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Common" / "VST3"
        for d in (cf, local):
            if d.is_dir():
                shutil.copytree(d, into / ("vst3-" + d.parent.parent.name), dirs_exist_ok=True)
    else:
        raise SystemExit(f"unknown unpack method {how!r}")
    return into


def find_bundle(root: Path, names: tuple[str, ...]) -> Path:
    """The shallowest <name>.vst3 under root (a folder bundle, or a single-file legacy VST3 on Windows)."""
    hits = []
    for dp, dns, fns in os.walk(root):
        for n in list(dns) + fns:
            if n in names:
                hits.append(Path(dp) / n)
        dns[:] = [d for d in dns if not d.endswith(".vst3")]      # do not look inside bundles
    if not hits:
        raise SystemExit(f"{names[0]} not found in {root}")
    return min(hits, key=lambda p: len(p.parts))


def bundle_version(b: Path) -> str | None:
    info = b / "Contents" / "Info.plist"
    if info.exists():
        try:
            return plistlib.loads(info.read_bytes()).get("CFBundleShortVersionString")
        except Exception:
            return None
    mi = b / "Contents" / "Resources" / "moduleinfo.json"
    if mi.exists():
        try:
            return json.loads(mi.read_text(encoding="utf-8")).get("Version")
        except Exception:
            return None
    return None


def mac_archs(b: Path) -> list[str]:
    exe = b / "Contents" / "MacOS"
    try:
        binary = next(exe.iterdir())
        out = subprocess.run(["lipo", "-archs", str(binary)], capture_output=True, text=True, check=True).stdout
        return sorted(out.split())
    except Exception:
        return []


def license_texts(dest: Path, cache: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    gpl = fetch(*GPL, cache)
    shutil.copy(gpl, dest / "GPL-3.0.txt")
    (dest / "MIT-Airwindows-Consolidated.txt").write_text(
        "MIT License\n\nCopyright (c) 2023-2024 Chris Johnson (Airwindows) and Paul Walker (Airwindows Consolidated)\n\n"
        "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated "
        "documentation files (the \"Software\"), to deal in the Software without restriction, including without limitation "
        "the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to "
        "permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above "
        "copyright notice and this permission notice shall be included in all copies or substantial portions of the "
        "Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT "
        "LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT "
        "SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION "
        "OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER "
        "DEALINGS IN THE SOFTWARE.\n", encoding="utf-8")


RELEASE = "https://github.com/TheRealGalli/rocciamusic-mcp/releases/download/plugins-v{v}/"


def sources_md(meta: dict, version: int) -> str:
    rel = RELEASE.format(v=version)
    lines = ["# Where these plugins come from", "",
             "Roccia Music redistributes these five free and open-source plugins unchanged, as their authors build and",
             "publish them, so that one download sets up everything with no installer to click through. They are not",
             "Roccia Music's code and keep their own licences (texts in LICENSES/).", "",
             "The complete corresponding source code of each one, for exactly these versions, is published next to these",
             f"files on the same release: {rel.rstrip('/')}", "(and in each project's own repository).", ""]
    for n, m in meta.items():
        lines += [f"## {n} {m['version']}", "",
                  f"- Authors: {m['authors']}", f"- Licence: {m['licence']}", f"- Home: {m['home']}",
                  f"- Official file this copy comes from: {m['official_file']} (sha256 {m['official_sha256']})",
                  f"- Source code: {rel}{m['source_asset']} and {m['repo']}", ""]
    lines += ["## Content", "",
              "- VST3/SurgeXTData: Surge XT's own portable content (surge-xt-portable-content-1.3.4.tar.gz from the",
              "  official release): factory and third-party patches, wavetables, presets, as Surge XT ships them.",
              "- Dexed/Cartridges: the cartridges built into Dexed (assets/builtin_pgm.zip in the Dexed source,",
              "  unpacked by Dexed itself on its first run).", ""]
    return "\n".join(lines)


def source_asset(name: str, m: dict) -> str:
    if m.get("source"):
        return m["source"][1]
    slug = name.lower().replace(" ", "-")
    return f"{slug}-{m['version']}-source.tar.gz"


def build(out: Path, work: Path, version: int) -> Path:
    osk = os_key()
    cache = work / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    stage = work / f"stage-{osk}"
    if stage.exists():
        shutil.rmtree(stage)
    vst3 = stage / "VST3"
    vst3.mkdir(parents=True)
    meta: dict = {}
    for name, m in PLUGINS.items():
        url, want, how = m["files"][osk]
        src = fetch(url, want, cache)
        root = unpack(src, how, work / "unpacked" / f"{osk}-{name.replace(' ', '_')}")
        b = find_bundle(root, BUNDLE.get(name, (name + ".vst3",)))
        target = vst3 / (BUNDLE.get(name, (name + ".vst3",))[0])
        if b.is_dir():
            shutil.copytree(b, target, symlinks=False)
        else:
            shutil.copy2(b, target)
        found_v = bundle_version(target) if target.is_dir() else None
        meta[name] = {"version": m["version"], "bundle_version": found_v, "licence": m["licence"], "home": m["home"],
                      "authors": m["authors"], "repo": m["repo"], "official_file": url.split("?")[0].rsplit("/", 1)[-1],
                      "official_sha256": sha256(src), "source_asset": source_asset(name, m),
                      "bundle": target.name, **({"archs": mac_archs(target)} if osk == "mac" else {})}
        print(f"{name}: {target.name} version {found_v}", file=sys.stderr)
    # Surge XT content
    data_tar = fetch(SURGE_DATA[0], SURGE_DATA[1], cache)
    droot = unpack(data_tar, "tar", work / "unpacked" / "surge-data")
    sxd = next((p for p in droot.rglob("SurgeXTData") if p.is_dir()), None)
    if sxd is None:     # the tarball's top folder is the content itself
        sxd = next(p for p in droot.iterdir() if p.is_dir()) if not (droot / "patches_factory").exists() else droot
    shutil.copytree(sxd, vst3 / "SurgeXTData")
    assert (vst3 / "SurgeXTData" / "patches_factory").is_dir(), "Surge XT content has no patches_factory"
    # Dexed cartridges
    cz = fetch(DEXED_CARTRIDGES[0], DEXED_CARTRIDGES[1], cache)
    carts = stage / "Dexed" / "Cartridges"
    (carts / "SynprezFM").mkdir(parents=True)
    with zipfile.ZipFile(cz) as z:
        for zi in z.infolist():
            n = Path(zi.filename).name
            if not n.lower().endswith(".syx"):
                continue
            dest = carts / "SynprezFM" / n if n.startswith("SynprezFM") else carts / n
            dest.write_bytes(z.read(zi))
    assert len(list((carts / "SynprezFM").glob("*.syx"))) == 32, "expected 32 SynprezFM cartridges"
    license_texts(stage / "LICENSES", cache)
    (stage / "SOURCES.md").write_text(sources_md(meta, version), encoding="utf-8")
    arch = {"mac": ["arm64", "x86_64"], "win": ["x86_64"], "linux": ["x86_64"]}[osk]
    if osk == "mac":
        for n, m in meta.items():
            if m.get("archs") and not set(arch) <= set(m["archs"]):
                raise SystemExit(f"{n} is not universal on macOS: {m['archs']}")
    pj = {"schema": "roccia.plugins/1", "os": osk, "arch": arch, "version": version,
          "plugins": meta, "surge_data": "VST3/SurgeXTData", "dexed_cartridges": "Dexed/Cartridges"}
    (stage / "plugins.json").write_text(json.dumps(pj, indent=1), encoding="utf-8")
    out.mkdir(parents=True, exist_ok=True)
    zp = out / f"roccia-plugins-{osk}-v{version}.zip"
    unpacked = 0
    with zipfile.ZipFile(zp, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in sorted(stage.rglob("*")):
            rel = p.relative_to(stage).as_posix()
            if p.is_symlink():
                raise SystemExit(f"symlink in the staged plugins: {rel}")
            if p.is_dir():
                continue
            zi = zipfile.ZipInfo.from_file(p, rel)
            mode = p.stat().st_mode & 0o777
            if sys.platform == "win32" or not mode:
                mode = 0o755 if p.suffix in (".so", ".dll", ".vst3", "") else 0o644
            zi.external_attr = (0o100000 | mode) << 16
            zi.compress_type = zipfile.ZIP_DEFLATED
            with open(p, "rb") as f:
                data = f.read()
            unpacked += len(data)
            z.writestr(zi, data, compresslevel=9)
    frag = {"name": "plugins", "os": osk, "arch": arch, "version": version, "file": zp.name, "size": zp.stat().st_size,
            "sha256": sha256(zp), "unpacked_size": unpacked,
            "plugins": {n: m["version"] for n, m in meta.items()},
            "description": "the five free plugins (Surge XT, Dexed, Odin2, CHOW Tape Model, Airwindows Consolidated) "
                           "with Surge XT's patches and Dexed's cartridges"}
    (out / f"roccia-plugins-{osk}-v{version}.json").write_text(json.dumps(frag, indent=1), encoding="utf-8")
    print(json.dumps(frag, indent=1))
    return zp


def pin() -> None:
    """Print the sha256 of every official file (all OSes) without keeping them."""
    urls = [f[0] for m in PLUGINS.values() for f in m["files"].values() if not f[1]]
    urls += [u for u, w in (SURGE_DATA, DEXED_CARTRIDGES, GPL) if not w]
    for url in urls:
        h = hashlib.sha256()
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=120) as r:  # noqa: S310
            for b in iter(lambda: r.read(1 << 20), b""):
                h.update(b)
        print(h.hexdigest(), url.split("?")[0].rsplit("/", 1)[-1], flush=True)


def main() -> None:
    global ARGS
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out", default="dist/plugins")
    ap.add_argument("--work", default="build/plugins")
    ap.add_argument("--version", type=int, default=VERSION)
    ap.add_argument("--pin", action="store_true")
    ap.add_argument("--unpinned", action="store_true")
    ap.add_argument("--allow-installers", action="store_true")
    ARGS = ap.parse_args()
    if ARGS.pin:
        pin()
        return
    print(f"building the {os_key()} plugin part on {platform.platform()}", file=sys.stderr)
    build(Path(ARGS.out).resolve(), Path(ARGS.work).resolve(), ARGS.version)


ARGS = argparse.Namespace(unpinned=False, allow_installers=False)

if __name__ == "__main__":
    main()
