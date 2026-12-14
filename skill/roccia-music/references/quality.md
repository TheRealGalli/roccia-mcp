# Quality rules (with numbers)

These rules come from tracks that listeners judged finished and strong. Each rule says what to do, how to measure it,
and the target. Genre templates may override a number (their `targets`); when they do, the template wins. The user
may break any rule on purpose: then note it and follow them.

## 1. Sounds

### 1.1 One main sound, presented, not spammed
- Every track has **one** main sound with a clear identity (a bowed vibraphone glide, a melodic cowbell, a screech, a
  whistle, a real piano motif, a distorted real guitar...). It carries the theme.
- **Presentation**: the first time, it plays alone or almost alone (1-2 bars), or with a gesture that says "this is
  the sound" (a bell hit and three notes opening into a reverb, a solo note that bends into the key's colour note).
- **Use in phrases**, never as a carpet: 1-bar calls and answers, one phrase every 2-4 bars in a drop, rest in verses.
  Target: present in **at most ~40-50 % of the bars**; `arrangement_validate` warns above 70 %.
- Where the arrangement needs more, use **another good sound** (real brass answering, strings, a choir), not more of
  the main sound.
- Vary it: an octave lower and darker in the turn, in a scale run in the build, one last big gesture at the end.

### 1.2 The leader of the drop is presented first
- Whoever leads the drop (the 808/bass, or the main sound) is heard **before** the drop: typically alone for 1-2 bars
  behind a low-pass that opens (for example 140 Hz -> open), or a fade-in from -9 to -2 dB.

### 1.3 Real instruments where they matter
- Piano, strings (section and solo, sustain, tremolo, staccato), brass (horns, trombones, trumpets, "braams"), Rhodes,
  clean and distorted guitar (through an amp chain), choir and voice sections, orchestral and world percussion:
  render them from sampled libraries (`instrument_render(...)`), with sections (several voices) for width.
- Synths only where they are the genre's identity (reese, screech, synthwave poly, G-funk whistle) and always
  checked against "cheap" descriptions with `sound_listen(...)`.

### 1.4 Nothing toy-like, nothing "cheap 80s"
Rejected repeatedly by listeners unless explicitly requested:
- clean sine or square **beeps** as a lead or "Morse" motif;
- generic **acid 303** lines and **trance supersaw** stabs, when they sound like a preset;
- a **distorted synth bass layered under the 808** to make it audible on phones (it sounds broken and "not an 808");
  instead raise the 808's own harmonics slightly and add a clean octave;
- **synthetic formant choirs** (use a sampled voice section instead);
- **text-to-speech / AI voices** as hooks or shouts;
- shouted chants that sound comic; a filter-only "throat singing" must be checked;
- gated 80s snares in genres that are not synthwave.

Check: `sound_listen(files, describe=["<what you want>", "cheap 80s toy synth", "thin plastic"])`. Keep the
candidate only if the positive description wins clearly (for example 0.47 vs 0.34). In a full mix, "toy synth"
should score far below the genre description (for example 0.01-0.12 vs 0.25-0.35).

### 1.5 Every sound in its own place
- No crowded mids. One element owns each band at a time; protagonists 8-12 dB above the bed.
- **One sub at a time** below 60 Hz: the 808 or the drone or the impact, never stacked.
- High-pass every non-bass layer at 40-100 Hz.
- With rap or singing: in verses keep 300 Hz-3 kHz free (no lead, thin pads, main sound resting).

### 1.6 Drum one-shots that sound "today" (numeric targets)
- **Kick (hard genres)**: attack <= 2 ms; click 3-8 ms in 1-4 kHz; pitch drop from hundreds of Hz to the tonic in
  20-40 ms; saturated tonal tail (harmonics 2-8 at -5/-14 dB); crest 5-8 dB; -20 dB at 130-550 ms (short in verses,
  longer in drops); mono below 150 Hz.
- **Kick (round / boom bap / synthwave)**: from ~90 Hz down to 45-50 Hz, -20 dB at ~90 ms, -40 dB at ~330 ms.
- **Snare / clap**: body 180-300 Hz, noise 1-4 kHz (synthwave: strong 4-7 kHz), -20 dB within 90-110 ms
  (gated reverb ~250 ms only where the genre wants it), crest ~8-9 dB.
- **Percussion**: centred 1-4 kHz, -20 dB within 60 ms, light clip.
- **Melodic one-shots (bells, plucks, stabs)**: attack <= 2 ms, -20 dB within ~250 ms, **no reverb baked in**: space
  is added in the mix, the same for all.
- **Coherence**: the whole kit goes through the same final chain (same saturation/clip), so crests land in these
  ranges with one colour.

### 1.7 The 808: alive, not distorted
- Sine body plus a light 2nd/3rd harmonic; a 8-10 ms pitch punch; saturation only on a layer **above ~95 Hz** (phones
  hear the harmonics, the sub stays clean); mono; glides done by varispeed (resampling) for smooth slides.
- The tail falls fast (~150-200 ms to a low floor): this is what makes the bounce.
- Tonic below ~45 Hz (C1-E1)? Put the 808 an octave higher and add a separate short sine sub an octave below
  (phase-coherent). A too-low, too-loud sub killed the bounce (8 dB) in one of our tracks; moving it up fixed it.

## 2. Measurements of the drop

Measured with `measure_mix(...)` on each drop section.

