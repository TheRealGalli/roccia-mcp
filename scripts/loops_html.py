"""Build the standalone browser app and a relative index of installed audio. No HTTP."""
import argparse
import base64
import json
import re
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / "src/roccia_music/studio/web"


def uri(mime, data):
    return "data:" + mime + ";base64," + base64.b64encode(data).decode("ascii")


def standalone():
    page = (WEB / "index.html").read_text()
    licence = (WEB / "fonts/OFL.md").read_text().replace("--", "—")
    page = page.replace("</head>", f"<!--\n{licence}-->\n</head>")
    imports = {}
    # Bare specifiers work in data: modules as well as dynamic imports of the view table.
    for path in sorted((WEB / "js").glob("*.js")):
        if path.name == "ruota.js":
            continue
        source = re.sub(r"""(['"])\./([a-z0-9-]+\.js)\1""", r"\1loops/\2\1", path.read_text())
        imports["loops/" + path.name] = uri("text/javascript", source.encode())
    css = []
    for name in re.findall(r'<link rel="stylesheet" href="([^"]+)">', page):
        text = (WEB / name).read_text()
        css.append(re.sub(r"url\((fonts/[^)]+)\)", lambda m: "url(" + uri("font/woff2", (WEB / m[1]).read_bytes()) + ")", text))
    page = re.sub(r'<link rel="(?:stylesheet|preload|modulepreload)"[^>]*>\s*', "", page)
    page = page.replace("</head>", "<style>" + "\n".join(css) + "</style>\n"
                        '<script type="importmap">' + json.dumps({"imports": imports}) + "</script></head>")
    return page.replace('<script type="module" src="js/app.js"></script>',
                        '<script type="module">import "loops/app.js"</script>')


def catalog(root):
    from roccia_music.studio import library
    rows = library._load()["rows"]
    coords = library.sound_map(None, None, None, len(rows))["punti"]
    points = {p["ref"]: p for p in coords}
    out = []
    for r in sorted(rows, key=lambda r: (not r["star"], r["h"])):
        ref = r["sound"]["ref"]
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


if __name__ == "__main__":
    main()
