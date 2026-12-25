"""Publish a self-contained Roccia MCP starter from a Git tree, never a user's installation."""
import argparse
import io
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

REPO = Path(__file__).resolve().parents[1]
NAME = "Roccia MCP"


def build(dest: Path, tree="HEAD"):
    # git archive deliberately excludes installed libraries, projects, caches and build products.
    snapshot = subprocess.check_output(["git", "archive", "--format=zip", tree, "--", "src", "skill",
                                        "scripts", "docs", "pyproject.toml", "AGENTS.md", "CLAUDE.md",
                                        "README.md", "LICENSE", "NOTICE", "CREDITS.md", "CHANGELOG.md"], cwd=REPO)
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / NAME
        engine = root / "motore"
        for area in ("progetti", "suoni-miei", ".studio"):
            (root / area).mkdir(parents=True)
        (root / ".studio/locale").touch()
        with ZipFile(io.BytesIO(snapshot)) as source:
            names = [e.filename for e in source.infolist() if not e.is_dir()]
            source.extractall(engine)
        # Import only the published sources. Keep the starter index isolated from installed packs.
        env = {k: v for k, v in os.environ.items() if not k.startswith(("ROCCIA_", "PYTHONPATH"))}
        env.update(PYTHONPATH=str(engine / "src"), PYTHONDONTWRITEBYTECODE="1")
        subprocess.run([sys.executable, "scripts/loops_html.py", ".."], env=env, cwd=engine, check=True)
        index = json.loads((engine / "libreria.json").read_text(encoding="utf-8"))
        if not index["suoni"] or not all(
            item["file"].startswith("motore/src/roccia_music/sounds/starter/") and
            item["file"][7:] in names and item["ref"].startswith("starter:")
            for item in index["suoni"]
        ):
            raise ValueError("Expected only the playable, tracked starter samples")
        payload = {f"motore/{n}": engine / n for n in names}
        payload.update({".studio/locale": root / ".studio/locale", "Roccia MCP.html": root / "Roccia MCP.html",
                        "motore/libreria.json": engine / "libreria.json", "LEGGIMI.md": engine / "docs/primi-passi.md",
                        "AGENTS.md": engine / "docs/workspace.md", "CLAUDE.md": engine / "docs/workspace.md"})
        dest.parent.mkdir(parents=True, exist_ok=True)
        out = dest.with_suffix(".zip.tmp")
        with ZipFile(out, "w") as archive:
            for d in ("progetti", "suoni-miei", ".studio", "motore"):
                archive.writestr(ZipInfo(f"{NAME}/{d}/"), b"")
            for name, file in sorted(payload.items()):
                entry = ZipInfo(f"{NAME}/{name}")
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED)
        with ZipFile(out) as check:
            if check.testzip() or out.stat().st_size >= 100 * 1024**2:
                raise ValueError("Invalid archive or too large for Pages")
        out.replace(dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--tree", default="HEAD")
    args = parser.parse_args()
    build(args.destination, args.tree)
