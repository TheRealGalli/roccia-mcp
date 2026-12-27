# Working with subagents

Splitting the work among parallel agents is how the best batches of tracks were made: one shared brief, one agent
per track, each delivering only the finished track. Offer it whenever the client supports subagents (Claude Code's
Task/Agent tool or similar). If it does not, do the same steps yourself, in sequence.

## 1. When to split

| Situation | Split |
|---|---|
| An album, an EP, a batch of beats or cues | **one whole track per agent** (the most effective split) |
| A track with a hard sound to find (main sound, a real-sounding instrument, a drum kit) | one **casting** agent per role, while you write the plan |
| One or more references to study | one **research** agent per reference, while you set up the project |
| Free sounds to find online (with licence checks) | one **sourcing** agent per category |
| A finished track to review | one **review** agent that only measures and lists problems (fresh eyes) |

Do not split tiny tasks (one search, one render): the briefing costs more than the work.

## 2. How many at once

- Waves of **3 agents** on a normal laptop (8-16 GB RAM); up to 5-6 on a big machine. Agents mostly think and write;
  the heavy parts queue.
- Order an album in waves: the tracks you understand best first; the ones that depend on others (a finale that quotes
  earlier tracks) last.

## 3. The heavy-job lock (RAM)

- Renders, CLAP listening, source separation and big conversions run inside the server's machine-wide lock
  (`heavy_job`): only one at a time on the machine, whatever agent or process asks. Agents simply wait their turn.
- Do not bypass it: no parallel renders from scripts outside the MCP tools. If an agent runs its own heavy shell
  commands, it must take the same lock first (the lock file path is in `doctor()`).
- Keep each agent's heavy calls few and purposeful: measure parts before rendering the whole mix; render the full
  track only when the arrangement validates.

## 4. The brief (template)

Give every agent the same **common brief** plus its **own part**. Write it in English for the agents; they report
back to you, and you talk to the user in the user's language.

```
ROLE: you make ONE finished track with the Roccia MCP. Deliver the track, not candidates.

READ FIRST: guide(topic='method'), guide(topic='quality'), guide(topic='genre:<id>').

USER TASTE (from this session):
- <what the user liked / rejected and why, e.g. "no clean beeps", "808 alive but not distorted">

THIS TRACK:
- title (working): <...>    genre: <...>    BPM: <...>    key/mode: <...>
- theme: <one paragraph>    three sound-design gestures: <...>
- main sound: <what, how presented, where it returns>
- vocals: <rap verses without hooks | sung hook in bars ... | instrumental>
- length: <...>    references (analysis only): <paths or none>

RULES:
- choose every sound yourself (measure + sound_listen); never ask the user to audition lists.
- only free sounds (licence "free" in sounds_search), sounds you synthesise, or the user's declared samples.
- heavy work goes through the MCP tools (they hold the machine-wide lock).
- work only inside <project dir>. Do not touch other agents' folders.

DELIVER (in <project dir>):
- the saved arrangement; if the user asked for files, the render and its export (export_track), slowed or MIDI if asked;
- notes.md: form bar by bar, main sound and where it appears, sources + licences of new sounds,
  measurements (drop bands, bounce, LUFS per section, intro per bar, true peak, correlation),
  "what to judge by ear" (honest: you cannot hear).
FINAL REPORT to me: 10 lines max: choices, measurements vs targets, weak points.
```

## 5. Briefs for the other roles

- **Casting agent**: "Find the best <role> for <genre/theme> at <key/BPM>. Gather 5-15 candidates (free search,
  instrument_render, synth_render, drum_make, sound_design), measure them (sound_analyze) against the targets in
  guide(topic='sound-casting'), judge with sound_listen (positive and negative descriptions). Return ONE file
  path + licence + three numbers that justify it. Optionally one runner-up. No listening list for the user."
- **Research agent**: "Analyse <reference> (analysis only, never reuse its audio) following guide(topic='research').
  Return: tempo (and slowed factor if detuned), key, form bar by bar, 16-step patterns per drum, bass notes per bar,
  drop bands, bounce, loudness per section, where the hook/main sound appears, 'what we take' (5 lines)."
- **Sourcing agent**: "Find free <category> sounds online. Accept only CC0, public domain or CC BY (credit). Verify
  the licence on each file's official page; record URL, author, licence, credit line. Register them with
  user_samples_add (declared licence, redistributable only if the licence allows). Report what you rejected and why."
- **Review agent**: "Measure <render dir> with measure_mix (sections ..., genre ...). Check every rule of
  guide(topic='quality'). Return a list of problems with the measured number and the proposed fix. Do not edit."

## 6. Collecting the results

- Read each report; spot-check the measurements yourself (`measure_mix(...)`) if something looks off.
- Deliver to the user only the tracks, with one short summary per track in their language.
- Turn the user's feedback into an updated "USER TASTE" block for the next wave.
