# The arrangement (how a track is written)

A track is one JSON file, schema `roccia.arrangement/1`. The engine renders it into a mixed and mastered file, stems
per bus and a report. The complete reference (every key, defaults, validation rules) is the engine's own document,
`docs/arrangement-format.md` in the repository; the `roccia://docs/arrangement-format` resource and
`guide(topic='arrangement-format')` append it below this page when it is available. This page is the practical
summary: how to use the format to follow the method.

In Studio use the actual song form for the canvas. For example, an eight-bar loop can have
`"sections":{"loop":[0,8]}` and `"meta":{"roccia_scene":{"loop":{"title":"Giro","color":"#FFC28A"}}}`.
Use the same IDs in both maps. Keep other metadata intact. See `guide(topic='studio')` for the workflow.

## 1. The shape

```json
{
  "schema": "roccia.arrangement/1",
  "title": "demo", "bpm": 130, "bars": 80, "key": "G minor",
  "sounds": {"kick": {"file": "pack:<pack>/<id>", "root_midi": 31, "gain_db": 0}},
  "tracks": [
    {"id": "kick", "bus": "drums", "sound": "kick", "note": 31, "choke": true,
     "parts": [{"from": 8, "to": 24, "pattern16": "x...x...x...x...", "last": "x...x...x..xxxxx"},
               {"hits": [[7, 12, 1.0, null, null]]}]},
    {"id": "strings", "bus": "music", "stem": "parts/strings_8b.wav",
     "parts": [{"from": 4, "to": 24, "length_bars": 8}],
     "automation": [{"type": "lp", "points": [[4, 400], [8, 18000]]}]}
  ],
  "sidechain": [{"from": ["kick"], "to": ["bass", "music"], "db": -6, "release_ms": 140}],
  "buses": {"drums": {"mono_below": 150}, "music": {"hp": 120, "reverb": {"room": 0.8, "wet": 0.2, "hp": 250}}},
  "tape_stops": [{"bar": 39, "step": 8, "steps": 8, "buses": ["drums", "bass", "music"]}],
  "master": {"lufs": -9.0, "ceiling_db": -1.0},
  "end": {"bar": 80, "tail_s": 1.5},
  "slowed": {"factor": 0.89, "buses": {"music": {"reverb": {"room": 0.95, "wet": 0.35}}}, "tail_s": 4.0}
}
```

## 2. Conventions

- **Bars count from 0**; a bar has 16 steps (4/4). Step 0, 4, 8, 12 are the quarter notes; 2, 6, 10, 14 the off-beats.
- Use finite JSON numbers for timing, levels and pitches. Set a positive `bpm` and an integer `bars` above zero.
  `end.bar` may be fractional. Keep it within the arrangement and use non-negative seconds for both tails.
- Pattern characters: `x` accent (1.0), `o` normal (0.78), `g` ghost (0.45), `.` rest. Nothing else.
- A part's `pattern16` can be a list: one pattern per bar, cycled. `last` replaces the pattern in the last bar of the
  part (fills, rolls, stops).
- `hits`: `[bar, step, velocity, note_or_null, duration_steps_or_null]` for anything that is not a loop (main-sound
  phrases, impacts, gestures). Steps can be fractional for swing or flams. Negative steps can anticipate a downbeat.
  Signed velocity preserves polarity in the mixer. Use positive durations to cap playback. A duration of zero or
  null leaves the existing gate in effect. Use zero velocity for a silent trigger.
  A downward pitch shift lengthens the whole source before the gate is applied. If a single
  transposition would add over 512 MiB of decoded audio, check `root_midi` and choose a closer
  sample or a shorter source. The mixer rejects that expansion without truncating the sound.
- Stems (`stem`): rendered parts (pads, riffs, phrases) looped every `length_bars` from `from`. Render them in key,
  at the project BPM, starting on a downbeat. Preserve a trimmed stem part’s `offset_s` when moving it.
  Each repeat skips that many seconds from the original recording. The clip ends at `to`.
  For dense stems, read a short range with `studio_rows(bars=[from, to])`.
  Live, score reads and MIDI export each allow up to 200,000 expanded stem notes per request. Excessive scans of
  trimmed notes can also stop expansion. Reduce repeats or shorten the source part if that happens.
- Sound references: `pack:<pack>/<id>`, `starter:<id>`, `user:<alias>/<file>` or a path relative to the project.
- `align_end: true` on a track makes each sound END at its hit time: use it for risers, reverses, downlifters.
- `choke: true` lets a new hit cut the previous one (kicks, 808s).
- `sidechain`: list source sound-track IDs in `from` and destination bus names in `to`. Use a negative `db`
  (0 bypasses ducking) and positive `release_ms` (default 140). The gain reaches its minimum at the hit after
  a 2 ms lead-in. Zero-velocity hits can trigger ducking. Muted tracks, end-aligned hits and stems cannot.
