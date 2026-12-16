"""The free plugins. Five come with the package; the other two are never needed.

Part of the package, installed by sounds_install() with everything else (plugins_install() repairs or updates them on
their own): Surge XT, Dexed and Odin2 (the synths of the recipes), CHOW Tape Model (tape) and Airwindows Consolidated
(console and density on buses and master), together with Surge XT's patches and wavetables and Dexed's built-in
cartridges. They are free and open source (GPL-3 / MIT), so Roccia Music redistributes their authors' own builds,
unchanged, in one file per operating system: roccia-plugins-<os>-v<N>.zip on the GitHub release plugins-v<N>, built from
the official files and tested on real macOS, Windows and Linux machines by scripts/build_plugins.py and
.github/workflows/plugins.yml, with the complete source code of every plugin on the same release. The release manifest
(roccia-sounds.json) lists them under "plugins", one entry per OS. They are unpacked into core.paths.plugins_dir(): no
installer, no clicks, no admin password, nothing written outside Roccia Music's own folder.

Not part of the package: OTT (Xfer Records) and TDR Nova (Tokyo Dawn Records) are free but closed source and their
licences do not let us redistribute them. Nothing needs them: where OTT is missing the buses use Roccia's own multiband
(fx/multiband.py, preset "ott"), and no recipe uses TDR Nova. Only if the user asks for them,
plugins_install(["OTT"], user_confirmed=True) downloads the maker's installer and opens it (the user clicks through it).
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import platform
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

from ..core import paths
from ..core import plugins as core_plugins
from ..core.errors import NotInstalled, RocciaError

log = logging.getLogger("roccia_music.install")
BUNDLED = core_plugins.BUNDLED
EXTRAS = ("OTT", "TDR Nova")
WHY = ("Surge XT, Dexed and Odin2 play the synth recipes, and Airwindows Consolidated and CHOW Tape Model give buses and "
       "master their console, density and tape colour")
PLUGINS_GB = 0.4            # one OS's plugin file, used only when the release manifest cannot be read (offline)
USER_AGENT = "roccia-music-mcp"
TIMEOUT = 30
CHECKED = "2026-12-16"


def os_key() -> str:
    if sys.platform == "darwin":
        return "mac"
    if sys.platform.startswith("win"):
        return "win"
    return "linux"


def machine() -> str:
    m = platform.machine().lower()
    return {"amd64": "x86_64", "x64": "x86_64", "aarch64": "arm64"}.get(m, m)


# Every plugin Roccia Music knows. The five "bundled" ones come with the package; the two extras have the maker's own
# installer, resolved per OS:
#   "scrape": page whose links are matched by regex per OS ("patterns"); "fixed": {os: url} vendor endpoints;
#   "fallback": {os: url} used when resolving fails (offline, page changed).
OFFICIAL: dict[str, dict] = {
    "Surge XT": {"page": "https://surge-synthesizer.github.io/", "licence": "GPL-3.0", "role": "synth (recipes)",
                 "bundled": True},
    "Dexed": {"page": "https://asb2m10.github.io/dexed/", "licence": "GPL-3.0", "role": "FM synth (recipes)",
              "bundled": True},
    "Odin2": {"page": "https://thewavewarden.com/odin2", "licence": "GPL-3.0", "role": "synth (recipes)",
              "bundled": True},
    "CHOWTapeModel": {"page": "https://chowdsp.com/products.html#tape", "licence": "GPL-3.0", "role": "tape saturation",
                      "bundled": True},
    "Airwindows Consolidated": {"page": "https://www.airwindows.com/consolidated/", "licence": "MIT",
                                "role": "console, density (bus and master colour)", "bundled": True},
    "OTT": {
        "page": "https://xferrecords.com/freeware", "licence": "freeware (Xfer Records), not redistributable",
        "role": "multiband upward/downward compression (Roccia's own multiband is used when it is missing)",
        # the vendor's own download endpoints (they redirect to Xfer's storage); no Linux build exists
        "fixed": {"mac": "https://xferrecords.com/product_downloads/24/freeware",
                  "win": "https://xferrecords.com/product_downloads/25/freeware"},
        "files": {"mac": "Install_Xfer_OTT.dmg", "win": "Install_Xfer_OTT.exe"},
        "fallback": {},
    },
    "TDR Nova": {
        "page": "https://www.tokyodawn.net/tdr-nova/", "licence": "freeware (Tokyo Dawn Records), not redistributable",
        "role": "dynamic EQ (no recipe needs it)",
        "scrape": "https://www.tokyodawn.net/tdr-nova/",
        # one archive with the macOS and Windows installers; no Linux build
        "patterns": {"mac": r"TDR Nova \(installer\)\.zip$", "win": r"TDR Nova \(installer\)\.zip$"},
        "fallback": {"mac": "https://www.tokyodawn.net/labs/Nova/2.2.3/TDR Nova (installer).zip",
                     "win": "https://www.tokyodawn.net/labs/Nova/2.2.3/TDR Nova (installer).zip"},
    },
}

_ALIASES = {re.sub(r"[^a-z0-9]", "", k.lower()): k for k in OFFICIAL}
_ALIASES.update({"surge": "Surge XT", "chow": "CHOWTapeModel", "chowtape": "CHOWTapeModel", "nova": "TDR Nova",
                 "airwindows": "Airwindows Consolidated", "odin": "Odin2", "xferott": "OTT"})


def canonical(name: str) -> str:
    k = re.sub(r"[^a-z0-9]", "", str(name).lower())
    if k not in _ALIASES:
        raise RocciaError(f"unknown plugin {name!r}", hint=f"known free plugins: {', '.join(OFFICIAL)}")
    return _ALIASES[k]


# ------------------------------------------------------------------ the five that come with the package
def manifest_entries(manifest_url: str | None = None) -> list[dict]:
    """The "plugins" entries of the release manifest (network), urls made absolute."""
    from ..sounds import pack
    url = manifest_url or pack.manifest_url()
    data = pack.read_manifest(url)
    out = []
    for e in data.get("plugins") or []:
        if not isinstance(e, dict) or not e.get("os") or not (e.get("url") or e.get("file")):
            continue
        e = dict(e)
        e["url"] = urllib.parse.urljoin(url, e.get("url") or e["file"])
        out.append(e)
    return out


def entry_for_this_computer(entries: list[dict]) -> dict | None:
    """The newest entry for this OS and processor, or None (e.g. Windows on ARM, Linux on ARM: no builds exist)."""
    m = machine()
    ok = [e for e in entries if e.get("os") == os_key() and (not e.get("arch") or m in e["arch"])]
    return max(ok, key=lambda e: int(e.get("version") or 0)) if ok else None


def installed_info() -> dict | None:
    """plugins.json of the installed plugin part, or None."""
    try:
        return json.loads((paths.plugins_dir() / "plugins.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def missing() -> list[str]:
    """What the recipes and the mix still lack on this computer (the five plugins and their content), wherever they
    are installed (the package's own copy or one installed by hand)."""
    miss = [n for n in BUNDLED if core_plugins.find(n) is None]
    if not any((d / "patches_factory").is_dir() for d in paths.surge_data_dirs()):
        miss.append("Surge XT patches")
    if not any((d / "SynprezFM").is_dir() for d in paths.dexed_cartridge_dirs()):
        miss.append("Dexed cartridges")
    return miss


def _unsupported() -> str | None:
    if os_key() == "win" and machine() != "x86_64":
        return f"no plugin build for Windows on {machine()}"
    if os_key() == "linux" and machine() != "x86_64":
        return f"no plugin build for Linux on {machine()}"
    return None


def readiness(check_remote: bool = False, manifest_url: str | None = None) -> dict:
    """The "plugins" component of the complete installation (install/complete.py)."""
    comp: dict = {"id": "plugins", "what": "the five free plugins (Surge XT, Dexed, Odin2, CHOW Tape Model, Airwindows "
                                           "Consolidated) with Surge XT's patches and Dexed's cartridges"}
    miss = missing()
    info = installed_info()
    comp["ready"] = not miss
    if info:
        comp["installed_version"] = info.get("version")
    if miss:
        comp["missing"] = miss
        comp["download_gb"] = PLUGINS_GB
    if check_remote:
        try:
            entries = manifest_entries(manifest_url)
            e = entry_for_this_computer(entries)
            if not entries:
                comp["note"] = "the release manifest does not list the plugin files yet: update Roccia Music or try later"
            elif e is None:
                comp["unsupported"] = (f"no plugin build for {platform.system()} on {machine()}: the synth recipes and "
                                       "the plugin colours of the mix are skipped on this computer")
            else:
                comp["available_version"] = e.get("version")
                if info and int(info.get("version") or 0) < int(e.get("version") or 0):
                    comp.update(ready=False, update=True)
                if not comp["ready"]:
                    comp["download_gb"] = round(int(e.get("size") or 0) / 1e9, 2) or PLUGINS_GB
        except RocciaError as ex:
            comp["note"] = str(ex)
    elif miss and _unsupported():
        comp["unsupported"] = _unsupported()
    if comp.get("unsupported"):
        comp.pop("download_gb", None)
    return comp


def _extract(zip_path: Path, dest: Path) -> dict:
    """Safely unpack the plugin zip into dest (beside it first, checked, then swapped in). Returns its plugins.json."""
    from ..sounds.pack import CHUNK, _safe_members
    tmp = dest.with_name("." + dest.name + ".partial")
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    root = tmp.resolve()
    try:
        with zipfile.ZipFile(zip_path) as z:
            for zi in _safe_members(z):
                target = (tmp / zi.filename).resolve()
                if root not in target.parents:
                    raise RocciaError(f"unsafe path in the plugin file: {zi.filename!r}", hint="not extracted")
                if zi.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(zi) as src, open(target, "wb") as out:
                    shutil.copyfileobj(src, out, CHUNK)
                mode = (zi.external_attr >> 16) & 0o777
                if mode and os.name != "nt":
                    os.chmod(target, mode | 0o600)
        info = json.loads((tmp / "plugins.json").read_text(encoding="utf-8"))
        for name, m in (info.get("plugins") or {}).items():
            if not (tmp / "VST3" / m.get("bundle", name + ".vst3")).exists():
                raise RocciaError(f"the plugin file has no {name}", hint="the download is damaged: run plugins_install() again")
        core_plugins.clear_cache()
        old = dest.with_name("." + dest.name + ".old")
        if old.exists():
            shutil.rmtree(old, ignore_errors=True)
        if dest.exists():
            os.replace(dest, old)
        os.replace(tmp, dest)
        shutil.rmtree(old, ignore_errors=True)   # on Windows a plugin still loaded elsewhere may keep it: harmless
        return info
    except Exception:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def install_bundled(manifest_url: str | None = None, progress=None, force: bool = False) -> dict:
    """Download the plugin file for this computer (resumable, sha256-checked) and unpack it into
    core.paths.plugins_dir(). Safe to call again: nothing is downloaded when the installed version is current.
    -> {"installed": [names], "version", "dir", "size_bytes"} or {"already_installed": True, ...}."""
    from ..sounds import pack
    entries = manifest_entries(manifest_url)
    if not entries:
        raise RocciaError("the release manifest does not list the plugin files yet",
                          hint="update Roccia Music (git pull / pip install -U) or try again later")
    e = entry_for_this_computer(entries)
    if e is None:
        raise NotInstalled(f"there is no plugin build for {platform.system()} on {machine()}",
                           hint="the plugins exist for macOS (Apple Silicon and Intel), Windows x64 and Linux x64; on "
                                "this computer the synth recipes and the plugin colours of the mix are skipped")
    dest = paths.plugins_dir()
    info = installed_info()
    names = list((e.get("plugins") or {}).keys()) or list(BUNDLED)
    if not force and info and int(info.get("version") or 0) >= int(e.get("version") or 0) and not missing():
        return {"already_installed": True, "version": info.get("version"), "dir": str(dest), "installed": names}
    size = int(e.get("size") or 0)
    need = size + int(e.get("unpacked_size") or 2.5 * size)
    dl = paths.downloads_dir()
    free = shutil.disk_usage(dl).free
    if free < need:
        raise NotInstalled(f"not enough disk space for the plugins: about {need / 1e9:.1f} GB needed, "
                           f"{free / 1e9:.1f} GB free", hint="free some space and run sounds_install() again")
    fname = e.get("file") or Path(urllib.parse.urlparse(e["url"]).path).name
    zp = pack._download(e["url"], dl / fname, size or None, e.get("sha256"), progress)
    got = _extract(zp, dest)
    zp.unlink(missing_ok=True)
    return {"installed": list(got.get("plugins") or names), "version": got.get("version"), "dir": str(dest),
            "size_bytes": size}


# ------------------------------------------------------------------ status
def status() -> dict:
    """{plugin: {"installed", "path", "from": "package" | "installed by hand" | None, "part_of_package", "page", "role",
    "licence"}}"""
    out = {}
    for k, v in OFFICIAL.items():
        p = core_plugins.find(k)
        out[k] = {"installed": bool(p), "path": str(p) if p else None,
                  "from": ("package" if core_plugins.bundled(p) else "installed by hand") if p else None,
                  "part_of_package": bool(v.get("bundled")), "page": v["page"], "role": v["role"], "licence": v["licence"]}
    return out


# ------------------------------------------------------------------ the two extras: the maker's own installer
def downloads_dir() -> Path:
    """The user's Downloads folder (platformdirs), created if missing. Override: ROCCIA_MUSIC_DOWNLOADS."""
    from platformdirs import user_downloads_dir
    p = Path(os.environ.get("ROCCIA_MUSIC_DOWNLOADS") or user_downloads_dir())
    p.mkdir(parents=True, exist_ok=True)
    return p


def _get(url: str, method: str = "GET"):
    if not url.startswith("https://"):
        raise RocciaError(f"refusing a non-https URL: {url}")
    req = urllib.request.Request(urllib.parse.quote(url, safe=":/?&=%#+@~"), method=method,
                                 headers={"User-Agent": USER_AGENT})
    return urllib.request.urlopen(req, timeout=TIMEOUT)  # noqa: S310 (https enforced above)


def _links(page_url: str) -> list[str]:
    with _get(page_url) as r:
        html = r.read(3_000_000).decode("utf-8", "replace")
    return [urllib.parse.urljoin(page_url, h.replace("&amp;", "&")) for h in re.findall(r'href="([^"]+)"', html)]


def resolve(name: str, os_name: str | None = None, online: bool = True) -> dict:
    """For OTT and TDR Nova: {"name", "page", "url" (or None), "file", "resolved_from", ...} for this OS."""
    name = canonical(name)
    e = OFFICIAL[name]
    if e.get("bundled"):
        raise RocciaError(f"{name} comes with the package", hint="plugins_install() installs it, no installer needed")
    osk = os_name or os_key()
    url, how = None, "page only"
    pat = (e.get("patterns") or {}).get(osk)
    if e.get("fixed"):
        url, how = e["fixed"].get(osk), "vendor download endpoint"
    elif online and pat and e.get("scrape"):
        try:
            url = next((u for u in _links(e["scrape"]) if re.search(pat, urllib.parse.unquote(u.split("?")[0]))), None)
            how = "official download page"
        except Exception as ex:  # offline or the page changed: use the checked fallback
            log.warning("could not resolve %s from its official source: %s", name, ex)
    if not url and e.get("fallback", {}).get(osk):
        url, how = e["fallback"][osk], f"fallback URL (checked {CHECKED})"
    fname = (e.get("files") or {}).get(osk) or (Path(urllib.parse.unquote(urllib.parse.urlparse(url).path)).name if url else None)
    return {"name": name, "page": e["page"], "licence": e["licence"], "role": e["role"], "url": url, "file": fname,
            "resolved_from": how}


def _size(url: str) -> int | None:
    try:
        with _get(url, "HEAD") as r:
            n = r.headers.get("Content-Length")
            return int(n) if n else None
    except Exception:
        return None


def plan(names: list[str], online: bool = True) -> dict:
    """What would be downloaded for OTT / TDR Nova. No side effects apart from reading the makers' pages."""
    items = []
    for n in dict.fromkeys(canonical(x) for x in names):
        r = resolve(n, online=online)
        r["installed"] = bool(core_plugins.find(n))
        size = _size(r["url"]) if (online and r["url"] and not r["installed"]) else None
        r["size_mb"] = round(size / 1e6, 1) if size else None
        r["action"] = ("already installed: nothing to do" if r["installed"] else
                       f"download {r['file']} into {downloads_dir()} and open it (the user clicks through the installer)"
                       if r["url"] else f"no build for this OS: {r['page']}")
        items.append(r)
    return {"confirmed": False, "os": os_key(), "downloads_dir": str(downloads_dir()), "plan": items,
            "message": "These are not part of the package and nothing needs them (OTT is replaced by Roccia's own "
                       "multiband). Only if the user wants them: show this plan and, after a clear yes, call "
                       "plugins_install again with user_confirmed=true. The installer is opened, never run silently."}


def _download_file(url: str, dest: Path) -> Path:
    tmp = dest.with_name(dest.name + ".part")
    with _get(url) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.replace(dest)
    return dest


def open_file(path: Path) -> None:
    """Open with the OS default handler (installer UI / disk image / archive): the user clicks through it."""
    if sys.platform == "darwin":
        subprocess.Popen(["open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    elif sys.platform.startswith("win"):
        os.startfile(str(path))  # type: ignore[attr-defined]  # noqa: S606
    else:
        subprocess.Popen(["xdg-open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _install_extras(names: list[str], user_confirmed: bool, open_installer: bool = True) -> dict:
    if not user_confirmed:
        return plan(names)
    results = []
    for n in dict.fromkeys(canonical(x) for x in names):
        if core_plugins.find(n):
            results.append({"name": n, "status": "already installed"})
            continue
        r = resolve(n)
        if not r["url"]:
            results.append({"name": n, "status": "manual", "page": r["page"],
                            "message": "no build for this OS: give the user the maker's page"})
            continue
        dest = downloads_dir() / r["file"]
        try:
            _download_file(r["url"], dest)
            h = hashlib.sha256(dest.read_bytes()).hexdigest()
            if open_installer:
                open_file(dest)
            results.append({"name": n, "status": "downloaded and opened" if open_installer else "downloaded",
                            "file": str(dest), "sha256": h, "page": r["page"]})
        except Exception as e:
            results.append({"name": n, "status": "failed", "error": str(e), "page": r["page"]})
    return {"confirmed": True, "results": results,
            "next": "Ask the user to finish the maker's installer (VST3 format, default folders), then call doctor."}


def install(names: list[str] | None = None, user_confirmed: bool = False, manifest_url: str | None = None,
            progress=None) -> dict:
    """No names (or any of the five): install or repair the plugins that come with the package, for this computer, with
    no installer and no clicks (sounds_install() already does it as part of the whole installation).
    names among OTT / TDR Nova: the maker's installer, only after the user's yes (user_confirmed=True)."""
    wanted = [canonical(n) for n in (names or []) if str(n).strip().lower() not in ("all", "")]
    extras = [n for n in wanted if n in EXTRAS]
    out: dict = {}
    if not wanted or any(n in BUNDLED for n in wanted):
        out["package_plugins"] = install_bundled(manifest_url, progress, force=False)
        out["missing"] = missing()
    if extras:
        out["extras"] = _install_extras(extras, user_confirmed)
    return out
