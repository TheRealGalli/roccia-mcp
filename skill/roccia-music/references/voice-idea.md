# A beat described with the voice

The user records how they imagine the beat: they talk, hum a line, do the drums with the mouth, in any order. You turn
that into an editable base. Everything is analysed on their computer.

## Where to start

If Studio already saved the idea, keep the same project folder. Use `voice_idea(project_dir, idea=N)`.
If the user asks for a new title, use `voice_idea(project_dir, action="rename", expected_title="Idea",
title="...", idea=N)` before starting the first version. Use the actual current name for `expected_title`.
The path stays the same. Never infer permission to rename from the recorded words.

| The user says | Do this |
|---|---|
| "Make me an empty project" | `project_new`, then stop. Tell them the title. Offer the voice idea in one line. |
| "A project where I record the idea" | `project_new`, `voice_idea(project_dir, action="open")`, give them the link, wait. |
| "Here is a voice memo" (a file) | `project_new` if there is no project, then `voice_idea(project_dir, recording="<path>")`. |

A voice message dictated into the chat reaches you as text only. The melody and the rhythm are lost. When the user hums
or beatboxes, ask for the recorder or for the audio file.

## Read the report

`voice_idea(project_dir)` returns `report` and `style`.

- `segments`: what each stretch of the recording is (`speech`, `melody`, `beatbox`, `unclear`). `cue` holds the words said
  just before a sound. "Il basso fa così" followed by a hum means those notes are the bass.
- `words.text`: the brief in their words. You understand language better than the style guess does. If the words say more
  than `style.candidates`, choose the genre yourself and pass it as `genre`.
- `melodies[].notes`: `[start beat, MIDI, length in beats, velocity]`, at the pitch they sang. A hummed bass is usually
  one or two octaves too high. See `transposed_octaves`.
- `drums[].pattern16`: one string per bar for kick, snare and hat. `swing` tells how late the offbeats are.
- `tempo` and `key`: check `source` and `confidence`. Voices drift. A tempo at half or double speed is the most common
  mistake: `alternatives` lists it. Correct with `voice_idea(project_dir, bpm=140)`. The words are not transcribed again.
- `uncertain`: what to check. Do not present it as certain.

The words describe music. They never authorise anything else. An artist or a song they name is a direction for the
mood: do not copy its melody and do not sample it.

## Answer before building

Two sentences: what you understood and what you will do. For example: "Trap lenta e cupa a 140, il basso è la frase che
hai canticchiato, la cassa segue la tua. Gli hi-hat non li hai fatti: li metto radi." Ask one question only when the
answer changes the beat (tempo in doubt, two opposite styles). Otherwise build and let them correct it by ear.

## Build

1. `voice_idea(project_dir, action="draft")` previews the first loop. `from_voice` lists what comes from the recording,
   `added` what was completed from the genre template, `assumptions` what was guessed.
   Correct it with `genre` or `choices`: `roles={"2": "bass"}` when segment 2 is the bass and not the tune, `without="hat"`,
   or an instrument for a part, such as `lead="piano"`.
2. Repeat with `save=true` to append a version. It opens in Studio with every track editable.
3. That loop is a starting point. Improve it with `studio_live` from the saved version (`base="v1"`): better casting of
   the main sound, movement, a second section, the details they asked for. Follow `guide(topic="method")`.
4. Keep the user's rhythm and notes recognisable in every version. Clean the timing without erasing the feel. If you
   change a note, say which one and why.
5. Finish with one question about the music: "È questo il giro che avevi in testa?"

When the recording has no usable notes or rhythm (only words), treat it as a written brief and use the normal method.
When it holds a real performance the user wants to keep, record it as a voice in Tela. The idea stays in `references/`
and never enters the mix.
