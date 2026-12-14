# Amapiano

South African deep-house offspring at 112-115 BPM: a soft, short four-on-the-floor kick, a dense swung 16th shaker/cabasa bed, rim and snap on the backbeat, congas, and above all the log drum, a pitched woody bass hit with a fast downward 'pew' that plays syncopated bass lines and fills. Jazzy 7th/9th chords on piano, Rhodes or a drawbar organ, long M1-style organ/pad beds, breathy vocal chops and (private school) an alto sax. Patience is the style: long sections, few elements, the groove changes by muting and filtering, and the log drum entrance is the drop.

- **Tempo:** 110-116 BPM, typical 113.
- **Keys:** F minor, G minor, A minor, C minor, F dorian.
- **Scale:** minor or dorian; chords are always extended (m9, m11, maj7, 9sus4); the log drum plays the root, the fifth, the b7 and octave jumps, with slides between them.
- **Also called:** yanos, ama piano, log drum, private school piano, private school amapiano, south african house, sgubhu.

## Form (bars from 0)

Total 96 bars; at 113 BPM a bar lasts 2.124 s (about 3.4 min). Sections marked **drop** are where the targets are measured. Club edits double the intro and outro (32 bars each) for DJs.

| bars | section | what happens |
|---|---|---|
| 0-16 | intro | DJ-friendly: 0-4 shakers and cabasa alone, swung, with a filtered organ chord; 4-8 rim/snap and congas; 8-12 kick enters (short and soft), piano chords filtered; 12-16 vocal chop answers, last bar: everything out except a single log drum 'pew' on beat 4 |
| 16-32 | groove A (**drop**) | the log drum line enters (2-bar phrase, repeated with small variations every 4 bars); kick, snap on 2 and 4, open hat on the off-beats, 16th shakers + cabasa; piano/Rhodes chord stabs on off-beat 16ths; organ or Juno pad holds the chords under them; bar 16: a log drum fill (16th roll sliding up an octave) |
| 32-40 | break | kick and log drum out; organ pad, shakers, congas and the piano playing the chords freely (rubato feel over the grid); vocal chops 'oo' with long reverb; bars 7-8: the kick returns filtered, the log drum teases one note per bar, a snare/conga roll with a low-pass opening |
| 40-56 | groove B (**drop**) | log drum line B: busier, with octave jumps and slides into the root; vocal chop hook (2 notes, 'ah', answered by the log drum); sax alto or marimba counter-line from bar 8; at bar 12 a 4-bar mute of the kick (log drum and shakers carry the groove) |
| 56-64 | solo | private-school moment: drums down to shakers + rim + congas, the log drum plays half the notes, sax alto (or felt piano) solos over the chords; organ swells |
| 64-80 | groove C (**drop**) | the fullest section: groove B with the log drum 'knock' layer doubled an octave up for one bar in four, vocal chop stabs on every bar's last 16th, piano doubled an octave up; one-beat stops at bars 8 and 16 filled by a log drum slide |
| 80-96 | outro | DJ-friendly mirror of the intro: elements leave every 4 bars (melody, log drum, chords, kick) until shakers and congas alone; the last log drum note slides down an octave and the organ chord fades |

## Sounds by role

