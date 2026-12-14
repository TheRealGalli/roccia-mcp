# Epic Japanese trap

Massive, slow trap (80 BPM, hats at 160 feel) with Japanese instruments: a plucked shamisen as the main sound, koto and shakuhachi, a taiko ensemble instead of only trap drums, war horns calling left and right, a low monk choir, big 'smash' impacts. Built for impact and affirmation.

- **Tempo:** 70-90 BPM, typical 80.
- **Keys:** E phrygian, D phrygian. Japanese In scale (e.g. E F A B C: no G, no D); the b2 'sigh' (F -> E) closes phrases.
- **Also called:** japanese trap, epic trap, taiko trap, trap epico.

## Form (bars from 0)

Total 63 bars; at 80 BPM a bar lasts 3.000 s (about 3.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | wind with a low drone, a distant conch, distant o-daiko, the shakuhachi alone; accelerating wooden clappers at bar 1; koto rising at bar 3 |
| 4-6 | presentation | the shamisen alone in the hall: open strings buzzing, a run up the scale to a held high tonic with a push bend, half of the riff |
| 6-8 | build | shamisen riff, the 808 opening (low-pass 140 Hz -> open), a growing shime roll, o-daiko; the last half bar is the run-up: reversed gong and o-daiko plus rising noise |
| 8-20 | verse1 (**drop**) | SMASH on bar 1 (o-daiko, gong fff, impact, sub drop 70 -> 30 Hz, braam, crash). 808 on the tonic with slides b2->1; short kick; war snare on 2 and 4 (real clap + snare + nagado + 'ka'); 16th hats with 32nd and triplet rolls; o-daiko every 2 bars; shamisen riff / answer / riff; last half bar: clappers + the horn's answer |
| 20-24 | horns1 | two horns call (left) and answer (right) in the scale over a monk choir with overtone singing; taiko ensemble (don, nagado, ka, shime); long 808s; no shamisen |
| 24-36 | verse2 (**drop**) | the groove turn: the 808 calls in the first half of the bar, the taiko answer in the second; a stone bouncing closer and higher every 4 bars; triplet hats; koto replaces the shamisen, then high shakuhachi, then the shamisen answers; ends with a COLLAPSE: tape stop on everything, stones, crash, rumble |
| 36-42 | ruins | the last stone bounces, low choir 'oh', distant drum heartbeat, shakuhachi, wind; then the conch close, koto, shime roll, the 808 back filtered, the run-up |
| 42-54 | final_drop (**drop**) | SMASH again; shamisen riff B from the high octave, open hats on the off-beat, shime, nagado fills, braams, the horn's answer every 4 bars |
| 54-58 | horns2 | bigger: horns and monks louder, 16th hats, braam, gong |
| 58-62 | outro | rhythm keeps going: riff B, the horn's answer once more |
| 62-63 | end | hard close on don + braam + gong + 808 |

## Sounds by role

- **kick**: short synthetic trap kick under the 808
- **snare**: war snare: real clap + real snare + a nagado-style tom + a wooden 'ka' on 2 and 4
- **bass**: 808 on the tonic (E1) with slides b2->1 and from the minor sixth, octave leaps
- **main sound**: shamisen: plucked string (Karplus-Strong) with a light buzz on open strings, the plectrum slapping the skin (frame drum + clave click), body resonances, push bends; never continuous: riff, answer, riff
- **harmony**: koto runs, shakuhachi (additive tone + breath), war horns (real horn + trombone an octave below, gliding), a low monk choir (real voice section, drone tonic+fifth, a slow moving voice, a growl an octave below, a narrow band-pass gliding between harmonics for overtone singing)
- **fx**: o-daiko (concert bass drum + timpani + frame drum layered), nagado, shime, wooden clappers accelerating, gong, conch, wind, stones and gravel, impacts and sub drops
- **vocals**: rap without hook; the horns + monks sections are the 'chorus' without words

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick               x.......x.x.....
snare              ....x.......x...
hat                xoooxoooxoooxoxx
hat_triplet_feel   x.ox.ox.ox.ox.xx
odaiko_every2bars  x...............
nagado             ......x.....x.x.
ka                 ..o...o...o...o.
```

## Measurements and targets

Our epic Japanese trap track (80 BPM, E In scale, 63 bars, 3:07) measured verse1 [-6.8, -4.3, -8.3, -10.7, -14.3, -11.0, -11.7] bounce 18.1; verse2 [-7.6, -4.9, -6.6, -8.9, -13.7, -11.3, -14.4] bounce 15.8; final drop [-7.3, -4.1, -8.2, -10.9, -12.5, -11.6, -11.7] bounce 17.6; horns + monks sections [-10.1, -5.0, -8.5, -11.0, -6.6, -8.6, -25.9] bounce 13 (full low mids, dark on top: deliberate contrast). Master -9.1 LUFS, correlation 0.88, 0.98 below 150 Hz. Intro per bar (LUFS): -16.7, -18.0, -15.1, -15.6, -10.9 (shamisen), -10.4, -9.7, -10.1 -> -7.3 at the smash. Pre-master peaks reached +7.8 dB on the smashes: check the dons keep their punch.

Targets (`measure_mix(..., genre="epic-japanese-trap")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-7.2, -4.4, -7.9, -10.4, -13.6, -11, -12.1] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 15-22 dB, intro growth >= 6 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Different from a faster (around 95 BPM) phrygian-dominant trap: slower, the In scale, taiko ensemble, horns and monks.
- Call and answer in space: horn left, horn right; the answer ends on the b2 'sigh'.
- Three theme moves recur (smash, bounce, collapse): give each its sound and its place in the form.

## Slowed version

Factor 0.9: long tails on shamisen, koto, shakuhachi, choirs, monks, horns, taiko and FX; bass and drums dry.

## Pitfalls

- shouted chants ('HA! HO!'): they were rejected; use horns and a monk choir
- a synthetic shamisen that sounds like a plastic string: compare it with CLAP against a transformed real guitar and a banjo/koto description
- the chant sections piling up 200-500 Hz over the voice
- horns in a note that clashes with the call (keep braams in the tonic there)

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- taiko layers: `sounds_search(category='perc', query='concert bass drum frame drum timpani mallet tom', licence='free')`
- horns: `sounds_search(category='brass', query='french horn trombone', licence='free')`
- choir: `sounds_search(category='choir', query='male voice drone', licence='free')`
- gong: `sounds_search(category='perc', query='gong', licence='free')`
- wood: `sounds_search(category='perc', query='claves woodblock rim', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
