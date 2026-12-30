# Changelog

## 0.14.0 · Listening in context

- Start with `guide(topic="tasks")` for 19 short workflows. Load individual genre sections and
  detailed tool instructions on demand. See the [listening guide](skill/roccia-music/references/listening.md).
- Inspect a shortlist with `sounds_search(inspect=true, compact=true)`. Check attack, mono loss,
  peak plateaus and note cuts with `sound_analyze(quality=true)`. These measurements flag passages
  for listening. They do not grade the artistic quality of a sound or alter the source.
- Compare up to three exact one-shot references on one track with `studio_variations`. Keep the
  same arrangement and audition bars. Review skipped candidates and the time of greatest change.
- Locate competing parts with focused `studio_diagnose` passages. Try removing one part at a time
  before changing the arrangement or the processing.
- Check a specific multisample instrument with `instruments_list(verify_audio="recorder")`.
  The bounded read reports partial coverage, missing files and incomplete decodes separately.

## 0.13.0 · Voice, sound selection and transition cues

- Preview light, balanced or heavy automatic vocal chains. Request natural or hard pitch correction
  for specific dry singing tracks. Existing inserts, note locks and prior take edits stay protected.
  Compact previews retain the proposed changes, measurements, warnings and save token.
- Search sounds and playable instruments in Italian or English. Look up a star with @name.
  Use the DJ guide for timing, insert choices, transitions and return checks across genres.
- Inspect selected hit groups and sections with preview bars in `studio_av_score`. Export remains complete.
- Revisit one reference section with `guide(topic="vocals", section="One production pass")`.
  Use `section="?"` for the index. Omit the parameter for the complete guide.
- The starter now has 48 sounds. Two field recordings are on hold. Legacy packs have additional
  holds pending licence verification. Existing local files stay in place. Older arrangements using
  held sources need replacements before export. See CREDITS.md for details.
  Run `python3 scripts/audit_library.py /path/to/motore/packs --json report.json` for local checks.
  A nonzero review result can also indicate incomplete installation or missing evidence.
  The `open` filter checks packaged metadata. Inspect the source and credit before release.

## 0.12.0 · Compare sounds on the same phrase

- Search by sound and musical role. `studio_variations` accepts `seed_role` to disambiguate a search
  and `audition_bars` to compare a saved arrangement with up to three proposals at matched playback
  levels. Listen to the 24-bit, 48 kHz WAV excerpts before deciding whether to save any version.
  These temporary pre-master estimates cover 0.4 to 8 seconds. Keep the chosen version in Studio.
- Use `project_commands` to recall named local preferences. Studio supports English and Italian.
  Assistant instructions follow the conversation language and preserve existing names.
- Check note overlap, including short events crossing the selected boundary. The mixer, MIDI, Studio
  preview and cue calculations now share more timing rules for pickups, silent triggers and automation.
  The master comparison reports gated and silent passages and warns about mismatched listening levels.
- `studio_av_score` previews timing from a saved score or measures a corresponding completed mix.
  Use `track_signals` in score mode to follow two instruments independently even when they share a role.
  Preview works without a video engine. Export and replies require an existing local video project.
- Large measurements and sample reads use bounded blocks. Shared cached audio is read-only.
  Python callers can use `load(..., cache=False)` for editing. `fx_apply` and `sound_design`
  require fresh output and sidecar paths to preserve originals.
- Older launcher bundles can find installed packs and plugins from the terminal.
  Package builds select program files, public guides and bundled library assets explicitly.

## 0.11.4 · Windows project trash

- Studio releases the internal LIVE file handle before moving a project folder on Windows. A separate lock
  keeps LIVE writers out during the move. The revision counter and all takes stay inside the project.

## 0.11.3 · Studio and phrase review

- Studio groups revisions under musical variants in one project. Open the blue revision number to
  switch revisions. Deleted revisions stay recoverable until manually removed.
- Follow playable LIVE drafts during playback. Compare the selected version with a matching draft
  using the compact session guide and the existing Studio tools.
- Check short passages with `studio_diagnose`. Compare a virtual mute with native bus effects,
  sidechain pre-attack and the original boundaries of track effects. The comparison preserves attacks
  on the beat. Verify final results on a full render.
- Search the local sound library by distinct display names. Existing references stay valid.
  Import recordings with local signal checks and keep editable sound layers.
- MIDI export matches drum names at word boundaries. Track reviews flag pitch doubles, releases
  and arrangement density without adding layers or changing the score.

## 0.11.2 · Studio

- Project trash on a browser-connected disk now uses verified copies even when Chrome exposes
  an unusable directory move. Studio checks write permission again before copying.

## 0.11.1 · Studio

- **Idea a voce** saves a WAV on demand. New ideas start with an empty project. Ask the assistant to
  listen and optionally rename the project before writing the first version.
- Slide a project left or open its options to move the entire folder to the recoverable Studio trash.
  A separate confirmation also works inside the project, even with zero versions.

## 0.11.0 · V11

- Studio keeps a local recovery draft for confirmed edits to numbered versions. Reopening offers recovery.
  Explicit saves still create a version. Tela reuses unchanged note grids and waveform analysis.

