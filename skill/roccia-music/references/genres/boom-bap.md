# Boom bap

East Coast sample-based hip hop: a hard, swung drum break (a big punchy kick and a cracking snare on 2 and 4, loose 8th or 16th hats pushed late by MPC-style swing), a chopped crate sample (piano, guitar comp, organ or a classical phrase) looped in 1-2 bar cycles, a round dead-string or upright bass that follows the sample's roots, and short horn stabs, all glued by tape, vinyl dust and a small room. The drums are the loudest thing after the voice; the sample is filtered and sits behind them. Built for rap: verses leave 1-4 kHz to the MC, the hook adds a layer instead of a new song.

- **Tempo:** 86-96 BPM, typical 90.
- **Keys:** A minor, D minor, F minor, G minor, C minor, E dorian.
- **Scale:** minor or dorian loops of 2-4 chords voiced as 7ths, 9ths and 11ths (Am9, Dm9, Fmaj7, E7#9); the harmony usually comes from the sample, so the bass follows the sample's roots and the key of the chop decides the key of the track.
- **Also called:** boom bap, boombap, boom-bap hip hop, 90s hip hop, golden era, golden age hip hop, east coast, jazz rap, dusty hip hop, crate digging beat.

## Form (bars from 0)

Total 89 bars; at 90 BPM a bar lasts 2.667 s (about 4.0 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | the chop alone, low-passed (~800 Hz opening to full over 4 bars) with vinyl hiss; bar 5: hats and a rim, the bass enters filtered; last beat cut to silence except a reversed crash or a vocal/horn stab (the classic 'drop the beat' gap) |
| 8-24 | verse1 (**drop**) | full break at once: kick pattern A, snare on 2 and 4 with ghosts, swung 8th hats; the chop (2-bar loop) high-passed ~150 Hz behind the drums; bass follows the chop roots with short notes; bar 8 and bar 16: kick drops for 1 beat or a turnaround fill (snare/tom flam); nothing new on top so the rap has room |
| 24-32 | hook1 (**drop**) | same loop plus one layer: horn stabs (sax_baritone_staccato + sax_tenor_staccato or trumpet_muted) on the 'and' of 4, or organ_perc off-beat chords, or a choir chop; open hat on the last 8th of every 2nd bar; kick pattern B |
| 32-48 | verse2 (**drop**) | a second chop from the same source (the B-section of the sample: another bar, or the same bar re-sequenced); bass busier (octave jumps, 16th pickups into the root); bars 9-12 a 'switch': drums cut to kick + rim only or the chop alone filtered, then the full break back at 13 with a crash |
| 48-56 | hook2 (**drop**) | as hook1 plus the organ_drawbar pad under the loop and 16th hats; the last bar is a filled stop: the beat drops for 2 beats, a horn fall or a reversed chop fills it |
| 56-64 | break | beat break / instrumental verse: the chop plays the whole phrase unlooped (or another crate phrase), the drums change to the brush or rods kit with ride, the bass plays a short walking line on upright_pizz_meat; bars 5-8 bring the main break back in under a riser of vinyl noise |
| 64-80 | verse3 (**drop**) | verse1 pattern with kick pattern C and the stabs answering the rap every 4 bars; last 2 bars thinning out (hats out, chop filtered down) |
| 80-88 | outro | the drums keep going, the chop is filtered down to 600 Hz and the bass leaves at bar 5; the last 2 bars the break alone, then a tape stop on the final beat |
| 88-89 | end | kick + bass root on 1, the chop's first chord and one horn stab; dry tail ~1.5 s with the vinyl noise fading |

## Sounds by role

- **kick**: big punchy kick with a short tail (250-350 ms): drum_make role kick layering a real acoustic kick hit (jazz_bop 36 rendered, the 18in kick gives the skin and beater) with a sine body tuned to the tonic (A1-D2) and a little tape drive; it must hit harder than a jazz kick and be shorter than an 808
- **snare**: cracking snare with body and noise: drum_make role snare layering jazz_bop 38 (stick snare, hard velocity) or 40 (snare edge) with a clap or a noise layer to 8 kHz, small room (room-small) and saturation; pitch it down 1-2 st for the dusty SP-1200 weight; ghost notes from jazz_bop 38 at velocity 0.25-0.4
- **hats**: hihat_phat 42 / 43 (tight closed, squashed tick) on swung 8ths with 3 velocity levels and the open 46 or loose 45 on the last 8th of a phrase; jazz_bop 42/46 for a lighter kit; cabasa only as a 16th filler in hooks
- **break**: alternative drum source: play a 2-bar break on jazz_bop (or jazz_bop_rods / jazz_brush for the soft jazz-rap version: brush slap 38, dig 39, ride 51) at ~95-100 BPM with velocity on every hit, render it, then sample_chop(mode 'transients+grid', divisions '1/16', to_bpm=<track bpm>) and re-sequence: the slowed-down real break with its room is the boom-bap drum sound; jazz_bop/jazz_bop_rods are CC BY-SA 3.0 (credit, share-alike samples)
- **bass**: round, short, dark bass following the chop's roots: bass_flatwound (dead flatwound strings, best E1-G3) for the classic thump or upright_pizz_meat (best E1-D3) for jazz rap; low-passed at ~1.5 kHz, notes released before the next kick so the kick punches; for weight add a sine under it (sh2_sub, high-cut 100 Hz, -8 dB) only in hooks; jx_bass or juno_bass as a darker synth alternative (late-90s variant)
- **main sound**: the crate chop: a 1-2 bar loop or 4-8 re-sequenced slices from a real recording, filtered, pitched and played on the grid. Sources: chopin_phrases (one key = one 7-12 s solo piano phrase, untransposed; pick one in the track key), goldberg_phrases (CC0, keys C3-F4, one 7-12 s Goldberg phrase per key, untransposed, already tuned to A=440), the GuitarSet comp loops (guitar_comp_funk at 97 BPM and guitar_comp_jazz, CC BY 4.0, credit; exact 4-bar loops, stretch to the track bpm or pitch down for the slowed tone); chop with sample_chop (onsets or transients+grid), then pitch down 1-4 st by resampling (sample_resample: pitch and length move together like an SP-1200/MPC) and cut the lows under 150 Hz
- **harmony**: behind or instead of the chop: organ_perc for short off-beat stabs and riffs (the percussion click is the boom-bap organ), organ_drawbar for sustained church/soul chords in hooks (C3-C5), rhodes or piano_felt for jazzy 9th chords, vibraphone for a jazz-rap shimmer, guitar_archtop or jazz_guitar for single-note jazz lines
- **stabs**: horn stabs: sax_baritone_staccato doubling the bass root an octave up plus sax_tenor_staccato a third or fifth above, trumpet_muted or trumpet_stac on top; short (1/16-1/8), on the 'and' of 4 or as answers to the rap; sax_baritone with a slow fall (pitch the render down 2-3 st over 1/4) for the stop fills; horn_muted for a darker sustained line
- **fx**: vinyl and tape: texture_vinyl_hiss (CC0) under the whole track at -30 to -35 dB, louder in the intro and break, the CC0 vinyl_fx one-shots (backspin, rewind) for section entries and the CC0 roccia_vinyl_crackle_loop_10s (procedural dust clicks + hiss) as a dustier second bed; tape_stop on the last beat, reverse chop or reversed crash into sections, echo_throw (1/8d) on the last word-slot of a hook, vox_chop_choir_fx_kit stabs as a scratch-like accent (pitch-bend the render, stutter 1/32)
- **space**: drums in a small room (room-small, wet 0.1) and dry kick; the chop and keys in a short plate or chamber (plate-short / chamber, wet 0.15-0.2), never a big hall; everything glued by tape saturation and a little bitcrush (12 bits, light decimate, mix 0.2-0.3) on the sample bus for the sampler grit
- **vocals**: built for rap verses and a chanted or cut hook: 1-4 kHz kept clear in verses (chop high-shelved down, stabs between the lines)

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick         x......x..x.....
kick_b       x.x.......x..x..
kick_c       x......x.x....x.
snare        ....x.......x...
snare_ghost  ....x..g.g..x..g
hat          x.o.x.o.x.o.x.o.
hat_16       xgogxgogxgogxgog
hat_open     ..............o.
rim          ...........g....
ride_break   x.o.x.o.x.o.x.o.
kick_switch  x.........x.....
fill         ....x..ox.oxxoxx
crash        x...............
```

## Measurements and targets

No boom-bap track made with this method has been measured yet: the targets are a starting estimate, placed between our G-funk (92 BPM, soft top) and orchestral hip hop (hard kick, dark top) measurements and moved for a louder, shorter kick (45-110 Hz up), a crackling snare (500-2k up a little) and a dusty, rolled-off top (2k+ low). The tolerance is 3 dB until a reference is measured; replace them with the numbers of the first track judged good by ear (`reference_analyze` on 1-3 references in the same tempo also helps).

Targets (`measure_mix(..., genre="boom-bap")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-13.0, -5.0, -6.5, -9.5, -10.0, -8.5, -15.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 18-28 dB, intro growth >= 8 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Swing is the genre. Write the drums on 16 steps, then delay the 2nd and 4th 16th of every beat by 0.12-0.25 step (MPC swing 56-62%); hats and ghost snares get the most swing, the kick stays on the grid, the backbeat snare can sit 5-15 ms late (lazy). Vary hat velocity on three levels (accent on the beat, softer off-beats).
- Classic kick placements (step 0 = beat 1): 1, a-of-2, and-of-3 (`x......x..x.....`); double kick on 1 (`x.x.......x..x..`); the kick that answers the snare (`x......x.x....x.`). Change the pattern every 4 or 8 bars, not every bar.
- Build the kit before the beat: `drum_make` the kick (jazz_bop 36 hit + tuned sine body + drive) and the snare (jazz_bop 38 hard + clap or noise layer, pitched down 1-2 st), then play hats on hihat_phat. For the 'real break' sound, play 2 bars on jazz_bop at ~96-100 BPM with human timing, render, `sample_chop(mode="transients+grid", divisions="1/16", to_bpm=90)` and re-sequence the slices.
- The chop: pick 1-2 bars (or 4-8 single hits/chords) of a crate phrase, `sample_chop` it, choose 3-6 slices and play them on a new rhythm (the 'flip'); pitch the whole loop down 1-4 st with `sample_resample` so pitch and length move together, then high-pass 120-200 Hz, low-pass 6-9 kHz, bitcrush lightly and saturate. A chop in a key decides the bass notes: check its key with `sound_analyze` and transpose the bass, not the sample.
- Crate sources in the free pack: chopin_phrases (keys C3-D#4, one whole phrase per key, rubato: chop single chords, not the rhythm), goldberg_phrases (CC0, keys C3-F4, already tuned to A=440; the aria (48/49), var. 13 (52/53) and the var. 25 adagio in G minor (64/65) are the dusty-piano sources), GuitarSet comps (guitar_comp_funk at 97 BPM is 3-11 BPM from the genre: stretch it, or play one strum per beat; guitar_comp_jazz for 9th/13th chord stabs).
- Harmony when there is no sample: a 2-chord minor vamp (i9 | iv9, or i7 | bVImaj7) on organ_perc off-beats or rhodes, with a vibraphone or trumpet_muted line answering every 2 bars; a ii-V turnaround (iim7b5 | V7#9) on the last bar of 8.
- Bass: one note per chord change plus a pickup 16th before the next root; release each note before the next kick (or sidechain lightly); bass_flatwound velocity 0.6-0.8 is round, 0.9+ adds growl for hooks. In the break section a walking 4-to-the-bar line on upright_pizz_meat.
- Horn stabs: sax_baritone_staccato on the bass root an octave up + sax_tenor_staccato on the 3rd or 5th, same rhythm, 1/16 long, velocity 0.8-1.0; render the section and put it in the chamber so it sounds sampled, not played.
- Mix: drums loud and dry, the snare's 200 Hz body and 2-5 kHz crack at the front, the sample behind; drum bus saturation + density glues the break; master gently (the genre is punchy, not brickwalled: crest factor matters more than loudness).

## Slowed version

Factor 0.89: the break and the chop slow with the pitch (heavier, dustier, the classic pitched-down sample tone); a little more plate on the chop and stabs, vinyl a touch louder; kick, bass and snare body stay dry.

## Pitfalls

- straight, quantised hats and kicks: swing the off-beat 16ths ~56-62% (2nd and 4th 16th of each beat late by 0.12-0.25 step) and push the snare a few ms late; keep the kick on the grid
- a soft jazz kick alone: it disappears; layer it with a tuned sine body and drive (drum_make) so it punches at 50-100 Hz
- an 808 boom or a trap hi-hat roll: that is another genre; bass notes short, hats 8ths/16ths, no 32nd rolls
- a full-range sample fighting the bass and kick: high-pass the chop at 120-200 Hz and dip it 1-4 kHz under the rap
- a loop that never changes: re-sequence the chop, use switches (drums out, chop alone) every 8-16 bars and a new layer in hooks
- machine-gun repeats on jazz_bop (no round robin): vary velocity on every hit
- big halls and wide stereo on drums and bass: boom bap is dry, mono-ish and in a small room
- too much vinyl noise: it is seasoning at -30 to -35 dB, not a layer

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY / CC BY-SA) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above. Credit CC BY sources (GuitarSet comps, cabasa, choir chops) and keep CC BY-SA kits (jazz_bop, jazz_bop_rods) credited as share-alike.

- break: `sounds_search(category='drums', query='jazz kit sticks snare kick ride multisample', licence='free')`
- snare: `sounds_search(category='drums', role='snare', licence='free')`
- kick: `sounds_search(category='drums', role='kick', licence='free')`
- chop: `sounds_search(query='piano phrase guitar comp loop', kind='loop', licence='free')`
- bass: `sounds_search(category='bass', query='upright flatwound bass', licence='free')`
- organ: `sounds_search(category='keys', query='organ drawbar percussion', licence='free')`
- horns: `sounds_search(query='baritone tenor sax staccato muted trumpet', licence='free')`
- texture: `sounds_search(query='vinyl hiss crackle tape', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
