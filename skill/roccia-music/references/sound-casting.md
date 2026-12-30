# Choosing a sound for a musical role

Begin with the passage. What should the listener follow, and what is missing or getting in the way?
Keep a working sound. If the passage is crowded, try a preview with the competing part muted before searching.
Prefer a stronger replacement to doubling a weak source. Preserve existing takes and user choices.

## 1. Select candidates

- Inspect the first few results with `inspect=true`. Inspect coverage before interpreting flags. Read
  `guide(topic="listening", section="Dry source")` for treatment choices. For sampled instruments
  add `verify=true` to check the local map or `verify_audio="instrument_id"` to decode a bounded set.
  Avoid empty maps. A partial mapping needs a check of the actual pitches and articulations.
- To compare specific one-shots use `studio_variations` with one track, an ordered list of up to
  three `candidate_refs`, `compact=true` and `audition_bars`. Omit query and seed_role. Check skipped
  references. Listen before and after the strongest change at `comparison.listen_bar`. Keep the same
  order when saving. Compare busy passages and exposed ones before deciding.

- Try `sounds_search(query="cassa corta", licence="open", compact=true, limit=5)` or
  `instruments_list(query="violoncello pizzicato", family="archi", installed_only=true)`.
  A matching star name can be entered as `@name`. Keep the returned ref for edits. If a family fallback
  warning appears, check the missing attributes by ear. A name alone tells you little about timbre.
- `open` filters pack and starter declarations, including credit and share-alike licences. Exclude local
  plugin previews from redistribution. Inspect provenance and run `licence_audit` before delivery.
  Replace held sources. Keep full credit lines even when using compact results.

- Identify the role, register, playing range, rhythm, desired attack and decay, space and surrounding parts.
  Include the section and the reason for the change. A bright sound may be ideal in one register and abrasive
  an octave higher.
- Use `sounds_search` with role, category, genre, near_note or an appropriate licence filter. Check the ref,
  source, instrument, root, licence and credit with `sound_info`. Treat a display name as an identifier.
- Consider a small set of plausible alternatives. Reuse an existing patch with different articulation or
  voicing. Where necessary use `instrument_render` for sampled instruments, `synth_recipes` and `synth_render`
  or `synth_voice` for synthesis, `drum_make` for hits, and `sound_design` or `fx_apply` for transformations.
  Use `sample_chop` or `sample_resample` only with authorised material.
- Compare distinct sources, typically two or three per open role when available. Skip duplicate sample layers.
  Explore another family if the brief allows it. A search result's position is no evidence of musical fit.
  Keep the shortlist internal. If the library is limited, name the gap and preserve the original.

### First phrase in a new piece

Translate the brief into an audible test. For a soft, short response between vocal lines, look for a clear
onset, a playable register and a release that clears the next word. Search `sounds_search(role="synth",
near_note="C4", limit=8)` using the intended role and register. If the brief calls for a particular instrument,
start with its name in `query`. Recheck `sound_info` for the shortlisted refs. For a sampled note pass the real
gate and pitch shift to `sound_analyze(ref_or_path=ref, gate_ms=180, transpose=0, clap=false)`.
Use the actual durations and semitone shifts, including the phrase extremes. Stay within the user's palette.

Build the motif, pulse and rests as an editable phrase in Studio. Assign each entrance a place in time,
register and stereo space. Shape accents, note lengths and replies before adding voices. Use
`studio_diagnose` with `version="live"`, `bars=[0,2]`, `tracks=[focus_id]`, `without=[support_id]` and
`post_bus=true` to locate collisions. This is a measurement. Check `studio_live(action="status", review=true)`
before committing the first playable version. Use its saved number for the comparison below. For an existing
piece, begin with the requested base and skip the creation step.

## 2. Distinguish source, performance and processing

Use `sound_analyze` when a measurement would change the decision. Check attack, decay, crest, bands, stereo
width, pitch confidence and loudness. Inspect the dry source, its played notes and its processed output
separately. A mismatch in one arrangement is insufficient evidence to reject a sound across the library.

| Symptom | First check | Trial |
|---|---|---|
| Chord sounds confused | Sample already contains a chord, arpeggio or detuned unison | Check intervals across the progression. Trigger once, adjust voicing or try a single-note instrument |
| Wrong pitch or brittle highs | Uncertain root, extreme transposition, register or sample speed | Compare near the native pitch, check tuning, then try a closer source |
| Beat feels late | Leading silence, slow attack or effect latency | Compare the transient with the intended accent before shifting the part |
| Notes smear | Long release, recorded ambience, delays or repeated tails | Shorten the note or tail, reduce send or leave a rest |
| Attack disappears in mono | Overlapping transients, opposite polarity or wide layers | Compare each layer and their sum. Check several notes or hits |
| Click, buzz or distortion | Boundary, bad loop, clipping, overload or deliberate texture | Check the original and the insert chain. Repair a copy or select a clean source |

