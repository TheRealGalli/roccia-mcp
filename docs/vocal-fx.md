# Vocal processors for Roccia MCP V6

Use these offline effects on a saved vocal take. Each processor keeps the stereo frame count at 48 kHz. In the arrangement, add an ordered list to the vocal track's `inserts`. To print a separate stem, use `fx_apply` with the same `effect` and `params` and a fresh output path. Never overwrite the take. Check the [production workflow](vocal-production.md) before saving a version.

## First listening pass

For a dry, isolated melody in A minor, try the chain below. Remove the first step for speech or an uncertain key. Compare the rendered result with the original at matched volume. Listen for softened consonants, raised room noise and flattened slides. Check the whole song again after adjusting the accompaniment.

```json
[
  {"effect":"pitch_correct","params":{"key":"A","scale":"minor","amount":0.45,"retune_ms":85,"max_cents":45}},
  {"effect":"vocal_level","params":{"target_db":-22,"max_gain_db":4}},
  {"effect":"deess","params":{"hz":6100,"threshold_db":-30,"max_db":4}},
  {"effect":"vocal_double","params":{"delay_ms":18,"cents":6,"mix":0.12},"bypass":true}
]
```

Set `bypass` to `false` on the last insert to audition a wider hook. An insert's optional outer `mix` blends the entire step with its input. Leave it at 1 when using `params.mix` for doubles or harmonies. These processors do not normalise or limit the result. Check peaks after the chain.

## Controls

All parameters are optional, with defaults below. Levels refer to dBFS RMS unless stated otherwise.

| Effect | Parameter | Default | Range and meaning |
|---|---|---|---|
| `pitch_correct` | `key` | `"C"` | Tonic only, e.g. `"F#"`, `"Eb"`. Set the mode separately. |
| | `scale` | `"chromatic"` | All 12 notes, or `"major"`, `"minor"`, `"dorian"`, `"phrygian"`, `"lydian"`, `"mixolydian"`, `"locrian"`, or 1–12 integer semitone offsets from the tonic. Try `[0,2,3,5,7,8,11]` for harmonic minor. |
| | `amount` | 0.65 | 0–1, fraction of the estimated correction. Zero bypasses. |
| | `retune_ms` | 60 | 0–500 ms smoothing of the correction across a voiced run. Short settings follow pitch changes more tightly. |
| | `max_cents` | 100 | 0–200 cents, limit before applying `amount`. |
| `vocal_level` | `target_db` | -20 | -48 to -6, target for active phrases. |
| | `max_gain_db` | 6 | 0–18 dB, maximum boost or cut. |
| | `floor_db` | -50 | -96 to -20, lower edge of an 8 dB transition into active speech. |
| | `smooth_ms` | 160 | 20–1500 ms, half-width of the gain smoothing window. |
| `deess` | `hz` | 5500 | 2000–12000 Hz, cutoff for the high band. |
| | `threshold_db` | -30 | -90 to 0, trigger level of the high band. |
| | `max_db` | 6 | 0–24 dB, maximum attenuation. |
| | `release_ms` | 65 | 5–500 ms, recovery time constant. |
| `vocal_double` | `delay_ms` | 20 | 5–80 ms, centre delay. Shorter and longer copies go left and right. |
| | `cents` | 7 | 0–30, modulation depth. Very short delays limit the available depth. |
| | `mix` | 0.25 | 0 dry to 1 copies only. Leave silence at the end for the delayed copies. |
| `harmony` | `semitones` | 7 | -24 to 24, fixed interval, including fractional semitones. |
| | `keep_formants` | true | Boolean. Keep the spectral envelope closer to the singer's original timbre. |
| | `mix` | 0.25 | 0 dry to 1 transposed voice only. |

## Where to listen

- **Intonation.** `pitch_correct` uses the project's YIN pitch tracker and pitch-synchronous overlap-add on confident runs of about 50 ms or longer, between 65 and 1100 Hz. It leaves unreliable runs alone. Bleed, whispering, stacked voices and expressive bends can confuse it. In chromatic mode the tonic has no effect. Use the dry vocal for microtonal ornaments. [Celemony's melodic editing guidance](https://helpcenter.celemony.com/M5/doc/melodyneEditor5/en/M5tour_AudioAlgorithms?env=studioOne) explains the importance of separating pitched vowels from unpitched consonants.
- **Level and sibilance.** `vocal_level` rides short-term level. Follow with compression if peaks still distract. `deess` uses a linked high-band detector, so bright instruments leaking into the microphone can also trigger it. Compare the “s” and “sh” sounds before and after each change. See [FabFilter's split-band explanation](https://www.fabfilter.com/help/pro-ds/using/advancedcontrols).
- **Layers.** `vocal_double` makes delayed, modulated copies. Check the result in mono. [iZotope's doubling walkthrough](https://izotope.com/community/blog/basic-vocal-doubling-techniques) discusses timing and pitch differences. `harmony` transposes the whole signal, including breaths, by a fixed interval. It does not choose notes from the underlying chords. Try an octave or render a separate wet stem for selected phrases, then check every chord change.
