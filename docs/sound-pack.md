# Sound pack, starter set and user samples

Roccia Music uses three kinds of sound libraries, all searched together by `sounds_search`:

| Library | Where | Ref prefix | Licence |
|---|---|---|---|
| Starter set (about 45 MB) | inside the package (`src/roccia_music/sounds/starter/`), works offline | `starter:<id>` (also answers `pack:core/<id>`) | CC0 / public domain only |
| Core sound pack (`roccia-sounds-core-vN.rmpack`) | downloaded from the GitHub Release by `sounds_install()` (with every other part) into the user data dir | `pack:core/<id>` | CC0, public domain, CC BY, CC BY-SA (each with its credit line) |
| The user's own folders | stay where they are, only indexed (`user_samples_add`) | `user:<alias>/<relative path>` | whatever the user declares |

## Licence rules (what may ship)

Only freely redistributable sounds: CC0 1.0, public domain / Unlicense, CC BY 3.0 / 4.0 (credit recorded), CC BY-SA
3.0 / 4.0 (kept in its own source folder with its licence), and sounds we made ourselves (CC0). Everything else is
refused by `scripts/build_pack.py` itself: "personal use only", non-commercial, CC Sampling Plus, GPL samples, unknown
licences, and any licence statement that says it was not verified. What was left out is in
[NOT-INCLUDED.md](NOT-INCLUDED.md); every shipped source is in [CREDITS.md](../CREDITS.md).

`music_use` of every sound: `free` (no credit needed), `attribution` (credit line required), `share-alike`,
`personal-only` / `unknown` (drafts only: `licence_audit` blocks exports that use them).

## Pack format

`roccia-sounds-<name>-v<N>.rmpack` is a ZIP (audio stored, text deflated):

- `pack.json`: schema `roccia.pack/1`, name, version, created, count, size, licence counts, sources.
- `index.sqlite`: the sound index (schema in `src/roccia_music/sounds/index.py`): id, path, kind (oneshot, loop,
  multisample, ir, ambience, collection), category, subcategory, role, genre/mood tags, measured root note, key, bpm,
  duration, sample rate, channels, loudness (LUFS), peak, 7 band levels, licence, music_use, author, source URL, credit
  line, description, quality notes, star (best-of pick), optional CLAP embedding; plus an FTS5 full-text table.
- `files/<source>/...`: the audio. WAV/AIFF are converted to FLAC (lossless, original rate and bit depth); WAVs with
  embedded loop points and lossy originals (MP3/OGG) are kept as they are. SFZ files are rewritten to the new names;
  name-mapped multisample folders get a generated SFZ (`instruments/<id>` rows point to it). The octave of the file
  names is checked against the measured pitch and corrected in the SFZ.
- `LICENSES/<source>.txt`: the licence text of every source. `CREDITS.md`: the credit lines.

Bigger than 1.9 GB, the zip is written directly as `.part1`, `.part2`, ... (GitHub's asset limit is 2 GB).
The release also carries `roccia-sounds.json` (the manifest the MCP reads: parts with URL, size and sha256, the sha256
of the joined file) and `SHA256SUMS`.

## Install (what `sounds_install` does)

1. Reads the manifest (`ROCCIA_MUSIC_MANIFEST_URL` overrides the default GitHub URL; `file://` works for tests).
2. Checks free disk space: about 2.2 x the pack size (parts + joined zip + unpacked files), and refuses with a clear
   message otherwise. `ROCCIA_MUSIC_PACKS` moves the packs to another disk.
3. Downloads every part with resume (`.partial` files and HTTP Range), verifies each sha256 (a corrupted part is
   deleted and the install stops), joins the parts and verifies the joined sha256.
4. Unzips safely: absolute paths, `..`, drive letters, backslashes and symlinks are rejected (zip-slip); the pack is
   unpacked beside its final folder and renamed only when complete. Nothing in a pack is ever executed.
5. Deletes the downloaded zip, removes older versions of the same pack.

## Building a pack (maintainers)

```
python -I scripts/audit_sources.py "<staging>"                       # licence check of every source folder
python -I scripts/build_pack.py --staging "<staging>" [--items curated.json] --dry-run
python -I scripts/build_pack.py --staging "<staging>" [--items curated.json] --name core --version 1 --out "<release dir>"
python -I scripts/build_pack.py --staging "<staging>" [--items curated.json] --starter [--starter-ids ids.json]
```

Staging layout: one folder per source with `provenance.json` (licence, author, official page, credit line) and
`LICENSE-SOURCE.txt`; optional `CATALOG-*.json` files add categories, roles, genre tags, notes and stars per file or
instrument (when a catalog lists single files of a source that has no SFZ instruments, only those picks ship). `--items` takes already-curated items from elsewhere (same policy applies). The build is rerunnable, streams
the conversion file by file, writes straight into the release parts, and stops if free disk space would drop under
`--min-free-gb` (default 5). Run it through the machine's heavy-job lock on small machines. It regenerates the
repository `CREDITS.md` from the starter set and the pack.

## User samples

`user_samples_add(path, licence, music_use, alias, author, credit, redistributable)` indexes a folder in place (category
and role guessed from folder and file names, short sounds analysed for pitch and loudness). The AI must ask the user for
the licence: we never guess it. Unknown licences are fine for drafts; `licence_audit` blocks exports that use them.
