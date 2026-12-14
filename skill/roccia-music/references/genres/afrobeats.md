# Afrobeats

Nigerian/Ghanaian pop groove at 100-110 BPM: a swung 16th shaker and hand-percussion bed (congas, rim, agogo/cowbell on a 3-3-2 bell line) carries the song, the kick bounces 'one ... and-of-two, three' instead of four-on-the-floor, a round syncopated sub bass leaves holes for the kick, and the hook lives on plucked, palm-muted highlife guitar and wooden mallets (balafon, kalimba) with short horn stabs. Warm, melodic, danceable, never aggressive: the groove is constant and the arrangement works by adding and removing layers.

- **Tempo:** 100-110 BPM, typical 105.
- **Keys:** F minor, G minor, A minor, C# minor, Bb major, Eb major.
- **Scale:** pentatonic melodies over the minor (or relative major) loop; chords are 7ths and 9ths (Am9, Fmaj7, G6, Em7), rarely more than four per loop; the guitar plays thirds and sixths of the chord, not power chords.
- **Also called:** afrobeat pop, afropop, afro pop, afro-pop, naija, afro fusion, afro-fusion, afrobeats highlife.

## Form (bars from 0)

Total 81 bars; at 105 BPM a bar lasts 2.286 s (about 3.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | the guitar riff alone, low-passed and opening over 4 bars, the 16th shaker and a soft pad; bar 5: congas and the bell line; last beat a short stop filled by a conga/talking-drum flam and a vocal chop |
| 8-16 | hook1 (**drop**) | full groove at once: kick 'one, and-of-two, three', clap on 2 and 4, rim on the 3-3-2 line, shaker, congas, bass; the balafon or kalimba states the hook melody and the guitar answers; horn stab on the last 8th of bars 4 and 8 |
| 16-32 | verse1 (**drop**) | space for the voice: hook instrument out, guitar riff + keys (Rhodes or organ_perc) on off-beat chords, bass simpler (root on 1, pickup on the 'a' of 2); percussion stays; bar 8: a 1-beat drop-out of kick and bass filled by the bobobo/conga fill; bars 13-16: rising shaker density and a reverse cymbal |
| 32-40 | hook2 (**drop**) | as hook1 plus a horn section (bari + tenor sax staccato, tuba an octave below) on the answers, open hat on the off-beat 8ths, choir-chop 'oh' pad behind the hook |
| 40-56 | verse2 (**drop**) | bass more syncopated (16th pickups, octave jumps), kalimba/mbira counter-line in the gaps, second guitar (archtop) doubling the riff a sixth up; bars 9-12 a 'switch': kick on 1 only, congas and shaker carry the bar; regrowth at 13 |
| 56-64 | bridge | breakdown: drums out except shaker and congas, pad and choir chops, bass filtered to sub only; bars 5-8 the bobobo drums enter as a call-and-response with the congas, a talking-drum-style tuned tom glide (bobobo or tom pitched down) on the last bar |
| 64-72 | hook3 (**drop**) | last hook, biggest: everything from hook2, the sax alto plays the hook melody an octave up, extra agogo; ends on a filled stop (horn fall + conga flam), not silence |
| 72-80 | outro | rhythm keeps going: kick, shaker, congas, guitar riff and bass; the hook instrument once more, then layers leave two by two (horns, keys, bass) |
| 80-81 | end | kick + bass on 1, a last guitar/balafon chord and one horn stab; dry ~1.5 s tail |

## Sounds by role

- **kick**: short round kick tuned to the tonic (about F1-A1), 250-350 ms, soft click; not a trap kick and not a long 808 boom
- **snare**: clap (real hand claps layered, small room) on 2 and 4, plus a dry rim/cross-stick that plays the 3-3-2 line
- **bass**: round syncopated sub bass: bass_finger_bb (real low B string) or bass_flatwound for warmth, layered with a sine sub (sh2_sub or jupiter_bass) high-cut at 120 Hz; short notes with gaps for the kick, slides of 1-2 semitones into the root; tuba_staccato as a highlife alternative
- **main sound**: the highlife pluck: palm-muted single-note guitar riff in thirds/sixths (guitar_gretsch_mute, eguitar_palm_mute above E4 for tighter plucks), doubled or answered by balafon_hard / kalimba / marimba playing the hook melody
- **harmony**: off-beat chords on Rhodes, organ_perc or piano_bright (7ths and 9ths), a soft juno_pad or jupiter_pad under the hook, guitar_archtop for warm doubles; horn section stabs from sax_baritone_staccato + sax_tenor_staccato + tuba_staccato (trumpet_stac on top in the last hook); sax_alto for a melodic answer
- **percussion**: latin_perc_kit (63 conga open, 62 conga muted, 64 tumba, 56 cowbell, 67/68 agogo, 75 claves, 70/82 shaker strokes), latin_perc_extras (64 egg shaker, 60/62 maracas), cabasa (69/70 alternated 16ths), the Gogodze Phu bobobo drums for West African fills, the PhISEM sekere/cabasa voice (synth/voices/phisem.py) for 16th beds that never repeat
- **fx**: reverse cymbals into hooks, short noise risers, choir chops (vox_chop_choir_oh / ah) as pads and stabs, a downlifter at the bridge; stops always filled by a percussion flam or a horn fall
- **vocals**: built for a sung hook and rap/sung verses: verses free of the hook instrument, 1-4 kHz kept clear under the voice

## Instruments in the catalog (`instrument_render`)

| role | first choice | alternatives |
|---|---|---|
| hook guitar | `guitar_gretsch_mute` | `eguitar_palm_mute` (tighter, above E4), `guitar_archtop` (warm double), `jazz_guitar` |
| hook mallets | `balafon_hard` | `balafon`, `balafon_soft`, `kalimba`, `mbira`, `marimba` |
| bass | `bass_finger_bb` + `sh2_sub` | `bass_flatwound`, `jupiter_bass`, `tuba_staccato` (highlife) |
| keys | `rhodes` | `organ_perc`, `piano_bright`, `jx_keys` |
| pad | `juno_pad` | `jupiter_pad`, `vox_chop_choir_oh`, `vox_chop_choir_ah` |
| horns | `sax_baritone_staccato` + `sax_tenor_staccato` + `tuba_staccato` | `trumpet_stac`, `sax_alto` (melody), `trombone_fall` (stop fills) |
| percussion | `latin_perc_kit` + `cabasa` | `latin_perc_extras`, `hihat_phat` (open hat on the off-beat) |

Percussion kits are played untransposed on their GM keys (see each entry's notes). CC BY 4.0 entries (`eguitar_palm_mute`, `piano_bright`, the `vox_chop_choir_*` chops) need their credit line in the delivery; the rest are CC0 / Unlicense.

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick         x.....x.x.......
kick_hook    x.....x.x.....x.
clap         ....x.......x...
rim          x..x..x...x.x...
shaker       goxogoxogoxogoxo
hat          ..x...x...x...x.
conga_open   ......x...x..x..
conga_muted  ..g.g.......g...
tumba        ...............x
bell         x.x.xx.x.x.xx.x.
bobobo_fill  ..........x.xoxx
```

`rim` is the 3-3-2 + 2 line (it doubles as the clave); `bell` is the agogo/cowbell part (alternate high and low agogo, about 8 dB under the clap); `bobobo_fill` closes every 4th bar and the stops.

## Measurements and targets

Not yet measured on a track made with this method: the numbers below are a starting estimate from the genre's balance (a sub bass around 45-70 Hz, a short kick, a percussion-rich top, soft mids for the voice), between the G-funk and synthwave measurements. Measure the first afrobeats track with `measure_mix` and replace them with the measured values (as the other templates do); until then the band tolerance is a wider 3 dB.

Targets (`measure_mix(..., genre="afrobeats")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-11, -4.8, -6.8, -9.8, -10.2, -9.0, -12.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 14-22 dB, intro growth >= 6 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Swing is the genre: delay the 2nd and 4th 16th of every beat by about 0.08-0.12 step (fractional steps), on shaker, congas, hats and guitar alike; kick and clap stay on the grid. Humanize velocity, not timing, on the shaker.
- Harmony: loops of 2-4 chords, one per bar. Minor: i9 | bVImaj7 | bVII6 | v7 (Am9 Fmaj7 G6 Em7). Major: Imaj7 | vi7 | ii7 | V (Bbmaj7 Gm7 Cm7 F). A vamp on i9 | iv9 works for verses.
- Highlife guitar: a 1-bar riff of 16th plucks on the chord's 3rd and 5th (or 3rd and root an octave up), every note short (palm-muted), accents on the off-beats; a second guitar a sixth above in verse 2. Leave the downbeat of bar 1 empty for the kick.
- Bass: root on 1, a short note on the 'and' of 2 with the kick, a pickup 16th before 3 or before the next bar; slides 1-2 semitones into the root; never on every 8th.
- Percussion is arranged like an instrument: shaker + bell from the intro, congas from bar 5, bobobo only in fills and the bridge; percussion bus panned wide (congas 30% left, bell 25% right, shaker centre-right), drums bus centre.
- Horns: 2-3 note stabs in octaves (tuba, bari, tenor), on the last 8th before a downbeat or answering the hook; a trombone_fall fills a stop.
- PhISEM voice for beds that never machine-gun: kind sekere or cabasa, step 0.25, humanize 0.1; the `cabasa_hiss` preset is a good start.
- Optional colour: one log-drum accent (amapiano crossover) every 4 bars in the last hook, never as the bass.

## Slowed version

Factor 0.88: longer tails on guitar, balafon/kalimba, pad, horns and choir chops; kick, bass and shaker dry; keep the shaker audible or the groove dies.

## Pitfalls

- four-on-the-floor kick: that is afro house; afrobeats bounces on 'one, and-of-two, three'
- a straight, machine-gun shaker: swing the 16ths (the 2nd and 4th 16th of each beat late by about 0.1 step) and vary velocity, or use cabasa / PhISEM round robins
- a trap 808 with long boom and hard glides: the bass is short, round and leaves the kick alone
- amapiano log drum as the main bass: different genre; at most one log-drum accent per 4 bars
- distorted or power-chord guitar: highlife guitar is clean, muted, in thirds and sixths
- too many melodic layers at once: one hook instrument, one guitar, one keys part; horns only as short stabs
- dark, minor-only cinematic harmony and big hall reverbs: keep it warm, close and dry-ish

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- shaker: `sounds_search(category='drums', role='shaker', genre='afrobeats', licence='free')`
- congas: `sounds_search(category='drums', role='hand_drum', genre='afrobeats', licence='free')`
- bell: `sounds_search(category='drums', query='agogo cowbell', genre='afrobeats', licence='free')`
- rim: `sounds_search(category='drums', role='rim', genre='afrobeats', licence='free')`
- clap: `sounds_search(category='drums', role='clap', genre='afrobeats', licence='free')`
- bobobo: `sounds_search(category='world', query='bobobo', genre='afrobeats', licence='free')`
- kick: `sounds_search(category='drums', role='kick', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
