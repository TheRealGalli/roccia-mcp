# Epic finale / orchestral hip hop

An epic orchestral hip hop finale: a motif on real piano in octaves (with tubular bells on the downbeats), strings, horns and trombones, choir and timpani over a hard 808 groove; a half-time turn that recalls earlier material, and a closing section where every layer plays the same rhythmic cell.

- **Tempo:** 88-106 BPM, typical 100.
- **Keys:** D phrygian, D minor, C minor.
- **Also called:** epic finale, orchestral hip hop, epic orchestral hip hop, epic hip hop, orchestral trap, finale.

## Form (bars from 0)

Total 77 bars; at 100 BPM a bar lasts 2.400 s (about 3.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | 0-2: the motif alone and slow, each note with a soft percussive 'chalk' at a different pan position and a small cymbal 'rune'; low cello tremolo; 2-4: low choir, long cellos, a rubbed glass; 4-6: the 808 alone, filtered (tonic tightening to the b2, then an octave leap); 6-8: groove filtered, the motif fast, timpani roll; a flash (reversed cymbal + crackle) lands on the drop |
| 8-24 | A1 (**drop**) | groove A: 808 with octave leaps, kick, snare on 2 and 4, 8th hats with 16ths on the off-beats; low cellos, piano at phrase starts; cello ostinato in 8ths from bar 8; bass drum, gong and timpani on bar 8; stop from beat 3 of the last bar: cello tremolo tonic+b2, timpani, reversed choir |
| 24-40 | A2 (**drop**) | groove B: busier 808, violas and cellos, ostinato; tape stop + downlifter + reversed gong at the end |
| 40-52 | turn | half time: snare on 3, timpani, choir, full strings, gong; recalls of earlier themes (2 bars each, transposed into the key); from bar 8 the motif rebuilt slowly by horns and trombones; groove A back at bar 10; timpani roll and stop |
| 52-68 | B (**drop**) | groove C, the fullest: 808 with off-beat octave, horn phrases, trombones, open hat; the motif every 4 bars; a low choir bed in the second half; stop at the end |
| 68-72 | climax (**drop**) | the motif doubled by horns and trombones every bar, full choir 'ah', full strings, bass drum and gong on bar 1 |
| 72-76 | seal (**drop**) | every layer plays only on one rhythmic cell (e.g. five hits on steps 0-3-6-9-12): 808 and kick, snare on 6 and 12, strings, staccato brass, timpani, choir shout, growing each bar |
| 76-77 | end | one full hit on the tonic: 808, kick, snare, strings, brass unison, choir, piano, timpani, bass drum, gong; natural tail ~1.3 s |

## Sounds by role

- **kick**: tight kick tuned under the 808
- **snare**: real snare layered with a clap
- **bass**: 808 on D2 with a sub on D1, 10 ms punch, saturation; glides to the b2
- **main sound**: real grand piano in octaves + tubular bells only on the downbeats; a motif that draws a shape (e.g. a five-note star through the mode: 1-5-b2-b3-b7), presented alone and slow, then one bar at phrase starts, never looped
- **harmony**: cellos (sustain, tremolo, ostinato), violas, horns, trombones, trumpets staccato, male choir (oh / ah / a short shout), timpani tuned tonic and fifth
- **fx**: flash (reversed crescendo cymbal + electric crackle), reversed gong, chalk (guiro, high-passed), small cymbals in a hall, rubbed glass
- **vocals**: rap without hooks; one recurring theme instead

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick            x......x..x.....
snare           ....x.......x...
hat             x.xox.xox.xox.xo
snare_halftime  ........x.......
cell            x..x..x..x..x...
timpani_roll    oooooooooooooxxx
```

## Measurements and targets

Our epic finale (100 BPM, D phrygian, 77 bars, 3:04) measured A1 [-8.3, -6.9, -4.8, -10.3, -8.9, -12.8, -13.9] bounce 20.6; A2 [-8.3, -7.2, -4.7, -8.7, -9.5, -13.3, -15.0] bounce 15.5; B1 [-10.2, -5.0, -6.8, -8.2, -9.3, -11.1, -15.6] bounce 16.3; B2 [-10.2, -4.9, -7.0, -8.7, -9.2, -10.0, -15.7] bounce 15.9; seal [-11.0, -5.5, -7.3, -8.6, -9.2, -7.6, -16.4] bounce 16.4. Master -9.5 LUFS, -1.0 dBTP, correlation 0.88, side below 150 Hz -24.5 dB. 2k+ sits 2-3 dB under the generic reference: space for the voice. Intro per bar: -18.3, -18.8, -15.4, -19.2, -14.2, -12.4, -10.8, -12.0 -> drop -10.2. CLAP in the intro first scored 'epic' and 'toy' equal (0.36 vs 0.35): bells were lowered and limited to downbeats.

Targets (`measure_mix(..., genre="orchestral-hip-hop")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-9.6, -5.9, -6.1, -8.9, -9.2, -11, -15.3] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 15-22 dB, intro growth >= 6 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Loop A for the first verses (i i bII bII i i bVI V in phrygian), loop B for the last (i bII i bVII bVI bVI V V).
- An album finale can recall earlier tracks: two bars each, rebuilt with their instruments in the finale's key.
- In the verses keep only the motif's rhythm (a soft percussive 'chalk' on its steps): identity without covering the voice.

## Slowed version

Factor 0.89: longer tails on piano, bells, strings, brass, choir and FX; bass and drums dry.

## Pitfalls

- piano + bells sounding like a music box: bells only on downbeats and low in the intro (CLAP 'cheap toy' must lose clearly)
- recalls that are just pasted audio: re-render quoted material in the new key and tempo
- the 'seal' cell losing all bounce: measure it (16 dB is fine)
- pre-master peaks of +7 dB on the big hits: lower the impacts

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- piano: `sounds_search(category='keys', query='grand piano', licence='free')`
- bells: `sounds_search(category='perc', query='tubular bells', licence='free')`
- brass: `sounds_search(category='brass', query='horn trombone trumpet staccato', licence='free')`
- strings: `sounds_search(category='strings', query='cello viola tremolo ostinato', licence='free')`
- percussion: `sounds_search(category='perc', query='timpani gong bass drum guiro', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