### 2.1 Band balance
Seven bands, energy in dB relative to the total: **20-45, 45-70, 70-110, 110-200, 200-500, 500-2k, 2k+ Hz**.
- Generic reference for a bass-driven drop: **about [-7, -5, -7, -10, -11, -10, -13]**, tolerance about +/-2.5 dB.
- The key moves the low bands: a tonic at 45-70 Hz (F#1-C#2) puts the energy in 45-70 and leaves 20-45 at -11/-16.
  That is fine; say so in the note.
- Mids left lower on purpose for a voice (200-500 or 500-2k at -13/-15) are fine in verses; drops should be fuller.
- Genre targets: see each template (`drop_bands`, `band_tolerance_db`).

### 2.2 Bounce
- Definition: envelope of 30-110 Hz in 10 ms windows; per beat, peak minus valley; median over the section.
- **Target 16-25 dB** for most genres. Galloping hardstyle bass with a hole can reach 30-45 dB; deliberately
  "leaning" sections (half-time, turns, choir drops) measure 10-14 dB and that is acceptable if intended.
- Levers: shorter bass tail, sidechain from the kick, a hole on a 16th, kick and bass not overlapping.

### 2.3 Loudness and peaks
- **Master: -9/-10 LUFS integrated** (accepted range about -10.5 to -8.5), **true peak <= -1 dBTP**.
- MP3 encoding can push peaks over the ceiling: lower 0.6-0.8 dB before encoding (export does it); report both numbers.
- Section loudness: drops -8 to -10 LUFS; turns and breaks 1-4 LU quieter.
- Pre-master peaks above +6 dB mean the limiter is crushing the big hits: lower the impacts, not the mix.

### 2.4 Stereo
- L/R correlation positive (typical 0.7-0.95 on the whole track); below 150 Hz practically mono (side -15 dB or less;
  our drops measure -20 to -26 dB). Width lives in reverbs, pads, choir, FX.

## 3. Form

### 3.1 The intro is born quietly and grows
- Start 10-20 dB under the drop (per-bar RMS), grow in steps every 2-4 bars: textures -> main sound presentation ->
  bass presentation -> filtered drums -> drop. It takes about 10 s more than a dry intro.
- Typical measured intros (dB RMS per bar): -23, -21, -16, -17, -15, -16, -12, -11 -> drop -10; or -29 ... -13 -> -10.
- Target: **growth >= 6 dB** from the first bars to the drop (genre template `intro_growth_db`). A solo-piano intro
  lifted by the master may only grow 5-6 dB: thin the first bars if it should feel fragile.

### 3.2 Phrases and blocks
- Blocks of 4/8/16 bars. Drops of 16 (2 x 8). Phrase rules: bar 1 = impact/accent (double kick, crash, the main
  sound's call), bar 5 = small variation (extra kick, fill), **bar 8 = event** (stop, roll, fill).

### 3.3 Stops are filled
- Every stop (end of phrase, before a drop, a tape stop) is **filled** with sound design: tape stop + downlifter,
  reversed main sound or reversed cymbal, impact, a theme gesture, a tuned FX, a choir swell.
- Allowed near-silence: one beat (or less) right before a drop as a breath (-33/-41 dB), or where the voice will be.
  No dead air elsewhere.

### 3.4 Variety and the turn
- Drops differ: different groove (A/B/C/D), bass figure, register of the main sound, added instruments.
- **A turn in the middle**: half-time, a breakdown with the main sound's full phrase, a different groove, a "boss"
  moment. Then a bigger final drop.
- The rhythm should not die in outros of energetic tracks: keep the groove and close on a hit.

### 3.5 Dry, hard ending
- End on the last hit (all layers together, often on the tonic), let its **natural tail** ring (1-3 s above -50 dB),
  then nothing. No fade-outs, no empty seconds. `end.tail_s` 1-2.5.

## 4. Space and the slowed version

### 4.1 Per-bus reverbs
- Characteristic sounds get their **own** reverb bus (main sound, strings, choir, FX). Bass and drums stay dry (a
  short room on drums is fine). High-pass reverb returns at 150-250 Hz; low-pass at 4-8 kHz for dark spaces.
- Pre-delay in time: 1/64-1/32 note keeps sources in front. Decay in bars: 1-2 bars for "instrument" tails.
- Synthetic IRs cover any length without licence issues; recorded free IRs give character (concrete, stone, metal).

### 4.2 The slowed version is a separate render
- Rendered from the same arrangement with the `slowed` overrides: **longer tails** on the characteristic sounds and
  one shared space for music and FX; **bass and drums dry**.
- Then varispeed of the whole mix: factor **0.88-0.90** (tempo x factor, pitch 12*log2(factor) semitones; 0.89 =
  -2 semitones). 0.8 is the classic "slowed + reverb"; 0.5 is "hyper slowed" (then compose the 808 an octave up).
- Master to the same LUFS target; check the ending still ends.

## 5. Checklist before delivery

- [ ] Main sound presented alone/with a gesture, in <= ~50 % of the bars, varied.
- [ ] Drop leader presented before the drop.
- [ ] Drop bands within tolerance (or deviations explained); bounce 16-25 dB (or genre range).
- [ ] Intro grows >= 6 dB (or genre value); stops filled; a turn; drops differ.
- [ ] Master -9/-10 LUFS, true peak <= -1 dBTP; correlation positive; lows mono.
- [ ] Hard ending, tail <= ~3 s.
- [ ] Slowed rendered separately, measured.
- [ ] `licence_audit` clean; credits listed.
- [ ] Note written in the user's language, with an honest "to judge by ear" list.