A single root estimate can be unreliable for chords, sweeps, noise and percussion. Avoid retuning from that
estimate alone. For a drum body or bass tail, check its pitch after the transient. Keep intentional grit when
it serves the brief. If a repeatable defect is present in the original, record its ref and location. Leave the
source intact.

## 3. Compare a short phrase

1. Test the actual notes, velocities, register, rhythm and release in the section. Include the next chord or
   downbeat. Compare candidates with the same surrounding parts. For a replacement, silence the outgoing source.
2. Match playback levels over the same phrase. Check the focal sound against the vocal, kick and bass where
   present. Compare with and without the candidate, including low-volume and mono playback when possible.
3. Use `sound_listen(files, describe=[...], references=[...])` only when relative timbre or family resemblance
   helps narrow a choice. CLAP similarity cannot certify tuning, clean audio, musical quality or mix fit.
   If audio audition is unavailable, state what the score and measurements establish and what remains uncertain.
4. Choose the simplest option that works. For a composite sound identify each contribution, such as body,
   transient or ambience. Mute each layer in turn. Keep a layer only if it improves the intended gesture.
   If the user wants a comparison, offer a brief level-matched passage in context.

### Compare several constellations before saving

Read `studio_rows(project_dir, version="v1", notes=true)` for the real IDs, takes and entry points. Use
`studio_constellation` in search mode for compatible refs on the requested tracks. Keep anchors and locks.
For targeted refinement use `simili`. Explore a different palette with `compatibili`. Reserve `inaspettati`
for a deliberate contrast. Check every proposed instrument against the brief, especially in an ensemble.
Inspect `roles` in the search result for catalogue labels. In `studio_variations`, `query` matches text and
`seed_role` requires the exact role. A choir sung softly may match the word piano. Use `seed_role="piano"`
to limit seeds to pianos. Both filters apply only to the initial instrument. Pass one ID in `tracks` for
a single replacement. For precise choices across several rows use `studio_constellation` with explicit overrides.

Try `studio_variations` with these example arguments, replacing the project, version, track and bars.

```json
{"project_dir":"<project>","base":"v1","tracks":["lead"],"mode":"simili","count":3,"audition_bars":[0,2]}
```

- `tracks` limits replacements. The other parts stay in the mix. Optional `ranges=[[0,2]]` limits the replaced
  attacks. `audition_bars` selects only the listening window, in zero-based bars, end excluded, 0.4–8 seconds.
  Pick a phrase that contains the changed part. Repeat on a transition if necessary.
- Listen to the local WAVs in `audition.clips`. First is the base. Match the rest to proposals by `preview_id`.
  Each set shares a level target, normally LUFS. A change at the loudness gate can trigger RMS matching.
  `difference_db` measures residual energy against the base. It cannot rank musical choices. For unchanged
  audio, check placements. For silent or unsupported sections, choose another window or omit `audition_bars`
  to inspect the plan. State when a listening comparison remains outstanding.
- These are bounded pre-master estimates at 48 kHz with native processing. Dynamics and tails can differ from
  a complete mix. Clips live in local cache for the latest three sets. Planning alone writes no audio.
- Keep the original unless the change addresses the brief. To save one reviewed proposal, repeat the same
  planning arguments without `audition_bars`, adding `preview_id`, a title and `save=true`. Listen again if
  any source has changed. Check the resulting notes, groove and gain. Never save a branch for every trial
  unless the user requested variants. Keep the reason, tradeoff and bars to revisit in the user's language.

## 4. Kit and arrangement checks

Check the groove with the whole kit and bass. Listen for doubled hits, phase loss, overly uniform accents
and decays that cross important attacks. Check the existing swing before changing timing. A shared chain
can help when the kit needs cohesion. Compare bypass at matched loudness before retaining it.

For sustained parts, check register, chord inversions and dynamics across the next phrase. Protect the
foreground with rests and voice leading. Use processing only for a remaining problem. See `guide(topic='quality')`.

Keep the chosen source ref, role, tuning, licence and credit with the project. Note the decisive reason
and any uncertainty. Preserve the original and save changes through the normal version workflow.
