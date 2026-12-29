# Effects and sound design

`fx_apply(input_path, effect, out_path, params, bpm)` transforms an existing sound.
`sound_design(kind, out_path, bpm, bars, note, source, params)` generates a sound or processes a source.
Choose a fresh filename for each version. Both the audio and its matching `.roccia.json` manifest must be new.
The manifest records the sources so licences follow the sound. Set bus effects in the arrangement.

Read the saved file's sample peak in dBFS (`peak_db`) and duration (`duration_s`). Use `lufs` only when
`lufs_status` is `ok`. The value -99 marks `too_short` (under 400 ms), `silent`, `below_gate` or
`outside_audio`. If `clipped_samples` is positive, the writer clipped that many channel samples before
encoding. Check `pre_clip_peak_db`, reduce gain upstream and retry with a fresh name. Lossy encoding
can add padding and create new peaks even when the input fits.

- For `granular`, select seconds from `from_s` up to but excluding `to_s`. Short selections shorten the
  grain. Keep the same seed to reproduce the grain positions with the same settings.
- For `stutter`, choose a positive grid division such as `1/16`, `1/8d` or `1/8t`. Repeats start on the
  absolute grid. With `accelerate=true` the division halves at each quarter of the repeat count.
- For `echo_throw`, use finite feedback between -1 and 1. Negative feedback alternates polarity.
  Optional `length_s` sets the entire output duration, including the first sound. Allow time for the repeats.

## 1. Processors (`fx_apply`)

