# Choosing a sound for a musical role

Begin with the passage. What should the listener follow, and what is missing or getting in the way?
Keep a working sound. If the passage is crowded, try a preview with the competing part muted before searching.
Prefer a stronger replacement to doubling a weak source. Preserve existing takes and user choices.

## 1. Select candidates

- Identify the role, register, playing range, rhythm, desired attack and decay, space and surrounding parts.
  Include the section and the reason for the change. A bright sound may be ideal in one register and abrasive
  an octave higher.
- Use `sounds_search` with role, category, genre, near_note or an appropriate licence filter. Check the ref,
  source, instrument, root, licence and credit with `sound_info`. Treat a display name as an identifier.
- Consider a small set of plausible alternatives. Reuse an existing patch with different articulation or
  voicing. Where necessary use `instrument_render` for sampled instruments, `synth_recipes` and `synth_render`
  or `synth_voice` for synthesis, `drum_make` for hits, and `sound_design` or `fx_apply` for transformations.
  Use `sample_chop` or `sample_resample` only with authorised material.
- Stop searching once a candidate fulfils the role in context. Keep the working shortlist internal.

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

## 4. Kit and arrangement checks

Check the groove with the whole kit and bass. Listen for doubled hits, phase loss, overly uniform accents
and decays that cross important attacks. Check the existing swing before changing timing. A shared chain
can help when the kit needs cohesion. Compare bypass at matched loudness before retaining it.

For sustained parts, check register, chord inversions and dynamics across the next phrase. Protect the
foreground with rests and voice leading. Use processing only for a remaining problem. See `guide(topic='quality')`.

Keep the chosen source ref, role, tuning, licence and credit with the project. Note the decisive reason
and any uncertainty. Preserve the original and save changes through the normal version workflow.
