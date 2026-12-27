# Delivery

This starts when the user asks for the final file. They receive a finished track and a short honest note. Add a slowed
version only if they asked for one. Until then the song is a saved version that plays live in Studio.

## 1. Files

`export_track(render_dir, export_dir, title, genre, bpm, slowed_render_dir=..., wav=True, stems=..., midi_file=True,
arrangement_path=...)` writes:

- `<Title> - <genre> (<bpm>).mp3` (320 kbps) and, with `slowed_render_dir`, `<Title> - <genre> (slowed <slowed bpm>).mp3`;
- WAV 24-bit masters (if `wav=True`);
- stems per bus (if asked: useful for a mix engineer or a DAW);
- a MIDI file (one track per arrangement track) for DAW users (`export_midi(...)` gives it separately too);
- for FL Studio or any DAW: `export_track(..., daw_pack=true)` adds a DAW folder (numbered stems that all start at
  bar 1 with the same length, the MIDI, the mastered mix as reference, HOW TO OPEN.txt). Render with stems first;
- `CREDITS.txt`: every sound with a credit obligation, with the exact credit lines.

`export_track` runs the licence audit and refuses blocked sounds: replace them, never hide them.
Version the deliveries: `v1`, `v2`... Keep the previous version when you change something.

## 2. Loudness of the files

- Master -9/-10 LUFS integrated, true peak <= -1 dBTP on the WAV.
- MP3 encoding can overshoot the ceiling: the export lowers the level 0.6-0.8 dB before encoding if needed. Report the
  WAV and MP3 numbers when they differ.

## 3. The note (in the user's language)

Short, concrete, in the user's language (translate the headings). A template:

```
# <Title> - <genre> v1
<BPM>, <key/mode>. Duration <m:ss> (<bars> bars of <s> s); slowed <m:ss> at <bpm>.
Theme: <one sentence>. Vocals: <rap without hooks | hook in bars ... | instrumental>.

## Files
<list>

## Main sound
What it is, how it is presented (bar), where it returns (bars).

## Form (bars from 0)
| bars | section | what happens |

## Sounds: sources and licences
| sound | from | licence / credit |
Mandatory credits: <lines>.

## Measurements
| section | LUFS | bands 20-45 / 45-70 / 70-110 / 110-200 / 200-500 / 500-2k / 2k+ | bounce |
Target: <genre targets>. Intro per bar: <dB list> -> drop <dB>.
Total: LUFS, true peak, L/R correlation, side below 150 Hz (normal and slowed).
Deviations and why (one line each).

## To judge by ear (I cannot hear)
1. <the main sound: does it sound expensive or synthetic? which lever changes it>
2. <levels of a layer that may cover the voice>
3. <any risky choice>
```

## 4. The final report in chat

- 5-10 lines in the user's language: where the files are, the main choices, the key measurements, the 2-3 points to
  listen for.
- Do not oversell. Never claim it sounds good: you measured it. The user's ears decide.
- Ask for feedback in a way that is easy to answer ("tell me what to change: main sound, bass, drums, intro,
  length").

## 5. After feedback

- Change exactly what was asked, keep everything else and save it as the next version. Render, measure and redeliver only
  when they want the new file.
- Write the feedback down as taste rules for the rest of the session (and for subagents).
