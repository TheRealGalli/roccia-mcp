# Lo-fi hip hop

Slow, swung, dusty hip hop made to loop: a felt piano or Rhodes playing extended jazz chords (maj7, min9, 13, ii-V turns), a soft round flatwound bass, a laid-back boom bap groove on a real jazz kit (brushes or rods, snare a touch late, kick a touch early, 16ths swung 55-62%), a vibraphone or archtop guitar answering the chords, and a constant bed of vinyl hiss. The texture is the genre: everything low-passed and a little saturated, nothing bright, nothing loud, small gestures (a filtered bar, a tape stop, a backspin) instead of drops.

- **Tempo:** 70-90 BPM, typical 78; swing the 16ths 55-62% (MPC-style 58% is a good start), push the snare 10-25 ms late.
- **Keys:** F minor, C minor, D dorian, A minor, G minor, Eb major, F major, Db major.
- **Scale:** jazz harmony on a pop loop: maj7, min7/min9, dominant 9/13 and 7b9 chords, rarely triads; 2-4 chord loops of 1-2 bars each (ii-V-I, iv9-bVII13-bIIImaj7, i9-bVImaj7), voice leading by step, rootless voicings around C3-C5.
- **Also called:** lofi, lo-fi, lo fi, lofi hip hop, lo-fi hip hop, chillhop, jazzhop, jazz hop, lofi beats, study beats, chill beats.

## Form (bars from 0)

Total 45 bars; at 78 BPM a bar lasts 3.077 s (about 2.3 min). Lo-fi tracks are short loops: 2-3 minutes, built from 4- and 8-bar blocks. Sections marked **drop** are where the targets are measured (here: the full-beat loops, there is no real drop).

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | vinyl hiss alone for a beat, then the chord loop (felt piano or Rhodes, or the crate chop) through a low-pass around 700-900 Hz, no drums; bar 4: the filter opens over the bar, a sidestick or brush pickup and a vinyl backspin (or a reverse chord) into the beat |
| 4-12 | A1 (**drop**) | the full loop: kick, laid-back snare, swung hats, flatwound bass on the roots with a pickup into each chord; chords on the lazy offbeats, sustained; bar 8 = one-beat gap (bass and kick out), filled by a vibraphone or guitar note |
| 12-20 | A2 (**drop**) | same loop plus the melody: vibraphone (soft mallets) or archtop guitar single notes, a 2-bar call answered by a 2-bar rest; extra ghost snares and an open hat on the last offbeat of bars 4 and 8; a short tape stop on the last half bar |
| 20-24 | break | drums and bass out or low-passed hard (300-500 Hz), brush stir and sidestick only; chords alone, a crate phrase (chopin_phrases or a goldberg_phrases phrase) pitched into the key, or the melody with a long plate tail; last bar a snare/sidestick pickup and the filter opening |
| 24-32 | B (**drop**) | the second loop: a new 2-chord pair (often the IV or the relative major), kick pattern B, bass with more passing notes and an octave drop at the end of bars 2 and 4, archtop comping on the offbeats, juno_pad very low behind; the melody instrument changes (vibraphone -> guitar or the opposite) |
| 32-40 | A3 (**drop**) | the A loop back, fullest: melody doubled (vibraphone + guitar an octave apart) or the crate chop layered over the chords, shaker added; last 2 bars thin out (hats then bass leave) |
| 40-44 | outro | chords and melody only, the low-pass closing back to ~600 Hz over the 4 bars, the drums leave bar by bar (hats, kick, snare last), vinyl continues; last bar a full tape stop on the music bus or a slow fade |
| 44-45 | end | one last chord on the felt piano or Rhodes with its natural tail and the vinyl hiss fading over ~2 s; no impact, no crash |

## Sounds by role

