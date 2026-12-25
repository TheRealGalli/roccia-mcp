"""Build the standalone browser app and a relative index of installed audio. No HTTP."""
import argparse
import base64
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

WEB = Path(__file__).resolve().parents[1] / "src/roccia_music/studio/web"


def uri(mime, data):
    return "data:" + mime + ";base64," + base64.b64encode(data).decode("ascii")


def demo_files():
    return [WEB / "demo" / f"supercastle-{i}.mp3" for i in range(1, 5)]


def site_archive(dest):
    """Serve individual modules and on-demand audio. Never include a user's Studio folder."""
    temp = dest.with_suffix(".zip.tmp")
    with ZipFile(temp, "w", compression=ZIP_DEFLATED) as site:
        for name in ("LICENSE", "NOTICE"):
            site.write(WEB.parents[3] / name, name)
        page = (WEB / "index.html").read_text(encoding="utf-8")
        site.writestr("index.html", page.replace("<head>", """<head>
<meta name="roccia-portal" content="local-folder">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline';
 img-src 'self' data: blob:; media-src 'self' data: blob:; worker-src 'self' blob:;
 connect-src 'self'; base-uri 'none'; form-action 'none'">""", 1))
        files = [WEB / "roccia.png", WEB / "fonts/OFL.md", *demo_files()]
        for pattern in ("fonts/*.woff2", "*.css", "js/*.js"):
            files.extend(sorted(WEB.glob(pattern)))
        for file in files:
            site.write(file, file.relative_to(WEB).as_posix())
    temp.replace(dest)


def standalone():
    page = (WEB / "index.html").read_text()
    logo = uri("image/png", (WEB / "roccia.png").read_bytes())
    page = page.replace('href="roccia.png"', 'href="' + logo + '"')
    licence = (WEB / "fonts/OFL.md").read_text().replace("--", "—")
    page = page.replace("</head>", f"<!--\n{licence}-->\n</head>")
    samples = {f.name: uri("audio/mpeg", f.read_bytes()) for f in demo_files()}
    page = page.replace("</body>", '<script type="application/json" id="demo-audio">' + json.dumps(samples) + '</script></body>')
    imports = {}
    # Bare specifiers work in data: modules as well as dynamic imports of the view table.
    for path in sorted((WEB / "js").glob("*.js")):
        if path.name == "ruota.js":
            continue
        source = re.sub(r"""(['"])\./([a-z0-9-]+\.js)\1""", r"\1loops/\2\1", path.read_text())
        source = source.replace('src="roccia.png"', 'src="' + logo + '"')
        imports["loops/" + path.name] = uri("text/javascript", source.encode())
    css = []
    for name in re.findall(r'<link rel="stylesheet" href="([^"]+)">', page):
        text = (WEB / name).read_text()
        css.append(re.sub(r"url\((fonts/[^)]+)\)", lambda m: "url(" + uri("font/woff2", (WEB / m[1]).read_bytes()) + ")", text))
    page = re.sub(r'<link rel="(?:stylesheet|preload|modulepreload)"[^>]*>\s*', "", page)
    page = page.replace("</head>", "<style>" + "\n".join(css) + "</style>\n"
                        '<script type="importmap">' + json.dumps({"imports": imports}) + "</script></head>")
    return page.replace('<script type="module" src="js/entry.js"></script>',
                        '<script type="module">import "loops/entry.js"</script>')


def catalog(root):
    from roccia_music.studio import library
    rows = library._load()["rows"]
    coords = library.sound_map(None, None, None, len(rows))["punti"]
    points = {p["ref"]: p for p in coords}
    out = []
    for r in sorted(rows, key=lambda r: (not r["star"], r["h"])):
        ref = r["sound"]["ref"]
        # Generated stars are already delivered by the live personal index.
        if r["sound"].get("generated") and Path(r["file"]).parent == root / "suoni-miei" / "loops":
            continue
        # Reuse the private path from the one index scan. Resolving each
        # individual ref here reopens every SQLite index for each preset.
        path = Path(r["file"]).resolve()
        if r["ix"] == "starter" and path.is_relative_to(WEB.parents[1]):
            path = root / "motore/src/roccia_music" / path.relative_to(WEB.parents[1])
        if not path.is_relative_to(root) or not path.is_file():
            continue
        out.append({**points[ref], "file": path.relative_to(root).as_posix(), "bands": r["bands"]})
    return {"schema": "roccia.library/1", "suoni": out}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--html-only", action="store_true")
    parser.add_argument("--site", action="store_true", help="Also package the static RocciaMCP.com site")
    args = parser.parse_args()
    root = args.folder.resolve(strict=True)
    if not args.html_only:
        idx = catalog(root)
        if not idx["suoni"]:
            raise SystemExit("Nessun campione nella cartella. Verifica ROCCIA_MUSIC_PACKS.")
        dest = root / "motore" / "libreria.json"
        dest.with_suffix(".tmp").write_text(json.dumps(idx, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
        dest.with_suffix(".tmp").replace(dest)
        print(len(idx["suoni"]), "suoni indicizzati")
    page = root / "Roccia Loops.html"
    page.with_suffix(".tmp").write_text(standalone())
    page.with_suffix(".tmp").replace(page)
    print(page)
    if args.site:
        site_archive(root / "rocciamcp.com.zip")


if __name__ == "__main__":
    main()
