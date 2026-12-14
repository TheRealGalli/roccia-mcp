# Industrial rock

Heavy industrial rock for rap: a real distorted guitar is the protagonist (riffs, open chords, a solo), half-time verses with a hammer/anvil on the snare, choir drops, brass 'braams', forge-like sound design. Rhythm never stops in the outro.

- **Tempo:** 130-150 BPM, typical 140.
- **Keys:** G# phrygian, E phrygian, D minor.
- **Also called:** industrial, rock industrial, cyberpunk rock, industrial metal rap.

## Form (bars from 0)

Total 85 bars; at 140 BPM a bar lasts 1.714 s (about 2.4 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-6 | intro | the forge: ambience bed, anvil strikes getting louder, a clean dark guitar opening slowly, distant choir 'oh' from bar 2, a scatter of metal at bar 4 |
| 6-8 | presentation | the main sound alone: an open power chord ringing 2 bars with amp feedback rising, hammer, cymbal, braam |
| 8-12 | riff_alone | riff A with an opening filter; bass from bar 2, kick from bar 3; the last half bar is a stop filled by the theme's creature/roar gesture (max 2 times in the track) |
| 12-28 | verse1 | half-time: snare + anvil on 3, palm-muted riff A doubled L/R, bass following the riff, braam on bar 1; last half bar stop filled (e.g. water on hot metal) |
| 28-36 | choir_drop1 (**drop**) | open chords, choir and strings, hammers every 2 bars, tribal toms, braam |
| 36-52 | verse2 (**drop**) | the groove turn: running rock beat, snare on 2 and 4, riff B, hats; off-beat hammers from bar 8; tape stop filled at the end |
| 52-60 | break | clean guitar, choir 'oh', ambience, anvil; kick like a heartbeat from bar 2; half-time snare from bar 4; roll; second and last creature gesture |
| 60-76 | final_drop (**drop**) | riff A + guitar solo (doubled, dotted-8th echo), choirs, braam, running drums with ride |
| 76-84 | outro | rhythm keeps going: riff B, low choir, hammers |
| 84-85 | end | hard close: chord, hammer, kick, snare and cymbal together |

## Sounds by role

- **kick**: real kick (multisampled kit), tight
- **snare**: real snare layered with an anvil or a hammer on a brake drum in half-time sections
- **bass**: bass following the riff, with a DI guitar layer; short on power chords for bounce
- **main sound**: real DI electric guitar through an amp chain (mid-push pre-EQ, two oversampled saturation stages, tone stack, cabinet IR, post-EQ, small room); riff doubled L/R with different takes; palm mutes as short damped notes; power chords root-fifth-octave
- **harmony**: real choir section ('oh'), strings under the choir, brass braams (trombones + horns), timpani
- **fx**: forge ambience, anvil, hammers, metal scatter (glockenspiel/chimes), water hissing on hot metal, a creature roar built from public-domain animal recordings (pitched down, layered)
- **vocals**: rap without hook; the choir is colour and weight in the drops

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick_halftime   x.....x...x.....
snare_halftime  ........x.......
kick_running    x.....x.x.....x.
snare_running   ....x.......x...
hat_running     x.x.x.x.x.x.x.x.
hammer_offbeat  ..o...o...o...o.
toms_tribal     x..x..x...x.x...
```

## Measurements and targets

Our industrial rock track (140 BPM / half-time 70, G# phrygian, 85 bars, 2:25) measured: verse1 [-15.4, -2.9, -9.6, -11.1, -9.1, -9.9, -14.1] bounce 14.9; choir drop [-13.7, -3.3, -10.9, -12.5, -8.7, -7.3, -16.0] bounce 9.9; running verse [-15.9, -3.3, -8.8, -11.1, -9.4, -8.8, -12.6] bounce 18.1; final drop [-16.3, -4.5, -11.0, -12.3, -8.7, -5.2, -13.4] bounce 14.4. Master -9.1 LUFS, -1.1 dBTP, correlation 0.72 overall and 0.95 below 150 Hz. The bass sits in 45-70 Hz because the tonic is G#1 (52 Hz): 20-45 stays low and that is fine. Intro per bar (LUFS): -27.5, -19.1, -15.7, -15.5, -13.1, -14.4, presentation -10.1, ... drop -8.0.

Targets (`measure_mix(..., genre="industrial-rock")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-15.5, -3.6, -9.8, -11.5, -9, -8, -13.4] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3 dB, bounce 12-20 dB, intro growth >= 12 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- The guitar amp chain decides the track: check gain, fizz above 4 kHz and how believable the palm mutes are.
- Two riffs (A half-time, B running), open chords for the choir drop, a solo only in the final drop.
- The creature gesture is powerful because it is rare: twice in the whole track.

## Slowed version

Factor 0.9: long tails on guitars, solo, choir, brass, forge and FX; bass and drums dry.

## Pitfalls

- synth-sounding braams: make them brass (horn + trombone samples)
- fizz above 4 kHz on the amp: tame it
- a formant-synth choir: replace it with a real voice section
- held bass and chords everywhere: bounce drops to ~10 dB; shorten the bass on power chords

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- guitar: `sounds_search(category='guitar', query='electric guitar DI', licence='free')`
- choir: `sounds_search(category='choir', query='male choir oh', licence='free')`
- brass: `sounds_search(category='brass', query='trombone horn sustain', licence='free')`
- anvil: `sounds_search(category='perc', query='anvil brake drum hammer', licence='free')`
- drums: `sounds_search(category='drums', query='rock kit snare kick', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
