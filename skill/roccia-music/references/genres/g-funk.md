# West Coast G-funk

Laid-back West Coast funk-rap: a whistled sine lead with heavy vibrato, a squelchy gliding bass, Rhodes creeping in the background, a guitar with one sliding note, simple hats, a solid layered snare, and the 'holy trinity' of vibraslap and flexatone. One of the few templates built for a sung or rapped chorus.

- **Tempo:** 86-98 BPM, typical 92.
- **Keys:** A dorian, D dorian, G minor.
- **Also called:** gfunk, g funk, west coast, west coast g-funk, san andreas.

## Form (bars from 0)

Total 65 bars; at 92 BPM a bar lasts 2.609 s (about 2.8 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | tuned mains hum and creaking wood; Rhodes rising out of a filter; bar 2: the whistle alone, first note rising an octave, then the phrase; bar 4: the bass, filtered and opening, rim on 2 and 4; bar 6: hats, a riser and the guitar slide note |
| 8-24 | verse1 (**drop**) | vibraslap + impact on bar 1; kick, layered snare, 8th hats, bass A; Rhodes on beats 1 and 4 with a bell EQ moving on the mids; guitar from bar 8; a flexatone hit at bar 7; last beat = a stop filled (switch/scissors + vibraslap) |
| 24-32 | chorus1 (**drop**) | reverse cymbal in; the whistle sings the hook over the chorus progression; bass R, swung 16th hats, tambourine on 2 and 4 |
| 32-48 | verse2 (**drop**) | bass B more syncopated, jazzy Rhodes line doubled an octave up; bars 8-12 a sparse turn (bowed metal tuned to the key, hum, Rhodes filtered, kick on 1, rim, slide note); regrowth at 12; tape stop filled by a flexatone at the end |
| 48-56 | chorus2 (**drop**) | talk-box doubling the whistle an octave below, guitar an octave up, open hats; tape stop + fast flexatone at the end |
| 56-64 | final (**drop**) | over the verse, the whistle sings freely (the intro theme with answers) |
| 64-65 | end | kick, tuned impact, Rhodes chord, the last whistle and the vibraslap; ends dry ~2 s later |

## Sounds by role

- **kick**: warm kick tuned to the tonic (A1 for A dorian), with a short 808 layer
- **snare**: solid layered snare (real snare + clap + body) in a small room
- **bass**: squelchy analog-style mono bass (Moog-like) + a resonant squelch layer high-passed at -20 dB; 70 ms glides made by resampling
- **main sound**: the G-funk whistle: sine with ~38 cents vibrato at ~5.7 Hz entering after ~120 ms, attack rising from below, 2nd harmonic at -9 dB, a little breath; no mono/legato, no delay
- **harmony**: real Rhodes (doubled by a brighter FM e-piano an octave up), clean guitar with a note that slides down 3 semitones and back, talk-box line in the second chorus
- **fx**: vibraslap, two flexatones, tambourine, reverse cymbals, theme textures (wires, wood, hum) tuned to the key
- **vocals**: verses free of the whistle (mids for the rap); the whistle sings in choruses and the final

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick              x......x..x.....
snare             ....x.......x...
hat               x.x.x.x.x.x.x.x.
hat_chorus_swing  xoxoxoxoxoxoxoxo
tambourine        ....x.......x...
rim_intro         ....x.......x...
```

## Measurements and targets

Our G-funk track (92 BPM, A dorian, 65 bars, 2:49, with chorus) measured verse1 [-14.5, -3.8, -7.4, -9.4, -9.9, -9.1, -15.7] bounce 25.8; chorus1 [-13.1, -4.4, -6.8, -10.4, -10.2, -7.8, -16.3] bounce 23.6; verse2 [-14.8, -4.2, -8.1, -9.4, -9.5, -7.5, -15.7] bounce 22.0; chorus2 [-12.4, -4.6, -7.0, -10.4, -10.1, -7.4, -16.3]; final [-15.1, -4.3, -8.0, -9.8, -10.3, -6.8, -14.8]. Master -9.1 LUFS, -1.2 dBTP, correlation 0.83-0.93. 20-45 Hz is low because the tonic is at 55 Hz; 2k+ is 2-3 dB under the generic reference (the genre is softer on top). Intro per bar: -18.8, -18.1, -14.5 (whistle), -15.8, -12.0 (bass), -11.7, -12.3, -11.3 -> verse -10.4.

Targets (`measure_mix(..., genre="g-funk")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-14, -4.3, -7.5, -9.9, -10, -7.7, -15.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 18-27 dB, intro growth >= 6 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony: verse vamp i9 | IV9 (dorian) x3, then bVImaj7 | V7#9; chorus bIIImaj7 | IV9 | iim7 | V7 | bIIImaj7 | IV9 | bVImaj7 | V7#9 (in A dorian: Am9 D9 ... Fmaj7 E7#9; Cmaj7 D9 Bm7 E7 ...).
- Simple hats are the best hats; swing the chorus 16ths with fractional steps.
- The secret is the guitar's one sliding note and the whistle's vibrato.

## Slowed version

Factor 0.89: long tails on the whistle, Rhodes, guitar and textures; bass and drums dry.

## Pitfalls

- a pure sine whistle: it reads as theremin/toy; add the 2nd harmonic and breath
- a formant talk-box that sounds cheap: keep it low or remove it
- overusing the vibraslap/flexatone: on bar 1 of drops, in stops and a few slaps
- too many layers on the turn: hum and filtered Rhodes crowd 110-500 Hz

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- rhodes: `sounds_search(category='keys', query='rhodes electric piano', licence='free')`
- guitar: `sounds_search(category='guitar', query='clean electric guitar', licence='free')`
- vibraslap: `sounds_search(category='perc', query='vibraslap flexatone', licence='free')`
- tambourine: `sounds_search(category='perc', query='tambourine', licence='free')`
- snare: `sounds_search(category='drums', role='snare', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
