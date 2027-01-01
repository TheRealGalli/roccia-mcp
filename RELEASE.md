# Building the public portal

Use a clean checkout, Python 3.10+ and a **released** Roccia Audio module. Keep private folders separate. The website is served from the root of `gh-pages` on this repository. Preserve `CNAME`, `.nojekyll`, the shared ZIP path and historical release URLs.

1. Review the [Audio release](https://github.com/TheRealGalli/RocciaAudio/releases). Use its standalone `RocciaAudio.zip` and independently verified SHA-256. Update the version, commit, asset URL, byte length and digest in `catalog.json`. Check the Audio links in README, MIGRATION and site/modules.html. Update the pinned wheel and hash in pyproject.toml and test the compatibility command.
2. Run the tests and create a **new** staging directory. The builder checks the module hash before reading the ZIP. It adds four entry files and a manifest, compares every module entry byte for byte, and generates the Studio site from the same package. It does not import the audio engine or scan a local workspace.

```sh
python3 -B -m unittest discover -s tests
python3 scripts/build.py ../RocciaAudio/build/RocciaAudio.zip build/site
```

3. In the Audio checkout at the pinned revision, validate the inputs and packages. Use Chrome with Playwright available to Node for browser checks. Set the actual path of the new site.

```sh
export SHOWCASE_ROOT="$(cd ../roccia-mcp/build/site && pwd)"
python3 scripts/check_release.py build/RocciaAudio.zip "$SHOWCASE_ROOT/Roccia MCP.zip"
node ../roccia-mcp/tests/planet-story.cjs
node tests/studio/browser/demo-tour.cjs
node tests/studio/browser/showcase.cjs
```

The public site links to the repository. Verify the starter link at the top of each README. The Audio-only automatic folder download test belongs to the standalone Audio release.

4. Test manual extraction with the system archive tool in an empty temporary directory. Verify that every Audio folder is traversable, that the owner can write to the workspace folders and that each extracted file matches the archive. Open the root HTML offline and follow its Studio link.

5. Review the entire staged file list and compare the generated site with a clean worktree of the current deployment. Resolve any stale files individually. Keep the two branches separate. Confirm the Audio release and its links first, then deploy the tested site and switch the portal source. Verify the live HTML, module page, scripts, hashes and download. If a rollback is needed, restore the portal and matching installer together, keeping the latest approved sound policy in force.

The starter always contains Audio alone. For a public Vision release, verify its separate ZIP, record its repository, version, commit, URL, byte length and SHA-256 in the catalog and link the exact release on the modules page. Check the cover, metadata and both languages. Never publish credentials, local installations, creative projects, private source files or media from other workspaces.

## Desktop review and demo checks

Use the public Audio archive and a clean staging directory as above. With SHOWCASE_ROOT pointing to the generated site and Playwright installed, run the portal tests.

```sh
node --test tests/*.mjs
node tests/review-home.cjs
node tests/review-cloud.cjs
node tests/demo-media.cjs
node tests/demo-entry.cjs
node tests/demo-picker.cjs
node tests/review-lifecycle.cjs
node tests/r4.cjs
```

The desktop Demo button opens a chooser. The portal picker test walks the 26 Audio steps, opens all four visual demos, and checks the chart and return paths in both languages. Run the standalone Audio tour test against the Audio release, which opens directly into that tour. The portal streams the approved La batteria presentation and fetches the reduced Faglia model and macro only after selection. The builder checks these three web assets by digest. Keep raw projects, source assets, private recipes and simulation outputs out of the web build. Verify MP4 byte ranges when testing the guide on a server. The image series and illustrative R4 kinematics run in the browser.

A project may provide `studio-lab.json` in its root for local numerical review. Write a complete file and atomically replace it on each update. Supply a title and 1–16 labelled series, each with 2–2048 finite XY pairs. Use short unit names and a maximum file size of 1 MiB. The reader accepts data only. This small example uses invented values.

```json
{"schema":"roccia.lab/1","title":"Test","series":[{"name":"Travel","xUnit":"ms","yUnit":"mm","points":[[0,0],[1,0.2],[2,0.7]]}]}
```
