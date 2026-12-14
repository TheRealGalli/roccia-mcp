# Hardtekk

Hard, driving four-on-the-floor where the distorted, tuned kick IS the bass. Blocks of 8 bars, 16-bar drops, builds without kick that end in a kick roll and a one-beat stop. The scene's versions are often slowed (tape-style) and very loud; we keep the energy and the structure but master to our target and leave room for a voice.

- **Tempo:** 125-160 BPM, typical 130.
- **Keys:** G minor, F minor, F# minor.
- **Also called:** hard tekk, tekk, hardtek, hardtekk slowed, montagem tekk.

## Form (bars from 0)

Total 93 bars; at 130 BPM a bar lasts 1.846 s (about 2.9 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | no kick, no sub: the main sound is presented behind a low-pass that opens over 8 bars; chords at 200-500 Hz; off-beat hats and a filtered tresillo perc from bar 5; reversed bass into bar 8 |
| 8-16 | build | still no kick: clap on 2 and 4 thickening to every 8th, off-beat hats; last bar = 16th kick roll on its second half, then a one-beat stop filled by a zap/reverse |
| 16-32 | drop1 (**drop**) | kick-bass on a tonic pedal (or following the chords), off-beat hats, main sound in short phrases; bar 1 of each phrase = impact + double kick, bar 5 = extra kick on step 6, bar 8 = kick roll or stop, always filled |
| 32-48 | verse1 | room for rap: shorter kick tail or the montagem kick, tresillo perc, clap 2 and 4, 808/bass long notes on odd bars, no lead; 300 Hz-3 kHz free |
| 48-56 | break | no kick, highs filtered, call-and-response stabs/chops on the first half of each bar; real brass or strings take over; riser in the last 2 bars |
| 56-64 | build2 | as the first build, with a different fill sound |
| 64-80 | drop2 (**drop**) | the biggest drop: main sound answered by another good sound (real brass), new bass figure in the second half |
| 80-88 | verse2 | montagem groove variant, sparse |
| 88-92 | outro | rhythm keeps going; last phrase of the main sound |
| 92-93 | end | one hard hit on the tonic, tail 1-2 s, nothing after |

## Sounds by role

- **kick**: hardtekk kick: click + fast pitch drop + distorted tonal tail tuned to the tonic (e.g. G1 = 49 Hz); crest 5-8 dB; no separate sub
- **bass**: the kick tail itself in the drops; in verses an 808 or a short sine bass with harmonics on odd bars
- **main sound**: a hard, recognisable lead used sparingly: a bell plus a short 'laser' stab (detuned saw stack diving ~24 semitones in ~35 ms over a sine sub, distorted, short reverb), presented as bell + three hits with the last one opening into the reverb; real brass for the big moments
- **harmony**: minor chords at 200-500 Hz in intro and break only; strings or brass instead of synth pads
- **fx**: zaps, reversed bass, impacts on phrase bar 1, risers that end on the downbeat, a whistle or vocal chop to fill stops
- **vocals**: space for rap in the verses; hook chants (real voices) on phrase ends

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick              x...x...x...x...
kick_phrase_bar1  xx..x...x...x...
kick_phrase_bar5  x...x.x.x...x...
kick_phrase_bar8  x...x...x..xxxxx
kick_montagem     x...x...x..x..x.
hat_offbeat       ..o...o...o...o.
clap              ....x.......x...
clap_build_end    ....x...x...xxxx
perc_tresillo     ...o..o...o.....
```

## Measurements and targets

Our hardtekk track at 130 BPM in G minor was built on this form (92 bars, 2:49). Its drops sat on the generic reference balance [-7, -5, -7, -10, -11, -10, -13] with 16-25 dB bounce. Analysed references of the scene (analysis only) show: sub below 80 Hz at -0.6 to -3.4 dB of the total (the kick-bass is half the mix), 80-200 Hz 7-13 dB under the sub, highs above 3 kHz at -11 to -19 dB, and only 2-3 LU between intro and drop: contrast comes from the sub entering, not from louder highs.

Targets (`measure_mix(..., genre="hardtekk")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-7, -5, -7, -10, -11, -10, -13] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 16-25 dB, intro growth >= 8 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Build: no snare rolls 'EDM style'. Either no kick with thickening claps then a 16th kick roll and a one-beat stop, or kick without sub high-passed for 7 bars + 1 bar fill, or alternating full/stop bars.
- The montagem kick x...x...x..x..x. and a tresillo perc on steps 3, 6, 10 give the Brazilian bounce: use them in verses or second drops, not instead of the four-on-the-floor in the main drop.
- Bar 8 of every phrase is an event; for a rapper it must never stay empty: zap, reversed bass, chop.
- Rap fits straight at 130 with 16th flows, or in half-time (65) over the montagem kick.

## Slowed version

Factor 0.89: long tails on the main sound, brass and FX; kick-bass dry. The scene also likes 0.75-0.8 'hyper slowed' versions: then compose the low end an octave up..

## Pitfalls

- acid 303 lines and trance supersaw stabs that sound like 80s presets
- clean sine 'Morse' beeps as the hook
- the main sound in every bar: use it as a gesture, then real brass/strings
- a separate sub under the kick-bass in the drops (mud, no punch)
- text-to-speech shouts
- copying the scene's -5 LUFS clipped masters: keep -9/-10 LUFS

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- kick: `sounds_search(category='drums', role='kick', genre='hardtekk', licence='free')`
- hat: `sounds_search(category='drums', role='hat_closed', licence='free')`
- clap: `sounds_search(category='drums', role='clap', licence='free')`
- brass: `sounds_search(category='brass', query='trombone horn staccato', licence='free')`
- impact: `sounds_search(category='fx', role='transition', query='impact', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
