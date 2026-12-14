# Cinematic ballad / boom bap

A dark cinematic ballad over a slow but hard boom bap: a real piano motif as the main sound, long strings, a round 808, dusty real drums with swing, lots of space for the voice and one dramatic turn. One of the few templates with a chorus.

- **Tempo:** 68-92 BPM, typical 75.
- **Keys:** Bb minor, C minor, D minor.
- **Also called:** boom bap, dark ballad, cinematic boom bap, ballad, piano boom bap, ballad boom bap.

## Form (bars from 0)

Total 60 bars; at 75 BPM a bar lasts 3.200 s (about 3.2 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | intro | the piano alone playing the motif, vinyl crackle under it; a wind-breath from bar 2 |
| 4-8 | intro2 | long cellos swelling, the motif again; filtered hats; bars 2-3: the 808 presented with kick and snare behind an opening low-pass; on the last beat everything breaks off, leaving the piano's suspended note |
| 8-24 | verse1 (**drop**) | groove A: kick on steps 0, 7, 10, snare on 2 and 4, 8th hats with swung ghosts, ghost snare; round 808 on the roots, the fifth in the last bar of each round; motif fragments; violas from bar 8; stop at the end filled by a reversed piano chord |
| 24-32 | chorus1 (**drop**) | crash, open hat every two bars, full strings pumped by the kick, piano block chords and a simple hook line; tape stop filled by a reversed cymbal |
| 32-44 | verse2 (**drop**) | groove B, bouncier: kick also on steps 3 and 13, 16th hats, 808 octave jumps; mostly left-hand piano; the wind returns at the end |
| 44-48 | turn | half-time drums behind a low-pass; the 808 slides down 2 semitones at the end of each bar; cello tremolo, viola cluster; the piano detunes (wow up to +/-45 cents, a detuned double, highs fading) |
| 48-49 | suture | the piano is 'stitched' back in tune in one sixteenth; rim clicks every 16th in crescendo; kick, 808, short strings and staccato piano on steps 0, 3, 6, 9; hard stop on step 12 |
| 49-50 | pause | only a breath growing and breaking off, two sixteenths of near silence, then a reversed piano chord rising |
| 50-58 | final_chorus (**drop**) | everything back, fuller: crash, violas an octave up in the second half, a low choir 'oh' (only here), the motif an octave up |
| 58-60 | outro | the motif's sigh alone over a long 808 note; last hit on the middle of the last bar: low tonic chord, kick, snare, crash, 808, strings; tails only |

## Sounds by role

- **kick**: real kick with a sine body and tape (dusty, hard hitting)
- **snare**: real snare with wires in a drum room + a group clap underneath; a drier snare layer at -8 dB for the crack
- **bass**: round 808: sine with a touch of 2nd/3rd harmonic, very light saturation, no growl
- **main sound**: real grand piano, dry and close (a little room, a touch of tape): a 4-bar motif over the i-bVI-iv-V loop that sighs, finds the painful major seventh on bVI and ends open on the leading tone; presented alone, then always in fragments
- **harmony**: cellos (sustain and tremolo), violas; a low choir only in the final chorus
- **fx**: vinyl crackle (synthesised), a wind-breath, reversed piano chords and cymbals for the stops, tape stop
- **vocals**: the sparsest, most dynamic template: lots of room for verses and a sung or rapped hook

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick          x......x..x.....
kick_grooveB  x..x...x..x..x..
snare         ....x.......x...
snare_ghost   ......g.......g.
hat           x.g.x.g.x.g.x.g.
hat_grooveB   xoxoxoxoxoxoxoxo
rim_suture    oooooooooooooooo
```

## Measurements and targets

Our cinematic ballad (75 BPM, Bb minor, 60 bars, 3:13, with chorus) measured verse1 [-11.2, -4.1, -7.0, -10.1, -9.6, -10.4, -14.2] bounce 19.7; chorus [-11.5, -6.0, -5.5, -10.5, -9.1, -8.6, -13.8] bounce 18.8; verse2 [-12.7, -4.0, -5.8, -8.3, -11.4, -14.1, -16.1] bounce 17.3; turn [-12.0, -5.5, -8.0, -11.2, -7.9, -6.8, -13.5]; final chorus [-12.2, -6.3, -6.3, -8.8, -8.9, -7.8, -13.5] bounce 18.9. Master -9.6 LUFS, -1.3 dBTP, correlation 0.71. The first render had 45-70 at -3.3, 2k+ at -19 and bounce 14: the 808 went down 2.5 dB with less sustain, hats and snare up, highs opened. Intro per bar: -14.7, -15.5, -14.4, -16.4, -13.9, -14.1, -11.6, -12.4 -> verse -10.8 (only ~5 dB of growth).

Targets (`measure_mix(..., genre="cinematic-ballad")` checks them): integrated -10.5 to -8.5 LUFS, true peak <= -1.0 dBTP, drop bands [-11.6, -5.3, -6.3, -9.8, -9.2, -9, -13.8] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 2.5 dB, bounce 16-22 dB, intro growth >= 4 dB. Master preset: -9.5 LUFS, ceiling -1.0 dBTP.

## Tips

- Choose drums by CLAP against 'dusty boom bap, hard hitting 90s hip hop record' and keep the winner even if you built another.
- Swing around 0.16 steps on the ghost notes.
- The turn-suture-pause sequence is the drama: detune, stitch, silence, return.

## Slowed version

Factor 0.89: longer tails on piano, strings, choir and FX; drums and 808 dry.

## Pitfalls

- gated 80s snares: they sound synthwave
- a soft, polite beat: the drums stay hard and dusty
- the motif looping everywhere: fragments, octave changes, the full statement only at the turn
- an intro lifted too much by the master: thin the first bars if it should feel fragile

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- piano: `sounds_search(category='keys', query='grand piano', licence='free')`
- strings: `sounds_search(category='strings', query='cello viola sustain tremolo', licence='free')`
- drums: `sounds_search(category='drums', query='kick snare hat rim crash acoustic', licence='free')`
- choir: `sounds_search(category='choir', query='male voice oh', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
