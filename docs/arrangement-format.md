# Arrangement format `roccia.arrangement/1` (reference)

An arrangement is one JSON file that describes a whole piece: which sounds, which tracks play them when, how the buses
are processed, the master target, the ending and the slowed version. The engine (`render` tool) turns it into
`mix.wav` / `mix.mp3`, one stem per bus and `report.json` with measurements. `arrangement_validate` checks it without
rendering. This page is the complete reference; the skill's `references/arrangement-format.md` is the practical summary.

Time is counted in **bars from 0**, 4/4, **16 steps per bar**. `bpm` sets the bar length: `bar_s = 240 / bpm`.

## 1. Top level

| key | type | default | meaning |
|---|---|---|---|
| `schema` | string | `"roccia.arrangement/1"` | format version |
| `title` | string | `"untitled"` | used in reports and file names |
| `bpm` | number | **required** | tempo |
| `bars` | int | inferred from the parts | length of the piece; the render buffer is `bars + 2` bars |
| `key` | string | – | e.g. `"G minor"` (written to the MIDI export) |
| `genre` | string | – | free; the skill's genre templates use it |
| `sounds` | object | `{}` | one-shots used by sound tracks (§2) |
| `tracks` | list | `[]` | §3 |
| `sidechain` | list or object | `[]` | §5 (a single object is accepted) |
| `buses` | object | `{}` | per-bus processing (§6) |
| `tape_stops` | list | `[]` | §7 |
| `master` | object | `{"lufs": -9, "ceiling_db": -1, "console": true}` | §8 |
| `end` | object | `{"bar": bars, "tail_s": 1.5}` | hard ending (§9) |
| `slowed` | object | `{"factor": 0.89, "buses": {}, "tail_s": 4.0}` | slowed variant (§10) |
| `sections` | object | – | `{"drop1": [16, 32], ...}` bars, measured per section after a render |
| `intro` | `[from, to]` | – | bars whose per-bar volume is reported (does the intro grow?) |
| `main` | string or list | – | id(s) of the main-sound track(s); same as `"main": true` on a track |
| `notes`, `description`, `meta` | any | – | free, ignored by the engine |

Unknown keys are **errors** (typos would otherwise be silently ignored).

### Static section backgrounds in Studio

For new Studio songs, put timing in `sections` and appearance in `meta.roccia_scene`. Both use the same
stable IDs. For example, these fields describe a 16-bar arrangement.

```json
{
  "sections": {"verse1": [0, 8], "hook1": [8, 16]},
  "meta": {"roccia_scene": {
    "verse1": {"title": "Strofa 1", "color": "#82BCFF"},
    "hook1": {"title": "Ritornello 1", "color": "#FFAD64"}
  }}
}
```

Choose plain titles of 1–24 characters and optional bright six-digit hex colors. Use the actual musical
boundaries from zero through `end.bar` or `bars`, with the last bar excluded. A cut only needs a timing
change in `sections`. Keep the appearance for retained IDs. Remove obsolete entries and name new ones.
The UI draws the outlines. Older files use the ID and default color. Scene warnings never block audio.

## 2. Sounds

```json
"sounds": {
  "kick": {"file": "pack:roccia-core/drums/kick/hardtekk-01", "root_midi": 27.6, "gain_db": 0},
  "clap": {"file": "starter:drums/clap/clap"},
  "vox":  {"file": "parts/vox_hey.wav", "root_midi": null}
}
```

- `file`: `pack:<pack>/<id>` (installed sound pack), `starter:<id>` (the small set shipped with the package),
  `user:<alias>/<path>` (user-registered folders), or a path relative to the project folder (or absolute).
- `root_midi`: the measured pitch of the sample (float allowed). With a root, every hit is retuned to the track/part/hit
  note by resampling (pitch and length change together, like a sampler). `null` = unpitched, never retuned.
- `gain_db`: trim applied to the sample itself. Optional `role` (kick, snare, hat, clap, perc, ...) helps the MIDI
  export pick General MIDI drum notes; optional `licence`, `description`.

## 3. Tracks