- **kick**: short soft deep-house kick (909-like but rounder, ~55-60 Hz, 150-250 ms, low crest), NOT a long 808; it ticks the grid and leaves 45-110 Hz to the log drum. Drum factory: `drum_make` role 'kick' from a soft sampled kick + preset `909_kick` tuned to the tonic, shortened
- **snare**: a snap/clap or rim on 2 and 4, dry: `palmas_castanets` key 60 (real hand clap, stack 2 takes ~8 ms apart) layered with a rim/sidestick; never a big trap snare
- **bass**: the LOG DRUM is the bass: synth voice `synth/voices/logdrum.py`, preset `tube` (hollow, classic) or `deep` (round, private school), `knock` for percussive lines, `slide` for fills; notes in the F1-C2 area (one octave around the tonic), drop_st 12-20, glide 60-120 ms on overlapping notes. Optional sub under it only in breaks: `sh2_sub` or `modbass_slowsub` at -10 dB; private school can use `bass_finger_bb` for walking lines
- **main sound**: the log drum line itself, then the keys: piano chords (`piano`, `piano_felt` for softer cuts, `rhodes` for warm private school) in off-beat 16th stabs with jazzy voicings; the hook is the log drum + a 2-note vocal chop call and response
- **harmony**: `organ_drawbar` (long chord beds, the M1-style organ role; `organ_perc` for short stabs) or `juno_pad` / `jx_pad` under the piano; extended chords (m9, m11, maj7, 9sus4), voicings C3-C5; optional `marimba` or `kalimba` counter-melodies; `sax_alto` for private school leads and fills
- **perc**: the 16th bed: `cabasa` (alternate key 69 backward / 70 forward on 16ths, accents on the off-beat 16ths), `hihat_phat` (42 closed, 46 open on the off-beats, 45 loose for the swung 'tss'), PhISEM shakers (`synth/voices/phisem.py` preset `cabasa_hiss` or `trap_shaker` as an extra layer), `latin_perc_kit` congas (62 muted, 63 open, 64 tumba) and shaker (70/82), `latin_perc_extras` egg shaker (64); everything swung ~55-58%
- **fx**: white-noise sweeps and filtered risers before groove sections, reversed vocal chops, the log drum 'pew' as a transition, a dusty vinyl layer (`texture_vinyl_hiss`, very low) in intro/outro, short whistle or vocal shout (`vox_chop_choir_fx_kit`) on phrase ends
- **vocals**: breathy soprano chops: `vox_chop_choir_oo` (dark, pad-like, the classic amapiano 'oo'), `vox_chop_choir_ah` for the hook; `vox_chop_choir_fx_kit` breathy pp variants (keys 46-55) for answers; room for a sung or chanted vocal in groove B and C

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick              x...x...x...x...
kick_sparse       x.......x.......
snap              ....x.......x...
rim_332           ..o..o....o..o..
hat_open_offbeat  ..o...o...o...o.
hat_closed_16     gogogogogogogogo
shaker_16         goxogoxogoxogoxo
cabasa_16         oxoxoxoxoxoxoxox
conga             ...o..x....o.x..
tumba             x.........x.....
logdrum_rhythm_a  x..x..x...x.x...
logdrum_rhythm_b  x..x..x.x..x.xx.
logdrum_fill      x.xx.xx.xxxxxxxx
```

The `logdrum_*` rows are rhythms for the pitched log drum line (write the notes with the logdrum voice; its `DEMO_PATTERN` is a 2-bar F minor example). `kick_sparse` is for the solo, the break returns and the kick mutes in groove B. Swing all 16th rows (shakers, cabasa, hats, congas) by ~0.1-0.16 steps on the even 16ths; keep the kick and the snap straight.

## Measurements and targets

No track of ours defines this template yet: the bands are a starting point from the genre's balance (the log drum owns 45-110 Hz, the kick is short, highs are a dense but soft shaker bed) and the tolerance is 3 dB. Recalibrate after the first track judged good by ear, or analyse 1-3 references with `reference_analyze` (guide topic 'research').

Targets (`measure_mix(..., genre="amapiano")` checks them): integrated -10.5 to -8.0 LUFS, true peak <= -1.0 dBTP, drop bands [-10, -4.5, -6.5, -10, -11, -10.5, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 18-28 dB, intro growth >= 5 dB. Master preset: -9.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Harmony: two- or four-chord vamps held for a whole section: i9 | iv9 (in F minor: Fm9 | Bbm9), i9 | bVImaj7 | bVII9sus4 | v9, or a ii-V loop (Gm7b5 | C7#9 | Fm9 | Fm9). Voice the piano with the 3rd and 7th at the bottom and the 9th on top.
- The log drum is a melody, not a pulse: a 2-bar phrase answering itself, notes on the 'e' and 'a' 16ths, one slide per bar at most, an octave jump at phrase ends. Leave the downbeat to the kick now and then.
- Piano stabs land on off-beat 16ths (steps 3, 6, 11, 14) and are short; the organ/pad holds the same chord so the stabs float on it.
- The shaker bed is the engine: cabasa + shaker + closed hat on three slightly different swing amounts and pans, a quiet PhISEM layer so no two 16ths repeat.
- Build-ups are subtractive: mute the kick, low-pass the log drum, a conga roll, then everything back on the 1. No snare rolls.
- Private school: slower (110-112), `deep` log drum, more Rhodes/felt piano, sax alto, walking `bass_finger_bb` in the solo.

## Slowed version

Factor 0.89: long tails on organ, vocal chops and sax; log drum, kick and shakers dry; at 0.89 the log drum sits a tone lower, so write the line in the upper half of F1-C2.

## Pitfalls

- an 808 or a long sub instead of the log drum: the genre is the woody 'pew' with slides, not a trap bass
- a long or boomy kick: it masks the log drum in 45-110 Hz; keep it short and soft
- straight, quantised shakers: the 16th bed needs ~55-58% swing and accents on the off-beat 16ths
- trap hi-hat rolls and big trap snares
- a log drum so distorted it becomes a reese: drive under ~0.6, the tube formant gives the character
- too many elements at once: amapiano moves by muting and filtering over long sections
- triads: use 7th/9th/11th chords, or it sounds like generic EDM

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above. The instruments named above (`instrument_render`) are the first choice; these searches are for extra one-shots.

- kick: `sounds_search(category='drums', role='kick', query='soft deep house kick', licence='free')`
- clap: `sounds_search(category='drums', role='clap', query='snap clap dry', licence='free')`
- shaker: `sounds_search(category='drums', role='shaker', query='shaker cabasa 16th', licence='free')`
- conga: `sounds_search(category='perc', query='conga bongo', licence='free')`
- keys: `sounds_search(category='keys', query='organ piano rhodes chords', licence='free')`
- vocal: `sounds_search(category='choir', query='vocal chop oo ah breathy', licence='free')`
- riser: `sounds_search(category='fx', query='white noise sweep riser', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
