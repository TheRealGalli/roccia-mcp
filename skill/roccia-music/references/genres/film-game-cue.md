# Film / game cue

Instrumental music for picture or games: a leitmotif on a real instrument, a clear energy curve, sync points, and (for games) seamless loops and stems. The same method applies: research, one main sound presented well, real instruments, measured balance, a hard ending or a clean loop point.

- **Tempo:** 60-150 BPM, typical 100.
- **Keys:** D minor, D phrygian, C minor, E minor.
- **Also called:** film cue, game cue, game music, film music, cinematic cue, soundtrack, score, trailer, stinger, boss theme.

## Form (bars from 0)

Total 28 bars; at 100 BPM a bar lasts 2.400 s (about 1.1 min). Sections marked **drop** are where the targets are measured.

| bars | section | what happens |
|---|---|---|
| 0-4 | establish | texture + the leitmotif presented alone (solo instrument or a tuned sound-design gesture) |
| 4-12 | develop | ostinato (strings or a pulse), harmony moves, the motif in another register or instrument |
| 12-16 | rise | build: percussion density, risers that END on the downbeat, brass swells |
| 16-24 | peak (**drop**) | full statement: motif on brass/choir, low percussion (taiko/timpani/hybrid hits), 808 or sub only if the style wants it |
| 24-28 | resolve | sting on the downbeat and tail, or the loop return (for games: the last bar must flow into the first) |

## Sounds by role

- **kick**: hybrid hits: concert bass drum + timpani + a short sub drop; taiko layers for action
- **bass**: low strings and a sub pedal; an 808 only for trailer/hip hop hybrids
- **main sound**: a leitmotif of 3-7 notes on a real instrument with character (solo cello, horn, piano, duduk-like woodwind, choir, an unusual instrument or a tuned real-world sound)
- **harmony**: string section ostinati, brass (horns, trombones), choir, piano, harp/celesta for colour
- **fx**: risers, downlifters, impacts, braams (sparingly), reversed swells, drones, tuned field recordings
- **stems**: for games deliver stems by layer (percussion, bass, harmony, melody, FX) so the engine can mix intensity

## Drum patterns (16 steps: x accent, o normal, g ghost, . rest)

```
pulse       x.x.x.x.x.x.x.x.
taiko       x.....x...x.....
hybrid_hit  x...............
ostinato    xoxoxoxoxoxoxoxo
```

## Measurements and targets

No single track of ours defines this template: the bands are a starting point for a hybrid orchestral peak (strings, brass, choir, low percussion) and the tolerance is wide. Use a reference (guide topic 'research') when the user has one; for a cue under dialogue master around -16/-14 LUFS, for a trailer or a stand-alone theme -11/-12.

Targets (`measure_mix(..., genre="film-game-cue")` checks them): integrated -18 to -11 LUFS, true peak <= -1.0 dBTP, drop bands [-11, -7, -7.5, -9, -8.5, -9, -14] (20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ Hz) +/- 4 dB, bounce 6-25 dB, intro growth >= 6 dB. Master preset: -14.0 LUFS, ceiling -1.0 dBTP.

## Tips

- Sync: place hits on exact timestamps by choosing the BPM so that the hit lands on a downbeat (bar length = 240/BPM s).
- Game loops: compose 8/16/32-bar loops; the last bar must lead into the first; export stems by layer for adaptive mixing.
- Stingers and UI sounds: a few notes of the leitmotif on the main instrument, tuned to the game's key.
- Sound design that is musical: tune it to the key, put it on the grid, one gesture at a time, silence before impacts.

## Slowed version

Factor 0.89: optional for cues; useful as an 'ambient/menu' variant of a game theme.

## Pitfalls

- braam and trailer-hit spam: one big gesture at a time
- everything at once: one protagonist at a time, the rest 8-12 dB below
- loops that click or jump at the loop point: render with the tail of the last bar folded into the first
- beat-style loudness when the cue sits under dialogue or gameplay: -14 to -16 LUFS is typical

## Free sounds to start from

Search the free pack (CC0 / public domain / CC BY) by role; judge the results with `sound_analyze` and `sound_listen`, or build the sound with the recipes above.

- strings: `sounds_search(category='strings', query='string section ostinato spiccato sustain', licence='free')`
- brass: `sounds_search(category='brass', query='horn ensemble trombone', licence='free')`
- percussion: `sounds_search(category='perc', query='timpani concert bass drum taiko', licence='free')`
- choir: `sounds_search(category='choir', query='choir ah', licence='free')`
- ambience: `sounds_search(category='ambience', licence='free')`

The machine-readable version of this template (same data) is the JSON next to this file; bus and sidechain defaults are in its `mix` block.
