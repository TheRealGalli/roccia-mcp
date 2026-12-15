"""Free plugins: official sources only, installed ONLY after the user says yes in chat. Never bundled in the repo.

Flow (the `plugins_install` tool):
  1. `install(names)` (user_confirmed=False) returns a PLAN: for each plugin the official page, the installer file that
     would be downloaded for this OS, its size (HEAD request) and what it is used for. The AI shows it to the user.
  2. Only after a clear yes in chat: `install(names, user_confirmed=True)` downloads each installer from the vendor's
     own server into the user's Downloads folder, verifies the vendor's checksum where one is published, and OPENS it
     (Finder/Explorer/xdg-open). The user clicks through the vendor installer. No silent installs, no admin commands,
     no accounts. Where no direct download exists for this OS, only the page is returned.

Installer URLs are resolved at plan time from the vendor's official download page or GitHub release (so new versions
are picked up), with fallback URLs checked on the vendors' sites on 2026-12-14.
"""
from __future__ import annotations

import hashlib
import logging
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from ..core import plugins as core_plugins
from ..core.errors import RocciaError

log = logging.getLogger("roccia_music.install")
WHY = ("without Surge XT, Dexed and Odin2 the synth recipes cannot play, and without Airwindows, CHOW Tape, OTT and TDR "
       "Nova the console, tape and multiband colour of buses and master is skipped (a plainer mix)")
USER_AGENT = "roccia-music-mcp"
TIMEOUT = 30
CHECKED = "2026-12-14"


def os_key() -> str:
    if sys.platform == "darwin":
        return "mac"
    if sys.platform.startswith("win"):
        return "win"
    return "linux"


_GH = "https://github.com/{}/releases/download/{}/{}"

