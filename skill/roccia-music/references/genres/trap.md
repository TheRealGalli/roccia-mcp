# Trap

Trap at 130-160 BPM felt at half time: one hard snare or clap on beat 3, an 808 that is bass and melody at once, closed hats running in 8ths with short rolls, and a small dark figure (bells, piano, pluck or flute) over one long pad. Few parts, each with its own place: the beat leaves the middle free for the voice.

- **Tempo:** 130-160 BPM, typical 142.
- **Keys:** C minor, F minor, D minor, E minor, G minor. Natural minor; the b6 and the raised 7th (harmonic minor) for tension, the b2 for a darker turn. One or two chords every four bars are enough: i - i - bVI - v, or i - bVI.
- **Also called:** trap beat, trap music, atlanta trap, melodic trap, dark trap, trap type beat.

## Form (bars from 0)

Total 84 bars; at 142 BPM a bar lasts 1.690 s (about 2.4 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | the main figure alone, filtered or an octave down, pad under it; last beat empty before the drop |
| 8-24 | hook (**drop**) | kick, 808, snare on beat 3, hats in 8ths with a roll every second bar, main figure, pad; soft cymbal on bar 1; the last bar drops the kick or the 808 for two beats |
| 24-40 | verse | the same drums, the main figure thinner (every second bar or an octave down) to leave room for the voice; bring one answer sound in at bar 9 |
| 40-56 | hook2 (**drop**) | all parts, more hat rolls, open hat on the last 8th of the bar, an octave layer on the figure |
| 56-64 | bridge | no kick and no 808: figure, pad and filtered hats; riser or reversed cymbal on the last bar |
| 64-80 | hook3 (**drop**) | the fullest: 808 slides, extra ghost snare before the bar line, counter line above the figure |
| 80-84 | outro | figure and pad, the 808 rings out |

## Sounds by role

- **kick**: short and hard, tuned to the 808 or a fifth above it; it only adds the attack, the 808 is the weight
- **snare**: hard snare layered with a clap on beat 3 (step 8); a quiet ghost before the bar line now and then
- **bass**: 808 between F1 and E2 (44-82 Hz; on C1 the sub swamps, see `horror-drill`), clean or lightly saturated so that phones hear it; notes on the kick, slides of an octave or a fifth at the end of a phrase; one note at a time, each cut by the next
- **main sound**: one short figure of 3-6 notes on bells, felt piano, pluck, flute or guitar; dry enough to stay close, a long dark reverb behind it
- **harmony**: dark pad or strings holding one chord per bar or per two bars, high-passed around 200 Hz
- **fx**: reversed cymbal, riser, vinyl stop; one or two per section
- **vocals**: rap or melodic voice in the middle: keep the figure away from 500 Hz-2 kHz while the voice sings

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick          x.....x...x.....
              x.....x...x..x..
snare         ........x.......
snare_ghost   ........x......g
hat           x.x.x.x.x.x.x.x.
              x.x.x.xxx.x.x.x.
hat_open      ..............o.
hat_roll_end  x.x.x.x.x.x.ooxx
bass_rhythm   x.....x...x.....
```

## Measurements and targets

**Derived, not measured.** No finished track of ours defines this template yet. Average of the drop bands measured on our `horror-drill` and `epic-japanese-trap` tracks (half-time 808 music with the same low end), rounded to half a dB. Loudness and bounce ranges are theirs too. Replace them with the measured drop sections of the first track the user approves, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="trap")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-8, -5, -7, -10, -11.5, -11.5, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 15-22 dB, intro growth >= 6 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Write the 808 first, on the kick, then the figure: the 808 line is half of the melody.
- Hats: 8ths as the floor, then one 16th or 32nd roll that rises or falls in level into beat 3 or into the next bar.
- A change every four bars (one part out, one roll, one octave) is enough: the loop is the point.
- For rage or hyper sounds keep the drums and replace the figure with a wide distorted synth; for a sad piano trap keep only piano, 808 and drums.

## Slowed version

Only if the user asks for one. Factor 0.88: long tails on the figure and the pad, 808 and drums dry; the 808 also drops in pitch: check that its root stays above 40 Hz.

## Pitfalls

- snare on beats 2 and 4 at 140 BPM: it turns into fast hip hop; the snare is on beat 3 (step 8)
- 808 notes that overlap: the low end smears. Each note is cut by the next one
- an 808 and a kick with the same loudness in the same moment without sidechain: one of the two must lead
- hat rolls in every bar: a roll is an accent, one every two or four bars
- three or four melodies at once: one figure, one answer, one pad

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`.

- kick: `sounds_search(category='drums', role='kick', query='roccia kick', licence='free')`
- snare: `sounds_search(category='drums', role='snare', query='roccia snare', licence='free')`
- clap: `sounds_search(category='drums', role='clap', query='roccia clap', licence='free')`
- hat: `sounds_search(category='drums', role='hihat', query='roccia hat', licence='free')`
- bass: `sounds_search(category='bass', query='808', licence='free')`
- main_sound: `sounds_search(category='keys', query='bell', licence='free')`
- pad: `sounds_search(category='synth', query='dark pad', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
