# GTA-style synthwave / synth rock

Modern open-world-game synthwave: a pulsing, bouncing bass as the heart, wide strings and arps drenched in reverb, a round short kick, a big bright snare with a moderate gated reverb, tom fills tuned high, everything sidechained to the kick. Real Rhodes, clean guitars and strings keep it from sounding like a cheap 80s pastiche.

- **Tempo:** 100-126 BPM, typical 108.
- **Keys:** G minor, D minor.
- **Also called:** synthwave, gta, gta style, gta 6, synth rock, retrowave, outrun.

## Form (bars from 0)

Total 59 bars; at 108 BPM a bar lasts 2.222 s (about 2.2 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-12 | intro | no drums: pulsing bass, arp, strings, lots of reverb, a signature texture; impacts (sub boom ~49 Hz + crash) every 4 bars |
| 12-13 | tom_fill | 16th toms tuned high, descending, crescendo, kick on the last two notes |
| 13-29 | drop1 (**drop**) | four-on-the-floor kick, snare on 2 and 4, 16th hats accented on the off-beat 8th, cheeky bass, guitar; the main lead enters halfway |
| 29-37 | break | drums out or filtered, Rhodes and strings, the signature texture; riser made by repeating a fragment |
| 37-53 | drop2 (**drop**) | bigger: lead + real guitar solo, 80s drum fills, extra strings |
| 53-59 | outro | groove keeps going, then a hard stop on the last hit |

## Sounds by role

- **kick**: short round kick from ~93 Hz down to 44-48 Hz, -20 dB at ~90 ms, almost no click; tuned a fourth above the bass tonic
- **snare**: body ~180 Hz, very bright (4-7 kHz only ~8 dB under the total), moderate gated reverb ~250 ms
- **bass**: pulsing tonic eighths or a fast tremolo/gate, doubled, very bouncy, sidechained; tonic around 37-49 Hz with the octave
- **main sound**: a 'glass' lead: FM glass bell over a warm poly-analog layer; alternative a brassy poly lead; enters mid-drop
- **harmony**: real Rhodes, clean guitars, wide strings; arp with the top note on a bright synth fading in
- **fx**: impacts every 4 bars in the intro, a theme texture (e.g. water filling a bottle), reverse cymbals, tom fills
- **vocals**: room for a sung or rapped hook; keep 200-500 Hz scooped in drops

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick          x...x...x...x...
snare         ....x.......x...
hat           o.xoo.xoo.xoo.xo
tom_fill      oooooooooooooxxx
impact_intro  x...............
```

## Measurements and targets

Our track in this style (108 BPM, G minor, progression i-VI-iv-V) measured in the drop [-7.3, -5.0, -7.1, -10.7, -11.3, -9.9, -13.8] with 17-18 dB bounce; an analysed reference drop of the style measured [-7.9, -4.2, -7.6, -9.5, -12.9, -10.9, -13.9], bounce 16 dB, -10.2 LUFS, correlation 0.77 (lows almost mono, mids and highs wide). Intro grew from -22 to -17 dB per bar, the bass presented at -11, drops at -7, break -12.

Targets (`measure_mix(..., genre="synthwave-gta")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-7.5, -4.8, -7.3, -10.2, -12, -10.4, -13.8] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 15-22 dB, intro growth >= 5 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- The weight is all under 110 Hz in the drop: kick in 45-70, bass tonic in 20-45 with its octave in 70-110.
- The bounce can come from a fast tremolo on the bass (around 14 Hz, not on the 16th grid), not only from sidechain.
- Our drum loop was ~4 dB darker above 2 kHz than the reference: brighten hats and snare.
- Earlier game eras map to other templates: 90s underground hip hop, 80s synth pop, and the West Coast G-funk (see g-funk).

## Slowed version

Factor 0.89: long tails on lead, strings, Rhodes and textures; kick, snare body and bass dry.

## Pitfalls

- cheap preset 'retro' leads: check them against 'cheap 80s toy synth' with sound_listen
- synth toms that sound thin: layer real toms
- a dark snare: the genre needs presence at 4-7 kHz
- mids full of pads in the drop: the weight is all below 110 Hz, mids scooped

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- rhodes: `sounds_search(category='keys', query='rhodes electric piano', licence='free')`
- guitar: `sounds_search(category='guitar', query='clean electric guitar', licence='free')`
- strings: `sounds_search(category='strings', query='string section sustain', licence='free')`
- snare: `sounds_search(category='drums', role='snare', genre='synthwave', licence='free')`
- toms: `sounds_search(category='drums', query='tom', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
