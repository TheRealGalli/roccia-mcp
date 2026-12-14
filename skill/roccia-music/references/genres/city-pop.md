# City pop (80s Japanese AOR / funk-pop)

Glossy late-70s/80s Tokyo studio pop built on American AOR, boogie and jazz-funk: a tight, dry, very well played drum kit with 16th hats and a backbeat tambourine, a busy fingered bass with ghost notes and octave pops, clean single-coil guitar cuts on the 16ths, Rhodes / DX7 e-piano and Juno pads carrying major-7th and 9th chords that move by fourths, Juno/JX brass stabs answering the vocal, string lines high up and an alto sax solo. Everything is clean, bright and in a short plate: the magic is the harmony (the 'royal road' IVmaj7-V7-iii7-vi7 and ii-V turns) and the groove of four musicians locking together, not sound design.

- **Tempo:** 100-118 BPM, typical 108; 16ths straight or barely swung (50-54%), the feel comes from accents and ghost notes, not from shuffle.
- **Keys:** Eb major, F major, E major, D major, C minor, F# minor.
- **Scale:** major (or its relative minor) with lots of borrowed colour: maj7, m7, 9, 11, 13, sus4 and m7b5 chords, secondary dominants (III7 -> vi), tritone subs and chromatic passing chords on beat 4; melodies use the major pentatonic plus the 9th and the major 7th; a last chorus up a semitone or a whole tone is idiomatic.
- **Also called:** citypop, city pop, japanese city pop, shiti poppu, j-aor, japanese aor, plastic love, 80s japanese funk, future funk base.

## Form (bars from 0)

