# Neo-soul

Slow, warm, live-sounding soul at 70-90 BPM played 'behind the beat': a drunk, late swing where the hats are swung hard, the snare lands a few milliseconds late and the bass lays back even further, so the groove leans instead of ticking. A Rhodes (or Wurlitzer) playing extended chords (maj9, m9, m11, 13, 7#9) with voice leading and chromatic slides is the main sound, a round flatwound bass sings melodic lines with slides, a drawbar organ holds the bed, an archtop guitar comps and answers, and tenor or alto sax, vibraphone and stacked 'oo' vocal chops colour the gaps. Dusty, mid-forward, soft on top; the space is left for a sung voice.

- **Tempo:** 70-90 BPM, typical 80.
- **Keys:** Eb major, F minor, Bb minor, Db major, C dorian, F dorian, E minor.
- **Scale:** dorian or minor for the vamps, major keys with borrowed chords for the ballads; always extended chords (maj9, m9, m11, 13, 9sus4, 7#9, 7b13), voice-led with the 3rd and 7th at the bottom; chromatic approach chords (a half step above the target) and descending planed maj7/m9 shapes are the signature moves.
- **Also called:** neosoul, neo soul, nu soul, soulquarians, dilla soul, rnb soul, voodoo soul.

## Form (bars from 0)

Total 73 bars; at 80 BPM a bar lasts 3.000 s (about 3.7 min). Sections marked **drop** are where the targets are measured. This is one of the templates built for a sung voice: the verse/hook form is a song form, not a club form.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | Rhodes alone (style 'rhodes', tremolo on), the vamp chords played loosely with a vinyl hiss bed (`texture_vinyl_hiss`, very low); bar 3: a brush stir or a sidestick count; bar 4: a bass pickup sliding into the 1 |
| 4-20 | verse1 (**drop**) | the pocket: kick, late snare (or sidestick), swung 8th/16th hats with ghosts, flatwound bass laid back; Rhodes comps the 2- or 4-chord vamp with off-beat pushes; `organ_drawbar` holds the chords very low; archtop guitar answers in the gaps from bar 9; leave the 300 Hz-3 kHz pocket for the voice |
| 20-28 | hook1 (**drop**) | lift without getting louder: open hats or ride, a tambourine on 2 and 4, organ up 3 dB, `vox_chop_choir_oo` stacked 'oo' pads on the chord tones (3rd, 7th, 9th), bass busier with octave jumps; last bar: a chromatic approach chord (a half step above the next 1) and a one-beat drum drop |
| 28-44 | verse2 (**drop**) | same pocket, one new colour: vibraphone doubling the Rhodes top note or a muted trumpet/flute line; kick variation with the 'and of 2' pickup; bars 13-16 the sax (`sax_tenor` or `sax_alto`) answers the voice with short phrases |
| 44-52 | hook2 (**drop**) | hook1 plus a counter-line (sax alto or `guitar_gretsch` clean lick) and the vocal chops widened; Rhodes doubled an octave up on the top voice |
| 52-60 | bridge | harmonic left turn: modulate a minor 3rd or move to the bVI; drums down to brushes (`jazz_brush` stir 29-32 under a brush slap on 2 and 4) or kick+rim only; bass in long notes; organ swells; last two bars a ritardando feel built by late hits and a drum fill on the jazz kit toms |
| 60-72 | vamp (**drop**) | outro jam over the hook vamp: full groove, sax or chromatic harmonica (`harmonica_chromatic`) solos freely, Rhodes and guitar trade fills, vocal chops answer; elements leave from bar 9 (organ, chops, drums) until Rhodes and bass |
| 72-73 | end | one last Rhodes chord (the I maj9 or a 9sus4 left unresolved), a bass note sliding down, a ride bell or a brush swish; the tremolo tail and vinyl ring ~3 s |

## Sounds by role

- **kick**: round, dusty, not long: `jazz_bop` key 36 (stick kit kick, 18in) layered under a drum factory kick (`drum_make` role 'kick', preset `909_kick` shortened to ~250 ms and tuned to the tonic, low-passed around 4 kHz), or `jazz_brush` 35/36 for the soft felt kick in ballads; no 808 tail
- **snare**: dry, fat, short and LATE: `jazz_bop` 38 (or 40 snare edge for accents) layered with a sidestick 37 in verses; `jazz_bop_rods` 38 for softer songs; `jazz_brush` 38 slap / 39 swish for brush sections; ghosts at velocity 0.3-0.45; a clap layer (`palmas_castanets` key 60) only in hooks, very low
- **bass**: `bass_flatwound` (round, thumpy, short sustain, release noises) or `bass_finger_bb` (warmer, more modern R&B; real low B for sub notes) played legato with slides and octave jumps, laid back 20-40 ms; optional sine sub double `sh2_sub` or `modbass_slowsub` at -12 dB only in hooks and vamp; `upright_pizz_meat` for acoustic, jazzier songs
- **main sound**: the Rhodes: `rhodes` with style 'rhodes' (chorus, 8th-note tremolo, room) or `rhodes_vibrato` for the dreamy suitcase wobble; `wurlitzer` for a barkier, more Badu-era tone; chords voiced C3-C5 with the 3rd/7th low and the 9th or 11th on top, pushed on off-beat 16ths
- **harmony**: `organ_drawbar` for the held chord bed (voicings C3-C5, a little under the Rhodes), `organ_perc` for short gospel stabs at the ends of phrases; `guitar_archtop` for jazz comping and double stops, `guitar_gretsch` for clean single-note licks (`guitar_gretsch_mute` for muted 16th chops); `vibraphone` doubles top notes or plays sparse arpeggios; strings optional: `jupiter_strings` or `juno_pad` as a soft synth bed, `violins`/`cellos` for a ballad
- **leads**: `sax_tenor` (breathy, C3-C5) or `sax_alto` (smooth, E3-E5) answering the voice; `sax_tenor_staccato` for horn stabs with `trumpet_muted`; `flute_nv` for airy lines; `harmonica_chromatic` for Stevie-style solos in the vamp
- **perc**: `hihat_phat` (42 closed, 45 loose, 46 open, 43 squashed ticks for ghosts), `jazz_bop` ride 51 / bell 53 in hooks, `latin_perc_extras` tambourine 65 on 2 and 4 in hooks, shaker 64 or `cabasa` 69/70 on swung 16ths at low level, `latin_perc_kit` congas (62-64) for a percussive verse
- **fx**: `texture_vinyl_hiss` very low under everything (more in intro/end), reversed Rhodes chords into hooks, a short tape-style slowdown at the end of the bridge, convolution plate on the Rhodes, organ swells instead of risers
- **vocals**: the template is built for a sung voice: verses keep 300 Hz-3 kHz clear; backing 'oo' stacks from `vox_chop_choir_oo` / `vox_chop_choir_ah` (one chop per chord tone, held, panned L/R), `vox_chop_choir_fx_kit` breathy pp keys 46-55 for answers; `choir_soprano_oo` for long hook pads

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick             x......o..x.....
kick_b           x.....o..ox.....
kick_pickup      x......o..x....o
snare            ....x.......x...
snare_ghosts     ..g....g.g....g.
sidestick        ....o.......o...
hat_8_swung      x.o.x.o.x.o.x.o.
hat_16_ghost     xgogxgogxgogxgog
hat_open_hook    ..o.......o.....
ride_hook        x..ox.o.x..ox.o.
tambourine_hook  ....x.......x...
shaker_16        goxogoxogoxogoxo
brush_slap       ....x.......x...
fill_toms        ....x.x.x.xxxxxx
```

The patterns are the skeleton; the genre is in the timing, so write the drums as `hits` with fractional `step16` values (the arrangement accepts them) instead of `pattern16` once the pattern is chosen. At 80 BPM one 16th lasts 187.5 ms, so 0.1 step = ~19 ms:

- **kick**: on the grid (step + 0), the anchor everything leans against. Vary velocity 0.85-1.0.
- **snare / sidestick**: late by 0.1-0.16 step (~20-30 ms); ghosts late by 0.05-0.1 and at 0.3-0.45 velocity.
- **hats**: swing the off-beat 8ths (or the 2nd and 4th 16th of each beat) late by 0.2-0.33 step (~60-66% swing); accents on the beat, the swung notes softer. `jazz_bop` has no round robin: vary every velocity by +-15%.
- **bass**: late by 0.1-0.2 step (~20-40 ms), notes held to just before the next one, slides into chord roots from a half step below or above.
- **Rhodes**: chord pushes on the 'a' of the beat (step 3, 7, 11, 15) anticipate the next chord; strum the voicing (lowest note first, ~8-15 ms per note).

`kick_b` and `kick_pickup` alternate in verse2 and the vamp; `snare_ghosts` sits under `snare` on the same track at low velocity; `brush_slap` + a held `jazz_brush` stir (key 29-32, length follows the note) replace the kit in the bridge; `fill_toms` uses the `jazz_bop` toms 41/43/45/47 into the vamp.

## Measurements and targets

No track of ours defines this template yet: the bands are a starting point from the genre's balance (a round played bass and a short kick in 45-110 Hz with little true sub, warm 110-500 Hz from keys and organ, mids open for the voice, a soft and dusty top) and the tolerance is 3 dB. Loudness is lower than the club templates because the dynamics of a live band are part of the sound. Recalibrate after the first track judged good by ear, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="neo-soul")` checks them): integrated -12.0 to -9.0 LUFS, true peak <= -1.0 dBTP, drop bands [-14, -5.5, -6, -8.5, -9, -8.5, -15] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 14-22 dB, intro growth >= 4 dB. Master preset: -10.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony: two- or four-chord vamps that never fully resolve. Classic moves (in F minor / Ab major): Fm9 | Bbm9 (i9-iv9); Dbmaj9 | Cm7 | Bbm9 | Ebsus4(9) (descending planed chords); Bbm9 | Eb13 | Abmaj9 | Dbmaj9 (ii-V-I-IV); approach each new 1 from the chord a half step above (Gbmaj7 -> Fm9). Add a 7#9 or 7b13 on the last chord before a hook.
- Voicings: left hand 3rd + 7th (or 7th + 3rd), right hand 9th, 11th or 13th on top; keep the top voice moving by step. Rootless voicings let the bass choose the root, so the bass can play 'wrong' notes (the 9th, the 4th) and still sound right.
- Bass: melodic, conversational, with space; fall off the end of phrases with a slide down, hammer an octave on the last 8th of the bar, rest on beat 1 now and then (the kick takes it).
- Organ: below the Rhodes and quieter, held chords only; let it swell (volume automation) into hooks instead of using a riser.
- Answers: one instrument answers the voice at a time (guitar double stops, sax phrase, vibraphone two notes); in verse 2 add the second colour, never three at once.
- Vocal 'oo' stacks: write each chord tone as its own held chop, slightly detuned and panned, low in the mix (-8 to -12 dB under the Rhodes): a cheap and convincing background choir.
- The drum sound: real kit samples (`jazz_bop`, `jazz_brush`, `jazz_bop_rods`, `hihat_phat`) on a saturated, low-passed drum bus; the dusty boom bap feel comes from the bus, not from lo-fi samples.

## Slowed version

Factor 0.92: the genre is already slow: use a gentle factor (0.92-0.95, under ~74 BPM the late swing turns into dragging); longer tails on Rhodes, organ, vocal chops and sax; drums and bass dry; the Rhodes tremolo rate follows the new bpm.

## Pitfalls

- a quantised, straight grid: the genre is the lean; swing the hats ~60-66%, put the snare 15-30 ms late and the bass 20-40 ms late, never the kick
- an 808 or a long sub: the bass is a played instrument (flatwound or finger) with slides and short notes
- triads and root-position chords: use maj9/m9/m11/13 voicings with the 3rd and 7th low
- bright, hyped tops and trap hat rolls: keep 2k+ soft, the hats dark (`hihat_phat`) and the cymbals few
- a busy arrangement under the voice: one answer instrument at a time (guitar OR sax OR vibraphone) in verses
- the same velocity on every hit: `jazz_bop` has no round robin; vary velocity +-15% and keep ghosts at 0.3-0.45
- a loud mix: -12 to -9 LUFS, the dynamics of a live band are the point

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above. The instruments named above (`instrument_render`) are the first choice; these searches are for extra one-shots.

- rhodes: `sounds_search(category='keys', query='rhodes electric piano soul', licence='free')`
- kick: `sounds_search(category='drums', role='kick', query='dusty soft kick boom bap', licence='free')`
- snare: `sounds_search(category='drums', role='snare', query='dry fat snare rim', licence='free')`
- hat: `sounds_search(category='drums', role='hat', query='soft closed hat', licence='free')`
- guitar: `sounds_search(category='guitar', query='jazz guitar chord clean', licence='free')`
- vocal: `sounds_search(category='choir', query='oo ah vocal pad', licence='free')`
- vinyl: `sounds_search(category='fx', query='vinyl hiss crackle', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block. `jazz_bop` and `jazz_bop_rods` carry a share-alike sample licence (music made with them is free): keep their credit with the track, as for every CC BY instrument.