- **kick**: soft round kick, never clicky: jazz_bop key 36 (or the felt-soft jazz_brush 36) layered with drum voice 808_boom tuned to the tonic with a short decay (~0.35), low-passed around 4-5 kHz; or a sampled boom bap kick from the free pack; one kick level, velocity 0.7-1.0
- **snare**: dusty backbeat: jazz_bop_rods 38 (papery) or jazz_bop 38 layered with the jazz_brush 38 brush slap, played 10-25 ms late (step +0.1 to +0.15); sidestick 37 in intros and breaks; ghost notes at velocity 0.25-0.4
- **hats**: hihat_phat closed 42 / squashed 43 with velocities 0.4-0.85, a loose 45 or open 46 on a few last offbeats (choked by the next closed hit); or jazz_bop 42/44 for a lighter top; cabasa or jazz_bop 61 shaker as a quiet 16th layer in A3
- **brushes**: jazz_brush stirs (29-32 held for a half bar or a bar) under the backbeat in intro, break and outro; 39 brush dig for swishes
- **bass**: bass_flatwound (best E1-G3): round, thumpy, short notes on the roots with a chromatic or 5th pickup into each chord, its release noise left in; upright_pizz_meat for a jazzier walking B section; no 808, no sub layer (or a very quiet sine octave below if the bass lacks weight); mono below 150 Hz
- **main sound**: the chord loop: piano_felt (dark, intimate, the default) or rhodes / rhodes_vibrato (style 'rhodes' adds chorus, tremolo and room) playing extended rootless voicings on lazy offbeats; or a flip of a crate phrase (chopin_phrases keys 48-63 or goldberg_phrases keys 48-65, already in tune, sample_chop by onsets, pitched and slowed into the key) as the loop with the felt piano underneath
- **melody**: vibraphone (soft-mallet layers, velocity 0.3-0.6) or guitar_archtop single notes and dyads; short motifs with space between them; wurlitzer or jazz_guitar as alternatives; vibraphone_bowed for a held note in the break
- **harmony**: guitar_archtop comping in B; juno_pad (or jupiter_pad) chord bed far behind in B and A3 only; upright_piano as a darker second piano
- **fx**: texture_vinyl_hiss bed for the whole track (15-30 dB under the beat, high-passed ~150 Hz); vinyl_fx backspin/rewind one-shots for section entries; tape_stop on drums/bass/music at the end of A2 and the outro; filter_sweep (lp) intros and outros; gentle bitcrush on a chop copy mixed low; plate reverb (ir_plate_b on keys, ir_plate_c on the snare)
- **vocals**: usually instrumental; if a voice is used: a short filtered spoken or sung phrase, or vox_chop_choir_oo stabs very low; keep 1-4 kHz free in A2 for it