Total 120 bars; at 108 BPM a bar lasts 2.222 s (about 4.4 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-8 | intro | the hook in miniature: bars 0-4 Juno sweep pad + Rhodes on the chorus chords, a guitar cut riff and a jx_brass stab answer, no kick; bar 4 the full band enters on the 1 with a crash (kick, snare, 16th hats, bass); bar 8 last beat: a 2-beat tom fill or a unison band break (bass, guitar, brass on the same syncopated line) |
| 8-24 | verse A | verse (A-melo): drums back to kick + snare + closed 16th hats, rim instead of snare in bars 1-8 for a softer start; fingered bass with ghost notes; guitar_gretsch_mute single-note cuts and guitar_di chord chicks on the off-beat 16ths; Rhodes comping in short stabs; the pad very low; leave 1-4 kHz for the voice or the lead |
| 24-32 | pre-chorus B | pre-chorus (B-melo): harmony lifts (IVmaj7 to V/vi), juno_strings line rising in the top octave, the tambourine enters on 2 and 4, open hats on the off-beat 8ths; last bar: a stop on beat 3 (band hit + crash choke), a pickup fill on 3-4 |
| 32-48 | chorus 1 (**drop**) | chorus (sabi): the hook over the royal-road loop; kick more four-on-the-floor (disco/boogie lift), bass in octaves with pops on the off-beats, jx_brass + real trumpet/trombone stabs answering every 2 bars, strings sustain, jd_bell or vibraphone doubling the hook an octave up, DX7 e-piano + Rhodes together; bar 16 a one-beat break filled by a brass fall or a snare flam |
| 48-56 | interlude | instrumental hook: the intro riff with the whole band, sax_alto plays the vocal melody's answer phrases, bass and guitar in unison on bar 4 and 8 |
| 56-64 | verse A2 | second verse, shorter: bass busier (16th runs into chord changes), a juno_pluck or marimba counter-line, congas (latin_perc_kit 62/63) low in the mix |
| 64-72 | pre-chorus B2 | as B with a bigger build: string swell, snare 8ths in the last bar, tom fill descending into the chorus |
| 72-88 | chorus 2 (**drop**) | as chorus 1 plus open hats on the off-beats and a guitar harmony line; the last 2 bars hold the V7sus4 with a band break |
| 88-96 | solo | sax_alto solo (or a clean guitar solo) over the verse/chorus changes, the pad opens up, rhythm section stays tight; bass walks more freely; last bar: the classic rising chromatic band hit into the key change |
| 96-112 | last chorus (**drop**) | last chorus, optionally a semitone or a whole tone up (transpose every pitched part): everything in, sax ad-libs between the hook lines, brass bigger, crash on bar 1 and 9 |
| 112-120 | outro | vamp on the first two chorus chords (IVmaj7 to iii7) with sax ad-libs; long fade over the last 8 bars, or a tight ending: unison hit on the 1 of the last bar, ring of the plate and the Rhodes |

## Sounds by role

- **kick**: tight, dry, punchy acoustic kick (studio-damped 22in, ~60-70 Hz body, beater click at 3-4 kHz, short ~200 ms), no sub tail; drum_make role 'kick' from a sampled acoustic kick (sounds_search query 'tight dry acoustic kick') + a very low 909_kick voice preset tuned to the tonic for weight, gate_s ~0.25
- **snare**: fat, bright 80s studio snare: real acoustic snare (body ~200 Hz, crack 2-5 kHz) through a short plate (ir_plate_a, 1.0-1.5 s, wet ~0.2) or, for the later-80s sound, the gated plate (ir_gated_plate); optional LinnDrum-style clap layer from palmas_castanets key 60 at -8 dB on the chorus backbeats; rim/sidestick (jazz_bop key 37) for verses
- **bass**: the second lead: bass_finger_bb (fingered, warm, release noises) playing 16th-note lines with ghost notes, chromatic approaches and octave jumps; for slap-style chorus octaves use short ff notes of bass_pick_bb on the upper octave (no slap samples in the pack) or electric_bass; juno_bass (Pulse Bass) doubled an octave or unison at -6 to -10 dB for the late-80s synth-bass colour, or alone for a boogie track
- **main sound**: the vocal or a lead that sings like one: sax_alto (smooth, looped sustains, best E3-E5) for hook and solo; alternatives jx_lead (buzzy 80s synth solo) or a clean guitar; the chorus hook doubled an octave up by jd_bell / vibraphone / glockenspiel
- **harmony**: rhodes (style 'rhodes') and the DX7 e-piano recipe epiano_dx_rhodes layered for the 80s bell-tine sound; cp80 for ballad-ish piano chords; jx_keys for soft comping; juno_pad / juno_sweep_pad under everything (C3-C5, very low); juno_strings for high string lines and top-note chords (C4-C7); jx_brass / jupiter_brass stabs plus real trumpet_stac, horn_stac and trombone for horn-section hits and trombone_fall for falls; clean guitar: guitar_di with style 'guitar_clean' (Fender single-coil DI, the closest to a Strat), guitar_clean (Epiphone, same style) and guitar_gretsch_mute for single-note funk chops; juno_pluck arps
- **perc**: hihat_phat (41 extra-tight / 42 closed on 16ths with accent on the 8ths, 46 open on off-beats, 44 pedal), backbeat tambourine (latin_perc_extras 65 struck, or latin_perc_kit 54 shake on 16ths), cabasa (69/70) or egg shaker (latin_perc_extras 64) as a quiet 16th layer, congas (latin_perc_kit 62/63/64) and cowbell (56) for the boogie/latin-flavoured tracks, toms (sampled) for fills
- **fx**: crash on section starts, crash chokes on band stops, a reverse cymbal into the chorus, string/pad swells, brass falls (trombone_fall), a short tape-style vibrato on pads; ir-plates-selfrender plates (ir_plate_a on snare, vocals and sax, ir_plate_b on keys and strings), ir_room_small on the kit; no risers or EDM sweeps
- **vocals**: a sung lead (often female, breathy and relaxed) with stacked backing 'ah/ooh' harmonies in the chorus (vox_chop_choir_ah / _oo very low as pads if no singers); keep 1-4 kHz clear and pads low in verses

Where they are: `rhodes`, `cp80`, `juno_pad`, `juno_sweep_pad`, `juno_strings`, `juno_pluck`, `juno_bass`, `jx_brass`, `jx_keys`, `jx_lead`, `jupiter_brass`, `jd_bell`, `vibraphone`, `glockenspiel`, `marimba`, `bass_finger_bb`, `bass_pick_bb`, `electric_bass`, `guitar_di`, `guitar_clean`, `guitar_gretsch_mute`, `sax_alto`, `sax_tenor`, `trumpet_stac`, `horn_stac`, `trombone`, `trombone_fall`, `hihat_phat`, `cabasa`, `latin_perc_kit`, `latin_perc_extras`, `palmas_castanets`, `jazz_bop`, `vox_chop_choir_ah` / `_oo`, `texture_vinyl_hiss` are sampled instruments (`instruments_list`, `instrument_render`). The DX7 e-piano `epiano_dx_rhodes` is a synth recipe (`synth_recipes`, `synth_render`; it needs the Dexed plugin, otherwise use `rhodes` alone). The kick weight layer is the modelled drum voice preset `909_kick` (`drums.voices`), used as a file layer in `drum_make` / `drum_kit_build` next to the sampled acoustic hits found with `sounds_search`. The plates and the room are the impulse responses `ir_plate_a`, `ir_plate_b`, `ir_gated_plate`, `ir_room_small` from the self-rendered plate set (reverb fx `{"ir": ..., "mix": 0.2}` or the bus `reverb` blocks in the JSON).

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick              x.....x...x.....
kick_verse        x......x..x...o.
kick_4x4_chorus   x...x...x...x...
snare             ....x.......x...
snare_ghosts      ....x..g.g..x..g
rim_verse         ....x.......x...
hat_16            xgogxgogxgogxgog
hat_open_offbeat  ..o...o...o...o.
tambourine        ....x.......x...
shaker_16         gogogogogogogogo
conga             ...o..x....o.x..
tom_fill          ........oooooxxx
band_break_hit    x.....x...x.....
bass_rhythm       x..g..x.og.x.og.
guitar_cut_16     g.x.g.x.g.x.g.xo
brass_stab        ......x...x.....
```

`kick` is the boogie pattern for verses and most of the song; `kick_4x4_chorus` lifts the chorus toward disco. Hats: closed 16ths with the 8ths accented and ghosts between (hihat_phat 42 accents, 41 ghosts), open hat (46) on the off-beat 8ths only in pre-choruses and choruses, choked by the next closed hit. `bass_rhythm`, `guitar_cut_16` and `brass_stab` are rhythm guides for the pitched parts: the bass plays the accents with the kick and fills the ghosts; the guitar chicks on the off-beat 16ths (muted strums `g`, chord cuts `x`); brass hits the 'and' of 2 and of 3. `band_break_hit` is a unison rhythm for kick, bass, guitar and brass at the end of intro/interlude.

## Measurements and targets

No city pop track of ours defines this template yet: the bands are a starting point from the genre's balance (bass guitar and a short acoustic kick share 45-200 Hz with no sub tail, dense keys and brass in the mids, bright but not harsh top) and the tolerance is 3 dB. 80s originals sit around -14 to -12 LUFS; modern revival and remaster loudness (-10 to -9) is the target here. Recalibrate after the first track judged good by ear, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="city-pop")` checks them): integrated -11.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-15, -6.5, -6.5, -8.5, -9.5, -7.5, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 13-23 dB, intro growth >= 4 dB. Master preset: -10.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony, chorus: the 'royal road' IVmaj7 | V7 | iii7 | vi7 (in Eb major: Abmaj7 Bb7 Gm7 Cm7), or IVmaj7 | III7 | vi7 | v7 I7 (Abmaj7 G7 Cm7 Bbm7 Eb7) for the Just-the-Two-of-Us colour. Verse: ii7 | V7 | Imaj7 | vi7 with a secondary dominant (VI7 or III7) or a tritone sub on beat 4 of every second bar. Pre-chorus: climb by step (IVmaj7 | V/vi | vi7 | V7sus4). Voice keys with 3rd and 7th at the bottom and the 9th on top; move the top note by step.
- Bass: roots on the kick accents, then ghost notes (velocity 30-50), chromatic approach notes into each chord, octave pops on the off-beat 8ths in the chorus. Write it like a session player: two-bar phrases, a fill every 4 bars, never the same bar 8 times.
- Rhythm section: guitar cuts and Rhodes stabs avoid each other (guitar on the off-beat 16ths, Rhodes on the 'and' of beats or held chords); the pad only fills the gaps. Brass answers the vocal, never plays over it.
- Lock the groove: humanise timing +/-5 ms and velocity on hats, bass and guitar; snare slightly late (5-10 ms) for the relaxed feel; kick and bass accents tight together.
- The hook is a sung melody: major pentatonic with the 9th and the major 7th, long notes landing on chord extensions (9ths, maj7s), and a call-and-response with brass or sax.
- Last chorus up a semitone or a whole tone: transpose every pitched part from the solo's last bar; a rising band hit (bIII - bVI - bVII style chromatic push, or V7 of the new key) makes the change.

