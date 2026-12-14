# Acid house

Chicago-born house (1987-) built on a TB-303 bassline: a 16-step, mostly 16th-note riff with accents and slides, played for minutes while the cutoff, resonance and envelope knobs are ridden by hand. Under it a dry 909 groove: four-on-the-floor kick, clap on 2 and 4, open hat on every offbeat, swung 16th closed hats. Harmony is minimal (one or two chords, often just the riff's root), with string-machine or pad chords in the breaks. The tension curve comes from the filter, not from new notes: the same riff goes from muffled to screaming over 32-64 bars.

- **Tempo:** 118-130 BPM, typical 124; swing the 16th hats and shaker about 54-58% (the 303 riff and the kick stay straight, or take the same light swing).
- **Keys:** A minor, E minor, G minor, F minor, D minor.
- **Scale:** the riff lives on the root, its octave, the minor 3rd, 4th, 5th and flat 7th (minor pentatonic + the b2 or b5 as a passing tension); chords, when present, are i-bVII or i-iv minor 7ths/9ths, often a single sustained minor chord.
- **Also called:** acid, acid house, chicago acid, acid techno house, 303 house, acieed.

## Form (bars from 0)

Total 97 bars; at 124 BPM a bar lasts 1.935 s (about 3.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-16 | intro | DJ-friendly: bars 1-8 909 kick + closed hats only; bars 9-16 clap and offbeat open hat enter, the acid riff fades in almost closed (cutoff ~250 Hz, env_mod low), ride on bar 13 |
| 16-32 | groove | full drums, acid riff A with the cutoff rising slowly over 16 bars (300 -> 700 Hz), sub under it; one-bar clap fill on bar 16; no chords yet |
| 32-48 | drop1 (**drop**) | the acid section: riff A wide open, resonance 0.85-0.92, env_mod and decay ridden every 4 bars, accents doing the groove; juno_strings top notes or a jd_techno stab on bar 1 of each 4; crash on bar 1 |
| 48-56 | break | kick and sub out; jupiter_pad (or jupiter_strings) minor chord, the riff alone with long delay and reverb, cutoff swept down then up; hats filtered; last 2 bars clap/snare roll in 8ths then 16ths |
| 56-64 | build | kick back on 4/4 without the clap, riff B (more slides, octave jumps) with the cutoff climbing from closed to open, resonance up to 0.95, white-noise riser; last beat empty |
| 64-80 | drop2 (**drop**) | the peak: riff B screaming (screamer preset or drive 2-3), pad chords held, extra percussion (cowbell-like rim, shaker), OTT depth up on the music bus; bars 13-16 the riff detunes or drops an octave |
| 80-96 | outro | DJ-friendly: the cutoff closes over 8 bars, pad and riff leave, drums alone for the last 8 (mixable) |
| 96-97 | end | kick + clap + the last acid note with a delay tail; nothing after |

## Sounds by role

- **kick**: 909 kick (drum voice preset 909_kick) tuned near the riff root (A1 = 55 Hz, G1 = 49 Hz), ~300-400 ms, punchy click, slightly saturated; four on the floor, never boomy
- **snare**: 909-style clap on 2 and 4 (sampled clap from the free pack) layered with a short snare_analog voice at -6 dB; short room/plate (ir_plate_a, wet 0.1-0.15)
- **hats**: 909-style hats: drum voice presets hat_closed (swung 16ths, velocity pattern) and hat_open on every offbeat 8th, choked by the next closed hit; hihat_phat or cabasa as an organic top layer at low level; ride from the free pack in drops
- **bass**: the 303 riff IS the bass: synth voice synth/voices/acid303.py, riff on the A1-A2 octave; under it an optional clean sub (sh2_sub or modbass_slowsub, or the acid303 dark_sub preset) only on the root, -8 to -10 dB, mono below 150 Hz
- **main sound**: the acid line: acid303 voice, preset classic or squelch for the riff, rubber_square for a rounder square version, screamer for the peak; automation of cutoff / resonance / env_mod over the sections and a different decay_ms per section (the knob-riding is the hook); drive 1.5-3 for a distorted 'acid through a pedal' version; sh2_acid (sampled SH-2 resonant saw) as a doubling or a backup when a sample-based line is wanted
- **harmony**: sparse: juno_strings top-note lines (C4-C7) or jupiter_strings for string-machine chords, jupiter_pad / jupiter_pad_unison for break chords, jd_techno or organ_perc short stabs on the offbeats, piano_bright house-piano chords as an optional variant; one or two chords only
- **fx**: tempo-synced dotted-8th delay on the 303 (feedback 0.3-0.45, filtered), short plate on clap, white-noise risers and downlifters, crash on drop entries, a vocal shout or vox_chop_choir_fx_kit stab as the 'acieed' call; texture_vinyl_hiss (CC0) very low for a dusty 1988 version
- **vocals**: mostly instrumental; short chant or spoken hooks, or a diva line over the break; keep the riff out of 1-3 kHz under a voice (cutoff lower)

Where they are: the acid line is the built-in synth voice acid303 (numpy port of Open303, MIT), rendered with the MCP tool `synth_voice(voice="acid303", out_path=..., notes=[[beat, "A1", dur_beats, velocity, accent, slide], ...], bpm=..., preset="classic", params={"cutoff": ..., "resonance": ..., "env_mod": ..., "decay_ms": ..., "drive": ..., "automation": {"cutoff": [[beat, hz], ...], "resonance": [...], "env_mod": [...]}}, loop_bars=1 or 2)`; presets `classic`, `squelch`, `rubber_square`, `dark_sub`, `screamer` (and `hardtekk`); `loop_bars` with `bpm` gives an exact-length seamless loop of the riff. Render each section separately when `decay_ms` or `drive` must change. The 909 kick, analog snare and hats are the modelled drum voices, made with `drum_make` layers `{"voice": "909_kick", "note": "A1"}`, `{"voice": "snare_analog"}`, `{"voice": "hat_closed"}`, `{"voice": "hat_open"}` (one hit per call), then `drum_kit_build` next to sampled claps and rides. `juno_strings`, `jupiter_strings`, `jupiter_pad`, `jupiter_pad_unison`, `jd_techno`, `organ_perc`, `piano_bright`, `sh2_acid`, `sh2_sub`, `modbass_slowsub`, `hihat_phat`, `cabasa`, `vox_chop_choir_fx_kit`, `texture_vinyl_hiss` are sampled instruments (`instruments_list`, `instrument_render`). The multiband squash is the bus key `"ott"` (depth 0-1; uses the OTT plug-in and is skipped with a warning if it is missing) or, without plug-ins, the numpy compressor `fx.multiband.ott(x, preset="gentle")` on the music bus / `preset="ott", depth=0.3-0.5` on the acid line. The plate is the impulse response `ir_plate_a` (reverb fx `{"ir": ..., "mix": 0.12}`).

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
kick                  x...x...x...x...
kick_fill             x...x...x...x.xx
clap                  ....x.......x...
clap_roll             ....x...x.x.xxxx
hat_closed            gog.gog.gog.gog.
hat_open              ..o...o...o...o.
hat_16ths             xgogxgogxgogxgog
ride                  o.o.o.o.o.o.o.o.
shaker                gogogogogogogogo
rim_cowbell           ...o..o....o..o.
snare_roll_break_end  o...o...o...o...  then  o.o.o.o.oooooooo
acid_rhythm_a         x.ox.oo.x.ox.o.o
acid_rhythm_b         xoox.oxoo.xox.oo
```

`hat_closed` leaves the offbeat 8th free for `hat_open` (which the closed hat chokes); `hat_16ths` is the denser drop variant. `ride` on the 8ths only in drops. `acid_rhythm_a` / `_b` are rhythms for the 303 line, not drums: `x` = accented step, `o` = normal step, `.` = rest (or the previous note slid/tied into it); write the pitches with the acid303 voice. `kick_fill` and `clap_roll` only on the last bar of an 8- or 16-bar phrase.

## Measurements and targets

Not yet measured on a finished acid house track made with this method: the band targets are a starting point estimated from the house/garage balance (a 909 kick slightly under the hardtekk low end, more 110-500 Hz and 500-2k for the resonant 303), hence the wider tolerance. Replace them with the measured drop sections of the first track judged good by ear.

Targets (`measure_mix(..., genre="acid-house")` checks them): integrated -10.0 to -7.5 LUFS, true peak <= -1.0 dBTP, drop bands [-11, -5.5, -7, -9.5, -9.5, -8, -12] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 3.0 dB, bounce 15-25 dB, intro growth >= 6 dB. Master preset: -8.5 LUFS, ceiling -1.0 dBTP.

## Tips

- The riff: 16 steps in one bar, 3-5 pitches over two octaves (in A minor: A1, A2, C2, D2, E2, G2, plus a Bb or Eb as a passing bite), 3-5 accents and 2-4 slides per bar; short gates (0.15-0.2 beats) for the staccato squelch, a slide into an octave jump is the classic gesture. Repeat it, do not develop it: riff B differs only in 2-4 steps.
- The knobs are the arrangement: cutoff 250 Hz (intro) -> 500 (groove) -> 900-1500 (drops) -> back to 300 (outro), in log ramps over 8-16 bars; resonance 0.7 -> 0.9+; env_mod up when the cutoff is low, down when it is open; a shorter decay_ms (200-350) makes it bite, longer (800-1400) makes it rubbery.
- Accents and the kick: put accents off the kick (on the 2nd or 4th 16th of a beat) so the riff answers the four-on-the-floor; sidechain the 303 lightly (-3/-4 dB), not to pumping.
- Chords: one minor 7th or 9th (Am9, or Am7 - Gmaj7) held in the break, juno_strings top notes on the drops; the riff root must agree with the chord root.
- Delay is part of the sound: a dotted-8th delay with high-pass ~300 Hz on the 303 in breaks and builds, off or very low in the drops.
- OTT on the 303 (depth 0.3-0.5) brings the squelch and the resonant peak forward; on the music bus keep it gentle; never on the kick.

## Slowed version

Factor 0.89: the 303 squelch gets darker and rubberier, which suits it; add delay feedback, keep the kick dry. Below 0.85 the four-on-the-floor drags: rebuild the hats in 16ths at the new tempo.

## Pitfalls

- a static acid riff with fixed knobs: ride cutoff, resonance, env_mod and decay over every section
- every step accented or every step slid: 3-5 accents and 2-4 slides per 16 steps
- a riff on 16 different notes: 3-5 pitches plus octave jumps, repetition is the hypnosis
- a separate bassline fighting the 303 in 45-200 Hz: the riff is the bass, add only a quiet root sub
- big supersaw trance stacks and long hall reverbs in the drops: dry, raw 909 + 303
- straight robotic hats: swing the 16ths ~54-58% and vary velocity
- the squelch at full resonance for the whole track: save screamer/drive for the peak

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the voices above.

- clap: `sounds_search(category='drums', role='clap', query='909 clap', licence='free')`
- kick_click: `sounds_search(category='drums', role='kick', query='909 house kick', licence='free')`
- ride: `sounds_search(category='drums', role='cymbal', query='ride', licence='free')`
- crash: `sounds_search(category='drums', role='cymbal', query='crash', licence='free')`
- riser: `sounds_search(category='fx', role='transition', query='noise riser', licence='free')`
- plate: `sounds_search(category='ir', query='plate', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