Where they are: `piano_felt`, `piano_felt_sus`, `rhodes`, `rhodes_vibrato`, `wurlitzer`, `upright_piano`, `vibraphone`, `vibraphone_bowed`, `guitar_archtop`, `jazz_guitar`, `bass_flatwound`, `upright_pizz_meat`, `jazz_brush`, `jazz_bop`, `jazz_bop_rods`, `hihat_phat`, `cabasa`, `juno_pad`, `jupiter_pad`, `texture_vinyl_hiss`, `chopin_phrases` and `goldberg_phrases` are sampled instruments (`instruments_list`, `instrument_render`). `chopin_phrases` is a phrase player (keys 48-63, one 7-12 s Chopin phrase each, untransposed, played to the end); `goldberg_phrases` (keys 48-65) holds 18 phrases of the Goldberg aria and variations (CC0, tuning already corrected); any phrase can be cut further with `sample_chop` (mode onsets). The kick layer is the modelled drum voice `808_boom` (a `drum_make` layer `{"voice": "808_boom", "params": {"decay": 0.35}}`), used as a file layer in `drum_make` / `drum_kit_build` next to the sampled jazz kick. The vinyl backspin and rewind are one-shots in the free pack; the plates `ir_plate_b` / `ir_plate_c` are pack impulse responses (reverb fx `{"ir": ..., "mix": 0.15}`), the bus reverbs in the JSON use the built-in `plate-medium`. The jazz_bop / jazz_bop_rods samples are share-alike (music made with them is free); everything else is CC0 / public domain / CC BY.

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick          x......o..x.....
kick_b        x.g.......x..o..
snare         ....x.......x...
snare_ghosts  ....x..g.g..x..g
sidestick     ....x.......x...
hat           x.o.x.o.x.o.x.o.
hat_16        xgogxgogxgogxgog
hat_open      ..............o.
ride_jazz     x...x..ox...x..o
brush_stir    x.......x.......
shaker        gogogogogogogogo
pickup_fill   ........o.g.o.gx
```

All of these are swung: at 58% swing every odd 16th step moves +0.16 of a step (write steps 1, 3, 5 ... as 1.16, 3.16, 5.16; 55% = +0.10, 62% = +0.24). The snare and sidestick sit at +0.1 to +0.15 (late), the kick can be up to -0.05 (early): that push-pull is the lazy feel. `ride_jazz` is the spang-a-lang: its steps 7 and 15 go to 6.67 and 14.67 (triplet swing), use it on jazz_bop 51 in B or instead of hats in a jazzier track. `brush_stir` is a held note (half bar) on jazz_brush 30, under the backbeat in intro, break and outro. `pickup_fill` is the last bar before a section (sidestick or snare, ghosts rising). Vary velocity on every hit: the jazz kits have 5-8 layers and the tone changes with them.

## Measurements and targets

Not yet measured on a finished lo-fi track made with this method: the band targets are a starting point estimated from the genre's balance (round bass and kick body at 45-110 Hz, a warm full 110-500 Hz from the felt piano and Rhodes, a top 2k+ clearly darker than the other templates because everything is low-passed), hence the wider tolerance and the softer loudness. Replace them with the measured drop sections of the first track judged good by ear.

Targets (`measure_mix(..., genre="lofi-hip-hop")` checks them): integrated -14.0 to -10.5 LUFS, true peak <= -1.0 dBTP, drop bands [-14, -6.5, -6.5, -8.5, -8.5, -8, -17] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 12-22 dB, intro growth >= 4 dB (the intro is the same loop low-passed, so it grows less than in club genres). Master preset: -12.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony: loops of 2-4 chords with extensions, e.g. ii9 | V13 | Imaj9 | vi9 (in Eb major: Fm9 Bb13 Ebmaj9 Cm9), i9 | iv9 | bVII13 | bIIImaj7 (in F minor: Fm9 Bbm9 Eb13 Abmaj7), or a two-chord vamp i9 | bVImaj7. Rootless voicings (3-7-9, 7-3-13) between C3 and C5, top note moving by step; let the bass play the roots.
- Chord rhythm: hit the chords a 16th before or after the beat (lazy offbeats), hold them, and let the felt piano's mechanism noise and the Rhodes tremolo do the movement; a second hit on the 'and' of 4 leading into the next chord.
- Bass: bass_flatwound on roots, 5ths and a chromatic approach note on the last 16th before the chord change; short notes (an 8th or less) with rests, so the release noise speaks; velocity 0.5-0.8 for the woody tone, 0.9 only for accents.
- Melody: vibraphone or archtop motifs of 3-5 notes from the chord tones and the pentatonic, answered by silence; the felt piano can play the melody an octave up in the break.
- Crate flip: pick a phrase from `chopin_phrases` or `goldberg_phrases` in a related key, `sample_chop` it by onsets, `fx_apply` stretch to the bpm (or pitch_shift into the key), low-pass at 3-5 kHz, a touch of bitcrush (bits 12, decimate 2, mix 0.3); keep the felt piano under it to anchor the harmony.
- Texture: one long note of texture_vinyl_hiss per section on the texture bus, never stopped; drop it out for one beat before A1 for contrast. A backspin one-shot into B or A3, a tape stop on the last half bar of A2.
- Space is the feel: leave the last beat of an 8-bar block empty of bass and kick, filter the whole loop for a bar before a new section instead of a riser.

## Slowed version

Factor 0.89: the genre is already slow: slowed versions work at 0.89-0.92 with longer plate tails on keys and vibraphone and the vinyl bed kept at its original speed (re-render it, do not slow it); below 0.85 the swing turns sluggish and the flatwound bass gets muddy: high-pass the music bus higher instead.

## Pitfalls

- a quantized straight grid: swing the 16ths 55-62% and push the snare late, or it sounds like a demo
- bright, clicky drums or a trap 808: soft kick, papery snare, low-passed top; the low end is the flatwound bass
- the vinyl or tape bed too loud: it must be felt, not heard (15-30 dB under the beat)
- plain triads and a busy melody: 7th/9th chords, short motifs with rests
- a crate chop off-key or off-tuning: not checking the key of the phrase (each goldberg_phrases / chopin_phrases note lists its local key): pitch_shift it into the track's key
- too much low-mid: felt piano, Rhodes, bass and pad all live in 150-400 Hz; high-pass the keys and keep the pad very low
- a loud master: lo-fi breathes at -14 to -11 LUFS, do not slam the limiter
- big risers, crashes and impacts: transitions are filters, tape stops and backspins

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- kick: `sounds_search(category='drums', role='kick', query='boom bap dusty kick', licence='free')`
- snare: `sounds_search(category='drums', role='snare', query='dusty snare rimshot', licence='free')`
- vinyl_fx: `sounds_search(category='fx', query='vinyl backspin rewind', licence='free')`
- vinyl_bed: `sounds_search(query='vinyl hiss crackle', kind='loop', licence='free')`
- piano_phrase: `instrument_render('goldberg_phrases', ...) (one phrase per key 48-65)`
- chopin_phrase: `instrument_render('chopin_phrases', ...) (one phrase per key 48-63)`
- plate: `sounds_search(category='ir', query='plate', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