- [Describe a beat with your voice](docs/v11.md): talk, hum and do the drums with your mouth. `voice_idea` records in
  Studio or imports a voice memo, reads words, notes, hits, tempo and key locally, then drafts an editable loop.
- New genre templates: trap, house, techno and pop. Common names without a template lead to the closest one and say so.
- An empty project is a complete result. Studio asks where to start instead of waiting for the assistant.
- Tools refuse unknown arguments and explain where they belong. `studio_rows(notes=true)` reads the score and
  `studio_requests` answers requests from Studio without editing files by hand.
- Fixes: live drafts commit after a save in the browser, failed renders can be repeated, titles without Latin letters
  get their own folder.

## 0.10.0 · V10

- [Studio](docs/v10.md) with a linear, temporary demo, project search, arrangement map and targeted Forma edits.
- Seven editable vocal recipes via `vocal_plugins`, local multiband vocoder, take alignment and listening trials.
- Mix diagnosis with bar and track navigation. Local Studio can run master trials and render a checked version.
- Better Italian sound search and local favorites. `user_samples_add` can index a single licensed audio file.

## 0.9.0 · V9

- [Producer controls](docs/v9.md) for precise Forma edits, contextual sound choices, voice automation,
  microphone checks, MIDI recovery and faster track selection.
- `studio_processors` and `studio_audition` for targeted processing trials, plus section-level masking checks.
- `studio_masters` for three level-matched local previews. The selected profile is saved as a new version.
- Studio can read the previews via its local HTTP server or directly from the project folder.

## 0.8.0 · V8

- [Producer workflow](docs/v8.md) with local Forma brushes, opt-in sound exploration, rack editing, sum compression,
  take tuning, variations, selection actions, polyphonic MIDI and loop automation.
- Seven new MCP tools for review, source checks, protected previews, version comparisons and editable changes.
- Render reports identify their score and production history. Export aligned tracks in a separate DAW session.
- Legacy scores keep their signal order until the user saves a new Forma rack.

## 0.7.0 · V7

- Publish live arrangements with revision checks, incremental track and note updates, then commit a numbered score.
- Design cinematic stars with nine local synthesis and resynthesis modes, timed layers and reusable seeds.
- Follow new projects, draft changes and library stars in the browser. Draw takes from sampler placements and PCM.
- [Studio workflow and controls](docs/v7.md).

## 0.6.2

- Ask song_context for local multilingual vocal transcription, project-timed phrase matches and acoustic changes across sections. The assistant can plan effects against saved edits and a matching render.

## 0.6.1

- Search playable sounds, recast selected rows or whole ensembles, and save alternatives by title.
- Assemble saved variations by bar with studio_montage and export a fresh master and stems.
- Open Roccia MCP or audition the mobile showcase at rocciamcp.com.


## 0.6.0 · V6

- Open Vibe Producer with `roccia-mcp studio`. Share local projects and versioned arrangements with a connected assistant.
- Use the `roccia-mcp` command and server name in client settings. Replace the previous registration when upgrading.
- Audition replacements in context, edit sound envelopes, record takes and inspect the active processing chain.

### Find and play a preset

- Search the installed Surge XT and Dexed catalog by name, author, role or ID. Use the engine filter and
  `next_offset` in `synth_recipes` to browse the results. The bundled plugin collection has 4,021 preset IDs.
- [Build a local preview index](docs/presets.md) from the Git checkout. Indexing can resume after an interruption.
  The generated audio and SQLite database stay on the user's machine.
- `sounds_search(kind="preset")` returns indexed audio previews. Use `describe` for text search by sound or
  `similar_to` with a preset ID or preview reference to compare timbres. A preview is a single note. To play
  your own phrase, pass the preset ID and MIDI or notes to `synth_render`.
- Reading a Surge XT patch's knobs now reflects the loaded patch before applying recipe overrides.

### Work with vocals and arrangements

- `reference_analyze(melody=true)` estimates pitch and timing for a single unaccompanied voice or instrument.
  Supply a tempo, key or timing grid, and set `out_dir` for MIDI output.
- `vocal_finish` reads vocal activity from a saved project and proposes volume automation on overlapping
  backing tracks. It leaves recordings and arrangements unchanged. To analyse only, pass `backing_ids=[]`.
- Sound and stem tracks accept EQ bands in the form `[Hz, gain_dB, Q]`. Repeated renders in the same MCP
  process can reuse unchanged tracks. The render report includes `track_cache` statistics.
- `export_track(daw_pack=true)` adds a portable REAPER project. Render with stems enabled for separate
  audio buses. Keep the numbered WAV files alongside the project. Embedded MIDI starts muted.

### Upgrading from 0.5.0

Follow the [installation guide](docs/install.md) with the environment used by your MCP client, then restart
the client. Check the version with `python -m roccia_music --version`. Existing projects keep the
`roccia.arrangement/1` schema. Low-pass and high-pass filters now hold the first and last values
outside the specified points. To reproduce a V5 filter window, set `"v5_window": true` on that individual
`lp` or `hp` automation. See the [track example](docs/arrangement-format.md#3-tracks).
Compare the new render with your original before replacing a finished mix.