Every track has an `id` (unique), a `bus` and exactly one of `sound` or `stem`.

| key | default | meaning |
|---|---|---|
| `gain_db` | 0 | track gain |
| `pan` | 0 | -1 left .. +1 right (balance law: the opposite side is turned down) |
| `eq` | `[]` | Bell filters for this sound or stem, applied before automation. Each band is `[Hz, dB, Q]` with 20–22000 Hz, −24 to +24 dB and Q from 0.1 to 30. A zero-dB band has no effect. |
| `note` | – | default MIDI note for the hits (sound tracks) |
| `choke` | false | a new hit cuts the previous one for monophonic bass or percussion |
| `release_ms` | 4 | sampler track only, fade within a shortened note (4–250 ms). Applies to choke, max_s or event duration. Does not extend the note. |
| `max_s` | – | maximum length of each hit in seconds |
| `align_end` | false | the sample ENDS at the hit time (risers, reverse cymbals, "into the drop" sounds) |
| `automation` | – | a list of moves, applied in this order to the track rendered alone, then added to its bus: `{"type": "lp"|"hp", "points": [[bar, hz], ...], "q": 0.8}` filter (log-interpolated cutoff); `{"type": "volume", "points": [[bar, dB], ...]}` fades and swells (-80..+12 dB, straight lines in dB); `{"type": "pan", "points": [[bar, -1..1], ...]}` the sound moves left/right (balance law); `{"type": "reverb", "points": [[bar, send 0..1], ...], "reverb": {"room", "hp", "damping", "width"} or {"ir", "tail_s", ...}}` a reverb send whose level moves (a throw on the last word of a phrase): the tail keeps ringing after the send closes. Before the first point and after the last the value is held |
| `main` | false | marks the main sound (validation warns if it plays in more than 70 % of the bars) |
| `mute` | false | skip the track |

`choke`, `max_s` and `align_end` can also be set per part.

**Compatibility with 0.5.0.** Version 0.6.0 holds filter values before the first point and after the last.
To reproduce the earlier partial-track filter behaviour on a particular move, set `"v5_window": true`
on its `lp` or `hp` automation. These optional 0.6.0 keys keep the `roccia.arrangement/1` schema.
Older validators reject them. A track can combine static EQ with an individual legacy filter.

```json
{
  "id": "pad",
  "bus": "music",
  "stem": "parts/pad.wav",
  "parts": [{"from": 0, "to": 8}],
  "eq": [[320, -2, 0.9]],
  "automation": [{"type": "lp", "points": [[2, 600], [6, 8000]], "v5_window": true}]
}
```

### 3.1 Sound tracks: parts

A part is either a **pattern** over a range of bars or a list of **hits**.

```json
{"from": 8, "to": 24, "pattern16": "x...x...x...x...", "last": "x...x...x.x.xxxx", "vel": 1.0, "note": 31, "gain_db": 0}
{"from": 8, "to": 16, "pattern16": ["x...x...x...x...", "x...x...x..x.x.."]}
{"hits": [[7, 12, 1.0], [7, 14, 0.8, 34], [8, 0, 1.0, 31, 6]]}
```

- `pattern16`: 16 characters, one per step: `x` accent (velocity 1.0), `o` normal (0.78), `g` ghost (0.45), `.` rest.
  Any other character is an error. A list of patterns is cycled bar by bar.
- `last`: the pattern of the LAST bar of the part (fills, turnarounds).
- `from` inclusive, `to` exclusive.
- `hits`: `[bar, step, vel, note_or_null, dur_steps_or_null]`. `step` may be fractional (swing: `13.15`), and so may
  `bar` combined with any step. `dur_steps` cuts the hit after that many steps (bass lines, stabs).
- `vel` and `gain_db` of the part multiply every hit.

### 3.2 Stem tracks

A stem is a rendered part (instrument, synth, fx render) looped from `from`, every `length_bars` bars, cut at `to`
(4 ms fade):

```json
{"id": "strings", "bus": "music", "stem": "parts/strings_8b.wav", "gain_db": -6,
 "parts": [{"from": 4, "to": 24, "length_bars": 8, "gain_db": 0}]}
```

