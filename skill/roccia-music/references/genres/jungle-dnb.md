# Jungle / jungle drum and bass

Fast (170-175 BPM) breakbeat music: a funk/jazz drum break chopped and re-sequenced so it rolls, stutters and edits every 4-8 bars, over a long, round, dub-style sub bass that moves slowly at half the drum speed. Dark minor pads, choir and a sampled phrase (piano, guitar) give the atmosphere; the sound-system siren whistle, rewind/tape stops and a reese in the second drop give the hype. The groove is the break, the weight is the sub.

- **Tempo:** 168-176 BPM, typical 172.
- **Keys:** F minor, G minor, A minor, E minor; natural minor and dorian; dub-style roots (i, bVI, bVII, iv) changing every 2-4 bars, minor 9ths/11ths on the pads.
- **Also called:** jungle, ragga jungle, jungle dnb, jungle drum and bass, amen jungle, oldschool jungle, atmospheric jungle, junglist.
- **Swing:** the swing comes from the played break (16ths at about 54-56 %, snares and ghosts late by 5-15 ms); do not add global swing on top of a swung break.

## Form (bars from 0)

Total 129 bars; at 172 BPM a bar lasts 1.395 s (about 3.0 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-16 | intro | atmosphere first: dark pad (jd_dark_pad / juno_pad) + vinyl hiss + a sampled phrase (chopin_phrases or a chopped guitar comp) in a big hall; from bar 9 the break enters low-passed (~800 Hz) and opens; siren whistle on bar 15; last beat empty |
| 16-24 | roll_in | full break A (amen-style) with the ride, no sub yet; choir 'oo' chops answering every 2 bars; a 1-bar snare roll + rewind tape stop at the end |
| 24-56 | drop1 (**drop**) | sub bass enters on beat 1 (long notes, slow slides, half-time feel against the break); break A for 7 bars + an edit/fill in bar 8 (cut-up snares, reversed hit, 1/32 stutter), break B from bar 17; pad holds the chords; siren on bars 1 and 17 |
| 56-72 | breakdown | drums out: pad, choir, the phrase alone in the hall IR, sub only as a held drone; from bar 9 a filtered half-time break (snare on 3) comes back; vocal stab or siren as the hook |
| 72-80 | build | break edits get denser: 1/8 then 1/16 then 1/32 snare rolls pitched up, riser that ENDS on the downbeat, one beat of silence (or a rewind) before drop 2 |
| 80-112 | drop2 (**drop**) | the bigger version: two-step kick + top snare layered under the chopped break, reese (detuned saws, slow phaser) on top of the sub in bars 9-24, more edits (reversed snares, pitched-down kick runs, cut stops filled by the siren); bars 25-32 back to the dub sub alone |
| 112-128 | outro | DJ-friendly: break A + sub for 8 bars, then break only with the pad, phrase returns in the hall |
| 128-129 | end | last downbeat: kick + crash + sub hit, then a 1-beat tape stop into the reverb tail |

## Sounds by role

- **break**: a funk/jazz break played hit by hit from a real multisampled kit, NOT a programmed electronic kit: jazz_bop (sticks: kick 36, snare 38, edge 40, ride 51, closed/semi-open hat 42/46) for the classic amen/think-style break, jazz_bop_rods or jazz_brush (ghost notes, brush dig 39, stirs) for softer atmospheric breaks; vary velocity on every hit (jazz_bop has no round robin), human micro-timing +-5 ms, then render the break at ~140-150 BPM and pitch/stretch it up to tempo (the classic sped-up break tone), glue it with room-small IR, drum-bus saturation and tape, and chop it with sample_chop (mode 'transients+grid', 1/16) to re-sequence edits
- **kick**: the break's own kick, reinforced in drop 2 by a short tight kick from drum_make (real skin layer + sub body tuned to the tonic, falls in ~120 ms) on the two-step positions only
- **snare**: the break's snare, pitched up 1-3 st, plus a layered top snare in drop 2 (drum_make role snare: crack 200 Hz body, noise to 10 kHz, plate-short tail); ghost notes stay from the break
- **hats**: the break's ride/hats are the top; add cabasa or hihat_phat 16ths (velocity 0.4-0.7, articulation 41/43 tight) only to fill gaps, never a straight machine hat
- **bass**: dub sub: sh2_sub (moving, wobbling 'ghost' sub, best E1-C3) for the intro/breakdown drone, modbass_slowsub or sh2_bass for the long round drop notes, modbass_birdsub for short sub stabs under kicks; mono, mostly sine 35-80 Hz with a little 2nd harmonic so phones hear it; slow portamento-like slides (render the slide with curves)
- **main sound**: the chopped break itself: it is the lead instrument. Re-sequence the slices every 4-8 bars (edits, reversals, 1/32 stutters, pitched snare runs) so it never loops plainly
- **reese**: for drop 2: two detuned saws an octave above the sub, either a Surge XT patch (synth_recipe_save: 2 saw oscillators detuned +-15 cents, slow phaser 1/2 bar, light distortion, high-pass 90 Hz, mono) or osc_saw_analog rendered twice detuned +-12 cents at velocity 0.5-0.7 (warm saw) through saturate + phaser; long notes, no filter opening on every note
- **harmony**: dark minor pads with long attack: jd_dark_pad (ominous, sub-octave), juno_pad / juno_sweep_pad (warm chorus), jupiter_strings (PWM string beds), jd_pad for brighter atmospheric jungle; choir: choir_soprano_oo / choir_soprano_ah (CC BY 4.0, credit) or vox_chop_choir_oo / vox_chop_choir_ah chops; rhodes with minor 9ths for the atmospheric (LTJ Bukem-style) variant
- **sample phrase**: a crate phrase in a hall: chopin_phrases (one key = one 7-12 s phrase, untransposed; pick one in the track key), a Goldberg aria chop (goldberg_phrases keys 48/49, CC0, already tuned to A=440), or a chopped jazz/funk guitar comp from the guitar-techniques loops (sample_chop, to_bpm=172 or half-time 86)
- **fx**: siren_whistle (the sound-system whistle, 5 takes as round robins: drop entries and hype moments), vox_chop_choir_fx_kit stabs, rewind/tape_stop and stutter from fx_apply, reverse_swell into snares, riser/impact from sound_design, texture_vinyl_hiss or roccia_vinyl_crackle_loop_10s (both CC0) under the intro and breakdown, sub_drop on the drop downbeat
- **space**: pads, choir and phrase in a real hall IR (sounds_search kind 'ir', query 'hall': the Detmold 'enhanced_romantic_2s3' or 'enhanced_organ_3s2' halls for pads, St Pauls ORTF for the phrase); break in a small room or plate C; dub echo throws (echo_throw, 3/16) on the siren and choir stabs; sub and kick dry
- **vocals**: MC/ragga toasting or a sung hook only if the user brings one; leave 500 Hz-2 kHz room in the drops

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

kick/snare/ride = break A (amen-style bar), *_b and *_c = the variation bars (play A A B C over 4 bars), *_2step = the layered top kick and snare of drop 2, snare_roll and edit_stutter = fills at the end of 8-bar phrases.

```
kick            x.x.......xx....
snare           ....x..g.g..x..g
ride            o.o.o.o.o.o.o.o.
kick_b          x.x.......x.....
snare_b         ....x..g.g....xg
kick_c          ..x.......x.....
snare_c         .g..x..g.g....x.
ghost_shuffle   ..g..g.g..g..g.g
kick_2step      x.........x.....
snare_2step     ....x.......x...
snare_halftime  ........x.......
shaker          gogggogggogggogg
snare_roll      xoxoxoxoxxxxxxxx
edit_stutter    x.x.xxxxxxxx....
```

## Measurements and targets

No jungle track of ours has been measured yet: these targets are estimates from the neurofunk measurements (same tempo and master chain) moved towards a deeper, longer sub (20-70 Hz up), a brighter break (2k+ up ~1.5 dB) and a less forward midrange; the tolerance is 3 dB until a track judged good by ear replaces them. Bounce is lower than neurofunk because the sub holds long notes under the break.

Targets (`measure_mix(..., genre="jungle-dnb")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-7.8, -4.8, -6.8, -10.0, -11.0, -12.5, -10.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 12-22 dB, intro growth >= 10 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Build the break before anything else: play the 4-bar A A B C pattern on jazz_bop at ~145 BPM with velocity on every hit (0.35-0.55 ghosts, 0.8-1.0 backbeats), render it, stretch/pitch it to 172 (the sped-up, tighter tone), then `sample_chop(mode="transients+grid", divisions="1/16", bpm=172, register_as=...)` and re-sequence edits from the slices.
- Classic edits: repeat the snare slice as 1/16 then 1/32 rolls pitched up 1 st per beat; reverse one snare before a downbeat; drop the kick out for one beat; cut the whole mix for 1 beat and fill the hole with the siren or a rewind.
- Sub: write it in half time (one note per bar or two), roots of the dub progression (i - bVI - bVII - i, or i - iv), slides of 2-5 st into the next root over 1/8 bar; it must sound where written (sh2_sub, modbass_slowsub), mono, sidechained only lightly to the kick.
- Atmosphere: pad + phrase + choir live in one real hall IR on the music bus (high-passed at 150-250 Hz) so the low end stays the sub's; vinyl/tape texture only in intro and breakdown.
- Drop 2 should feel bigger, not just louder: layered two-step kick and snare, the reese octave above the sub, more edits; then strip back to dub sub for the last 8 bars so the drop breathes.
- Crate material: chopin_phrases keys C3-D#4 are whole phrases (pick one whose key matches; detune or retune with tune_to); guitar comp loops are exact 4-bar loops with known bpm/key: chop them, keep 1-2 chords, play them as stabs.

## Slowed version

Factor 0.89: the break slows with the pitch (that is the point: heavier, darker); longer hall tails on pads, choir and siren; keep sub and kick dry; for a half-time 'jungle slowed' version 0.75 works with the sub written an octave higher.

## Pitfalls

- a break that loops unchanged for 16 bars: edit it every 4-8 bars
- a programmed electronic kit or straight machine hats instead of a real break: jungle lives on the swing and ghost notes of a played kit
- a sub that follows the break rhythm: the sub moves slowly (half-time, long notes), the break does the rhythm
- a reese with a filter opening on every note (reads as 80s synth bass): keep it for drop 2 and long notes
- pads and phrase dry or with plastic reverb: put them in a real hall IR, high-passed
- siren spam: one whistle per section entry or hype moment
- clipping the break into flatness: keep the snare transient, saturate the bus gently

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above. Credits: jazz_bop / jazz_bop_rods are a share-alike sample set (the music made with them is free, the samples keep their licence); choir_soprano_* and the guitar-techniques loops and hall IRs are CC BY 4.0: show their credit lines with the track.

- break: `sounds_search(category='drums', query='jazz kit sticks ride snare ghost multisample', licence='free')`
- sub: `sounds_search(category='synth', role='bass', query='sub bass sine long', licence='free')`
- pad: `sounds_search(category='synth', query='dark pad strings choir', licence='free')`
- phrase: `sounds_search(query='piano phrase guitar comp loop', kind='loop', licence='free')`
- siren: `sounds_search(category='fx', query='siren whistle dub', licence='free')`
- hall: `sounds_search(kind='ir', query='hall', licence='free')`
- texture: `sounds_search(query='vinyl hiss crackle tape', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
