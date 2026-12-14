# Neurofunk / drum and bass

Fast (170-175 BPM) two-step drum and bass with a growling, talking reese as the main sound, real-sounding breaks, half-time sections for rap, electric sound design (sparks, short circuits) and dry, tight lows.

- **Tempo:** 168-176 BPM, typical 172.
- **Keys:** F minor, E minor.
- **Also called:** neuro, drum and bass, dnb, drum & bass, neurofunk rap.

## Form (bars from 0)

Total 105 bars; at 172 BPM a bar lasts 1.395 s (about 2.4 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-11 | intro | the network switches on: mains hum tuned to the tonic, real strings closed then opening, sparks; a far, filtered signal motif from bar 4; the break enters filtered at bar 7 and opens |
| 11-15 | reese_presentation | a spark, then the reese alone: a held tonic that opens and 'talks' with an accelerating wah, then the drop riff opening fully; electric riser under it |
| 15-16 | short_circuit | 1/32 stutter of the reese rising, hum rising and distorting, a pop on step 12, then one beat of near silence |
| 16-32 | drop1 (**drop**) | two-step: real break + top kick and snare, reese riff A, sub, 16th hats; impact on bar 1; signal motif in bars 8-12; fill at the end |
| 32-48 | halftime | snare on 3, long reese, strings: room for rap; the network switches off at the end |
| 48-56 | turn | no drums: the signal motif up front over strings and hum; the filtered break returns at bar 4; second short circuit at the end |
| 56-72 | drop2 (**drop**) | rolling break (B), reese B more syncopated, signal motif in the middle |
| 72-80 | halftime2 | tape stop on the second half of the last bar, filled by a branching spark |
| 80-96 | drop3 (**drop**) | the fullest: breaks A and B alternating, reese A then B, strings under |
| 96-104 | outro | rhythm stays, the reese closes its filter, strings remain |
| 104-105 | end | hard end on the last spark and pop (~0.6 s) |

## Sounds by role

- **kick**: real kick (skin) with a body falling 200->58 Hz and a stick click; layered with the break's kick
- **snare**: real snare tuned up ~1.5 st, body ~195 Hz, noise 2.5-11 kHz, crack, short room
- **break**: a break played hit by hit from multisampled drums: kick, snares with and without wires, round-robin ghost notes, 4-dynamics hats, human micro-timing; glued with a drum-room reverb, compression, saturation and tape
- **bass**: reese an octave above a short sine sub that plays only on the heavy hits, sidechained to kick and snare
- **main sound**: neuro reese: two detuned saw patches (Surge XT), distortion -> deep phaser at 1/4 note (the 'talk') -> second distortion -> OTT -> high-pass 95 Hz -> mono centre
- **harmony**: real violas and cellos, closed then opening
- **fx**: mains hum, electric buzz, relay clicks, sparks, a 'transmission' motif (metal/FM plucks + relay click + cable band + a little bitcrush, echo at 3/16)
- **vocals**: rap in the half-time sections; 500 Hz-2 kHz left to the voice

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick                   x.........x.....
snare                  ....x.......x...
hat                    gogogogogogogogo
snare_halftime         ........x.......
break_rolling          x.g.o.gxg.x.o.g.
short_circuit_stutter  xxxxxxxxxxxx....
```

## Measurements and targets

Our neurofunk track (172 BPM, F minor, 105 bars, 2:26; loop of 8 bars with one root per bar: i i bVI bVII i i bII V) measured in the drops [-7.9, -4.7, -6.2, -9.8, -11.7, -14.9, -12.7], [-9.9, -5.2, -6.1, -8.9, -9.7, -13.8, -11.4], [-8.6, -5.0, -6.4, -9.2, -10.4, -13.7, -11.9] with bounce 17.3-21.2 dB and drop LUFS -8.5 to -9.3; half-time sections 14.5-16.1 dB bounce. 500 Hz-2 kHz was 4 dB under the generic reference: room for the voice, but the reese could sit 1-2 dB more forward. Intro per bar: -27.9 ... -21 ... -17.8, reese -14, short circuit -17.8, drop -10.2.

Targets (`measure_mix(..., genre="neurofunk")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-8.8, -5, -6.2, -9.3, -10.6, -13, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 16-24 dB, intro growth >= 12 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Present the reese alone before the first drop; the short circuit (stutter + pop + one beat of silence) is the best drop entry.
- The bII (Gb in F minor) is the 'overload' chord; a major V relaunches the loop.
- Keep breaks real: multisampled kit played with ghost notes, then glued with a room, compression and tape.

## Slowed version

Factor 0.89: longer tails on the transmission motif, sparks, strings and beds; drums and bass dry.

## Pitfalls

- a filter that opens on every reese note: it read as 'cheap 80s synth bass' (0.50) more than neurofunk (0.37)
- a clean beep for the signal motif: darken it or drop it
- a programmed-sounding break: use round robins, ghost notes and micro-timing
- sub under the reese all the time: sub only on the heavy hits

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- break: `sounds_search(category='drums', query='snare ghost note brush hat multisample', licence='free')`
- strings: `sounds_search(category='strings', query='viola cello sustain', licence='free')`
- electric: `sounds_search(category='foley', query='electric buzz hum spark switch', licence='free')`
- reese: `sounds_search(category='synth', role='bass', genre='neurofunk', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