- Optional `release_ms` on a **sound track** sets a linear fade inside notes cut by `choke`, `max_s` or hit duration.
  Range 4–250 ms, default 4. Try a longer fade for abrupt sustained chords. It never extends a note or fades an
  uncut sample. The fade is capped at the played length, so check short attacks before keeping the change.

## 2b. Optional keys worth using

- Top level: `sections` (`{"intro": [0, 8], "drop1": [8, 24], ...}` bars: every render measures each section, and
  `measure_mix` compares them), `intro` (`[from, to]`: per-bar loudness reported, to check that the intro grows),
  `main` (id or list of ids of the main-sound tracks), `genre`, and free fields `notes`, `description`, `meta`
  (ignored by the engine: keep your plan and casting notes there). Unknown keys are errors (typos are caught).
- Tracks: `main: true` (the validator warns if the main sound plays in more than 70 % of the bars), `mute: true`
  (skip without deleting), `role` (kick, snare, hat, 808, bass, lead, pad...: helps the MIDI export and the report),
  `description`.
- Sounds: `role`, `description`, `licence` (for your own files; library sounds carry theirs).
  A specific track role overrides the sound role. Use `drums` to allow a more specific drum name.
  For pitched samples, supply `root_midi` or note values. A declared instrumental, vocal or bass role
  without either uses the fallback key 36 + (track index modulo 24) as a sampler trigger on a melodic
  MIDI channel. The export warns because this key does not establish a musical pitch.
- For `tape_stops`, set `bar` and optionally `step` (a negative step can lead into a later bar). The combined
  start must be inside the song. Use positive `steps` for the slowdown and positive `shape` for the curve.
  Add `silence_steps` to hold silence after the stop. By default the `fx` and `sd` buses keep playing during
  both phases. Specify `buses` to stop only the named buses.
- Microtuning: `"tuning"` (a scale name such as `rast`, `bayati`, `hijaz`, `makam-hicaz`, `24-tet`, `shruti-22`, or a
  `.scl` file relative to the project) and `"tuning_root"` (the tonic: `"D"`, `"D4"` or a MIDI number), at the top
  level or on a track (the track wins; `"tuning": null` on a track turns it off, e.g. for drums). Write ordinary note
  names; the engine maps them to the scale before rendering, and the MIDI export carries the tuning.
  MIDI export reserves channel 10 for percussion. If the 15 melodic channels cannot carry independent bends,
  check the export warnings and route each affected track to a separate instrument. For conflicts within one
  track, reduce simultaneous bent notes or split the voices across separate instruments.
  On MIDI import, native voices and the sampler recover fixed bends with an explicit range (RPN 0 on the
  same track and channel). Moving bends, unknown ranges and out-of-range pitches keep the written key.
  Plugin recipes keep the written key for all bends. Check `midi.pitch_bends` for counts when present.

## 3. How the method maps to the format

| Method rule | In the arrangement |
|---|---|
| Intro grows | `automation` low-pass from 300-800 Hz to open over 4-8 bars; layers entering every 2-4 bars as separate parts |
| Main sound presented | a `hits` entry alone in bars 1-2 (or a stem part with nothing else), then phrases on chosen bars only |
| Drop leader presented first | the 808/bass part starts 1-2 bars before the drop with a low-pass automation that opens |
| Stops filled | `tape_stops` on drums/bass/music + FX tracks on the `fx`/`sd` buses (they are not stopped) with `align_end` |
| Phrase bar 8 event | `last` pattern on the kick/snare part, or a `hits` fill |
| Bounce | `sidechain` from kick (and snare) to bass and music, short bass sounds, `choke` |
| Per-bus reverbs | a `reverb` on the bus of the characteristic sounds; none on bass and drums buses |
| Lows mono | `mono_below: 150` on every bus |
| Hard ending | `end.bar` on the final hit, `tail_s` 1-2.5 |
| Slowed separate | the `slowed` block: per-bus overrides with longer reverbs, `tail_s`, `factor` |

## 4. Buses (typical set)

`drums`, `bass` (808/sub), `music` (harmony, instruments), `main` (the main sound, with its own reverb), `choir` or
`strings` when they matter, `fx` and `sd` (sound design, stop fillers, never tape-stopped), `texture` (ambiences).
Bus keys: `hp`, `lp`, `eq` (`[[hz, db, q], ...]`), `saturate`, `wide`, `mono_below`, `density`, `ott`, `reverb`
(algorithmic or IR). Effects that need a plugin are skipped with a warning when it is not installed.

## 5. Workflow

1. Write the JSON from the plan (a short script that builds it is often clearer than writing it by hand: helpers for
   "pattern in bars a-b", "phrase at bar n", "stop at bar n").
2. `arrangement_validate(...)`: fix errors, read warnings.
3. When the user asks for the file: `render(...)`; `measure_mix(...)`; fix. `render(..., variant="slowed")` only if asked.
4. `export_midi(...)` writes one MIDI track per arrangement track for DAW users.
