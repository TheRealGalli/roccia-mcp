"""Publish only the Vibe Producer browser client. No installed MCP or studio folder needed."""
from pathlib import Path

from loops_html import standalone

ROOT = Path(__file__).resolve().parents[1]


def build(dest: Path):
    # Fail closed if a previous build or a different checkout is present.
    dest.mkdir(parents=True, exist_ok=False)
    page = standalone()
    if page.count("<head>") != 1 or 'import "loops/entry.js"' not in page:
        raise ValueError("Unexpected Studio entry point")
    page = page.replace("<head>", """<head>
<meta name="roccia-portal" content="local-folder">
<meta name="description" content="Vibe Producer di Roccia MCP. Crea il beat con la tua AI e registra la voce sul tuo computer.">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data:;
 style-src 'unsafe-inline'; font-src data:; img-src data: blob:; media-src data: blob:; worker-src blob:;
 connect-src 'none'; base-uri 'none'; form-action 'none'">""")
    (dest / "index.html").write_text(page, encoding="utf-8")
    (dest / ".nojekyll").touch()
    for name in ("NOTICE", "LICENSE"):
        (dest / (name + ".txt")).write_bytes((ROOT / name).read_bytes())


if __name__ == "__main__":
    build(ROOT / "build" / "pages")
