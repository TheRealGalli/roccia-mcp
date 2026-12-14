# Hardstyle / rawstyle

Hardstyle/rawstyle energy for rap: a screeching, scratching lead as the main sound, a raw kick whose tuned tail climbs the scale before drops, a galloping bass with a hole on the 3rd sixteenth, bright off-beat noise hats and a whip. Montagem-flavoured verses leave space for the voice.

- **Tempo:** 140-155 BPM, typical 150.
- **Keys:** Eb minor, F# minor. Harmonic minor (raised 7th, e.g. D natural in Eb minor) for the 'hunting' tension: in the bass, the strings' major V chord and the screech's answer.
- **Also called:** rawstyle, raw, hardstyle rap, hardstyle slowed.

## Form (bars from 0)

Total 100 bars; at 150 BPM a bar lasts 1.600 s (about 2.7 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | drone of cello and wind, a far screech in a long hall; strings from bar 2 with an opening filter; whip at the end |
| 4-8 | intro_opens | short kick in the montagem rhythm; the bass presented with long notes fading in (-9 -> -2 dB); off-beat hats; a distant screech |
| 8-12 | climb | raw kick in quarters with its tuned tail as the bass; full strings |
| 12-13 | presentation | the kick stops, the screech alone: a held note growing, then a long claw (two octaves down); a scraping riser starts |
| 13-16 | wall_jump | raw kick in quarters, then 8ths, then 16ths rising up the scale; on the last bar a 'broken grip' hit (whip + bone crack) then a moment of silence |
| 16-23 | drop1a (**drop**) | impact (sub drop + tubular bell), short kick in four, galloping bass with the hole, off-beat hats; whip on step 8 from bar 4; screech call at bar 4, answer at bar 7 |
| 23-24 | stop1 | downlifter with the screech collapsing |
| 24-32 | drop1b (**drop**) | rising bass line, whip on step 8 of even bars, screech twice |
| 32-40 | return | montagem groove with the raw kick tuned to the chords, strings, whip: room for rap |
| 40-43 | break | drone and strings, a raw heartbeat on 1 |
| 43-48 | build2 | the screech in a 4-bar melody + scraping riser; raw kick quarters then 8ths; last bar 16ths rising and a broken grip |
| 48-55 | drop2a (**drop**) | as 1a, the screech every 2 bars |
| 55-56 | stop2 | broken grip on 1, then a distant claw fills |
| 56-64 | drop2b (**drop**) | rising bass, 16th hats too, screech and real staccato brass answering |
| 64-72 | turn | half time: raw kick on 1 and the 'and' of 3, distorted snare on 3, hollow male choir, bells, the screech an octave lower, downlifters |
| 72-80 | climb3 | long scraping riser; the raw kick steps up the scale every bar, 8ths from bar 4, 16ths in the last; screech in scales; broken grip |
| 80-88 | finale (**drop**) | varied drop: loud strings, whip on step 12 every bar, screech call/answer every 2 bars, brass; tape stop + downlifter in the last bar |
| 88-96 | finale2 (**drop**) | as the finale, brass at bar 4, 16th hats |
| 96-100 | end | rhythm stays, strings closing; last bar: the last claw with raw kick and bell, then a hard cut |

## Sounds by role

- **kick**: short drop kick (punchy, ~105 ms) and a raw kick: punch + tail of distorted sine and saw with a closing band-pass, ~0.4 s, retuned per hit
- **bass**: sine bass at the tonic with light 2nd/3rd harmonics, chopped into 16ths: steps 2 and 4 of each beat, hole on step 3 (gallop)
- **main sound**: the screech: a held saw-type lead (+ hoover layer) read at variable speed for scoops, glides, vibrato and the claw (fast drops of 12-36 semitones); after the pitch: tanh + wavefold, resonant band-pass moving at 1/8 (the vowel), comb delay sweeping at 1/16 (the rasp), OTT
- **harmony**: real strings (major V chord of harmonic minor), real staccato brass answering the screech, male choir in the turn, tubular bells
- **fx**: whip (clap + click + a falling noise scratch 7 -> 1.8 kHz), scraping riser (noise in a rising comb + scraping grains + screech rising two octaves), downlifter (sine 1200 -> 40 Hz + screech collapsing), broken grip (whip + bone crack + silence)
- **vocals**: rap in the return and turn; 200-500 Hz kept free

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick            x...x...x...x...
kick_montagem   x...x...x..x..x.
bass_gallop     .x.x.x.x.x.x.x.x
hat_offbeat     ..o...o...o...o.
whip_step8      ........x.......
whip_step12     ............x...
raw_kick_climb  x...x...x...x...
                x.x.x.x.x.x.x.x.
                xxxxxxxxxxxxxxxx
turn_kick       x.......x.x.....
turn_snare      ........x.......
```

## Measurements and targets

Our hardstyle track (150 BPM, Eb harmonic minor, 100 bars, 2:40) measured drop 1a [-3.7, -9.0, -12.9, -11.6, -13.0, -8.4, -8.7] bounce 44.8; drop 1b [-5.7, -5.5, -12.7, -11.6, -13.0, -8.5, -8.7] bounce 46.4; drop 2a bounce 33; finale [-7.3, -5.0, -12.6, -11.3, -11.8, -7.6, -8.9] bounce 19.5; drops at -7.9/-8.6 LUFS, master -9.0, -1.0 dBTP. An analysed reference of the style (analysis only) had drops [-7.3, -5.9, -18.9, -15.3, -9.0, -6.3, -8.3] and [-12.0, -5.1, -19.6, -14.6, -7.3, -6.4, -7.8] with bounce 24-36: the gallop with a hole makes huge bounce, bright noise hats on the off-beats bring 2k+ up to about -8.5. Intro per bar: -20.5 ... -17.5 | -12.9 ... -9.9 | -9.2 | presentation -13.2 | -9.1.

Targets (`measure_mix(..., genre="hardstyle")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-6, -6, -13.5, -12.5, -11.5, -7.8, -8.6] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3 dB, bounce 20-40 dB, intro growth >= 8 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- The bass gallop: kick on the 1st sixteenth, bass on the 2nd and 4th, a hole on the 3rd.
- Brightness above 2 kHz comes from off-beat noise hats and the whip, not from the lead.
- Use the screech in 1-bar calls and answers: one every 3-4 bars in drop 1, every 2 in drop 2, alternating with real brass later.

## Slowed version

Factor 0.88: long tails on screech, sound design, strings and choir; bass and drums dry.

## Pitfalls

- a screech that reads as an 80s synth: check 'rawstyle screech' vs 'cheap 80s synthesizer' (ours: 0.67 vs 0.30)
- a synthesised raw kick without punch: compare it with good kicks (sound_listen references)
- a sub too heavy when the tonic falls in 20-45 Hz (watch big systems)
- silences after the broken-grip hit longer than ~1/2 bar: they break the flow

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- strings: `sounds_search(category='strings', query='string section sustain staccato', licence='free')`
- brass: `sounds_search(category='brass', query='trumpet trombone staccato', licence='free')`
- bells: `sounds_search(category='perc', query='tubular bells', licence='free')`
- choir: `sounds_search(category='choir', query='male choir', licence='free')`
- screech: `sounds_search(category='synth', role='lead', genre='hardstyle', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
