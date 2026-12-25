# Publishing Roccia MCP

Use main for the source and gh-pages at the repository root for [rocciamcp.com](https://rocciamcp.com).
Prepare the bundle with Node.js 22.12+ in `scripts/showcase` using `npm ci` and `npm run build`.
Commit both generated browser modules with their sources. Start the release from a clean checkout with
the Python dependencies installed. No user's workspace or full sound library is required.

```sh
git fetch origin gh-pages
git worktree add --detach ../roccia-pages FETCH_HEAD
python scripts/build_download.py "../roccia-pages/Roccia MCP.zip"
mkdir -p build
python scripts/loops_html.py build --html-only --site
python - <<'PY'
from pathlib import Path
from zipfile import ZipFile
dest = Path('../roccia-pages')
with ZipFile('build/rocciamcp.com.zip') as archive:
    for name in archive.namelist():
        file = dest / (name + '.txt' if name in ('LICENSE', 'NOTICE') else name)
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(archive.read(name))
PY
export SHOWCASE_ROOT="$(cd ../roccia-pages && pwd)"
node tests/studio/browser/download.cjs
node tests/studio/browser/demo-tour.cjs
node tests/studio/browser/showcase.cjs
git -C ../roccia-pages status --short
```

Browser checks use Playwright and
Chrome or a local Chromium executable in CHROME_PATH. Preserve CNAME, .nojekyll and the notices.
Review the changed assets before committing and pushing HEAD to gh-pages. Never publish an installed engine,
projects, personal recordings or a user's library index. The ZIP builder takes only public files from the Git
tree and generates its own index in an isolated folder. The ZIP and browser assets must be deployed together. Run the tests after publication with SHOWCASE_ROOT unset for the live download check.

The live desktop site can request a destination and unpack the ZIP there. It never writes over a populated
folder. Other browsers can download the ZIP directly. Local HTML uses the ZIP link. Opening a prepared
folder gives access to the interface and starter contents. Verify the client connection and complete library
separately with doctor. The alternative scripts/build_pages.py produces a single HTML for offline checks.