# Each entry: official page, licence, role, and how to find the installer per OS:
#   "github": (repo, tag or "latest") -> assets of that release, picked by regex per OS ("patterns")
#   "scrape": page whose links are matched by regex per OS
#   "fixed":  {os: url} vendor download endpoints
# "fallback": {os: url} used when resolving fails (offline, page changed).
OFFICIAL: dict[str, dict] = {
    "Surge XT": {
        "page": "https://surge-synthesizer.github.io/", "licence": "GPL-3.0", "role": "synth (recipes)",
        "github": ("surge-synthesizer/releases-xt", "latest"),
        "patterns": {"mac": r"surge-xt-macOS-[\d.]+\.dmg$", "win": r"surge-xt-win64-[\d.]+-setup\.exe$",
                     "linux": r"surge-xt-linux-x64-[\d.]+\.deb$"},
        "checksum": (r"md5sum\.txt$", "md5"),
        "fallback": {"mac": _GH.format("surge-synthesizer/releases-xt", "1.3.4", "surge-xt-macOS-1.3.4.dmg"),
                     "win": _GH.format("surge-synthesizer/releases-xt", "1.3.4", "surge-xt-win64-1.3.4-setup.exe"),
                     "linux": _GH.format("surge-synthesizer/releases-xt", "1.3.4", "surge-xt-linux-x64-1.3.4.deb")},
    },
    "Dexed": {
        "page": "https://asb2m10.github.io/dexed/", "licence": "GPL-3.0", "role": "FM synth (recipes)",
        "github": ("asb2m10/dexed", "latest"),
        "patterns": {"mac": r"Dexed-[\d.]+-macOS\.dmg$", "win": r"Dexed-[\d.]+-win\.exe$", "linux": r"Dexed-[\d.]+-lnx\.zip$"},
        "checksum": (r"artifact_sha256sum\.txt$", "sha256"),
        "fallback": {"mac": _GH.format("asb2m10/dexed", "v1.1.1", "Dexed-1.1.1-macOS.dmg"),
                     "win": _GH.format("asb2m10/dexed", "v1.1.1", "Dexed-1.1.1-win.exe"),
                     "linux": _GH.format("asb2m10/dexed", "v1.1.1", "Dexed-1.1.1-lnx.zip")},
        "after": "open Dexed once (standalone app or in a DAW): it unpacks its built-in cartridges on first run",
    },
    "Odin2": {
        "page": "https://thewavewarden.com/odin2", "licence": "GPL-3.0", "role": "synth (recipes)",
        "scrape": "https://thewavewarden.com/odin2",
        "patterns": {"mac": r"Odin2[\d.]*MacInstaller\.pkg", "win": r"Odin2[\d.]*WinInstaller\.exe",
                     "linux": r"Odin2-synth_[\d.\-]+\.deb"},
        "fallback": {},
    },
    "CHOWTapeModel": {
        "page": "https://chowdsp.com/products.html#tape", "licence": "GPL-3.0/BSD", "role": "tape saturation",
        "github": ("jatinchowdhury18/AnalogTapeModel", "latest"),
        "patterns": {"mac": r"ChowTapeModel-Mac-[\d.]+\.dmg$", "win": r"ChowTapeModel-Win-64bit-[\d.]+\.exe$",
                     "linux": r"ChowTapeModel-Linux-x64-[\d.]+\.deb$"},
        "fallback": {"mac": _GH.format("jatinchowdhury18/AnalogTapeModel", "v2.11.4", "ChowTapeModel-Mac-2.11.4.dmg"),
                     "win": _GH.format("jatinchowdhury18/AnalogTapeModel", "v2.11.4", "ChowTapeModel-Win-64bit-2.11.4.exe"),
                     "linux": _GH.format("jatinchowdhury18/AnalogTapeModel", "v2.11.4", "ChowTapeModel-Linux-x64-2.11.4.deb")},
    },
    "OTT": {
        "page": "https://xferrecords.com/freeware", "licence": "freeware (Xfer Records)",
        "role": "multiband upward/downward compression",
        # the vendor's own download endpoints (they redirect to Xfer's storage); no Linux build exists
        "fixed": {"mac": "https://xferrecords.com/product_downloads/24/freeware",
                  "win": "https://xferrecords.com/product_downloads/25/freeware"},
        "files": {"mac": "Install_Xfer_OTT.dmg", "win": "Install_Xfer_OTT.exe"},
        "fallback": {},
    },
    "TDR Nova": {
        "page": "https://www.tokyodawn.net/tdr-nova/", "licence": "freeware (Tokyo Dawn Records)", "role": "dynamic EQ",
        "scrape": "https://www.tokyodawn.net/tdr-nova/",
        # one archive with the macOS and Windows installers; no Linux build
        "patterns": {"mac": r"TDR Nova \(installer\)\.zip$", "win": r"TDR Nova \(installer\)\.zip$"},
        "fallback": {"mac": "https://www.tokyodawn.net/labs/Nova/2.2.3/TDR Nova (installer).zip",
                     "win": "https://www.tokyodawn.net/labs/Nova/2.2.3/TDR Nova (installer).zip"},
    },
    "Airwindows Consolidated": {
        "page": "https://www.airwindows.com/consolidated/", "licence": "MIT", "role": "console, density (bus and master colour)",
        "github": ("baconpaul/airwin2rack", "DAWPlugin"),
        "patterns": {"mac": r"airwindows-consolidated-macOS-[^/]*\.dmg$",
                     "win": r"AirwindowsConsolidated-[^/]*-Windows-64bit-setup\.exe$",
                     "linux": r"AirwindowsConsolidated-[^/]*-Linux\.zip$"},
        "fallback": {},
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


def _github_assets(repo: str, tag: str) -> list[str]:
    """Asset URLs of a GitHub release, read from the public release page (no API token, no API rate limit)."""
    if tag == "latest":
        with _get(f"https://github.com/{repo}/releases/latest") as r:
            tag = r.geturl().rstrip("/").rsplit("/", 1)[-1]
    return [u for u in _links(f"https://github.com/{repo}/releases/expanded_assets/{tag}") if "/releases/download/" in u]


def resolve(name: str, os_name: str | None = None, online: bool = True) -> dict:
    """{"name", "page", "url" (or None), "file", "checksum_url", "checksum_algo", "resolved_from"} for this OS."""
    name = canonical(name)
    e = OFFICIAL[name]
    osk = os_name or os_key()
    url, ck, how = None, None, "page only"
    pat = (e.get("patterns") or {}).get(osk)
    if e.get("fixed"):
        url, how = e["fixed"].get(osk), "vendor download endpoint"
    elif online and pat:
        try:
            if e.get("github"):
                assets = _github_assets(*e["github"])
                url = next((u for u in assets if re.search(pat, urllib.parse.unquote(u))), None)
                if url and e.get("checksum"):
                    ck = next((u for u in assets if re.search(e["checksum"][0], u)), None)
                how = "official GitHub release"
            elif e.get("scrape"):
                url = next((u for u in _links(e["scrape"]) if re.search(pat, urllib.parse.unquote(u.split("?")[0]))), None)
                how = "official download page"
        except Exception as ex:  # offline or the page changed: use the checked fallback
            log.warning("could not resolve %s from its official source: %s", name, ex)
    if not url and e.get("fallback", {}).get(osk):
        url, how = e["fallback"][osk], f"fallback URL (checked {CHECKED})"
    fname = (e.get("files") or {}).get(osk) or (Path(urllib.parse.unquote(urllib.parse.urlparse(url).path)).name if url else None)
    return {"name": name, "page": e["page"], "licence": e["licence"], "role": e["role"], "url": url, "file": fname,
            "checksum_url": ck, "checksum_algo": e["checksum"][1] if ck else None, "resolved_from": how,
            "after": e.get("after")}


def _size(url: str) -> int | None:
    try:
        with _get(url, "HEAD") as r:
            n = r.headers.get("Content-Length")
            return int(n) if n else None
    except Exception:
        return None


def status() -> dict:
    """{plugin: {"installed": bool, "path", "page", "role", "licence"}}"""
    found = core_plugins.available()
    return {k: {"installed": bool(found.get(k)), "path": found.get(k), "page": v["page"], "role": v["role"],
                "licence": v["licence"]} for k, v in OFFICIAL.items()}


def plan(names: list[str] | None = None, online: bool = True) -> dict:
    """What would be downloaded. No side effects apart from reading the vendors' pages (and HEAD requests for sizes)."""
    names = [canonical(n) for n in (names or list(OFFICIAL))]
    st = status()
    items = []
    for n in dict.fromkeys(names):
        r = resolve(n, online=online)
        r["installed"] = st[n]["installed"]
        size = _size(r["url"]) if (online and r["url"] and not r["installed"]) else None
        r["size_mb"] = round(size / 1e6, 1) if size else None
        r["action"] = ("already installed: nothing to do" if r["installed"] else
                       f"download {r['file']} into {downloads_dir()} and open it (you click through the installer)" if r["url"] else
                       f"no direct download for this OS: open {r['page']} and follow the vendor's instructions")
        items.append(r)
    return {"confirmed": False, "os": os_key(), "downloads_dir": str(downloads_dir()), "plan": items,
            "message": "Show this plan to the user (names, sizes, official sources). Only after a clear yes in chat, "
                       "call plugins_install again with user_confirmed=true. Installers are opened, never run silently. "
                       "Tell the user these plugins are an important part of the setup: " + WHY + "."}


def _download(url: str, dest: Path) -> Path:
    tmp = dest.with_name(dest.name + ".part")
    with _get(url) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.replace(dest)
    return dest


def _verify(path: Path, checksum_url: str | None, algo: str | None) -> str:
    if not checksum_url or not algo:
        return "no checksum published by the vendor"
    try:
        with _get(checksum_url) as r:
            text = r.read(200_000).decode("utf-8", "replace")
    except Exception as e:
        return f"checksum file not reachable ({e})"
    want = next((ln.split()[0].lower() for ln in text.splitlines() if path.name in ln and ln.split()), None)
    if not want:
        return "file not listed in the vendor's checksum file"
    h = hashlib.new(algo)
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    if h.hexdigest().lower() != want:
        path.unlink(missing_ok=True)
        raise RocciaError(f"{path.name}: {algo} does not match the vendor's published checksum (file deleted)",
                          hint="try again later or download it from the official page by hand")
    return f"{algo} verified"


def open_file(path: Path) -> None:
    """Open with the OS default handler (installer UI / disk image / archive): the user clicks through it."""
    if sys.platform == "darwin":
        subprocess.Popen(["open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    elif sys.platform.startswith("win"):
        os.startfile(str(path))  # type: ignore[attr-defined]  # noqa: S606
    else:
        subprocess.Popen(["xdg-open", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def install(names: list[str], user_confirmed: bool = False, open_installer: bool = True) -> dict:
    """user_confirmed must be True (the AI asked the user in chat and got a yes). Otherwise returns the plan
    (what, from where, size) for the AI to show the user."""
    if not user_confirmed:
        return plan(names)
    results = []
    for n in dict.fromkeys(canonical(x) for x in (names or [])):
        if core_plugins.find(n):
            results.append({"name": n, "status": "already installed"})
            continue
        r = resolve(n)
        if not r["url"]:
            results.append({"name": n, "status": "manual", "page": r["page"],
                            "message": "no direct download for this OS: give the user the official page"})
            continue
        dest = downloads_dir() / r["file"]
        try:
            _download(r["url"], dest)
            check = _verify(dest, r["checksum_url"], r["checksum_algo"])
            if open_installer:
                open_file(dest)
            results.append({"name": n, "status": "downloaded and opened" if open_installer else "downloaded",
                            "file": str(dest), "checksum": check, "page": r["page"], "after": r.get("after")})
        except Exception as e:
            results.append({"name": n, "status": "failed", "error": str(e), "page": r["page"]})
    return {"confirmed": True, "results": results,
            "next": "Ask the user to finish each vendor installer (VST3 format, default folders), then call doctor to "
                    "confirm the plugins are found. On macOS a .dmg opens a window: run or drag the installer inside."}