A trimmed stem part may include `offset_s`, a non-negative number of seconds to skip in the original file at each placement. With this field the clip stops at `to` even on an exact loop boundary. Keep the offset when moving or processing a vocal clip. Changing the left edge by one beat at 120 BPM adds 0.5 seconds to the offset.

`length_bars` defaults to the file length rounded to whole bars. For a stem rendered for the whole piece use
`{"from": 0, "to": bars + 1, "length_bars": bars + 2}`. If the stem has a `.roccia.json` manifest with `notes`, the MIDI
export uses them.

## 4. Order of processing

1. Every track is placed on its bus (hits at `round(t * 48000)`).
2. Sidechains (§5) multiply the destination buses.
3. Tape stops (§7) rewrite their window on the chosen buses.
4. Each bus goes through its chain (§6).
5. The buses are summed and cut `end.tail_s` after `end.bar` with a squared fade over the tail.
6. Master (§8). The slowed variant is slowed between steps 5 and 6.

## 5. Sidechain

```json
"sidechain": [{"from": ["kick"], "to": ["bass", "music"], "db": -6, "release_ms": 140}]
```

At every hit of the `from` tracks the gain of the `to` buses drops to `db` and recovers exponentially with time constant
`release_ms` (4 time constants long), with a 2 ms ramp before the hit. Hits of `align_end` tracks do not trigger it.

## 6. Buses

The fixed bus chain runs in this order.

`compressor` -> `hp` -> `lp` -> `reverb` (parallel send) -> `eq` -> `saturate` -> `density` -> `ott` -> `wide` ->
`mono_below`.

| key | example | meaning |
|---|---|---|
| `compressor` | `{"threshold_db": -18, "ratio": 2, "attack_ms": 20, "release_ms": 120}` | optional stereo-linked peak compressor on the entire bus |
| `hp`, `lp` | `30`, `16000` | first-order filters (Hz) |
| `reverb` | `{"room": 0.85, "wet": 0.25, "hp": 250, "damping": 0.4, "width": 0.9}` | algorithmic reverb on a high-passed send, added at `wet` |
| `reverb` (IR) | `{"ir": "hall-large", "wet": 0.2, "tail_s": 3, "predelay_ms": 20, "lowcut": 200, "highcut": 8000}` | convolution with a synthetic IR, a pack IR or a file |
| `eq` | `[[90, 4, 1.0], [320, -3, 0.9]]` | peak bells `[hz, db, q]` |
| `saturate` | `1.5` | tanh drive with the RMS restored (1 = off, 1.5-2.5 = colour) |
| `density` | `0.2` | Airwindows Density2 (skipped with a warning if not installed) |
| `ott` | `0.3` | OTT depth (skipped with a warning if not installed) |
| `wide` | `{"db": 3, "above": 1500}` | +db on the side signal above `above` Hz only |
| `mono_below` | `150` | everything below this frequency in mono |

Omit `compressor` for direct sound. An empty object enables the defaults shown in the table.
Threshold accepts −80 to 0 dBFS, ratio 1 to 20, attack 0.5 to 500 ms and release 1 to 1,000 ms.
A loud transient in any member reduces the entire stereo sum. The processor adds no makeup gain.
Bus stems include it. Individual track exports are taken upstream.

In Suono → Catena → Compressione della somma, select a bus, check every member and compare
A (direct) against B (compressed). Keeping B changes the bus for the whole song. For independent
compression use the individual track racks. The live AudioWorklet shares the render detector.
Web Audio DynamicsCompressor is an approximation when worklets are unavailable. A notice identifies
that fallback. Separate live reverb returns bypass the group, so check the native render too.

Reverb tails are cut at the end of the buffer (the piece is `bars + 2` bars long, then cut at the end).
Convention: `fx` and `sd` (sound design) buses are not touched by tape stops by default.

## 7. Tape stops

```json
"tape_stops": [{"bar": 39, "step": 8, "steps": 8, "shape": 1.6, "buses": ["drums", "bass", "music"], "silence_steps": 0}]
```

