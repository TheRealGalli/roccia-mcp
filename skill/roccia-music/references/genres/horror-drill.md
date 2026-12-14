# Horror drill

Drill at 140-144 BPM felt at half time, with an 808 that keeps sliding to the flat second (the 'grip'), cluster strings, a low real choir and one eerie main sound (bowed metal) that glides by a semitone instead of playing melodies. Stops are 'grips': two hits, then the space filled with reversed choir and gong.

- **Tempo:** 138-146 BPM, typical 142.
- **Keys:** C minor, C phrygian. Minor with the flat second (C D Eb F G Ab Bb + Db): the b2 is the colour of the grip.
- **Also called:** drill, dark drill, drill horror, uk drill horror.

## Form (bars from 0)

Total 97 bars; at 142 BPM a bar lasts 1.690 s (about 2.7 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | ink drone (bowed gong an octave down), harbour waves, rubbed glass, cello tremolo tonic+b2 very soft; bar 1: the main sound alone, a high tonic that tightens to the b2 and sags |
| 4-8 | intro2 | low choir 'oh' enters; filtered hats opening; bars 2-3: the 808 alone behind an opening filter (tonic sliding to b2, then an octave leap); whip on the last beat into the drop |
| 8-24 | A1 (**drop**) | groove A: 808 and kick together, snare on step 8 (felt 2 and 4 in half time) plus a displaced ghost every 4 bars, broken 16th hats with triplets, long cello clusters; a falling snare at every phrase end; last bar = DOUBLE GRIP stop |
| 24-40 | A2 (**drop**) | groove B: 808 octave jumps and grips to the b2, tuned triplet hat rolls (rising or falling a fifth), high viola clusters; whip at bar 8; tape stop + downlifter at the end |
| 40-48 | release | the turn: drums and 808 out, full choir, full strings, the main sound plays its whole phrase; from bar 4 filtered hats and long 808 notes without kick; glides now fall (the grip opens); roll + whip into the next section |
| 48-64 | B1 (**drop**) | groove C: bouncier 808, 8th hats, short string stabs on the grip rhythm (steps 0 and 3 every two bars); last bar = DOUBLE GRIP |
| 64-80 | B2 (**drop**) | groove D, the fullest: low choir bed, violas, rising 32nd-triplet rolls, open hat; the main sound low |
| 80-96 | C (**drop**) | grooves A and B mixed; choir accent at each phrase start; final fall of the main sound from b2 to the fifth |
| 96-97 | end | one dry hit: 808 tightening to b2, kick, timpani, strings, boom, whip; natural tail ~2.7 s |

## Sounds by role

- **kick**: short drill kick tuned under the 808 (e.g. Bb1 for C minor)
- **bass**: 808 on C2 (not C1) with a separate phase-coherent sub an octave below, 10 ms punch, light saturation, continuous glides with a slight swell on the grip
- **main sound**: bowed vibraphone (bowed metal): three layers (the note, a copy detuned +14 cents with a different slow vibrato, the octave below quietly), chorus, a touch of saturation, long hall; glides by a semitone (tonic->b2, fifth->b6), 8 phrases in a track, never a loop
- **harmony**: cello and viola clusters (tonic+b2), cello tremolo; low male choir 'oh' from a real voice section
- **fx**: whip (whoosh aligned to end on a snap), gong scrape an octave down (dry and reversed), ocean drum, rubbed wine glasses, timpani tuned tonic and b2
- **vocals**: rap without hooks; keep 500 Hz-2 kHz light, the main sound is rare

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick               x......x..x.....
snare              ........x.......
snare_ghost_shift  ........x....g..
hat                o.o.oo.oo.o.o.oo
                   o.o.o.o.oooo.o.o
double_grip        x..x............
whip_bar8          ............x...
```

## Measurements and targets

Our horror drill track (142 BPM, C minor + Db, 97 bars, 2:45) measured in its five drops LUFS -9.1 to -9.9, bands about [-8.7..-9.6, -5.3..-5.8, -5.8..-6.1, -9.6..-9.9, -9.1..-9.4, -11.4..-13.9, -11.8..-12.0] and bounce 15.9-18.2 dB; intro per bar -23.0, -21.2, -16.4, -16.7, -15.0, -15.9, -12.4, -11.2 -> drop -10.4; correlation 0.91, side below 150 Hz -26.5 dB. 200-500 Hz sat 2 dB over the generic reference (snare body, choir), 500-2k 2-3 dB under (the main sound is rare): both deliberate.

Targets (`measure_mix(..., genre="horror-drill")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-9, -5.5, -6, -9.8, -9.3, -12.5, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 16-22 dB, intro growth >= 10 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Write the hats as tuned triplet rolls that rise or fall a fifth: they make the groove 'drill' without more instruments.
- Every 8-bar phrase ends with a falling snare; every big section ends with the double grip (two hits on steps 0 and 3, the rest filled).
- The release (the turn) is where the main sound says its whole phrase and the glides change direction.

## Slowed version

Factor 0.89: longer tails on the main sound, choir, strings and textures; 808 and drums dry.

## Pitfalls

- the 808 on C1 (32 Hz): the sub swamps (20-45 Hz at -3 dB), 70-200 Hz empty, bounce only 8 dB
- a tonal 'montagem' snare that makes it sound Brazilian instead of drill
- formant-synth choirs: use a real voice section
- the main sound playing melodies or loops: it glides and grips

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- main sound: `sounds_search(query='bowed vibraphone bowed metal', licence='free')`
- strings: `sounds_search(category='strings', query='cello tremolo cluster', licence='free')`
- choir: `sounds_search(category='choir', query='male voice oh', licence='free')`
- timpani: `sounds_search(category='perc', query='timpani', licence='free')`
- texture: `sounds_search(category='perc', query='gong scrape ocean drum wine glass', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
