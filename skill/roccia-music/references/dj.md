# DJ transitions and phrase edits

Start with the intended arrival. Protect the incoming downbeat, bass and first word. If the choice matters
and the brief leaves it open, ask once in the user's language, e.g. “Ingresso graduale o stacco netto?”
When the user delegates, pick one move. Try a short gap first if the transition is already busy.

## Find the cue

1. Use `studio_rows(project_dir, version, cues=true)`. Narrow with `bars` if known. For a cue request alone,
   report a useful window in seconds, the first kick offset and the bass entry. Check for an earlier ringing bass.
   The 4/8-bar blend detector assumes a kick on each quarter. Empty windows are common with broken beats.
2. Read `studio_rows` separately for track IDs and scoped notes. Check the actual audio for pickups, free stems
   and slowed files. Check `studio_inspect` for existing processing and locks. Before lyric edits use
   `song_context` to locate the syllable and confirm its timing against the recording.
3. Use absolute zero-based 4/4 bars and exclusive ends. Beat = bar × 4. Seconds = beat × 60 / BPM.
   The examples land at bar 8 (beat 32, 16 s at 120 BPM). Shift bar positions by the change in arrival bar
   and beat positions by four times that change. Stay within the song and verify the source is active.

## Pick a move

| Musical context | First move | Listen for |
|---|---|---|
| House, acid house, techno | Filter the outgoing chord over two bars | One clear bass at the change |
| Hardstyle, hardtekk, industrial rock | Stop the riff for the final half beat | Tuned kick tail stays intact |
| Jungle/DnB, neurofunk, UK garage, baile funk | Roll a percussion accent or chop a break | Preserve swing and the next snare |
| Trap, epic Japanese trap, horror drill, drift phonk | Drop the counterline just before the return | Let the existing glide resolve |
| Reggaeton/dembow, afrobeats, amapiano | Throw one syllable into a rest | Keep the syncopation audible |
| Pop, city pop, neo soul, synthwave, rock/pop punk | Widen a backing answer briefly | Lead stays centred in mono |
| Boom bap, lo-fi hip hop, G-funk, orchestral hip hop | Reverse the end of a supporting sample | Leave the next transient clear |
| Cinematic ballad, film/game cue | Ride the send on a sustained tail | Keep dialogue and picture sync |

### Gradual blend

For `studio_automate`, supply the project, saved `base`, `tracks` with the outgoing ID, and these fields.
Use the existing boundary values where a curve already exists. Review the joins. A new filter lane still
runs at its rest cutoff outside the selection.

```json
{"parameter":"hp","bars":[6,8],"points":[[6,20],[7,120],[7.875,800],[8,20]]}
```

For a tail on an existing reverb send, use this alternative. Account for the decay after the send closes.

```json
{"parameter":"reverb","bars":[7,8],"points":[[7,0],[7.5,0.12],[7.75,0],[8,0]]}
```

### Short edits

For `studio_chain`, supply the project, saved `base`, one active `track` ID and this `edits` list.
The roll repeats the first sixteenth four times. Put a clear attack at its start.

```json
[{"action":"append","step":{"effect":"edit_audio","params":{"edits":[{"op":"stutter","beats":[31,32],"grid":"1/16","gate":0.84}]}}}]
```

To change the gesture replace only the inner operation with **one** of these objects.
Chop indices start at zero and `null` leaves a rest. Keep the 4 ms default edge unless the attack suffers.

```json
{"op":"chop","beats":[31,32],"grid":"1/16","order":[0,2,null,1],"gate":0.92}
```
```json
{"op":"tape_stop","beats":[31.5,32]}
```
```json
{"op":"drop","beats":[31.5,32]}
```
```json
{"op":"reverse","beats":[31,32]}
```
```json
{"op":"throw","beats":[30.75,31],"grid":"1/8d","repeats":1,"level_db":-12,"pan":0.25}
```

The throw keeps the dry word and adds a tap at beats 31.5–31.75. Move it earlier or shorten it if
the next pickup overlaps. The last tap ends at source end + repeats × grid in beats.
`edit_audio` takes its own beats or seconds, never outer `bars`. Roll and chop need at least two cells.

For a wider answer use this alternative `studio_chain` list on a backing vocal. Check the return in mono.

```json
[{"action":"append","step":{"effect":"vocal_double","bars":[6,8],"params":{"delay_ms":18,"cents":5,"mix":0.1}}}]
```

## Review

Preview first. Inspect changes and warnings, protect manual edits and use a short localised title.
To keep the proposal, repeat the same arguments with `save=true` and the returned `preview_id`.
Compare the saved versions with `studio_compare`. Check the lead-in, edit and return at matched level.
A preview ID confirms a plan. Native inserts may require a render to hear. `studio_audition` accepts
unscoped processors on a source excerpt and excludes `edit_audio`. Render only on explicit request.
Report the cue time, affected track and what still needs listening.
