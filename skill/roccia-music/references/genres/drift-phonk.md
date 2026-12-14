# Drift phonk

Drift phonk with a melodic distorted cowbell as the main sound, a swinging 808 between tonic and fifth, ping-pong hats, clap on 2 and 4, a half-time 'lean' section and a tape-stop arrest filled with sound design.

- **Tempo:** 120-140 BPM, typical 130.
- **Keys:** B minor, C# minor, A minor.
- **Also called:** phonk, drift, cowbell phonk, phonk drift.

## Form (bars from 0)

Total 98 bars; at 130 BPM a bar lasts 1.846 s (about 3.0 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | theme textures (e.g. a pendulum clock: tick left, tock right, on quarters), a bed of sand/metal |
| 4-8 | intro2 | the cowbell peeks in with long notes on tonic and fifth, left and right, filter closed (0.5-1.4 kHz) |
| 8-12 | presentation | the cowbell alone and open, riff A, a reverberated hit on 1; 808 and kick enter at bar 2 with a charging ratchet; a quarter-note gap at the end filled by the reversed cowbell |
| 12-28 | dropA (**drop**) | kick, clap on 2 and 4, 8th hats ping-pong L/R with a 32nd roll every 4 bars; 808 swinging tonic-fifth (bVI-V at bar 4); cowbell riff A with a pendulum filter |
| 28-44 | dropB (**drop**) | riff B higher and busier, 16th hats and open hat, more 808 glides and octave jumps |
| 44-52 | lean | half time, clap on 3: the beat leans; counterweight hit and sub drop on 1; long 808 notes, sparse cowbell, slower filter; tape stop at the end |
| 52-53 | arrest | the stop filled: a band-noise pass L->R, a heavy hit whose tail swings and stops, ticks slowing to a stop, the ratchet recharging, reversed cowbell in |
| 53-69 | dropC (**drop**) | riffs A and B alternating; one whistle hit on bar 1 |
| 69-77 | swing_turn | only kick and clap, ticks instead of hats; the 808 glides from extreme to extreme every half bar; wide resonant cowbell filter (0.45-7 kHz) |
| 77-93 | dropD (**drop**) | the fullest: riffs B and A, cowbell doubled an octave below panned opposite, 16th hats |
| 93-97 | outro | rhythm stays, the clock returns |
| 97-98 | end | cowbell, 808, kick, clap, impact together; ~1 s of sound and done |

## Sounds by role

- **kick**: short punchy kick tuned to the tonic
- **snare**: 808-style clap layered with a real group clap
- **bass**: 808: clean sine sub with an 8 ms pitch punch, a saturated layer only above 95 Hz, mono, glides; the tail falls in ~160 ms to a low floor (this makes the bounce)
- **main sound**: melodic cowbell built in four layers per note: two band-limited squares (note + pure fifth), band-pass with a two-stage envelope; a sine body for pitch; asymmetric tanh distortion; the first ~160 ms of a real cowbell hit retuned per note, round robin; pendulum low-pass and pan in time
- **harmony**: none needed: the cowbell riffs carry the harmony; textures (clock, sand, bowed brake drum) tuned to the key
- **fx**: tape stop, reversed cowbell for every quarter-note gap, ratchet charge, counterweight hit, sub drop, one whistle per drop at most
- **vocals**: no vocal chops; textures instead

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick           x.....x...x.....
clap           ....x.......x...
hat            x.x.x.x.x.x.x.x.
hat_roll_bar4  x.x.x.x.x.xxxxxx
hat_dropB      xoxoxoxoxoxoxoxo
clap_lean      ........x.......
```

## Measurements and targets

Our drift phonk track (130 BPM, B minor, 98 bars, 3:00) measured in the drops about [-15.1..-15.5, -3.0..-3.3, -7.1..-8.7, -11.5..-13.9, -10.5..-11.8, -8.2..-9.0, -12.2..-13.3] with bounce 16.0-18.2 dB, drop LUFS -9.2/-9.5, correlation 0.94-0.95, side below 150 Hz -22/-24 dB; the lean and swing sections 11.5-12.6 dB (deliberate). 20-45 Hz was 8 dB under the generic reference because the 808 sits on B1/F#1 (62/46 Hz): tune the kick to the low fifth if the floor is missing. Intro per bar: -28.8, -24.8, -27.0, -27.3 | -16.3 ... | cowbell -13.6 | 808 -12.5 | drop -9.9.

Targets (`measure_mix(..., genre="drift-phonk")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-14, -3.5, -8, -12.5, -11, -8.6, -12.7] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3 dB, bounce 16-22 dB, intro growth >= 12 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Riff A: 3-3-2 swinging between tonic and fifth with an answer; riff B: a pendulum octave in 16ths; S: long notes for the lean.
- Every quarter-note gap at phrase ends is filled by the reversed main sound.
- The pendulum is in the stem: the low-pass is brighter when the swing passes the centre, darker at the extremes.

## Slowed version

Factor 0.89: longer tails on cowbell, FX and textures; 808 and drums dry.

## Pitfalls

- a cowbell that sounds synthetic or toy: add the real metal attack, check 'toy synth' with sound_listen
- Brazilian montagem figures (CLAP cannot tell them apart from phonk, so judge by pattern: no montagem bounce here)
- a resonant pendulum filter that whistles (resonance above ~0.5)
- riffs too dense under a rap: keep a sparse long-note version ready

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- cowbell metal: `sounds_search(category='perc', query='cowbell', licence='free')`
- clap: `sounds_search(category='drums', role='clap', licence='free')`
- ticks: `sounds_search(category='perc', query='woodblock', licence='free')`
- texture: `sounds_search(category='perc', query='ocean drum brake drum ratchet', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