## Slowed version

Factor 0.85: the 'slowed city pop' / vaporwave reading: everything drops in pitch with the tempo; give the plates on keys, strings and sax longer tails (ir_plate_b at wet 0.25+), a little tape wow and texture_vinyl_hiss very low; bass and kick stay dry. For future funk go the other way: rebuild at ~118-124 BPM with a four-on-the-floor kick and filtered chopped loops.

## Pitfalls

- triads and plain I-V-vi-IV pop loops: without maj7/9/11 chords and ii-V turns it is not city pop
- lo-fi grit, vinyl crackle and dark muddy mixes in the main version: the originals are glossy, bright, expensive studio records
- an 808, a long sub or trap hats: the kick is short and acoustic, the low end belongs to the bass guitar
- a static bass on root eighths: the bass moves, syncopates and ghosts like a session player
- quantised, same-velocity 16th hats and guitar cuts: accents on the 8ths, ghosts between, a 52-54% swing at most
- cheap preset brass or a thin single synth: layer jx_brass with real trumpet/trombone stabs, keep stabs short and tight
- too much reverb on the drums: small room on the kit, plates on snare, keys and voice only
- pads loud in the verses: they mask the voice; keep them as a bed, let Rhodes and guitar do the rhythm

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above. The instruments named above (`instrument_render`) are the first choice; these searches are for the acoustic kit and extra one-shots.

- kick: `sounds_search(category='drums', role='kick', query='tight dry acoustic kick', licence='free')`
- snare: `sounds_search(category='drums', role='snare', query='acoustic snare bright studio', licence='free')`
- toms: `sounds_search(category='drums', query='acoustic tom', licence='free')`
- crash: `sounds_search(category='drums', query='crash cymbal', licence='free')`
- keys: `sounds_search(category='keys', query='rhodes electric piano', licence='free')`
- guitar: `sounds_search(category='guitar', query='clean funk guitar', licence='free')`
- reverse_cymbal: `sounds_search(category='fx', query='reverse cymbal', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
