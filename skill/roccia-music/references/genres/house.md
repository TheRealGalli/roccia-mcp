# House

House at 118-128 BPM: kick on every beat, clap on 2 and 4, open hat on every offbeat, a bass that answers the kick and short syncopated chords (piano, organ or poly synth). It moves by adding and removing parts every eight or sixteen bars.

- **Tempo:** 118-128 BPM, typical 124.
- **Keys:** A minor, F minor, G minor, D minor, C minor. Minor sevenths and ninths moved in parallel: i7 - bVI maj7 - iv7 - v7, or two chords for the whole track; the bass stays on root, fifth and octave.
- **Also called:** house music, deep house, tech house, piano house, french house, soulful house, classic house.

## Form (bars from 0)

Total 96 bars; at 124 BPM a bar lasts 1.935 s (about 3.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-16 | intro | kick and hats, percussion from bar 9; easy to mix in |
| 16-32 | groove | clap and bass enter, chords filtered and quiet |
| 32-48 | drop1 (**drop**) | chords open, bass complete, open hat on every offbeat, soft cymbal on bar 1 |
| 48-64 | break | no kick: chords or voice with reverb, bass out or held; the filter opens over the last eight bars, clap roll at the end |
| 64-80 | drop2 (**drop**) | everything back with one new part (a short motif, a second percussion, an octave of the chords) |
| 80-96 | outro | chords and bass leave in turn, drums stay for the next record |

## Sounds by role

- **kick**: round 909-style kick with a short tail, tuned near the root; nothing else plays below it on the beat
- **bass**: short synth bass or picked bass on the offbeats and 16ths between the kicks, root and octave, 50-100 Hz
- **main sound**: the chord stab: piano, organ or poly synth with a quick decay, always the same rhythm; the hook is the rhythm more than the notes
- **harmony**: a soft pad or strings under the stabs in the breaks and in the last drop
- **fx**: noise riser, reversed cymbal, filter sweeps on the chords
- **vocals**: short sung phrase repeated; chop it on the offbeats, long delay in the breaks

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick           x...x...x...x...
clap           ....x.......x...
hat            g.g.g.g.g.g.g.g.
hat_open       ..o...o...o...o.
shaker         gogogogogogogogo
rim            ...o..o....o..o.
clap_roll_end  ....x...x.x.xxxx
chord_rhythm   x..x..x...x..x..
bass_rhythm    ..x...x..xx...x.
```

## Measurements and targets

**Derived, not measured.** No finished track of ours defines this template yet. Average of the `acid-house` and `uk-garage` bands, rounded to half a dB on the lighter side in the mids, because there is no 303. Both of those are themselves starting points and not measured tracks, so this one is a second-hand estimate: tolerance 3 dB. Replace them with the measured drop sections of the first track the user approves, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="house")` checks them): integrated -10.0 to -7.5 LUFS, true peak <= -1.0 dBTP, drop bands [-11, -5, -7, -10, -10, -8.5, -12.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 15-25 dB, intro growth >= 6 dB. Master preset: -8.5 LUFS, ceiling -1.0 dBTP.

## Tips

- The groove is kick against bass: write the bass only in the holes the kick leaves.
- Swing the 16ths a little (52-56%); the 8th offbeat stays straight.
- Deep house: minor ninths, softer kick, 118-122 BPM. Tech house: drier, less harmony, a bass riff as the hook, 125-128. French house: a looped disco bar through a moving filter.

## Slowed version

Only if the user asks for one. Factor 0.89: deeper and warmer; keep the kick dry and check that it does not go under 40 Hz. Below 0.85 the four-on-the-floor drags.

## Pitfalls

- a long 808 under a four-on-the-floor kick: the lows never breathe; short bass between the kicks
- all the parts in from bar 1: the genre lives on entrances and exits
- chords with bass notes inside: leave everything under 150 Hz to kick and bass
- hats at one velocity: accent the offbeat, keep the 16ths as ghosts with a little swing

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`.

- kick: `sounds_search(category='drums', role='kick', query='909', licence='free')`
- clap: `sounds_search(category='drums', role='clap', query='909 clap', licence='free')`
- hat_open: `sounds_search(category='drums', role='hihat', query='909 open hat', licence='free')`
- bass: `sounds_search(category='bass', query='juno bass', licence='free')`
- main_sound: `sounds_search(category='keys', query='piano', licence='free')`
- organ: `sounds_search(category='keys', query='organ', licence='free')`
- plate: `sounds_search(category='ir', query='plate', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