From `bar`/`step`, for `steps` sixteenths, the playback speed of the chosen buses falls from 1 to 0 (curve `shape`),
with a 28 Hz high-pass and a 30 ms fade at the end. `buses` defaults to every bus except `fx` and `sd`, so the
sound design that fills the stop stays clean. Optional `silence_steps`: those buses stay silent for that many more
steps (the rest of the stop window).

## 8. Master

```json
"master": {"lufs": -9.0, "ceiling_db": -1.0, "glue": {"threshold_db": -12, "ratio": 2, "attack_ms": 30, "release_ms": 120},
           "console": true}
```

High-pass 25 Hz -> optional glue compressor -> optional Airwindows Console7Buss (if installed) -> gain push, tanh soft
clip at 4x oversampling and a true-peak look-ahead limiter aimed 0.3 dB under `ceiling_db`, iterated until the
integrated loudness is within 0.1 LU of `lufs`. `ceiling_db` is a TRUE peak (dBTP). Validation warns when `lufs` is
missing (take it from the genre template).

## 9. End

`{"bar": 80, "tail_s": 1.5}`: the audio stops `tail_s` seconds after the start of `end.bar`, with a squared fade over
the tail. Put the last hit on `end.bar` step 0. Hits after the end are reported by validation.

## 10. Slowed variant

`render(..., variant="slowed")` makes a separate render: the `slowed.buses` settings are merged into `buses` bus by bus
(usually longer, wetter reverbs on the characteristic sounds; drums and bass stay dry), the tail becomes
`slowed.tail_s`, then the whole mix is slowed by resampling by `factor` (pitch and tempo together, like a turntable)
before mastering. Output names get `-slowed` (`mix-slowed.wav`, `stems/<bus>-slowed.wav`, `report-slowed.json`).
A 130 BPM piece at 0.89 becomes 116 BPM, 2 semitones lower.

## 11. Render outputs

`<out_dir>/mix.wav` (24-bit), `mix.mp3` (320k, needs ffmpeg), `stems/<bus>.wav` (32-bit float, pre-master level: they
sum to the pre-master mix), `report.json` (bus levels, pre-master and master loudness, warnings and the measurements:
LUFS, true peak, bands and bounce per section, volume per bar, intro, correlation, lows in mono, tail after the end,
flags) and `mix.roccia.json` (manifest with every source sound, for the licence audit).

## 12. Validation

Errors (render refuses): unknown keys, missing `bpm`, a track with both or neither of `sound`/`stem`, an undefined
sound, a bad pattern character, parts outside `0..bars` (or past the buffer), missing sound/stem files, a sidechain
from a track that does not exist, malformed `eq`/`sections`, `slowed.factor` outside 0.5..1.

Warnings: the main sound plays in more than 70 % of the bars (spammed), the first 4 bars are as full as the busiest
bar (the intro does not grow), audio after the end, no master loudness target, patterns that are not 16 steps, settings
for buses without tracks.

## 13. Writing arrangements with a composer script

Arrangements are usually generated by a small Python script in the project's `compose/` folder: the form is a set of
constants, a few helpers build tracks, and the script writes `arrangements/vN.json` (plus a slowed-specific version if
needed). The pattern that worked best:

```python
import json

BPM, BARS = 130, 80
INTRO, DROP1, BREAK, DROP2, END = (0, 16), (16, 32), (32, 48), (48, 64), 80
STOPS = {31: 8, 63: 8}               # bar: step where the groove stops (filled by sound design)
SOUNDS = {"kick": {"file": "pack:roccia-core/drums/kick/hardtekk-01", "root_midi": 31},
          "bass": {"file": "parts/bass_808.wav", "root_midi": 31}}
TRACKS = []


def T(id_, bus, sound, hits, **k):              # a sound track from a list of hits
    TRACKS.append({"id": id_, "bus": bus, "sound": sound, "parts": [{"hits": hits}], **k})


def stem(id_, bus, file, parts, length, **k):   # a rendered part looped
    TRACKS.append({"id": id_, "bus": bus, "stem": file, "parts": [{**p, "length_bars": length} for p in parts], **k})


def pat(pattern, bars, vel=1.0, note=None, skip=()):
    """hits from a 16-step pattern over several bars; note may be a function bar -> MIDI note."""
    out = []
    for b in bars:
        if b in skip:
            continue
        for s, c in enumerate(pattern):
            if c in "xog":
                out.append([b, s, {"x": 1.0, "o": 0.78, "g": 0.45}[c] * vel, note(b) if callable(note) else note])
    return out


def plays(b, s):                                 # false inside a stop
    return not (b in STOPS and s >= STOPS[b])


FOUR = "x...x...x...x..."
kick = [h for h in pat(FOUR, range(*DROP1)) + pat(FOUR, range(*DROP2)) if plays(h[0], h[1])]
T("kick", "drums", "kick", kick + [[END, 0, 1.0, None]], choke=True, note=31)
ROOTS = [31, 31, 34, 29]                         # one root per bar, cycled
T("bass", "bass", "bass", pat("..x...x...x...x.", range(*DROP1), note=lambda b: ROOTS[b % 4]), choke=True)

arr = {"schema": "roccia.arrangement/1", "title": "demo", "bpm": BPM, "bars": BARS, "key": "G minor",
       "sections": {"drop1": list(DROP1), "drop2": list(DROP2)}, "intro": list(INTRO),
       "sounds": SOUNDS, "tracks": TRACKS,
       "sidechain": [{"from": ["kick"], "to": ["bass", "music"], "db": -6, "release_ms": 140}],
       "buses": {"bass": {"mono_below": 150}},
       "tape_stops": [{"bar": 31, "step": 8, "steps": 8}],
       "master": {"lufs": -9.0, "ceiling_db": -1.0}, "end": {"bar": END, "tail_s": 1.5},
       "slowed": {"factor": 0.89, "tail_s": 4.0, "buses": {}}}
json.dump(arr, open("arrangements/v1.json", "w"), indent=1)
```

`roccia_music.engine.arrangement.example()` returns a complete, renderable 28-bar example (intro that grows, two drops,
a break with a tape stop, hard end, slowed settings) using starter sounds.

## 14. Legacy keys

`load()` also accepts the Italian keys of the original engine and converts them: `battute` bars, `titolo` title,
`suoni` sounds (`midi` root_midi), `tracce` tracks (`suono` sound, `nota` note, `taglia` choke, `allinea_fine` align_end,
`parti` parts, `automazione` automation with `tipo`/`punti`), parts (`da` from, `a` to, `ultima` last, `colpi` hits,
`lunghezza_battute` length_bars), `sidechain` (`da` from, `su` to, `rilascio_ms` release_ms), `bus` buses (`satura`
saturate, `largo` wide with `sopra` above, `mono_sotto` mono_below, `densita` density, `riverbero` reverb with `stanza`
room, `smorza` damping, `largo` width), `nastro` tape_stops (`battuta` bar, `passo` step, `passi` steps, `forma` shape,
`bus` buses), `master` (`tetto_db` ceiling_db, `colla` glue with `soglia_db`/`rapporto`/`attacco_ms`/`rilascio_ms`).
Legacy files get the original engine's defaults: master `lufs` -7.5 and the console on.

## V6 track inserts

The optional `tracks[].inserts` array works on both placed stems and sequenced sounds, before track EQ and
automation. Each step has an effect, optional params, bypass, mix and a bar window for non-edit effects.
For example, `[{"effect":"deess"},{"effect":"vocal_double","bars":[8,12],"params":{"mix":0.12}}]` de-esses
the full track and doubles the hook. The engine render and bus stems include the chain. Live Web Audio omits it.
See the [MCP guide](../skill/roccia-music/references/vocals.md), [editing operations](edits.md),
[vocal parameters](vocal-fx.md) and [production workflow](vocal-production.md).

The optional `master.inserts` list uses the same step format after summing the buses and before final mastering.
The pre-master stems exclude master inserts. See [native vocal and mastering processors](voice-plugins.md).
