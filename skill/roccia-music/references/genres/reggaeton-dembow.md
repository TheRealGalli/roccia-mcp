# Reggaeton (dembow)

Latin urban music on the dembow riddim: a four-on-the-floor kick under a snare that answers on the 'and' of 1 and the 'a' of 2 (steps 3-6-11-14), at 88-100 BPM. The groove is everything: a tight 808-style kick and snare, real hand percussion on top (guiro, bongos, shaker, timbale fills), a sub/808 that locks to the kick, a warm pad or plucked chord in tresillo (3-3-2) rhythm over a four-chord minor loop, and vocal chops for the hook. Built for a sung or rapped topline: the beat stays simple and leaves the mids open.

- **Tempo:** 88-100 BPM, typical 94.
- **Keys:** A minor, C# minor, F# minor, G minor, B minor (natural minor; loops i-VI-III-VII or i-iv-VI-V, the major V only at turnarounds).
- **Also called:** reggaeton, dembow, perreo, reggaeton dembow, latin urban, urbano latino, neoperreo.

## Form (bars from 0)

Total 73 bars; at 94 BPM a bar lasts 2.553 s (about 3.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | jupiter_pad chords low-passed and opening, vox chop motif alone (vox_chop_choir_oh), guiro long scrapes on beats 1 and 3; bar 4: filtered dembow (kick and snare high-passed) and a timbale fill or a reversed chop into the verse |
| 4-20 | verse1 (**drop**) | full dembow: kick on every quarter, snare+clap on 3-6-11-14, 8th hats, cabasa 16ths, 808/sub on the kick with chord roots; pad chords sustained, very light; bongo or muted conga answers every 2 bars; at bar 8 a one-beat drop-out (drums stop on the last beat, filled by a vox chop stab); last bar timbale fill |
| 20-24 | pre1 | pre-chorus: kick only on beat 1, snare in 8ths then 16ths (roll) over the last 2 bars, pad opens, a riser or reversed pad; last beat silent except the pickup chop |
| 24-32 | chorus1 (**drop**) | the hook: crash + vox chop melody (vox_chop_choir_ah, tresillo rhythm), jd_pad stabs on 3-3-2 doubling the chords, sh2_bass line in tresillo over the 808, open hat on the 'and' of 4, bongos and guiro fuller |
| 32-40 | verse2 (**drop**) | variation of the riddim (kick variant with the extra 'pickup' kick, snare ghost before beat 3), pad an octave up and thinner, cowbell or claves from the latin kit on the clave rhythm; perreo energy: keep it sparse under the vocal |
| 40-44 | pre2 | as pre1, shorter riser; end on a full stop (half a beat of silence) before the chorus |
| 44-52 | chorus2 (**drop**) | as chorus1 plus a second chop layer an octave up (vox_chop_choir_ee, quiet) and palmas (palmas_castanets 60) doubling the snare |
| 52-60 | bridge | the break: drums out except guiro and a filtered kick on 1; pad alone with slowed chops (vox_chop_choir_fx_kit keys 66-70), the 808 long on the tonic; bars 5-8: the dembow comes back high-passed and opens; last bar a timbale roll |
| 60-68 | final (**drop**) | last chorus, the fullest: every layer, chops doubled, an extra 16th shaker, crash on bar 1 and 5 |
| 68-72 | outro | the riddim keeps running while layers leave (pad, then bass, then percussion); the vox chop motif from the intro returns |
| 72-73 | end | one hit on beat 1: kick, 808 on the tonic, a last chop and a pad chord; dry stop after ~1.5 s |

## Sounds by role

- **kick**: short tight 808-style kick tuned to the tonic (A1 for A minor), 150-250 ms, a clear click: DaisySP drum voice preset 808_boom (or 909_kick for more punch) shaped in the drum factory as role kick
- **snare**: the dembow snare: short crisp 808-style snare (drum voices snare_analog or snare_synth_crack, 120-180 ms) layered with a real clap (palmas_castanets key 60) and a rim; this layer IS the genre, keep it bright and dry
- **bass**: 808 sub (drum factory synth role 808, or 808_boom with a long decay) on the kick hits playing the chord roots, mono, light saturation above 100 Hz, short glides only at turnarounds; in choruses sh2_bass (filter opens with velocity) plays a tresillo line above it, high-passed at ~70 Hz so the 808 owns the sub
- **main sound**: the vox chop hook: vox_chop_choir_ah / vox_chop_choir_oh played as short rhythmic notes in tresillo or offbeat 8ths on the chord tones, light pitch glide, short plate; the fx kit (vox_chop_choir_fx_kit) for stabs, pickups and slowed/chipmunk ear candy
- **harmony**: jupiter_pad warm sustained chords (start them slightly early: slow attack) in verses; jd_pad (lush, swelling) or jd_pluck/jupiter_keys for stabs in tresillo in choruses; for the romantic side a nylon_guitar or piano arpeggio instead of the pad
- **percussion**: latin_perc_kit: guiro long (74) on beats 1 and 3 and guiro short (73) on offbeats, bongo high/low (60/61) answers, conga muted/open (62/63), cowbell (56) and claves (75) in variations; cabasa (69/70 alternating) for 16ths; latin_perc_extras maracas (60/62) and egg shaker (64); timbales are not sampled in the pack: build them with the drum factory role tom or perc tuned high (about E4 and A4) with a rim layer, or the drum voices fm_drum (low fm_amount, decay 0.2)
- **fx**: crash on section starts, reversed pad or reversed chop into choruses, white-noise riser in the pre-chorus, a sub drop on the chorus downbeat, a filter sweep (high-pass) on the drums in the intro and bridge
- **vocals**: built for a topline: verses keep 500 Hz-3 kHz light (pad low, few chops); the chop hook answers the vocal in the chorus instead of fighting it

Catalog instruments used (ids for `instruments_list` / `instrument_render`): `jupiter_pad`, `jd_pad`, `jd_pluck`, `jupiter_keys`, `sh2_bass`, `vox_chop_choir_ah`, `vox_chop_choir_oh`, `vox_chop_choir_ee`, `vox_chop_choir_fx_kit`, `latin_perc_kit`, `latin_perc_extras`, `palmas_castanets`, `cabasa`, `hihat_phat` (real hats for a more organic kit), `nylon_guitar` and `piano` for the romantic variant. Drums from the drum factory (roles kick, snare, clap, 808, tom, perc) and the DaisySP drum voices (presets 808_boom, 909_kick, snare_analog, snare_synth_crack, hat_closed, hat_open).

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick           x...x...x...x...
kick_variant   x...x...x..ox...
snare          ...x..x....x..x.
snare_variant  ...x..x.g..x..x.
clap           ...x..x....x..x.
hat            o.o.o.o.o.o.o.o.
hat_chorus     o.x.o.x.o.x.o.xo
cabasa         xgogxgogxgogxgog
guiro          x.......x.......
bongo          ......o.o.....oo
rim_intro      ...x..x....x..x.
pre_roll       x...............
               x.x.x.x.x.x.x.x.
               xxxxxxxxxxxxxxxx
timbale_fill   ........x.oxx.xx
```

The snare line is the dembow itself (the 3+3+2 answer to the four-on-the-floor kick, felt as "boom-ch-boom-chick"): never move it. Variation lives in the kick (the extra step-11 pickup), ghost snares, the percussion and drop-outs. `pre_roll` is bar by bar over the 4-bar pre-chorus (the third row for the last bar, or its second half). The cabasa alternates strokes 69/70 on every 16th; accents (x) on the beat.

## Measurements and targets

Starting targets, not yet measured on a track made with this method: estimated from the drop balance of our 808-driven templates (g-funk, synthwave-gta, drift-phonk) and from how commercial reggaeton sits (loud, sub-heavy, a bright crisp snare, mids left to the voice). The 808 on the tonic (A1-C#2, 55-69 Hz) makes 45-70 Hz the strongest band; 2k+ is brighter than g-funk because of the snare, hats and shakers. Replace these numbers with the measurements of the first track judged good by ear.

Targets (`measure_mix(..., genre="reggaeton-dembow")` checks them): integrated -10.0 to -7.5 LUFS, true peak <= -1.0 dBTP, drop bands [-10, -4.5, -7, -10, -11, -8.5, -12.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3 dB, bounce 16-24 dB, intro growth >= 6 dB. Master preset: -8.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony: one loop for the whole song, two bars per chord or one, e.g. Am | F | C | G or Am | Dm | F | E (in C# minor: C#m A E B). Voice the pad around C3-G4; jd_pad swells, so start chords a 16th early.
- Tresillo everywhere above the drums: chords, sh2_bass and chops on steps 0, 3, 6 (and 8, 11, 14 in the second half) lock with the snare and make the bounce.
- The 808 follows the kick: a root on each beat 1 and 3, or on every kick in choruses; tune the kick to the same tonic so they do not beat.
- Hand percussion is what makes it alive: guiro long on 1 and 3, bongo answers every 2 bars, a timbale fill in the last bar of each 8; nudge the hand parts a few ms late and vary velocity, keep the drum machine on the grid.
- Drop-outs are the arrangement: one beat of silence before a chorus or at bar 8 of a verse, filled by a chop stab (vox_chop_choir_fx_kit 36-45) or a reversed pad.
- The hook can be a chop melody of 3-5 notes on chord tones; double it an octave up in the last chorus.

## Slowed version

Factor 0.88: the classic 'slowed + reverb' reggaeton edit: long plate on the chops and pad, a little on the snare; 808, kick and percussion dry.

## Pitfalls

- a muddy or long kick: the dembow needs a short tight kick that leaves room for the 808
- swing on the dembow: keep the 16ths straight; humanise only the hand percussion (a few ms, varied velocity)
- a soft or reverberant snare: the 3-6-11-14 snare must crack and stay dry
- machine-gun percussion: alternate cabasa strokes and round robins, vary velocities
- a busy pad or chop line under the verse vocal: thin it, move it up, or drop it
- harmony that wanders: one four-chord loop for the whole track, colour comes from arrangement and percussion
- an 808 and sh2_bass fighting below 100 Hz: high-pass the synth bass when they play together

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- clap: `sounds_search(category='drums', role='clap', licence='free')`
- snare: `sounds_search(category='drums', role='snare', licence='free')`
- guiro: `sounds_search(category='perc', query='guiro', licence='free')`
- bongo: `sounds_search(category='perc', query='bongo conga', licence='free')`
- shaker: `sounds_search(category='perc', query='shaker cabasa maracas', licence='free')`
- vocal_chop: `sounds_search(category='vocal', query='vocal chop', licence='free')`

The vox chops (VocalSet) are CC BY 4.0 and need their credit line shown with the track: read `credit` in the catalog entry.

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
