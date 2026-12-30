<p align="center">
  <img src="docs/roccia-mcp-v7.svg" alt="Roccia MCP: make beats, songs, film and game music and sound design with your AI" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-Apache%202.0-2bb24c?style=for-the-badge" alt="License: Apache 2.0"></a>
  <a href="CREDITS.md"><img src="https://img.shields.io/badge/sounds-CC0%20%2F%20CC%20BY-2bb24c?style=for-the-badge" alt="Sounds: CC0 / CC BY"></a>
  <a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/MCP-server-111111?style=for-the-badge" alt="MCP server"></a>
  <a href="pyproject.toml"><img src="https://img.shields.io/badge/python-3.10%2B-111111?style=for-the-badge" alt="Python 3.10+"></a>
  <a href="https://www.anthropic.com/claude"><img src="https://img.shields.io/badge/made%20with-Claude-d97757?style=for-the-badge" alt="Made in collaboration with Claude"></a>
</p>

<p align="center">
  <a href="#start-in-one-sentence"><b>Start</b></a> ·
  <a href="#find-a-synth-by-sound"><b>Preset search</b></a> ·
  <a href="#what-your-ai-gets"><b>What your AI gets</b></a> ·
  <a href="#how-it-thinks"><b>How it thinks</b></a> ·
  <a href="#example"><b>Example</b></a> ·
  <a href="#free-and-open"><b>Free and open</b></a> ·
  <a href="CREDITS.md"><b>Credits</b></a>
</p>

```text
██████╗  ██████╗  ██████╗ ██████╗██╗ █████╗
██╔══██╗██╔═══██╗██╔════╝██╔════╝██║██╔══██╗
██████╔╝██║   ██║██║     ██║     ██║███████║
██╔══██╗██║   ██║██║     ██║     ██║██╔══██║
██║  ██║╚██████╔╝╚██████╗╚██████╗██║██║  ██║
╚═╝  ╚═╝ ╚═════╝  ╚═════╝ ╚═════╝╚═╝╚═╝  ╚═╝
▁▂▃▅▇█▇▅▃▂▁▂▄▆█▆▄▂▁▃▅▇▅▃▁▂▃▅▇█▇▅▃▂▁▂▄▆█▆▄▂▁▃
 M C P  ·  music by code, made with your AI
```

# Roccia MCP · 0.14.0

**Your AI plays the instruments. You can change every note.**

Text-to-music generators turn a prompt into finished audio. Roccia MCP works the other way round: your AI writes the
score, and an engine on your computer plays it with recorded instruments and synths, then mixes and masters it.

The song is a file you can read:

```json
{"id": "clap", "bus": "drums", "sound": "clap", "parts": [{"hits": [[2, 4, 1.0], [2, 12, 1.0]]}]}
```

Change `12` to `13` and that clap lands one sixteenth later. The rest of the arrangement stays where it was.

**[New in 0.14.0](CHANGELOG.md)** · Check the dry sound, compare exact choices in the same mix and
locate the moment a part might cover the hook. [Listening in context](skill/roccia-music/references/listening.md)

**[0.13.0](CHANGELOG.md)** · Choose a [vocal mix](docs/vocal-production.md) and optional pitch correction
per take. Find instruments by role in Italian or English, plan [DJ transitions](skill/roccia-music/references/dj.md)
and inspect video cues by bar. See [credits and pending sources](CREDITS.md) before using older packs.

