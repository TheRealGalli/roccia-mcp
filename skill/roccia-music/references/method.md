# The method: from an idea to a delivered track

For a new piece, move from brief and research to a plan, casting, an editable arrangement and feedback.
For a revision, start from the selected version and limit changes to the goal. Use the user's language.

Render only when the user asks for the final file. Make a slowed version only when they ask for one.

## 0. Set up (once per session)

- `doctor()`: Python, ffmpeg, plugins, packs, disk, RAM. Read `next_steps` and act on them (ask before installing).
- `sounds_status()`: which packs are installed. The starter set is enough for a first beat; the full free pack gives
  real instruments and much more choice (`sounds_install(...)`, after the user's OK).
- Use one project per song. Reserve `project_new` for a new song or an explicitly separate project. For revisions
  reuse `project_dir`, check `studio_live(action="status")` and use the selected base. Name versions with `patch.title`.
  Save independent alternatives from the same base. Preserve previous arrangements, parts, renders and notes.

## 1. Brief

Establish the genre or reference, feel, theme, vocal role, duration and any sync or looping constraints.
Ask only about unresolved choices that materially affect the result. If the user delegates, decide and continue.

For revisions read the request and `studio_rows` with `notes=true` on the affected bars. Identify what the user
values in the source and what should change. Preserve recordings, approved timbres, locks, automation and timing.
A request for more energy, detail or depth can often be met with the existing sounds.

## 2. Research

Read `guide(topic='genre:<id>')` for pulse, typical roles, form and measurement targets. For a hybrid piece decide
which style sets the groove and which contributes colour. Avoid stacking full instrument lists from both.
For an available reference use `guide(topic='research')`. Compare sections with the same musical function.
Extract general observations about accents, instrumentation, negative space and dynamics.

## 3. Plan

Keep a short plan in the project for substantial work. Map tempo, meter, key, bars from zero and intended duration.
For each section identify the foreground, rhythmic anchor, supporting parts, entrances and exits. Describe the
change at each handover. A repeated phrase can develop by moving an accent, changing a chord inversion or resting
a part. Check where the voice breathes, where low notes release and whether tails cross the next entry.
Choose an ending that suits the brief, including natural decay or a clean loop where appropriate.

## 4. Sound design and casting

Start with the defining phrase and its rhythmic or harmonic support. Follow `guide(topic='sound-casting')` for
each new or changed sound. Compare licensed candidates from `sounds_search` for the role. On the first saved
phrase or the preferred base, use `studio_variations` with `audition_bars` to compare several casts in context.
Try a mute or replacement before doubling. Test the actual pattern, register and note
length. A sample containing a chord already contributes several pitches. Check its harmony before transposing
or stacking it. Keep a layer only if its contribution is clear in the arrangement.

Store generated parts and source manifests in `parts/`. Keep the editable score, stable IDs, reusable refs,
licences, credits and original takes. Use the project's tempo and tuning for pitched or synchronised parts.

## 5. Arrangement

- Follow `guide(topic='arrangement-format')`. Write through `studio_live`. Keep sections and `meta.roccia_scene`
  aligned. Check `arrangement_validate`, correct errors and inspect warnings in musical context.
- Check a representative phrase, the busiest passage and a transition. Compare the chosen base, the proposed
  edit and a version with the questionable part muted in preview. Keep playback settings consistent and match
  loudness for any audio comparison. Change one variable at a time. Avoid saving scratch trials.
- Check groove from the timing, accents and releases in the score. For dense arrangements inspect simultaneous
  attacks and lingering tails. If parts compete, try shortening, spacing or revoicing before adding processing.
- After committing, verify the saved number and path. Compare revisions using `studio_compare` and resolve
  unintended changes. Distinguish score evidence from audio evidence. State what still needs listening.

## 6. Render (only when the user asks for the file)

- Before that, commit the version, check it with `arrangement_validate(...)` and let the user hear it in Studio.
- `render(arrangement_path, out_dir, variant="normal")`. It returns mix, MP3, stems per bus and a report with the bus
  levels. Renders are heavy and wait for the machine-wide lock: do not start several at once from one agent.

## 7. Measure

- `measure_mix(path, bpm, sections={...}, intro=[0, n], end_bar=..., genre=...)`. Pass every section of the plan by
  name (drop1, verse1, turn...). The genre turns on `target_flags`.
- Read: integrated LUFS and true peak; per-section bands and bounce; intro per-bar dB; correlation and side below
  150 Hz; tail after the end; flags.
- With a reference: `measure_compare(...)` on comparable sections (drop vs drop).

## 8. Fix (the loop)

Use `target_flags` to locate questions. Compare the affected phrase to the approved base or a suitable
reference. Test one reversible change, recheck in context and keep the original when it works better.

| Observation | Check | First trial |
|---|---|---|
| Weak pulse or low bounce | Bass extending across kick attacks, sustained bass by design, meter or tempo mismatch | Verify the grid. If attacks smear, shorten one release or adjust note placement |
| Choppy low end | Gaps, excessive ducking, short samples | Compare a longer note or gentler recovery |
| Excess or missing sub | Root frequency, overlaps, phase, pitch register | Check the bass in mono with and without kick. Correct tuning, timing or balance |
| Muddy low mids | Chord inversions, overlapping tails, doubled bass notes | Mute one doubling or move the voicing |
| Brittle or distant focus | Competing attacks, resonances, transposition, wet returns | Replace the offending timbre or shorten its tail before EQ |
| Groove feels rigid | Uniform accents, duplicated hits, competing subdivisions | Preserve the pulse and vary supporting velocities or note lengths according to style |
| Transition loses impact | Residual lows, long FX, accidental gaps | Compare a clean rest with a shorter release from the previous phrase |
| Master loses punch | Peak pileups, clipping, limiter gain reduction | Trace the loudest moments to their sources. Check the same passage before limiting at matched loudness |
| Mono fold-down loses a part | Stereo or layered sources cancelling | Isolate the weak pair and check polarity, timing and width |
| Long or cut-off ending | Intended decay, leftover events, loop boundary | Adjust the source release or `end.tail_s` and check the boundary |

Stop when the musical issue is resolved and delivery checks pass. Document intentional deviations briefly.

## 9. Slowed version (only if asked, always a separate render)

- Same arrangement, `render(..., variant="slowed")`, using the `slowed` block: longer reverbs on the characteristic
  sounds (main sound, strings, choir, FX), one shared space for music and effects, **bass and drums dry**.
- Varispeed the whole mix (factor 0.88-0.90 for a classic slowed; 0.8 and below only on request): tempo and pitch
  drop together. Not a time-stretch: the "tape" character is the point.
- Measure it with `speed_factor` set; master to the same targets. Check that the slowed ending still ends.

## 10. Deliver

- `licence_audit(...)`: every sound must be ok or credited. Blocked sounds must be replaced, not hidden.
- `export_track(...)` with the render dir (and the slowed one if you made it), stems and MIDI if the user wants them;
  `export_midi(...)` for DAW users.
- Write the delivery note (`guide(topic='delivery')`) in the user's language. Be honest about what only ears can judge.

## 11. After the user listens

- Change exactly what they asked and save it as a new version; keep the previous one. Render again only if they ask.
- Turn their feedback into rules for the rest of the session (and for subagents' briefs).
