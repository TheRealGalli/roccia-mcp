# Techno

Techno at 128-145 BPM: a heavy kick on every beat with a low rumble behind it, 16th hats, offbeat bass or a rolling low line, and one short synth figure that repeats while its filter, decay and space change. Little harmony, dark, dry, long tension.

- **Tempo:** 128-145 BPM, typical 134.
- **Keys:** A minor, F minor, G minor, E minor, D phrygian. One minor centre for the whole track; root, b2, minor 3rd and fifth. A chord change is an event and not the rule.
- **Also called:** melodic techno, hard techno, peak time techno, detroit techno, industrial techno, warehouse techno.

## Form (bars from 0)

Total 128 bars; at 134 BPM a bar lasts 1.791 s (about 3.8 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-16 | intro | kick alone or filtered, hats after eight bars |
| 16-32 | groove | low line and 16th hats, the figure almost closed by the filter |
| 32-64 | drop1 (**drop**) | figure open, clap on the last beat of the bar or on 2 and 4, a new percussion every eight bars |
| 64-80 | break | no kick: the figure with long reverb and delay, a pad on the root, noise rising; two beats of silence at the end |
| 80-112 | drop2 (**drop**) | the heaviest section: ride or open hats on every offbeat, figure at its brightest, kick saturated |
| 112-128 | outro | the figure closes, then hats, then only the kick |

## Sounds by role

- **kick**: long, saturated kick around 45-55 Hz; its reverb, low-passed and ducked, makes the rumble
- **bass**: offbeat sub or 16ths under the kick's tail, one note, sidechained hard
- **main sound**: one or two bars of mono synth stab (short decay, resonant filter): 2-4 notes, automated and never rewritten
- **harmony**: a dark pad or drone on the root, mostly in the breaks
- **fx**: noise sweeps, metallic hits with long reverb, reversed kicks
- **vocals**: rare: one word or one breath, repeated with delay

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick            x...x...x...x...
clap            ............x...
hat             gogogogogogogogo
hat_open        ..o...o...o...o.
ride            o.o.o.o.o.o.o.o.
rim             ...o......o..o..
snare_roll_end  o...o.o.oooooooo
bass_rhythm     ..x...x...x...x.
stab_rhythm     ...x......x.....
```

## Measurements and targets

**Derived, not measured.** No finished track of ours defines this template yet. Average of the `acid-house` bands and those of `hardtekk`, rounded to half a dB, because a techno kick weighs between the two. The `acid-house` half is itself a starting point and not a measured track: tolerance 3 dB. Replace them with the measured drop sections of the first track the user approves, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="techno")` checks them): integrated -10.0 to -7.5 LUFS, true peak <= -1.0 dBTP, drop bands [-9, -5, -7, -10, -10.5, -9, -12.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 15-25 dB, intro growth >= 6 dB. Master preset: -8.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Automate the figure (cutoff, decay, delay send) over 16-32 bars: this is the arrangement.
- Add or remove one thing every eight bars.
- Melodic techno: 122-128 BPM, a minor arpeggio and wide pads in the break. Hard techno: 145 BPM and more, kick distorted, less of everything else.

## Slowed version

Only if the user asks for one. Factor 0.88: it becomes slow and heavy; keep kick and low line dry, longer delay on the figure.

## Pitfalls

- a melody that develops: the figure repeats, the sound develops
- a bass note on the kick: the low line lives between the kicks or behind a hard sidechain
- big major chords and trance supersaws, unless the user asks for melodic techno
- a rumble in stereo: keep everything below 150 Hz in mono

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`.

- kick: `sounds_search(category='drums', role='kick', query='hard kick', licence='free')`
- clap: `sounds_search(category='drums', role='clap', query='909 clap', licence='free')`
- hat: `sounds_search(category='drums', role='hihat', query='909', licence='free')`
- main_sound: `sounds_search(category='synth', query='jd techno', licence='free')`
- bass: `sounds_search(category='bass', query='bass', licence='free')`
- pad: `sounds_search(category='synth', query='dark pad', licence='free')`
- plate: `sounds_search(category='ir', query='plate', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
