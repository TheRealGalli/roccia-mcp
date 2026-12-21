# Edit a take or backing track in V6

Put an `edit_audio` step in the track's `inserts` list. Keep the original arrangement and take, then validate
and render a new version. Every operation leaves the timeline the same length. To compare the entire edit with
the original, set `"bypass": true` on this step. Leave `mix` at 1 for cuts and comping so the dry track cannot bleed through.

## Cut a vocal response and make space for it

On a **separate vocal track** containing an aligned second take, retain a two-beat phrase, rearrange four eighth
notes and send the last one to a filtered echo. The first echo starts at beat 10.25. On the backing track, a brief
drop can expose it. Listen for the pickup into the next line before keeping the second echo.

```json
{
  "effect": "edit_audio",
  "params": {
    "edits": [
      {"op": "keep", "ranges_s": [[4, 5]]},
      {"op": "chop", "beats": [8, 10], "grid": "1/8", "order": [0, 0, null, 3], "gate": 0.9},
      {"op": "throw", "beats": [9.5, 10], "grid": "1/8d", "repeats": 2, "level_db": -12}
    ]
  }
}
```

The example assumes **120 BPM**, so seconds 4–5 equal beats 8–10. At another tempo, convert using
`seconds = beats × 60 / bpm`. For the backing track, use a separate insert.

```json
{"effect": "edit_audio", "params": {"edits": [{"op": "drop", "beats": [10, 10.75]}]}}
```

## Combine two aligned takes

Place `keep` before effects that generate tails. Use the first step below on take A and the second on take B.
Keep both tracks at the same pan and check their relative gain. Each track fades over 5 ms within the selected
ranges. Overlapping the two selections by 5 ms produces a linear crossfade at each switch.

```json
{"effect": "edit_audio", "params": {"edits": [{"op": "keep", "ranges_s": [[0, 1.1], [2, 3.8]], "edge_ms": 5}]}}
```

```json
{"effect": "edit_audio", "params": {"edits": [{"op": "keep", "ranges_s": [[1.095, 2.005]], "edge_ms": 5}]}}
```

Choose boundaries in breaths or quiet gaps where possible. Different performances may differ in pitch or timing.
Audition the consonants and check the crossfades in mono. These settings silence everything outside those ranges
on both tracks, so include all other phrases that should remain audible.

## Coordinates and parameters

- An insert counts from the beginning of the song, including silence before a take. For `fx_apply`, pass
  `effect="edit_audio"`, `params={"edits": [...]}`, a BPM and a fresh output path. Count from the beginning of that file.
- Operations run in list order, so a later copy or echo uses the audio as edited so far. Use 1–256 operations.
  Except for `keep`, specify exactly one of `"beats": [start, end]` or `"seconds": [start, end]`. The end is exclusive.
  A beat is one quarter note. In 4/4, `beats: [8, 12]` covers zero-based bar 2. Fractions are supported.
- `edge_ms` defaults to 4, range 0–100 ms. Interior replacements blend into the existing audio within the edited
  region. Slice edges, kept regions and delayed taps fade to silence. Fades shorten to fit tiny selections.
  Use 0 for sample-exact hard cuts at known zero crossings. Check for clicks.
- `grid` uses divisions of a whole note such as `1/16`, `1/8d` (dotted eighth) or `1/4t` (quarter-note triplet).
  One grid cell must last 5 ms to 16 s. Grids start at the selection, even if it is off the song's downbeat.

| Operation | Parameters and behavior |
| --- | --- |
| `keep` | `ranges_s` is a list of 1–1024 sorted, nonoverlapping pairs in seconds. Silence everything else. |
| `copy` | Replace audio at `to` in the same units as the source selection. Source and destination may overlap. The entire copy must fit. |
| `drop` | Silence the region with short edge blends. Later material stays in place. |
| `gain` | Apply `db` from −96 to +24. Try −3 dB on a loud syllable before compression. |
| `fade` | `direction` is `in` or `out`. A linear amplitude ramp spans the selection. Outside it the original level resumes. |
| `reverse` | Reverse the selection on both channels together. |
| `tape_stop` | Slow the selection to a halt and darken it. The next downbeat can return at normal speed. Minimum 1 ms. |
| `stutter` | Repeat the first cell over the selection. Default `grid` is `1/16`. Set `gate` from 0.01 to 1 (default 1) to shorten each hit. |
| `chop` | Same grid and gate as stutter. `order` is a list of zero-based slice indices or `null` rests. Short patterns cycle. Both effects require 2–8192 cells. A partial final cell counts, and short sources leave silence. |
| `throw` | Add filtered echoes of only the selection (minimum 1 ms). Defaults are `grid` = `1/8d`, `repeats` = 3 (1–16), `feedback` = 0.45 (0–0.95), `level_db` = −9 (−96 to 0) and `pan` = 0.6 (−1 to 1). The first tap follows one grid cell later. Positive pan starts right and alternates sides. Use 0 for centered echoes. |

The first echo must fit on the timeline. Subsequent tails stop at the buffer boundary and the song's ending can
cut them earlier. Check the peak after adding echoes or gain. See [vocal production](vocal-production.md)
for coordination with backing automation and mastering.

For the underlying production techniques, see [Ableton's Beat Repeat reference](https://www.ableton.com/en/manual/live-audio-effect-reference/),
[Ableton's clip edge guidance](https://help.ableton.com/hc/en-us/articles/209069969-Create-Fades-on-Clip-Edges-to-avoid-clicks)
and [iZotope's vocal throw example](https://izotope.com/community/blog/7-creative-automation-tips-for-music-producers).
