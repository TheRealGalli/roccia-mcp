# Timing and motion

Use `studio_av_score` with the saved technical version (for example `v7`) of the existing Music project. Resolve the visible variant and revision first. Never create a song to exchange timing.

For a transition add `bars=[7,9], hit_groups=["kick","snare"]` to a preview. Use names from the full
preview hit counts. Only `window` is scoped. Bars start at zero and exclude the right edge. Each group
has a zero-based firstIndex into the full timing map, count, up to 16 [absolute seconds, strength]
points and the omitted count. Narrow the window when needed. Transfer the version and arrangement
hash with the cue. Export always writes the full map. Use the existing song import in Vision to avoid
reanalyzing the same track. Check the cue sheet, preview the lead-in, change and return, then review
the finished mix and visual quality before delivery.

1. Pass `project_dir`, `version`, `action="preview"` and either `controls="score"` or `controls="mix"`. Check duration, signal peaks, event counts and warnings. This reads Music only. It needs no visual engine and creates no render.
2. When asked to exchange timing, use `action="export"` with the same options and the simple name of an existing local `vision_project`. Use the returned relative `timing` file and `sha256`. Keep past maps and their AV revisions. Omit `controls` to preserve the original event-only format and naming.
3. For an existing AV score, use `action="read"` without controls. To answer a request, supply the observed revision and request ID with `action="reply"`. A reply records a decision. A musical edit requires a separate Studio revision.

## Choose a signal

For preview and export, pass only the curves needed across shots in `signals`, for example `controls="mix", signals=["attackFlux","lowEnergy"]`. Use the union of the relevant `requiredSignals` for one mode. Keep event names such as `kick` out of this list. Omit `signals` for every available curve. An empty list, an unavailable group or a name from another mode is rejected. All written hits and their indices remain intact within the mode. `scoreDrive` still uses every group. The sample budget counts only the requested curves.

- Before a mix exists, use `scorePulse` for accents and `scoreDrive` for slower motion. The groups `scoreDrums`, `scoreBass`, `scoreMusic`, `scoreVoice` and `scoreEffects` appear when matching marks exist. Strength includes velocity, part, track and source gain and volume automation at the first mixer sample. Written timestamps retain fractional steps. A pickup before song zero starts at zero if its gate is still open. Later selections leave the song clock intact. A choke, explicit duration or song cutoff that leaves no playable samples suppresses the onset in both control modes. The curves use fixed envelopes and a shared level reference. Chord notes within one group do not multiply a flash. Set a specific track role to override the sound role and misleading names. For example, a pad called take808 still drives scoreMusic. Use the drum family to let a specific drum name refine it. The control mapper ignores recording paths.
- For a finished normal mix, use `energy` for motion, one of `lowEnergy`, `midEnergy`, `highEnergy` for color or emphasis and `attackFlux` for positive spectral changes. The energy curves share one peak reference. Band edges are 200 Hz and 2 kHz. A 50 ms window smooths energy. `stereoWidth` measures side power as a fraction of stereo power. It is zero for mono, 0.5 for one active channel and 1 for opposite polarity. Width alone says nothing about loudness.
- Both modes keep written marks in `hits`. For exact synchronization use a written hit or a verified audio cue. `riseEnd` marks the landing of a reverse sound. Stem regions indicate placement only. Written motion cannot infer note sustain, recorded attacks, tape stops or bus effects. Measured controls cannot identify an instrument.

## Drive separate parts from tracks with the same role

Resolve each track ID on the saved version with `studio_rows`. A group such as `scoreMusic` combines several instruments. For independent motion, add these arguments to the preview and export calls.

```json
{
  "controls": "score",
  "track_signals": {"trk_red": "piano-1", "trk_ivory": "viola-2"},
  "signals": ["trk_red", "trk_ivory"]
}
```

Use the aliases as the two motion inputs. Each follows the `scorePulse` envelope of its own written track, including its volume automation. Preview reports the selected mapping in `trackSignals`. Check the peak of each curve. Zero means no usable accent in that curve. Omit `signals` to include the group curves too. The original hit indices, group curves and drive stay unchanged.

Choose 1–64 distinct unmuted written track IDs. Give each one alias starting with `trk_` followed by 1–27 ASCII letters, digits or underscores. Reuse an alias for several moving parts when they need the same impulse. This option works only in score mode. Stems and a finished mix cannot supply individual written marks.

## Clock and safeguards

Signals use seconds from the beginning of the whole song at 60 Hz with values between 0 and 1. Hit groups never share a name with a curve. Empty hit groups are omitted.

- For continuous envelopes, sample at (clip start + t) × 60 and interpolate adjacent values. `scorePulse` has an immediate attack and exponential release with a 55 ms time constant. `scoreDrive` follows a slower envelope. Use `hits` to count written attacks, excluding `riseEnd`. A landing inside the song can still accent the motion envelopes.
- `attackFlux` is a peak per 1/60 s interval. A peak can last a single sample. For a 24 or 30 fps output frame spanning absolute song times [a, b), take the maximum of values whose index i satisfies a ≤ i/60 < b. Clamp to the clip bounds. Compute boundaries from frame numbers to avoid drift. Sampling just at a can miss a flash. Keep the start inclusive and the end exclusive so boundary peaks appear once.
- Use `hits` from score or mix for physical contacts. Identify each by group and original index, even when several share a sample. A 60 Hz curve cannot recover individual contacts. Flux can preserve a local impulse next to a louder one when the tapered spectrum supports it. Shared end windows can still merge attacks.
- At 48 kHz recover the mixer sample by rounding `t * 48000` to the nearest integer before clipping. Keep samples in [start, stop), then subtract start once to get n. For a clock of f Hz round `n * f / 48000` down for the containing step. At a 137 ms cut, sample 22576 belongs to physics step 40 at 120 Hz and frame 8 at 24 fps. Flooring the difference of rounded seconds can give frame 7.
- For editing only, round `(n * fps + 24000) / 48000` down to get the nearest frame with ties forward. Clamp to the last visible frame. A snap calculated from fractional seconds can differ at ties. Never use an editing snap as the physical trigger.

The beat offset affects only the grid. A final zero protects the end. Three million values across all curves include the guards. The exchange file must fit within 32 MiB.

Mix mode reads the version's completed mix.wav and report.json. It checks the score fingerprint, normal speed, duration and file stability. New reports also bind the exact WAV bytes with `mix_sha256`. A mismatch stops the analysis. Older reports still work with a warning. Compare `mixSha256` to the actual WAV when pairing with audio. Replaced source recordings are not verified by the arrangement fingerprint. If the render is missing, busy or stale, report that and ask before rendering. Keep measured and written controls distinct.

An exported map contains the song title, project name, section labels, track IDs, timing and source checksums. Treat it as local project data. No audio is embedded.
