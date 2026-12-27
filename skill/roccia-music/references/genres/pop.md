# Pop

Modern pop song at 90-124 BPM around a sung melody: plain drums (backbeat on 2 and 4), four clear chords, warm bass on the roots, piano or poly synth, and a chorus that opens in register, width and number of parts. Every section must lead to the chorus.

- **Tempo:** 90-124 BPM, typical 104.
- **Keys:** C major, G major, A minor, D major, E minor. Major or natural minor, triads and few sevenths: I - V - vi - IV, vi - IV - I - V, I - vi - IV - V. The melody ends its phrases on the chord notes.
- **Also called:** pop music, pop song, pop italiano, italian pop, electropop, dance pop, modern pop, radio pop.

## Form (bars from 0)

Total 104 bars; at 104 BPM a bar lasts 2.308 s (about 4.0 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | the chorus chords or the hook on one instrument |
| 4-20 | verse1 | piano or pad, light drums from bar 9, bass simple; the melody low and close to speech |
| 20-28 | prechorus | chords move faster, drums thin out or build, the melody climbs; half a bar of silence at the end |
| 28-44 | chorus1 (**drop**) | full drums, bass, wide chords, the highest and simplest melody; hook in the first two bars |
| 44-52 | verse2 | shorter, with the bass and one new sound |
| 52-60 | prechorus2 | as the first, with one more part |
| 60-76 | chorus2 (**drop**) | as the first chorus with a counter line or an octave above |
| 76-84 | bridge | other chords, few parts; the only place where the song surprises |
| 84-100 | chorus3 (**drop**) | the largest: doubled voices, extra percussion; end on the hook |
| 100-104 | outro | the intro again, or a dry stop |

## Sounds by role

- **kick**: short, round, soft attack; three or four hits in a bar
- **snare**: clap and snare together on 2 and 4, bright and short
- **bass**: electric or synth bass on the chord roots, one octave, with one passing note before the change
- **main sound**: the voice. While there is no voice, a clean lead (pluck, synth, piano) plays the sung melody
- **harmony**: piano or poly synth in the middle, pad behind it in the choruses only
- **fx**: reversed cymbal into the chorus, a riser, a soft impact on bar 1
- **vocals**: leave 1-4 kHz to the voice: chords and lead step back when it sings

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick             x.....x.x.......
                 x.....x.x.x.....
clap             ....x.......x...
hat              x.o.x.o.x.o.x.o.
kick_4x4_chorus  x...x...x...x...
hat_open         ..............o.
tambourine       ..o...o...o...o.
tom_fill         ........o.o.x.xx
bass_rhythm      x.....x.x.......
```

## Measurements and targets

**Derived, not measured.** No finished track of ours defines this template yet. Average of the `city-pop` and `afrobeats` bands, rounded to half a dB: the first gives the song balance, the second the deeper low end of modern productions. Both are starting points and not measured tracks, so this one is a second-hand estimate: tolerance 3 dB. Replace them with the measured drop sections of the first track the user approves, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="pop")` checks them): integrated -11.0 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-13, -5.5, -6.5, -9, -10, -8.5, -12.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 13-23 dB, intro growth >= 4 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Write or keep the sung melody first, then the chords that hold it, then the drums.
- Repeat the hook at least three times in a chorus; change one note or one word the last time.
- Check the song on piano and voice alone: if it does not work there, more sounds do not help.

## Slowed version

Only if the user asks for one. Factor 0.87: longer reverb on voice, piano and lead; drums and bass dry.

## Pitfalls

- a chorus that is only louder: it needs a higher melody, more width and one more part than the verse
- seventh and ninth chords everywhere: that is city pop or neo soul
- lead and chords as loud as the voice: the song is the voice
- eight sounds in the verse: two or three, the rest arrives with the chorus

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`.

- kick: `sounds_search(category='drums', role='kick', query='kick', licence='free')`
- snare: `sounds_search(category='drums', role='snare', query='snare', licence='free')`
- clap: `sounds_search(category='drums', role='clap', query='clap', licence='free')`
- harmony: `sounds_search(category='keys', query='piano', licence='free')`
- bass: `sounds_search(category='bass', query='bass finger', licence='free')`
- lead: `sounds_search(category='synth', query='pluck', licence='free')`
- reverse_cymbal: `sounds_search(category='fx', query='reverse cymbal', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
