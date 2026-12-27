# The method: from an idea to a delivered track

This is the workflow that produced the tracks the genre templates were measured on. Follow it in order. Every step
has a concrete output; do not start the next step without it. Speak the user's language throughout.

```
brief -> research -> plan -> sound design / casting -> arrangement -> saved version, live in Studio -> feedback
when the user asks for the file: render -> measure -> fix (loop) -> licence audit -> export -> delivery note
```

Render only when the user asks for the final file. Make a slowed version only when they ask for one.

## 0. Set up (once per session)

- `doctor()`: Python, ffmpeg, plugins, packs, disk, RAM. Read `next_steps` and act on them (ask before installing).
- `sounds_status()`: which packs are installed. The starter set is enough for a first beat; the full free pack gives
  real instruments and much more choice (`sounds_install(...)`, after the user's OK).
- `project_new(name, parent_dir, bpm, key, genre, language)`: one folder per track. Keep parts, arrangement, renders
  and notes inside it. Never write outside the project folder without a reason.

## 1. Brief (one exchange with the user)

Ask only what you cannot infer. The essentials:
- **genre** (or reference track); **theme** (story, image, mood); **main sound** idea (propose one if they have none);
- vocals: rap verses (leave mids free, no lead in verses), a sung hook (leave a melodic gap), or instrumental;
- length (default about 2:30-3:00 for a beat, 30-90 s for a cue) and any hard constraint (loopable, sync points).

If the user says "you choose", decide, write the decisions in one line, and continue.

## 2. Research

- Read the genre template: `guide(topic='genre:<id>')`. It gives BPM, key, form, drum patterns, main-sound ideas,
  measured drop bands and bounce, pitfalls. No template? Take the closest one and do the reference research below.
- If the user gives a reference (or you need one): follow `guide(topic='research')`. Output: tempo, key, form per bar,
  16-step patterns, bass notes per bar, drop bands, bounce, loudness, and a list "what we take".
- Turn the theme into **three recurring sound-design gestures** (for example: a whip, a short-circuit, a pendulum
  swing; a grip that tightens by a semitone; a stone that bounces). They fill the stops and make the track tell its
  story. Keep them tied to the main sound or the key.

## 3. Plan (write it before making sounds)

A short document in the project folder (`plan.md`), in the user's language if they want to read it:
- BPM, key/mode, bar length in seconds, total bars, target duration.
- **Form bar by bar** (bars count from 0): intro, presentation of the main sound, drops, verses/half-time, the turn,
  stops, outro, the final hit. Blocks of 4/8/16 bars.
- **Main sound**: what it is, how it is presented (bar, gesture), every bar where it returns (never a loop; phrases).
- **Who leads each drop** (808/bass or the main sound) and where it is presented first (usually alone, 1-2 bars,
  behind an opening filter).
- **Every stop** and its filler (tape stop + downlifter, reversed main sound, impact, one of the three gestures).
- **Phrase rules**: bar 1 of a phrase = impact or accent; bar 5 = a small variation; bar 8 = an event (stop, fill,
  roll), always filled with sound.
- **The ending**: which hit, which notes, how long the tail is.
- **Slowed**: factor (0.88-0.90 typical), which sounds get long tails.

## 4. Sound design and casting

Order: **main sound -> bass/808 -> kick and snare/clap -> hats and percussion -> real instruments (harmony, strings,
choir, brass) -> sound design (risers, impacts, gestures) -> textures**.

- Make or find candidates: `sounds_search(..., licence="free")`, `instrument_render(...)` for real instruments,
  `synth_render(...)` for recipes, `drum_make(...)` and `drum_kit_build(...)` for drums, `sound_design(...)` and
  `fx_apply(...)` for effects and transformations.
- Measure each candidate (`sound_analyze(...)`): pitch (tune everything to the key), envelope (t20/t60), crest,
  bands. Compare with the numeric targets in `guide(topic='sound-casting')`.
- Judge with `sound_listen(...)`: describe what you want AND what you do not want ("cheap 80s toy synth", "thin
  plastic", "harsh noise"). Keep a candidate only if it scores clearly higher on the positive description.
- Keep ONE per role and move on. A casting is a means, not a deliverable.
- Render long parts (pads, string lines, riffs, the main-sound phrases) as stems in `parts/`, one-shots as samples.
  Render every melodic part in the key and at the project BPM.

## 5. Arrangement

- Write the arrangement JSON (`guide(topic='arrangement-format')`): sounds, tracks with parts and patterns, buses,
  sidechain, automation (intro filters), tape stops, master, end, slowed overrides.
- Start from the genre template's drum patterns and bus defaults.
- Validate: `arrangement_validate(...)`. Fix every error; read every warning (main sound in more than 70 % of bars,
  intro that does not grow, audio after the end).

## 6. Render (only when the user asks for the file)

- Before that, commit the version, check it with `arrangement_validate(...)` and let the user hear it in Studio.
- `render(arrangement_path, out_dir, variant="normal")`. It returns mix, MP3, stems per bus and a report with the bus
  levels. Renders are heavy and wait for the machine-wide lock: do not start several at once from one agent.

## 7. Measure

- `measure_mix(path, bpm, sections={...}, intro=[0, n], end_bar=..., genre=...)`. Pass every section of the plan by
  name (drop1, verse1, turn...). The genre turns on `target_flags`.
- Read: integrated LUFS and true peak; per-section bands and bounce; intro per-bar dB; correlation and side below
  150 Hz; tail after the end; flags.
- With a reference: `measure_compare(...)` on comparable sections (drop vs drop).

## 8. Fix (the loop)

Change one thing per problem, re-render, re-measure. Typical symptoms and levers:

| Symptom (measured) | Likely cause | Lever |
|---|---|---|
| Bounce < 16 dB in a drop | 808/bass tail too long, sub always on, kick and bass smeared | shorten the bass release (tail falling in ~150-200 ms), sidechain bass from kick (-4/-8 dB, 120-160 ms), leave a hole on a 16th, move the 808 up an octave and add a separate short sub |
| 20-45 Hz far above target (e.g. -3 dB) | tonic too low (below 45 Hz), sub too loud | lower the sub gain, play the 808 an octave up, high-pass non-bass buses at 40-60 Hz |
| 20-45 Hz far below target | key puts the tonic at 45-70 Hz | usually fine (say so in the note); if the floor is missing, tune the kick to the low fifth or add a short sub on the downbeats |
| 200-500 Hz too high | snare body, choir, pads, guitars stacked | cut 250-400 Hz on pads/choir buses, thin the chord voicings, lower the choir |
| 500 Hz-2 kHz too low | main sound rare, mids left for the voice | fine in verses; in drops lift the main sound or the lead by 1-2 dB |
| 2 kHz+ too dark (> 3 dB under) | dull hats, dark snare, too much low-pass | brighter hats/open hat on the off-beats, snare with presence at 4-7 kHz, open the bus low-pass |
| Intro does not grow (< 6 dB from bar 0 to the drop) | intro too full, master lifts a solo instrument | thin the first bars, filter automation, enter layers every 2-4 bars |
| Integrated LUFS off target | master setting | change `master.lufs`; never push the limiter beyond ~6 dB of peak reduction |
| Pre-master peaks +6/+8 dB, punch lost | big impacts, layered hits | lower the impacts and the loudest hits, not the whole mix |
| Correlation < 0.5 or side below 150 Hz > -15 dB | wide bass, stereo reverbs on bass | `mono_below: 150` on every bus, bass and drums dry |
| Tail after the end > 3 s or audio after the end | reverb tails, long FX | `end.tail_s` 1-2.5, shorter reverb on the final hit |
| Main sound in > 70 % of bars | spammed | replace half of the occurrences with another good sound, keep the presentation and the climaxes |
| A stop measures near silence (< -35 dB) where no voice will be | unfilled stop | fill it: tape stop + downlifter, reversed main sound, one of the theme gestures |

Stop fixing when every number is in range or every deviation is a deliberate choice you can explain in one line
(for example "20-45 Hz is low because the tonic is at 52 Hz").

## 9. Slowed version (only if asked, always a separate render)

- Same arrangement, `render(..., variant="slowed")`, using the `slowed` block: longer reverbs on the characteristic
  sounds (main sound, strings, choir, FX), one shared space for music and effects, **bass and drums dry**.
- Varispeed the whole mix (factor 0.88-0.90 for a classic slowed; 0.8 and below only on request): tempo and pitch
  drop together. Not a time-stretch: the "tape" character is the point.
- Measure it with `speed_factor` set; master to the same targets. Check that the slowed ending still ends.

## 10. Deliver

- `licence_audit(...)`: every sound must be ok or credited. Blocked sounds must be replaced, not hidden.
- `export_track(...)` with the render dir (and the slowed one if you made it), stems and MIDI if the user wants them;
  `export_midi(...)` for DAW users.
- Write the delivery note (`guide(topic='delivery')`) in the user's language. Be honest about what only ears can judge.

## 11. After the user listens

- Change exactly what they asked and save it as a new version; keep the previous one. Render again only if they ask.
- Turn their feedback into rules for the rest of the session (and for subagents' briefs).
