# Cenere

Run `npm ci --ignore-scripts` and `npm run build` in this directory after editing the React components. Commit the bundled ESM file in studio/web/js so the end user needs no Node installation. The regular desktop app loads this module only when opening the preview or starting at a small size. The mobile presentation never needs project files.

From the repository root run `python3 scripts/loops_html.py OUTPUT_DIRECTORY --html-only --site` with an existing output directory. Roccia Loops.html embeds the six loops for offline use. The zip contains an index, fonts, code and six separate MP3s for on-demand playback. Serve the extracted folder as a static site and open `?demo=1#cenere` to test the presentation on a computer.

The six original instrumentals use the same eight bars at 96 BPM. Keep loop length at 20 seconds and the downbeat at zero when replacing any file.

## GitHub Pages

Build the site archive above from the tested main checkout. Publish only its browser files to the root of the gh-pages branch. Keep CNAME (rocciamcp.com), .nojekyll, LICENSE.txt and NOTICE.txt in place. Never publish Studio projects or the engine directory. scripts/build_pages.py also produces a standalone build with embedded demos for offline verification.
