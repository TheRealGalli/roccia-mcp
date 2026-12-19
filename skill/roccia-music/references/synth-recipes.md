# Synth recipes and synthesis lessons

## 1. Recipes (tools)

- `synth_recipes(role=None, genre=None)` lists the shipped recipes and whether each one is available (it may need a
  free plugin: Surge XT, Dexed or Odin2).
- `synth_render(recipe, notes, out_path, bpm=..., time_unit="beats", ...)` plays new notes through a recipe and
  normalises the result (about -16 LUFS, peak <= -1 dBFS) with a manifest.
- `synth_recipe_save(recipe)` stores a new recipe (plugin + patch or parameters + effect chain + notes about range).
- A recipe = an instrument (Surge XT patch from its factory/third-party library, a Dexed voice we authored or one shipped
  with the official install, Odin2 parameters, or a built-in numpy synth) + an effect chain + metadata (role, genre,
  usable range, character notes).
- Audio rendered from free plugins is yours. The five free plugins come with the package (`plugins_install()` only
  repairs them).

## 1a. Every preset of the synths, knobs that move, notes from MIDI

- **Presets.** `synth_recipes(presets="words")` searches the synths' own presets: about 3,000 Surge XT patches
  (factory and third-party sound designers: Luna, Altenberg, Rozzer, ...) and the 1,056 DX7 voices of Dexed's
  built-in cartridges. Every word must appear in engine, author, category or name ("warm pad", "luna bells",
  "dexed piano", "808"); `role=` filters (bass, pad, lead, pluck, keys, bell, brass, strings, winds, guitar, arp, perc,
  fx, chords, poly, other). `presets=""` gives the counts per role. `synth_render(recipe="surge:Pads/MKS-70 Warm Pad",
  ...)` plays a preset as it is; its `layer` goes into a saved recipe to add fx or stack layers. Audition three or
  four candidates on the real notes before choosing: names promise more than they deliver.
- **Knobs.** `synth_recipes(knobs="<recipe or preset id>")` lists the useful knobs of its synths (filter cutoff and
  resonance, volume, envelope, unison detune, LFO rate, sends) with the current raw value and what raw 0 / 0.25 /
  0.5 / 0.75 / 1 mean (Surge cutoff 0.5 = 587 Hz); add `presets="words"` to search all of them by name (Surge ~775,
  Dexed ~184, Odin2 ~259). `synth_render(..., automation={"a_filter_1_cutoff": [[0, 0.3], [16, 0.85]]})` moves them
  along straight lines, times in the notes' unit: a filter that opens into the drop, a wobble (points every 1/8), a
  slow detune on a pad, a volume swell. A knob held still sounds exactly like no automation.
- **MIDI in.** `synth_render`, `synth_voice` and `instrument_render` take `midi="melody.mid"` (or `{"path", "track",
  "channel", "transpose", "from_beat", "to_beat"}`) instead of notes: a melody from FL Studio, a keyboard take. The
  notes keep their beats; bpm defaults to the file's tempo; the result lists the file's tracks. instrument_render
  also uses the file's sustain pedal and mod wheel.

## 1b. Recipe effect chains

A recipe's `fx` is a list applied in order after the synth layers:

- `{"pb": "Chorus", "args": {"rate_hz": 0.8, "mix": 0.3}}`: any built-in pedalboard effect (Reverb, Delay, Chorus,
  Compressor, Distortion, LadderFilter, Phaser, ...). Time arguments accept note values resolved at the render `bpm`:
  `{"pb": "Delay", "args": {"delay_seconds": "1/8d", "feedback": 0.3, "mix": 0.2}}`.
- `{"vst": "CHOWTapeModel", "param": {...}}` (plugin units) or `"raw": {...}` (0..1): a free plugin; skipped with a
  warning (never an error) when it is not installed.
- `{"ir": "plate-medium", "mix": 0.2, "tail_s": 3, "predelay_ms": 20, "lowcut": 200, "highcut": 8000}`: convolution
  space. `ir` = a synthetic preset (`plate-short|medium|long`, `room-small|medium`, `chamber`, `hall-large|huge`,
  `bottle-hall`, `church`, `gated-80s`), a dict `{"kind": ..., "rt60_s": ..., "darkness_hz": ...}`, a file path or a
  sound ref (`pack:...`, `user:...`). The tail stays inside the note tails (`tail_s` of the render).

## 1c. Built-in voices (`synth_voice`, no plugins)

`synth_voice(voice, out_path, notes, bpm, preset=..., params={...})` renders a part with a pure-numpy voice that
works on every machine (output CC0). Notes are `[start, midi or "A1", duration, velocity]` in beats (or seconds with
`time_unit="seconds"`); `loop_bars` gives an exact seamless loop. `synth_recipes()` lists every voice and preset.

| voice | what | presets | extra |
|---|---|---|---|
| `acid303` | TB-303 acid line (port of Open303) | classic, squelch, rubber_square, hardtekk, dark_sub, screamer | 5th note value = accent, 6th = slide; `params.automation` turns cutoff / resonance / env_mod over beats |
| `logdrum` | amapiano log drum, pitched woody hit with a "pew" drop | classic, tube, deep, knock, slide | 5th value = slide; `wet` = band-pass tube |
| `padsynth` | lush, perfectly looping ensemble pads | choir_ah, strings, glass, warm_saw, hollow, air | `attack_s`, `release_s`, `bw_cents` |
| `wavetable` | wavetable synth | formant_vox, sync_lead, pwm_pad, organ_bank, harmonic_pluck, digital_grit | `position`, `unison`, `adsr`, `table` (.wt file) |
| `resonator` | Karplus string and modal bank | pluck, dark_string, tuned_chop, bell, marimba, plate_gong | `params.excite` = any sound or file: it rings at the note (a snare or a vocal chop made tonal) |
| `phisem` | shakers, every hit different | trap_shaker, tamb_backbeat, sleigh_run, cabasa_hiss, guiro_scrape, rain_drops | notes give hit times and velocities; or `params.kind` + `hits` |

