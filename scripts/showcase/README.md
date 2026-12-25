# Supercastle

Run `npm ci --ignore-scripts` and `npm run build` here after editing the player, planet or shared portal modules. Commit the bundled ESM file in studio/web/js. The mobile player works without a Studio folder.

From the repository root run `python3 scripts/loops_html.py OUTPUT_DIRECTORY --html-only --site` with an existing directory. Roccia Loops.html embeds the four mixes for offline use. The zip contains an index, fonts, code and four separate MP3s for on-demand playback. Serve the extracted folder as a static site. Use `?demo=1&t=105.882#assedio` for a desktop preview of the mobile player. Other fragments are `#supercastle`, `#ferro` and `#eclisse`. On the desktop home page, Demo runs the separate temporary Studio tour.

The arrangements share 96 bars at 136 BPM, G minor, 4/4. Each 32 kHz stereo MP3 decodes to 5,421,176 samples per channel. When replacing audio, use mixes before mastering, wrap the tail to the beginning, preserve the downbeat at sample zero and update the score in planet.js. Keep full-resolution masters and project data outside this repository.

Run `node --test tests/studio/js/*.test.mjs` from the root. With Playwright and Chrome installed, run `node tests/studio/browser/showcase.cjs` to check mobile playback and navigation. Use SHOWCASE_ROOT to test the extracted site and CHROME_PATH to override the browser.

## GitHub Pages

Build the site archive above from the tested main checkout. Publish only its browser files to the root of the gh-pages branch. Keep CNAME (rocciamcp.com), .nojekyll, LICENSE.txt and NOTICE.txt in place. Never publish Studio projects or the engine directory. scripts/build_pages.py also produces a standalone build with embedded demos for offline verification.
