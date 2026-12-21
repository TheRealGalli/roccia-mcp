# V6 · Local synth presets

A checkout includes [the inventory manifest](../scripts/presets-v1.json) and
[the builder](../scripts/index_presets.py). Together with the installed `plugins-v1`
bundle these identify **4,021 preset programs** available to `synth_recipes` and
`synth_render`. The number of playable one-note previews is measured separately.
The builder tries MIDI 36 for bass or 60 for other roles, then MIDI 48 and 72
at a higher velocity if the first note is silent. The note that actually
played becomes the root of the preview. The V6 reference build verified
**4,016 playable previews** from 2,960 Surge XT and 1,056 Dexed programs.

Five programs remain searchable by native synth ID and are marked
`no_preview` in the manifest and catalogue.

- Two Bluelight programs named *Ghost Glass Harmonium* (Keys and Pads)
  mute all sources in the active scene and remained silent at all three pitches.
- Three LinnStrument MPE programs (*Erhu*, *Talking Synth (Adult)* and
  *Talking Synth (Alien)*) were too quiet for a useful preview without
  expressive input at all three pitches. Only for the LinnStrument MPE bank,
  the builder retries signals below −40 dB peak. This recovered *Talking
  Synth (Child)* on MIDI 72 in the reference build.

| Source in the plugin bundle | Programs |
| --- | ---: |
| Surge XT 1.3.4 factory patches | 606 |
| Surge XT 1.3.4 third-party patches | 2,359 |
| Dexed 1.1.1, 33 cartridges × 32 voices | 1,056 |

## Rebuild on another computer

Start in a Git checkout with the Python environment and plugin bundle from the
[installation guide](install.md). Use that environment's Python for all commands.
On Windows substitute `.venv\Scripts\python.exe` for `.venv/bin/python`.

```sh
.venv/bin/python -I scripts/index_presets.py --check
.venv/bin/python -I scripts/index_presets.py --catalog
.venv/bin/python -I scripts/index_presets.py --render-only --demo
.venv/bin/python -I scripts/index_presets.py --render-only
.venv/bin/python -I scripts/index_presets.py --check --render-only --require-complete
```

- `--check` verifies installed plugin versions and content, then reports selected
  programs, available FLAC previews, valid CLAP vectors, older licence labels
  and whether the model is cached. It never loads a synth or model.
- `--catalog` prints JSON metadata including the preset IDs, roles and authors.
  No samples, private file paths or system preset folders enter the export.
  Use `--role bass`, `--engine dexed` or `--demo` to select a subset.
- `--render-only` creates the local `presets-v1` folder under the configured
  pack root. One synth runs at a time. Stop and rerun the same command to
  resume. Use `--limit 50` for up to 50 new attempts. If the same preset
  fails repeatedly, run `--render-only` without `--limit` to try every
  remaining program in the same pass. The preflight reserves 5 GiB
  of free disk space plus a conservative estimate for the selected batch.
- `--require-complete` returns exit code 1 if any selected item lacks a preview,
  still carries old licence metadata or, unless `--render-only` is set, lacks a
  valid vector. A build reports each failed ID and returns 1 for any failures.
  An interrupted build retains completed items. Rerun to repair missing
  files, unreadable FLAC headers or invalid embedding vectors.
- With the local CLAP model available, run the following for listening-based
  similarity. Existing previews are reused. The script runs offline.

```sh
.venv/bin/python -I scripts/index_presets.py
.venv/bin/python -I scripts/index_presets.py --check --require-complete
```

For a separate staging bank, add `--out build/presets-v1` to both generation
and verification. Keep this folder outside version control. The default pack
location makes the bank discoverable by MCP's `sounds_search(kind="preset")`.
Restart an already running MCP client if it cached the previous library.

## Existing standalone Roccia Loops folder

Use the same plugin and pack roots as the standalone app. The following
example assumes its `motore` environment already exists. Run it from the
source checkout and set `STUDIO` to that local folder. The last command
rebuilds the browser catalogue and standalone HTML in place.

```sh
export ROCCIA_MUSIC_HOME="$STUDIO/motore/home"
export ROCCIA_MUSIC_PACKS="$STUDIO/motore/packs"
PY="$STUDIO/motore/venv/bin/python"
"$PY" -I scripts/index_presets.py --check
"$PY" -I scripts/index_presets.py --render-only
PYTHONPATH=src "$PY" scripts/loops_html.py "$STUDIO"
```

Reopen the HTML file after regeneration. The relative browser catalogue can
only reference files under the selected Studio folder.

## Reproducibility and redistribution

The manifest pins the plugin bundle, engine versions, program counts and one
SHA-256 digest of sorted triples of preset ID, stable preview ID and source
patch or cartridge digest. Verify the full inventory before filtering.
An unexpected change to those inputs stops the build. Use the original
bundle and remove any directory overrides that shadow it. Plugins can use
random oscillators or modulation, so identical IDs do not imply byte-identical
synth performances across hosts.

The [Surge XT FAQ](https://surge-synth-team.org/surge-xt/faq/) explains how
outputs made with factory presets can be used, including samples.
[Dexed](https://asb2m10.github.io/dexed/) identifies the plugin's GPL licence
and credits Jean-Marc Desprez for the DX7 compilation. These references do
not establish a common sample-pack licence for every third-party program.
Roccia marks generated previews `plugin-render` and `redistributable=false`.
Keep the generated FLAC files, SQLite database, model cache and local
library catalogue on the user's machine. Publish the builder, manifest,
tests and instructions in Git. For the upstream plugin release and its source
and licence notices see [NOTICE](../NOTICE) and [the bundle builder](../scripts/build_plugins.py).
