# Publishing Vibe Producer

Use the `gh-pages` branch at `/(root)` for GitHub Pages. Keep `main` for the
MCP download and the Studio source. Run the following in a fresh checkout of
the version to publish, using Python 3.10 or later.

```sh
python3 scripts/build_pages.py
git fetch origin gh-pages
git worktree add --detach ../roccia-pages origin/gh-pages
cp build/pages/{index.html,LICENSE.txt,NOTICE.txt,.nojekyll} ../roccia-pages/
git -C ../roccia-pages add -- index.html LICENSE.txt NOTICE.txt .nojekyll
git -C ../roccia-pages diff --cached --stat
git -C ../roccia-pages commit -m "Update Vibe Producer"
git -C ../roccia-pages push origin HEAD:gh-pages
git worktree remove ../roccia-pages
```

The build only reads Studio web resources and licence files. It refuses to reuse
an existing output directory. Review it with `python3 -m http.server 8000 --bind
127.0.0.1 --directory build/pages` and open <http://127.0.0.1:8000/>.
Never copy a Studio installation, projects or the local library index to Pages.
The public entry uses the browser folder API even if a Studio key is present.
A valid folder has a local engine, a Python environment and an indexed library.
These checks do not start Python or verify a live MCP connection.

For a custom domain, verify ownership in GitHub first, configure it in Pages,
then set DNS and enforce HTTPS. Preserve the resulting CNAME across deployments.