| effect | what it does | use it for |
|---|---|---|
| `tape_stop` | pitch and speed fall to zero | stop fills (better on the arrangement's `tape_stops` for whole buses) |
| `stutter` | repeats slices (1/8 -> 1/32), optionally rising | the bar before a drop, a "short circuit" |
| `reverse` | plays backwards | reversed main sound or cymbal into a downbeat |
| `reverse_swell` | reverb of the sound, reversed, ending on the hit | the classic "suck" into a hit |
| `echo_throw` | one-off tempo delay on the last note | end of a phrase, a word, a stop |
| `granular` | grains, stretch, freeze | textures, drones from any material |
| `convolution_reverb` | IR reverb (synthetic or free recorded IRs) | long tails, spaces with character, slowed tails |
| `gated_reverb` | reverb cut after a time | synthwave snares (~250 ms), punchy tom fills |
| `underwater` | low-pass, slow chorus, dense short reverb, wobble | water themes, "heard from another room" |
| `radio` | band-pass, drive, small speaker | phone/radio voices, transmissions |
| `tune_to` | retunes a sound to a note | every noise or FX that rings: tune it to the key |
| `saturate` | soft/hard saturation | colour, harmonics for phones (keep the 808's sub clean) |
| `filter_sweep` | automated low/high-pass | intros that open, builds, breakdowns |
| `bitcrush` | sample-rate and bit reduction | digital grit, transmissions (sparingly) |
| `widen` | stereo width above a frequency | pads, FX (never the lows) |
| `mono_below` | lows to mono | anything with stereo lows |
| `stretch` | changes the length, keeps the pitch (`ratio`, `to_bpm` + `from_bpm`, or `to_length_s`) | fit a loop, a chop or a phrase to the project tempo |
| `pitch_shift` | changes the pitch, keeps the length (`semitones`, `keep_formants` for voices) | put a sample in key without changing its groove |
| `paulstretch` | extreme stretch (`factor` 2..1000) into a smooth wash | ambient beds, intros, a drone made from one chord |
| `multiband` | OTT-style 3-band upward + downward compression, pure numpy (`preset` ott, gentle, bass_glue, upward_only, squash_pad; `depth`) | the huge, bright "OTT" sound without the plug-in: depth 0.3-0.6 on a beat, 1.0 on a pad or chop; `bass_glue` on an 808 |

## 2. Generators (`sound_design`)

| kind | what | tips |
|---|---|---|
| `riser` | noise/tonal rise over `bars` | ends ON the downbeat (`align_end`); peaks in its last 10 %; tune its top to the key |
| `downlifter` | falling sweep | after a hit or under a tape stop |
| `impact` | layered hit (sub + body + crash) | bar 1 of a drop; 6-10 dB above the texture, not more |
| `sub_drop` | sine falling (e.g. 70 -> 30 Hz) | under impacts; one sub at a time |
| `drone` | sustained tonal bed (`note`) | intros, turns, horror and cinematic beds |

With `source=` a generator can start from a sound (for example a drone from a bowed cymbal, a riser from a choir).

## 3. Recipes that worked

- **Stop fill**: tape stop on drums/bass/music for 8 steps + downlifter on the FX bus + reversed main sound or
  reversed cymbal landing on the next downbeat. Near-silence of at most one beat before the drop.
- **Presentation of the main sound**: the sound alone, a long note that bends to the key's colour note (b2 in phrygian,
  the 6th in dorian) and opens into a reverb tail; or bell + three short hits, the last one ringing into the reverb.
- **Short circuit before a drop**: stutter of the bass in 1/32 rising, a hum that rises and distorts, a pop on step 12,
  then silence for one beat.
- **Whip**: a whoosh aligned to END on a snap (clap + click), short reverb; on step 8 or 12 in the 4th bar of drops.
- **Theme gestures** (three per track): a recurring sound-design move tied to the story (a grip that tightens by a
  semitone, a pendulum that slows, a stone that bounces faster and higher, water that fills a bottle). Use each
  2-7 times in a track, always in the stops or on phrase bars 1/8.
- **Underwater / other room**: `underwater` on music only, never on the kick; bring it back dry on the drop.
- **Tuned noise**: measure the pitch of the noise, `tune_to` the tonic or the fifth, or run unpitched noise through a
  tuned comb/resonator.

## 4. Spaces and reverbs

- Characteristic sounds get their own reverb bus; bass and drums dry (a short room on drums is fine).
- Return filters: high-pass 150-250 Hz, low-pass 4-8 kHz; pre-delay 1/64-1/32 note; decay 1-2 bars for instrument tails.
- Ducking: compress the reverb return from the dry (3-8 dB) so tails breathe in the gaps.
- Long tails without mud: tails only on simple tonal material (one chord, one note), not on full drums.
- Synthetic IRs (decorrelated noise with per-band decay) give any length with no licence issue. Recorded free IRs
  (CC BY, credit per space) add character: stone, concrete, metal, tunnels.

## 5. The slowed chain (what the `slowed` variant does)

1. The arrangement renders with the `slowed` overrides: longer reverbs (room up, wet +0.1-0.2, tails 2-4 bars) on the
   main sound, strings, choir and FX; one shared space for music and FX; bass and drums dry.
2. The mix is varispeeded by `factor` (0.88-0.90 typical): tempo x factor, pitch 12*log2(factor) semitones, highs
   darken naturally. It is resampling, not time-stretch.
3. Mastered to the same target; the ending keeps its tail (`slowed.tail_s` 3-5 s).
- Reverb before the slowdown stretches and darkens the tail ("cathedral underwater"); reverb after keeps it defined.
  The variant uses both: medium reverbs in the render, the factor on the mix.
- For factors <= 0.75 compose the 808 an octave higher, or its fundamental becomes inaudible.

## 6. Parameter reference (optional `params`)

All parameters are optional; defaults in brackets. Note values like `"1/8d"` are resolved at the given `bpm`.

**Reverb spaces.** Synthetic IR presets (no licence issue, any length): `plate-short`, `plate-medium`, `plate-long`,
`room-small`, `room-medium`, `chamber`, `hall-large`, `hall-huge`, `bottle-hall` (dark, hollow: water themes),
`church`, `gated-80s` (built-in gate ~250 ms). Anywhere an `ir` is accepted you may pass: a preset name, a dict
`{"kind": "hall-large", "rt60_s": 3.2, "predelay_ms": 10, "darkness_hz": 5000, "width": 0.9}`, a file path, or a
sound ref (`pack:...`, `user:...`, e.g. a free recorded IR from the pack).

| effect / kind | optional params |
|---|---|
| `convolution_reverb` | `ir` [hall-large], `mix` [0.2], `tail_s` [3], `predelay_ms` [20], `lowcut` [200], `highcut` [8000] |
| `gated_reverb` | `rt60_s` [1.8], `hold_s` [0.22], `release_s` [0.07], `wet` [0.9] |
| `stutter` | `grid` [1/16], `repeats` [8], `pitch_from_st` [0], `pitch_to_st` [12], `grain_from_s` [0], `vel_from`/`vel_to`, `accelerate` [false]: the step halves every quarter of the repeats (1/8 -> 1/16 -> 1/32), a build-up roll |
| `echo_throw` | `repeats` [9], `feedback` [0.58], `division` [1/8d], `degrade` [true], `length_s` [throw + 0.5 s]: set it to fit the gap exactly |
| `reverse_swell` | `reverb_tail_s` [2.5], `with_dry` [true], `ir` [hall-large] (any IR above) |
| `radio` | `degrade` [true], `static` [0]: 0..1 breathing static (transmissions, phone calls) |
| `underwater` | `amount` [1] (number, envelope list, or `{"from": 0, "to": 1, "curve": ...}` for a dive/surface), `cutoff_hz` [600], `resonance` [0.35], `wobble` [0.25], `chorus` [0.15], `reverb_mix` [0.28], `predelay_ms` [35], `tail_s` [2], `space` [bottle-hall], `makeup_db`, `mono_below_hz` [150] |
| `riser` (sound_design) | `note`; `source`: a sound rolled and stretched upward (a riser made from the main sound or a choir) |
| `drone` (sound_design) | `note` [G2]; `source`: grains of a sound retuned to the note (+12, +24), else a soft additive tone |
| `downlifter` (sound_design) | `source` (the falling hit is built from it), `note` (where the fall lands) |
| `impact` (sound_design) | `note` [G1] for the sub; `source`: the transient layer; `params.sub=false` high-passes at 140 Hz when the kick/808 owns the lows |

**Drums (`drum_make`).** A layer source may be a modelled drum voice: `{"voice": "hardtekk_kick", "note": "G#1"}`
(presets `808_boom`, `hardtekk_kick`, `909_kick`, `snare_analog`, `snare_synth_crack`, `hat_closed`, `hat_open`,
`tom_low`, `zap`), a model with 0..1 knobs (`{"voice": "kick", "model": "synthetic", "fm_amount": 0.8, "drive":
0.5}`, also `snare`, `hat`, `fm_drum`), or one physically modelled shake (`{"voice": "phisem", "kind":
"tambourine"}`). Use them as the click or body layer next to real samples, or alone when nothing sampled fits.
Besides `tune`, `gate_s`, `drive`, `crest_db`: `fx` = list applied before shaping, e.g.
`[{"gated_reverb": {"rt60_s": 2, "hold_s": 0.24}}, {"room": {"rt60_s": 0.5}}, {"tape": {"drive": 0.55}},
{"pb": "Compressor", "args": {...}}]`; `transient_db` [0] boosts (+) or softens (-) the attack; `tail_db` [-60] trims
the tail where it falls that far below the peak (use -40..-50 for tight hardtekk/hardstyle kicks).