They are honest synthesis, not samples: check each with `sound_listen(...)` against the genre like any other synth.

## 2. Lessons that cost us time

- **Check every synth against "cheap 80s"** with `sound_listen(...)` before using it. Several first versions failed:
  a filter that opened on every note sounded "cheap 80s synth bass" (0.50 vs genre 0.37); the kept version reversed it.
- **Glides**: Surge hosted through pedalboard ignores portamento. Render the note held and make the glide by
  reading it at variable speed (resampling curve), 60-80 ms for funk basses, longer for 808 slides.
- **Octave offsets**: some patches sound an octave below the MIDI note. Measure the pitch of a test note
  (`sound_analyze`) before writing the part.
- **Pitch after, character before**: for screeches and expressive leads, render a held note, apply the pitch curve
  (scoops, glides, vibrato, drops), THEN the formant filter/comb/distortion: formants stay fixed while the note
  moves, like a real screech.
- Hand-written oscillator synths inside the engine usually sound worse than sampled instruments or good plugin
  patches. Use them for basses, subs and simple layers; use samples for anything "acoustic".

## 3. Role recipes (starting points)

| Role | Build | Notes |
|---|---|---|
| **808** | sine at the note + sine an octave below (phase-coherent), 8-10 ms pitch punch, light 2nd/3rd harmonic, saturation only above ~95 Hz, mono | tail falls in ~150-200 ms for bounce; glides by resampling; never a distorted synth layer under it |
| **Hard (tekk) kick-bass** | click + pitch drop to the tonic in 20-40 ms + saturated tonal tail that follows the chords or stays on a pedal | the kick IS the bass: no separate sub |
| **Raw kick** | punch + tail of distorted sine and saw with a closing band-pass, 0.3-0.4 s, retuned per hit | scales and climbs before drops |
| **Reese (neurofunk)** | two detuned saws an octave above the sub; distortion -> deep phaser at 1/4 note (the "talk") -> second distortion -> OTT -> high-pass 95 Hz -> mono centre; separate short sine sub on the heavy hits with sidechain | present it alone before the first drop |
| **Screech (rawstyle)** | held saw-type lead (plus a hoover layer); pitch curve with scoop, glide, vibrato and fast "claw" drops of 12-36 semitones; then tanh + wavefold, resonant band-pass moving at 1/8 (the vowel), comb delay sweeping at 1/16 (the rasp), OTT | 1-bar call/answer phrases, never a carpet |
| **G-funk whistle** | sine with strong vibrato (~38 cents at ~5.7 Hz, entering after ~120 ms), attack rising from below, 2nd harmonic at about -9 dB, a little breath noise; no mono/legato, no delay | the pure sine scored "theremin/toy"; the 2nd harmonic fixed it |
| **Squelchy funk bass** | warm analog-style mono bass (Moog-like patch) + a resonant "squelch" layer high-passed at -20 dB; 70 ms glides | staccato for bounce |
| **Talk-box line** | saw filtered by three moving formants (u -> a -> o) per note, an octave below the lead | keep low; remove if it sounds cheap |
| **Synthwave glass lead** | FM glass bell (DX-style) over a warm poly-analog layer | enters mid-drop; alternative: a brass-like poly |
| **Synthwave pulsing bass** | tonic eighths or a fast tremolo/gate (~14 Hz possible), doubled, sidechained to the kick | the heart of the beat |
| **Melodic cowbell (phonk)** | two band-limited squares at the note and its fifth, band-pass, two-stage envelope, a sine body for pitch, asymmetric tanh, plus the first ~160 ms of a real cowbell hit (round robin), pendulum low-pass and pan | the real metal layer moves CLAP from "toy" to "phonk cowbell" |
| **Shamisen / koto** | Karplus-Strong string, light buzz, plectrum slap on a skin (frame drum + clave click), body resonances, bends | compare against a transformed real guitar with CLAP; keep the one that reads as the instrument |
| **Shakuhachi** | additive tone + breath noise, slow vibrato, pitch bends at phrase starts | check "flute" vs "synth" with CLAP |
| **Distorted guitar (real)** | real DI guitar samples through an amp chain: pre-EQ (mid push), two saturation stages oversampled 4x, tone stack, cabinet IR, post-EQ, small room; doubled L/R with different takes | palm mutes = shorter, softer, damped notes before the amp |
| **Choir** | real voice section (6-8 voices from one singer's samples, detuned and offset) on "oh/ah" | replace any formant-synth choir |
| **Harmonic (overtone) chant** | drone of a real voice + a very narrow +17 dB band-pass gliding between harmonics | check it is beautiful, not a gimmick |

## 4. Saving what works

When a sound wins a casting and may be reused, save it with `synth_recipe_save(...)`: role, genre tags, range, the
chain, and a one-line description of why it works. Future castings will find it through `synth_recipes(...)`.
