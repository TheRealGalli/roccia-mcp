# UK garage / 2-step

London club music around 132 BPM: a swung, skipping 2-step kick that leaves beat 3 empty, a crisp clap on 2 and 4 with a short bright plate, shuffled hats with offbeat open hats choked by the next closed one, a rolling syncopated bass that bounces against the kick, minor-9th organ and digital bell stabs, and pitched vocal chops as the hook. The swing (about 56-60% on the 16ths) is the genre: straight 16ths sound like house.

- **Tempo:** 128-136 BPM, typical 132; swing the 16ths about 56-60% (MPC-style 57% is a good start).
- **Keys:** F minor, G minor, A minor, C minor, D# minor.
- **Scale:** minor with dorian colour (raised 6th in the chords); chords are min9/min11, maj7 and dominant 9 stabs, rarely plain triads.
- **Also called:** ukg, uk garage, 2-step, 2 step, two step, garage, speed garage, 2-step garage.

## Form (bars from 0)

Total 97 bars; at 132 BPM a bar lasts 1.818 s (about 2.9 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-16 | intro | DJ-friendly: bars 1-8 kick, clap, hats and shaker only (mixable), a filtered organ stab on bar 1 of each 4; bars 9-16 the bass enters filtered and opens, a vocal chop teaser at bar 13, reverse cymbal into the verse |
| 16-32 | verse1 | full 2-step groove, bass A, chord stabs on the offbeats, vocal chops answering every 2 bars; room in 300 Hz-3 kHz for an MC or a sung verse; bar 16 = kick drops out for one beat, filled by a chop or a siren whistle |
| 32-48 | drop1 (**drop**) | the hook: pitched vocal-chop riff over the main 4-chord loop, bass B (more syncopated, octave jumps), open hats on every offbeat, sub layer under the bass; bar 1 = crash + impact; bar 8 = a half-bar stop or a rewind gesture |
| 48-56 | break | kick and bass out, pad and filtered chords, the chop hook slowed or with long plate tails, shaker only; last 2 bars: snare roll in 16ths rising, siren whistle, kick returns on the last beat |
| 56-64 | verse2 | groove back with a variation: kick pattern B, a skippy pluck bass, organ answering the vocal |
| 64-80 | drop2 (**drop**) | the biggest section: hook doubled an octave up (another vowel), bell stabs added, extra rim/perc shuffle; bars 13-16 the last pass with the first chop alone on the last beat |
| 80-96 | outro | DJ-friendly: music elements leave every 4 bars (chops, chords, bass), drums and shaker remain for the last 8 |
| 96-97 | end | kick + clap + one chord stab with the plate tail; nothing after |

## Sounds by role

- **kick**: short 909-style kick (drum voice preset 909_kick, ~250 ms) tuned to the tonic (F1 = 44 Hz or G1 = 49 Hz), plus a short sampled click layer; not boomy, not an 808
- **snare**: crisp clap layered with a tight analog snare (voice preset snare_analog), both on 2 and 4, through a short bright plate (ir_plate_a, wet 0.15-0.2, 1.0-1.5 s)
- **hats**: hihat_phat: closed 42 / squashed 43 on the shuffle with velocities 0.45-1.0, open 46 or loose 45 on the offbeats, choked by the next closed hit; cabasa as the 16th shaker layer
- **bass**: sh2_bass (velocity opens the filter: ghost notes soft, accents hard) playing a syncopated rolling line with octave jumps; sh2_sub under it in the drops, high-passed sh2_bass above 80 Hz; sh2_pluck_bass for the skippy verse-2 bass; mono below 150 Hz
- **main sound**: pitched vocal chops: vox_chop_choir_ah (bright, the classic) or vox_chop_choir_oo (dark, softer) playing a syncopated 1-2 bar riff on chord tones, short notes on the swung 16ths; vox_chop_choir_fx_kit stabs for answers and fills; a little plate, no long reverb in the drops
- **harmony**: M1-style house organ stabs (organ_rock or organ_perc, short, offbeat), jd_bell digital swell for the 90s bell stabs, rhodes or piano chords for the verses, jd_pad (or juno_pad) in the break only
- **fx**: siren_whistle on drop entries and in the break, reverse cymbals into sections, crash on bar 1 of drops, filter sweeps on chords, rewind/stop gestures; plates from ir-plates-selfrender (ir_plate_a on snare/vocals, ir_plate_b on pads)
- **vocals**: an MC or a sung (often R&B) line in the verses; the chop hook is the chorus; keep 1-4 kHz clear for the voice in verses

Where they are: `hihat_phat`, `cabasa`, `sh2_bass`, `sh2_sub`, `sh2_pluck_bass`, `jd_bell`, `jd_pad`, `organ_rock`, `organ_perc`, `vox_chop_choir_ah` / `_oo` / `_oh` / `_ee` / `_eh`, `vox_chop_choir_fx_kit`, `siren_whistle`, `rhodes`, `piano` are sampled instruments (`instruments_list`, `instrument_render`). The 909-style kick and the analog snare are the modelled drum voices (`drums.voices` presets `909_kick`, `snare_analog`, `hat_closed`, `hat_open`), rendered with `voices.preset(name, freq=...)` and used as file layers in `drum_make` / `drum_kit_build` next to sampled clicks and claps (or the built-in `{"synth": "kick"}` layer as a fallback). The plates are the impulse responses `ir_plate_a` / `ir_plate_b` (reverb fx `{"ir": ..., "mix": 0.15}`).

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick                   x.........x.....
kick_b                 x.........x..o..
kick_skip              x......o..x.....
kick_4x4_speed_garage  x...x...x...x...
clap                   ....x.......x...
snare_ghosts           ....x..g....x.g.
hat_closed             o.gog.gxo.gog.gx
hat_open               ..o...o...o...o.
shaker                 gogogogogogogogo
rim_shuffle            ...o..g...o..g..
snare_roll_break_end   o.o.o.o.oooooooo
```

The kick on step 1 and step 11 (the last 16th of beat 3) is the classic 2-step; `kick_b` adds a ghost push before beat 4, `kick_skip` a pickup into the second half. `kick_4x4_speed_garage` only for a speed-garage variant or the last 4 bars of a build. All hats, rims, shaker and chops are swung; the kick and clap stay on the grid.

## Measurements and targets

Not yet measured on a finished UKG track made with this method: the band targets are a starting point estimated from the house/garage balance (sub and kick slightly under the hardtekk template, more 2k+ for the hats and chops), hence the wider tolerance. Replace them with the measured drop sections of the first track judged good by ear.

Targets (`measure_mix(..., genre="uk-garage")` checks them): integrated -10.0 to -7.5 LUFS, true peak <= -1.0 dBTP, drop bands [-11, -4.8, -7, -10, -10.5, -8.5, -12.5] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 16-26 dB, intro growth >= 6 dB. Master preset: -8.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony: a 4-chord minor loop with extensions, e.g. i9 | bVImaj7 | bVII9 | v7 (in F minor: Fm9 Dbmaj7 Eb9 Cm7) or i9 | iv9 | bVIImaj7 | bIIImaj7 (Fm9 Bbm9 Ebmaj7 Abmaj7); voice stabs C3-C5, top note moving by step; organ stabs on the offbeat 8ths, cut short (1/16-1/8).
- Bass: follow the chord roots but answer the kick: notes on the swung 16ths after the kick, an octave jump on the last 16th of the bar, short slides; velocity drives the sh2_bass filter, so write accents as velocity, not volume.
- Vocal chops: pick 3-5 chord tones, write a 1-2 bar syncopated riff (mostly off-beat 16ths), alternate two vowels (ah/oo) for call and answer; one chop with a short pitch drop at phrase ends.
- Hats: closed hat velocity pattern strong-ghost-medium-ghost; an open hat on every offbeat 8th in drops, choked by the next closed hit (hihat_phat chokes by itself).
- Space is the groove: leave beat 3 empty, cut the music for a beat before phrase starts, and fill only some of those gaps (chop, whistle, rewind).

## Slowed version

Factor 0.89: plate tails on chops, bells and claps; keep the swing (it slows with the track); bass and kick dry. Below 0.85 the shuffle turns into a halftime lurch: rebuild the hats instead.

## Pitfalls

- straight (unswung) 16ths: it becomes house; swing the hats, rims and chops ~56-60%
- a kick on beat 3 in every bar: the empty beat 3 is the 2-step
- a boomy 808 or long kick tail fighting the bass: short 909-style kick, sidechain the bass
- machine-gun identical hats: vary velocity and articulation, choke open hats with closed ones
- vocal chops off-key or all at one velocity: pitch them to chord tones and accent the syncopations
- long hall reverbs in the drops: short plates only, wash in the break
- the siren whistle on every phrase: drop entries and the break only

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- kick_click: `sounds_search(category='drums', role='kick', query='909 house kick', licence='free')`
- clap: `sounds_search(category='drums', role='clap', licence='free')`
- rim: `sounds_search(category='drums', role='snare', query='rimshot', licence='free')`
- crash: `sounds_search(category='drums', role='cymbal', query='crash', licence='free')`
- reverse: `sounds_search(category='fx', role='transition', query='reverse cymbal', licence='free')`
- plate: `sounds_search(category='ir', query='plate', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
