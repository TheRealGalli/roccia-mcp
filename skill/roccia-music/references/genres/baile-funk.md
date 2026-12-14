# Baile funk

Funk carioca from the Rio bailes: the tamborzão (a syncopated 3-3-4-3-3 low drum answered by high hand drums) over a booming 808 that bounces, almost no harmony, and a hook made of chopped, repeated vocal shouts and synth zaps. Short, loud, built for the dance floor and for an MC: every 4 bars something answers the voice, every 8 bars the groove changes or stops. The drums come from real Brazilian percussion (surdo, tamborim, pandeiro, agogô, whistle) or the drum factory; the bass is the 808.

- **Tempo:** 128-135 BPM, typical 130.
- **Keys:** F minor, G minor, A minor, D minor.
- **Scale:** minor or phrygian (b2 for a darker mandelão colour); the 808 lives on tonic, b7, b6 and the fifth; one chord or none.
- **Also called:** funk carioca, funk brasileiro, brazilian funk, funk mandelao, mandelao, tamborzao, tamborzão, baile, funk automotivo, montagem.

## Form (bars from 0)

Total 89 bars; at 130 BPM a bar lasts 1.846 s (about 2.7 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | a vocal shout alone (vox_ork_kit 'hey'/'go' or a chipmunk choir chop), then the tamborzão high drums and agogô behind a low-pass; no 808, no kick; whistle on the last beat |
| 4-8 | build | tamborzão low drum enters, clap on 2 and 4 doubling to 8ths in bar 4; the hook chop presented once dry; one-beat stop at the end filled by a zap falling into the drop |
| 8-24 | drop1 (**drop**) | full tamborzão + 808 on the low-drum rhythm (tonic, a b7 or b6 move every 4th bar), the vocal-chop hook stuttered in 16ths on bars 1-2 of each 4, a zap on every phrase end; pandeiro 16ths keep the floor moving |
| 24-40 | verse | room for the MC: hook out, 808 only on beat 1 and the tamborzão pickups, tamborim and pandeiro stay, clap on 2 and 4; a shout or agogô answer every 4 bars; 300 Hz-3 kHz kept free |
| 40-44 | break | the 'pause': drums out except agogô and pandeiro, chop slowed (vox_chop_choir_fx_kit slowed keys) with a long reverb, 808 sub drop on bar 1; last bar a 16th clap roll and a hype phrase ('here we go') |
| 44-60 | drop2 (**drop**) | the biggest: hook chop plus a second answer (jupiter_brass stab or a pitched zap riff), mandelão kick variant in bars 5-8 and 13-16, 808 octave jumps |
| 60-68 | montagem | the 'montagem' turn: kick and 808 on the Volt Mix figure, everything else chopped: choir vowels re-triggered in 8ths, gated, one shout per bar; tape stop on the last beat |
| 68-84 | drop3 (**drop**) | back to the tamborzão: hook and answer together, surdo doubled under the kick, whistle on bar 1 |
| 84-88 | outro | rhythm stays, hook out, the opening shout returns |
| 88-89 | end | 808, kick, clap and the shout together on beat 1, ~1 s of tail and done |

## Sounds by role

- **kick**: short dry kick at 55-60 Hz with a hard click (drum factory: voices preset '909_kick' or drums.synth 'kick', gate ~120 ms); in mandelão a distorted kick-808 hybrid
- **snare**: a dry clap: drums.synth 'clap' layered with a real hand clap; no snare body, no long reverb
- **bass**: 808 that bounces: voices preset '808_boom' (freq = tonic around 41-49 Hz) or drums.synth '808', tail ~250-400 ms so the tamborzão gaps breathe, light saturation above 100 Hz, mono, short glides only on phrase ends; sh2_sub for long notes in the break
- **main sound**: the vocal hook: a 1-2 syllable chop (vox_chop_choir_ah/oh/ee stabs, or vox_chop_choir_fx_kit chipmunk and slowed keys) re-triggered in 16ths and 8ths and answered by a synth zap (Synth-Hits synth_zap one-shots, e.g. sh2_zap_big, jp4_zap_high) or a voices preset 'zap'
- **harmony**: almost none: one minor stab every 2 bars at most (organ_perc, juno_pluck or jupiter_brass), or a single drone note; the 808 carries the harmony
- **perc**: tamborzão: surdo (drum factory 'tom' or voices 'tom_low' tuned to the tonic ~80-100 Hz, or concert_bass_drum at C2-D2 for a heavier boom), tamborim (high tok: drums.synth 'perc' at ~800-1000 Hz or 'rim'), pandeiro (latin_perc_kit tambourine key 54 + latin_perc_extras struck tambourine 65 for the slap), agogô (latin_perc_kit 67/68), whistle (latin_perc_kit 71/72), congas as atabaque (latin_perc_kit 62/63/64), cabasa for 16ths
- **fx**: synth zaps and pitch-downs (Synth-Hits: cs30l_pitch_down, sh2_going_down, sh2_disco_drop), tape stop, 808 sub drop, a whistle hit per drop at most, reversed chop into each drop
- **vocals**: MC shouts and hype phrases from vox_ork_kit (36-48 shouts, 56-75 phrases: 'here we go', 'let's go'), used as rhythm, not as lyrics; leave 500 Hz-3 kHz for a real MC

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
tamborzao_low   x..x..x...x..x..
tamborzao_high  ..x..x.x.x..x..x
kick            x..x..x...x..x..
kick_mandelao   x..x..x.x..x..x.
kick_volt_mix   x.....x...x.....
clap            ....x.......x...
clap_pickup     ....x..x....x..x
clap_roll_end   ....x...x.x.xxxx
surdo           g.......x.......
tamborim        x.x..x.x..x.x...
pandeiro        gooxgooxgooxgoox
agogo           x..o..x...o.x...
conga_atabaque  ...o..x....o.x..
hat_offbeat     ..o...o...o...o.
```

The tamborzão is two voices: the low drum (surdo/kick + 808) on steps 0, 3, 6, 10, 13 (3-3-4-3-3) and the high drums (tamborim, clap, conga slap) filling the holes on 2, 5, 7, 9, 12, 15. Play `tamborzao_low` and `tamborzao_high` together and the groove is there before anything else. `kick_mandelao` pushes the second half one 16th earlier (heavier, for mandelão); `kick_volt_mix` is the older Miami-bass/montagem figure. The pandeiro accents the fourth 16th of every beat (`x`), the rest are soft jingles: vary velocity, never machine-gun. Swing: 0-8% on 16ths (pandeiro, cabasa, tamborim only); the low drum stays straight.

## Measurements and targets

No track of ours has been made and judged in this genre yet: the numbers below are a starting point from the closest measured templates (hardtekk, drift phonk), shaped for a dry, 808-heavy mix with a loud 45-70 Hz band and bright percussion. After the first track judged good by ear, replace them with its measurements.

Targets (`measure_mix(..., genre="baile-funk")` checks them): integrated -10 to -8 LUFS, true peak <= -1.0 dBTP, drop bands [-11, -4, -7, -11.5, -11, -9, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3 dB, bounce 16-24 dB, intro growth >= 8 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Build the percussion from real hits first: `latin_perc_kit` (agogô 67/68, whistle 71/72, tambourine 54, congas 62-64 as atabaque), `latin_perc_extras` (struck tambourine 65 = pandeiro slap), `cabasa` for 16ths. Surdo and tamborim are not in the pack as samples: make them with the drum factory (`drum_make` with a 'tom' layer tuned to the tonic for the surdo, a 'perc'/'rim' layer around 800-1000 Hz for the tamborim) or layer `concert_bass_drum` at C2-D2 under the surdo for weight. If a CC BY Brazilian percussion set (e.g. BRID: surdo, pandeiro, tamborim, caixa, repique) is installed later, use it in place of the factory hits and credit it.
- 808: `voices.preset('808_boom', freq=<tonic Hz>)`; for F minor F1 = 43.7 Hz. Gate it to the tamborzão: the silence between low hits is the bounce.
- The hook: pick one vowel chop (stab keys 36-45 of `vox_chop_choir_fx_kit`, or `vox_chop_choir_ah` played on the tonic and b7) and repeat it 4-8 times in 16ths, then answer with a zap. The repetition is the hook; change the pitch only every 2 bars.
- Zaps: the Synth-Hits one-shots (sh2_zap_big, sh2_zap_tight, jp4_zap_high, cs30l_pitch_down) or `voices.preset('zap', freq=...)` tuned to the key; one per phrase end, never on every beat.
- Shouts: `vox_ork_kit` keys 36-38 'hey', 45 'go', 60 'let's go' on the downbeat of a phrase or in a stop; pitch-shift down 2-5 semitones for a male-sounding MC shout.
- An answer instrument for drop2, used sparingly: `jupiter_brass` stab, `organ_perc` off-beat chord or a `sax_alto_dirty` hit.

## Slowed version

Factor 0.85: 'funk slowed' / automotivo slowed: tails on the chops, shouts and zaps; 808 and kick dry. At 0.85 the 808 drops ~3 semitones: write it on the upper octave (around 55-62 Hz) so it is still heard.

## Pitfalls

- a dembow/reggaeton kick-snare (boom-ch-boom-chick): the tamborzão is 3-3-4-3-3 on the low drum, not a backbeat
- drift-phonk cowbell riffs on top: Brazilian phonk is another template, keep the percussion real
- chords and pads in every bar: baile funk is drums, 808 and voice
- the hook chop in every bar: stutter it on bars 1-2 of each 4 and leave space for the MC
- long reverb on the drums (the bailes sound dry and close)
- text-to-speech or explicit shouts: use real recorded shouts (vox_ork_kit) and clean words
- copying the scene's clipped -5 LUFS masters: keep -9 LUFS

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- zap: `sounds_search(query='zap', licence='free')`
- synth fx: `sounds_search(query='pitch down drop', licence='free')`
- shout: `sounds_search(query='hey shout', licence='free')`
- hype phrase: `sounds_search(query='here we go', licence='free')`
- clap: `sounds_search(category='drums', role='clap', licence='free')`
- agogo whistle: `sounds_search(category='perc', query='agogo whistle', licence='free')`
- tambourine: `sounds_search(category='perc', query='tambourine', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