**[0.12.0](CHANGELOG.md)** · Audition up to three sound choices against the same phrase in your saved
song, with playback levels matched. Keep your takes, notes and groove. Select the version you prefer.
[Compare sounds](#compare-sounds-in-your-song) · [Timing and motion](skill/roccia-music/references/av-controls.md)

**[V11](docs/v11.md)** · Describe the beat with your voice. Talk, hum a line, do the drums with your mouth.
Roccia MCP reads the words, the notes and the rhythm on your computer and writes a first loop you can edit.

**[V10](docs/v10.md)** · Try Studio without a folder. Shape a recorded vocal with seven editable chains,
including a local synth vocoder. Compare alternatives on the same phrase. Inspect mix issues, audition a
master and render a confirmed version. [Studio guide](docs/studio.md)

**[V9](docs/v9.md)** · Hear three level-matched masters of the same passage. Find where a vocal competes
with its backing and make room just in those bars. Explore replacements that fit the other instruments,
compare processors on your own audio and edit the attack, width or dynamics of a single region.

**[V8](docs/v8.md)** · Select a sound, brush a precise region and lock the settings you want to keep.
Record polyphonic MIDI and automation, compare takes and audition alternatives.
The assistant can inspect the exact score, check the installed processors and prepare a native master.
Take aligned tracks to another DAW with [individual WAVs and REAPER](docs/producer-tracks.md).

**[V7](docs/v7.md)** · Follow notes and tracks as your assistant builds a song with `studio_live`.
Right-click a row number in Tela to copy its version and track IDs into chat. The assistant can
resolve them in display order with `studio_rows`. Open **Demo** for a hands-on tour with a temporary project.
Design cinematic sounds with `cinematic_sound` and play them from your own library or Constellation.
After updating the engine, restart your MCP client and reload the editor.

**[Vibe Producer](docs/studio.md)** is the browser DAW for your local studio. Ask your connected assistant to
compose a first draft. Open it from the project list, audition sounds on the actual melody, shape the waveform
and record vocals. Keep the changes yourself or ask the assistant to revise them in a new version.

**[Download Roccia MCP](https://rocciamcp.com/Roccia%20MCP.zip)** ·
**[Connect your AI](docs/install.md#fresh-roccia-mcp-installation)** ·
**[Open Vibe Producer](https://rocciamcp.com/)** · [Listen to Supercastle](https://rocciamcp.com/?demo=1#supercastle)

On desktop, select **Demo** to open an eight-bar project in Studio. Move at your own pace with **Avanti** and **Indietro**. You can try the real controls while the guide feeds prearranged AI edits into a temporary project. Closing the tour discards its changes.

On mobile, scroll through four arrangements of Supercastle. The planet responds to the music, which loops in this section and fades when you leave it. Tap the planet to enable audio if your browser requires a gesture, or to pause and resume.

On desktop, **Scarica MCP** prepares a **Roccia MCP** folder in the location you authorize.
Choose Desktop, or extract the ZIP there once. Open **Roccia MCP.html** or the website in Chrome or Edge.
Choose **Apri cartella** and select **Roccia MCP**, the parent of `motore/`.
The interface and 48 indexed starter sounds are included. Use **Come funziona → Copia istruzioni di installazione** and paste the instructions into a file-enabled
MCP client to finish Python setup, install the full library and connect the client. Your songs and takes stay local.
[Guida rapida in italiano](docs/primi-passi.md)
You can also run `roccia-mcp studio` after installation or call `guide(topic="studio")` through MCP. Choose the same folder
in both places. A chat needs explicit access to the project files and an MCP connection to write music.
Without a running monitor, copy the project prompt from the app into the connected chat.
See the [installation guide](docs/install.md) for client setup and [the sound controls](docs/sound.md)
for how processing works.

## Make beats, songs, film music and sound design

**An open-source AI music MCP server.** Give your AI this repository and it can produce real, mixed and mastered music
through code: beats, full songs, cinematic and game music, sound design and sound effects, built from a big free sample
library of real instruments and delivered as MP3, stems and MIDI.

<table align="center">
  <tr>
    <td align="center"><h3>5,848</h3>indexed sounds¹</td>
    <td align="center"><h3>4,016</h3>preset previews¹</td>
    <td align="center"><h3>1,832</h3>audio files¹</td>
    <td align="center"><h3>60</h3>MCP tools</td>
    <td align="center"><h3>0 €</h3>forever</td>
  </tr>
</table>

¹ The V6 reference Studio indexes 1,832 library files and 4,016 locally rendered synth preset previews.
The total varies with the installed packs and rendered presets. See [sound credits and licences](CREDITS.md).

## Start in one sentence

Open Claude (or any AI app that supports MCP), paste this link and say what you want:

> **https://github.com/TheRealGalli/roccia-mcp: reuse my Roccia MCP folder or create it on my Desktop if missing. Follow AGENTS.md to finish setup inside motore, verify the client and compose my first beat in progetti.**

Use an assistant with access to local files and a terminal. The complete setup takes about 8 GB including
the plugins, sounds and listening models. After installation, try one of these prompts.

- *"Make me a hard techno beat at 130 BPM with a screaming lead."*
- *"A sad piano and strings song for the end credits of my short film."*
- *"A 30-second boss-fight loop for my game, orchestral and heavy."*
- *"Sound effects for a sci-fi door: opening, closing, locked."*
- *"Make me an empty project where I record the idea with my voice."*
- *"Here is a song I love: study it and make something with the same energy."*

## Compare sounds in your song

> Keep the current melody and the bass. Try three warmer sounds for the lead. Play the same
> two bars with each one and with the original. Wait for my choice before saving.

Ask the assistant to resolve the saved version and track ID with `studio_rows`. It can search the installed
library with `studio_constellation` and use an exact `seed_role` from the results to narrow the alternatives.
A text search alone can match a word used in a different musical sense.

Start with `guide(topic="task:cast")`. Use `sounds_search(query="short kick", licence="open",
inspect=true, compact=true, limit=4)` for a small shortlist with waveform checks. To hear specific
one-shots pass their ordered `candidate_refs` and one track ID in `tracks` to `studio_variations`.
Check skipped choices. Use `comparison.listen_bar` to locate the largest change, then listen to the phrase.

> The lead disappears halfway through the drop. Keep the layers and show me what competes with it.

Use `guide(topic="task:dense")` and request only the relevant genre notes, for example
`guide(topic="genre:neurofunk", section="mix,targets,avoid")`. Run `studio_diagnose` on the saved
project with the lead in `tracks`, the affected `bars` and `post_bus=true`. The `mute_trials` list
identifies parts active in the same bands at the same time. Repeat with one candidate in `without`
and check whether the lead becomes clearer. Shared energy can also be deliberate reinforcement.

On a saved version, `studio_variations` accepts `audition_bars=[0,2]` for the first two bars at 120 BPM.
Choose a passage between 0.4 and 8 seconds with the instrument playing. Each preview set contains the
original and up to three alternative mixes as temporary local WAVs. Listen for articulation, overlap and
space around the lead. These excerpts estimate the mix before mastering and have limited effect history.
Only the latest three sets stay in the cache. To keep one choice, repeat the request with its `preview_id`,
a title and `save=true`, omitting `audition_bars`. This creates a separate version.

For repeated instructions, `project_commands` can save your preferences locally when you request it.
To check timing without rendering, use `studio_av_score` with `action="preview"` and `controls="score"`.
Use `track_signals` for separate impulses from individual written parts and `controls="mix"` for
measurements from an existing, matching master. [The timing guide](skill/roccia-music/references/av-controls.md)
covers the optional local exchange. The video engine is separate and is not included in this package.

## Find a synth by sound

**[V6 · 0.6.2](CHANGELOG.md)** adds [timed lyrics and section analysis](docs/vocal-production.md) to the Studio workflow. Use Node.js 22.12+ for
`studio_constellation` and `studio_montage`. Save original takes and compare editable variations by bar.

**[V6 · 0.6.0](CHANGELOG.md)** adds a local preview index for the 4,021 preset IDs in the bundled
Surge XT and Dexed collections. The number of playable previews depends on the local installation.
Ask your AI to try this with your own melody.

> Find three warm pads. Play the same four bars with each one. Keep the notes and timing identical.

The name search works as soon as the bundled synths and their patches are installed.
`synth_recipes(presets="")` reports the actual count on your machine, grouped by engine and musical role.
For a shortlist by *sound*, [install the package](docs/install.md), then run these commands from the Git checkout
with the same Python environment as your MCP client. On Windows use `.venv\Scripts\python.exe`.

```sh
.venv/bin/python -I scripts/index_presets.py --check
.venv/bin/python -I scripts/index_presets.py --demo
.venv/bin/python -I scripts/index_presets.py
```

The first command checks the local files. The second tries eight presets. The last continues through the
collection, rendering single notes and computing CLAP vectors on your computer. You can interrupt it and
run it again. See [preset indexing](docs/presets.md) for batch sizes, audio-only indexing and completion checks.

| What you want | MCP call |
|---|---|
| Search installed preset names | `synth_recipes(presets="warm pad", limit=3)` |
| Search indexed previews by description | `sounds_search(kind="preset", describe="soft warm pad", limit=3)` |
| Find neighbours of an indexed preset | `sounds_search(kind="preset", similar_to="surge:Basses/Sub 1", limit=3)` |

Each item in the preview `results` has a **`ref`** for the recorded single note and a **`preset`** for the original instrument.
Pass the latter to `synth_render` as `recipe` to play a melody from MIDI or a list of notes.

## What your AI gets

This is not a text-to-music model that guesses a waveform. It is a **music production toolkit for an AI**: a method,
an engine and a sound library, so the AI works like a producer and every decision can be heard, explained and changed.

- **A real method and reasoning.** A skill that teaches the AI how producers work: study the genre or a reference,
  cast the sounds, write the arrangement section by section, render, **measure**, fix, deliver. Genre guides with
  numeric targets (trap, house, techno, pop, hardtekk, synthwave, phonk, drill, neurofunk, hardstyle, G-funk, epic trap, industrial rock,
  orchestral hip-hop, cinematic ballad, film and game cues, boom bap, lo-fi hip-hop, jungle/drum and bass, UK garage,
  acid house, amapiano, afrobeats, reggaeton/dembow, baile funk, neo-soul, city pop, rock/pop-punk) and a quality
  checklist.
- **A big free sound library.** Real orchestra (strings, brass, woodwinds, timpani), pianos, Rhodes and electric pianos,
  guitars and basses, choirs and solo voices, world instruments and percussion, real 808 and 909 drum machines, acoustic
  and electronic drum kits, impulse responses of real spaces, field recordings and FX. The whole library (about 5.6 GB) is part
  of the package and downloads with the rest of the installation. Inside it the
  sounds are organised in sections, and the AI always has all of them to mix: `keys` (grand, felt and prepared pianos, organs, mallets), `band` (guitars, basses, guitar techniques),
  `drums-plus` (brushes, jazz kit, latin percussion), `winds-orch` (saxes, tuba, extra strings and winds),
  `synths-vintage` (Juno, Jupiter, SH-2, JD-800 and modular samples), `textures-space` (halls, plates, vinyl),
  `world` (erhu, dizi, kalimba, balafon, bells) and `crate` (public-domain piano phrases and vocal chops to sample).
- **Real instruments, played well.** A multisample player (SFZ) with velocity layers and crossfades, round robins,
  release samples, mod-wheel dynamics (a 5th note value crossfades soft and loud layers), sections (one cello becomes
  a section), sustain pedal, slides and vibrato curves. Microtuning per track (maqam scales, 24-TET or any Scala file).
- **Sampling like an MPC.** Chop any break, loop or rendered bus into a playable slice kit (onsets or grid, with the
  pattern that replays it), or turn any sound into a playable instrument; time-stretch and pitch-shift with the
  length or the pitch kept, and paulstretch for huge ambient textures.
- **Synths and sound design.** Built-in synth voices that need no plugin: a TB-303 acid line, an amapiano log drum,
  PADsynth pads, a wavetable synth, tuned string and bell resonators (they can make any sound ring at a note),
  physically modelled shakers, and modelled 808/909/hardtekk drum voices; a numpy OTT-style multiband compressor.
  The free plugins that come with the package (Surge XT, Dexed, Odin2) are wide open: about 4,000 of their presets
  searchable by words and playable by name, and any of their knobs can move during a part (a filter opening into
  the drop, a wobble, a swell). Synth recipes on top, plus built-in sound design:
  risers, impacts, sub drops, drones, downlifters, tape stops, stutters, reverse swells, echo throws, granular textures,
  underwater and radio effects, synthetic and recorded reverbs. A drum factory layers, tunes and shapes kicks, snares
  and 808s into a coherent kit.
- **Your notes in.** A MIDI file from FL Studio or any DAW plays through any instrument, synth or preset, with its
  tempo, sustain pedal and mod wheel. For an unaccompanied vocal or instrument, `reference_analyze` with
  `melody=true` estimates one note at a time and can save the result as MIDI.
- **An engine that mixes and masters.** One JSON arrangement describes the whole track: patterns, hits, stems, buses,
  sidechain, automation of filter, volume, pan and reverb sends, tape stops, a hard ending. The engine renders it, mixes the buses and masters to a loudness
  target with a true-peak limiter. `vocal_finish` finds vocal phrases and suggests where to lower the backing.
- [Vocal production](docs/vocal-production.md) — `vocal_produce` previews and saves a new Studio proposal with
  [take edits](docs/edits.md), [vocal effects](docs/vocal-fx.md), backing inserts and phrase automation.
  Use `guide(topic="vocals")` for every style, then render the version to hear the processing.
  You can review the suggested volume curves before applying them to a new version.
- [Native vocal and master plugins](docs/voice-plugins.md) — discover installed processors with `vocal_plugins`,
  use track and master inserts, then check rendered loudness with `vocal_meter`.
- **Ears made of numbers.** Integrated LUFS, true peak, band balance, per-section energy and bounce, per-bar loudness,
  stereo correlation, lows in mono, comparison with a reference. A CLAP "artificial ear" that compares
  sounds with descriptions and references, and Demucs stem separation to study a reference track: both built in.
- **Finished deliverables.** MP3 and WAV, stems, MIDI, credits and, if you ask, a **slowed version** rendered separately with
  longer tails. The DAW folder includes aligned stems for FL Studio and a portable REAPER project.

## How it thinks

```text
   you: "a storm, hardtekk, 130"
            │
            ▼
 ┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
 │  1  RESEARCH     │──▶│  2  SOUND DESIGN │──▶│  3  ARRANGEMENT  │
 │  genre · refs    │   │  casting · drums │   │  intro · drops   │
 │  tempo · key     │   │  main sound      │   │  stops · ending  │
 └──────────────────┘   └──────────────────┘   └────────┬─────────┘
                                                        │
 ┌──────────────────┐   ┌──────────────────┐   ┌────────▼─────────┐
 │  6  DELIVER      │◀──│  5  MEASURE+FIX  │◀──│  4  RENDER       │
 │  mp3 · stems     │   │  LUFS · peaks    │   │  buses · sidech. │
 │  MIDI · slowed   │   │  bounce · bands  │   │  reverbs · master│
 └──────────────────┘   └──────────────────┘   └──────────────────┘
            │
            ▼
   you listen and have the last word
```

1. **Research.** Genre template or a reference track: tempo, key, form bar by bar, drum patterns, band balance.
2. **Sound design.** Casting: search the library, audition, analyse pitch and envelope, build and tune the drums, pick
   one main sound and present it well.
3. **Arrangement.** An intro that grows, drops that hit, stops filled with sound design, phrase-end events, a hard
   ending. Written as data, so every choice is visible and editable.
4. **Render.** Buses, sidechain, reverbs per sound family, master to the target loudness.
5. **Measure.** Objective checks against the genre targets: loudness, peaks, lows, bounce, sections, tails.
6. **Fix.** Change the arrangement, render again, measure again. Then you listen and have the last word.

## Example

> **You:** https://github.com/TheRealGalli/roccia-mcp: install this and make me a beat
>
> **AI:** Installed and connected. I make finished tracks through code: beats, songs, film and game music, sound
> design. You choose the genre, the theme and the main sound; I do the sounds, the arrangement, the mix and the
> measurements. What shall we make?
>
> **You:** Something hard and fast, like hardtekk. Theme: a storm.
>
> **AI:** Hardtekk at 130 BPM in G minor. Main sound: a bright detuned lead that answers the kick, presented alone
> before the first drop; thunder from the field-recording library to fill the stops. Building the kick now (two
> layers tuned to G1)... Rendered and measured: -9.0 LUFS, true peak -1.1 dBTP, lows in mono, the second drop bigger
> than the first. Here are the MP3, the stems and the MIDI. Do you want a slowed version too? How does it sound to you?

## Works with

Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Codex and any other client that speaks the
[Model Context Protocol](https://modelcontextprotocol.io). Runs locally on macOS, Windows and Linux (Python 3.10+).
Your music is made on your computer.

## Free and open

- **Code:** Apache 2.0.
- **Sounds:** only freely redistributable sounds (CC0, public domain, CC BY or CC BY-SA with the credit recorded; BY-SA
  samples stay in their own folder), every one
  listed with its author and licence in [CREDITS.md](CREDITS.md). Sounds we made ourselves are CC0. What was left out
  and why: [docs/NOT-INCLUDED.md](docs/NOT-INCLUDED.md).
- **The music you make is yours.** CC BY sounds only ask for a line in the credits, and the AI writes it for you.
- **Bring your own samples.** Point the AI at your own folders of samples and instruments (SFZ); it indexes them, keeps
  track of their licence and warns you before exporting anything you cannot release.
- **Free plugins included.** The synth recipes and the tape, console and density colour of the mix use five free,
  open-source plugins by other authors: Surge XT, Dexed, Odin2, CHOW Tape Model (GPL-3) and Airwindows Consolidated
  (MIT). They come with the package, with Surge XT's patches and Dexed's cartridges: one file made for your computer
  (macOS, Windows x64 or Linux x64), downloaded with the rest and unpacked into Roccia MCP's own folder. No
  installers, no clicks, no admin password. They are their authors' own builds, unchanged, with their licences and
  complete source code on the [plugins release](https://github.com/TheRealGalli/roccia-mcp/releases/tag/plugins-v1).
  OTT and TDR Nova are free but closed source, so they are not included and nothing needs them: the mix uses our own
  multiband where OTT is missing (and the real OTT if you already have it).

## For AIs and developers

If you are an AI installing this for a user, read [AGENTS.md](AGENTS.md) (short). Manual and per-client install:
[docs/install.md](docs/install.md). Arrangement format: [docs/arrangement-format.md](docs/arrangement-format.md).
Sound pack format: [docs/sound-pack.md](docs/sound-pack.md).

## Credits and thanks

- The authors of the free sounds and instruments in the library (sample makers, orchestras, field recordists, the
  public-domain archives): see [CREDITS.md](CREDITS.md). This project exists because they share their work.
- The open-source audio community behind pedalboard, libsndfile, the SFZ format, Surge XT, Dexed, Odin2, CHOW Tape
  Model and Airwindows.
- The producer community on Discord, for the inspiration, the genres and the ear.
- **Claude (Anthropic)**: Roccia MCP was designed and built in collaboration with Claude.

Code licensed under the [Apache License 2.0](LICENSE). Sounds under their own free licences ([CREDITS.md](CREDITS.md)).
