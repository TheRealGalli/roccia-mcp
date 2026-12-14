<p align="center">
  <img src="docs/hero.svg" alt="Roccia Music MCP: make beats, songs, film and game music and sound design with your AI" width="100%">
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
  ███╗   ███╗██╗   ██╗███████╗██╗ ██████╗
  ████╗ ████║██║   ██║██╔════╝██║██╔════╝
  ██╔████╔██║██║   ██║███████╗██║██║
  ██║╚██╔╝██║██║   ██║╚════██║██║██║
  ██║ ╚═╝ ██║╚██████╔╝███████║██║╚██████╗
  ╚═╝     ╚═╝ ╚═════╝ ╚══════╝╚═╝ ╚═════╝

▁▂▃▅▇█▇▅▃▂▁▂▄▆█▆▄▂▁▃▅▇▅▃▁▂▃▅▇█▇▅▃▂▁▂▄▆█▆▄▂▁▃
 M C P  ·  music by code, made with your AI
```

# Roccia Music MCP: make beats, songs, film music and sound design with Claude

**An open-source AI music MCP server.** Give your AI this repository and it can produce real, mixed and mastered music
through code: beats, full songs, cinematic and game music, sound design and sound effects, built from a big free sample
library of real instruments and delivered as MP3, stems and MIDI.

<table align="center">
  <tr>
    <td align="center"><h3>3,224</h3>free sounds</td>
    <td align="center"><h3>61</h3>real instruments</td>
    <td align="center"><h3>12</h3>genre guides</td>
    <td align="center"><h3>32</h3>MCP tools</td>
    <td align="center"><h3>0 €</h3>forever</td>
  </tr>
</table>

## Start in one sentence

Open Claude (or any AI app that supports MCP), paste this link and say what you want:

> **https://github.com/TheRealGalli/rocciamusic-mcp: install this and make me a beat.**

That is the whole setup. Your AI downloads it, installs it, connects it to itself and starts working. You never touch a
file. From then on, just ask:

- *"Make me a hard techno beat at 130 BPM with a screaming lead."*
- *"A sad piano and strings song for the end credits of my short film."*
- *"A 30-second boss-fight loop for my game, orchestral and heavy."*
- *"Sound effects for a sci-fi door: opening, closing, locked."*
- *"Here is a song I love: study it and make something with the same energy."*

## What your AI gets

This is not a text-to-music model that guesses a waveform. It is a **music production toolkit for an AI**: a method,
an engine and a sound library, so the AI works like a producer and every decision can be heard, explained and changed.

- **A real method and reasoning.** A skill that teaches the AI how producers work: study the genre or a reference,
  cast the sounds, write the arrangement section by section, render, **measure**, fix, deliver. Genre guides with
  numeric targets (hardtekk, synthwave, phonk, drill, neurofunk, hardstyle, G-funk, epic trap, industrial rock,
  orchestral hip-hop, cinematic ballad, film and game cues) and a quality checklist.
- **A big free sound library.** Real orchestra (strings, brass, woodwinds, timpani), pianos, Rhodes and electric pianos,
  guitars and basses, choirs and solo voices, world instruments and percussion, real 808 and 909 drum machines, acoustic
  and electronic drum kits, impulse responses of real spaces, field recordings and FX. A small starter set ships with
  the code; the full pack downloads on first use.
- **Real instruments, played well.** A multisample player (SFZ) with velocity layers, round robins, sections (one
  cello becomes a section), sustain pedal, slides and vibrato curves.
- **Synths and sound design.** Synth recipes through free plugins (Surge XT, Dexed, Odin2), plus built-in sound design:
  risers, impacts, sub drops, drones, downlifters, tape stops, stutters, reverse swells, echo throws, granular textures,
  underwater and radio effects, synthetic and recorded reverbs. A drum factory layers, tunes and shapes kicks, snares
  and 808s into a coherent kit.
- **An engine that mixes and masters.** One JSON arrangement describes the whole track: patterns, hits, stems, buses,
  sidechain, automation, tape stops, a hard ending. The engine renders it, mixes the buses and masters to a loudness
  target with a true-peak limiter.
- **Ears made of numbers.** Integrated LUFS, true peak, band balance, per-section energy and bounce, per-bar loudness,
  stereo correlation, lows in mono, comparison with a reference. Optional CLAP "artificial ear" and Demucs stem separation.
- **Finished deliverables.** MP3 (and WAV), stems, a MIDI file to keep working in your DAW, a credits file, and a
  **slowed version** rendered separately with longer tails.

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

> **You:** https://github.com/TheRealGalli/rocciamusic-mcp: install this and make me a beat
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
> than the first. Here are the MP3, the slowed version, the stems and the MIDI. How does it sound to you?

## Works with

Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Codex and any other client that speaks the
[Model Context Protocol](https://modelcontextprotocol.io). Runs locally on macOS, Windows and Linux (Python 3.10+).
Your music is made on your computer.

## Free and open

- **Code:** Apache 2.0.
- **Sounds:** only freely redistributable sounds (CC0, public domain, CC BY with the credit recorded), every one
  listed with its author and licence in [CREDITS.md](CREDITS.md). Sounds we made ourselves are CC0. What was left out
  and why: [docs/NOT-INCLUDED.md](docs/NOT-INCLUDED.md).
- **The music you make is yours.** CC BY sounds only ask for a line in the credits, and the AI writes it for you.
- **Bring your own samples.** Point the AI at your own folders of samples and instruments (SFZ); it indexes them, keeps
  track of their licence and warns you before exporting anything you cannot release.
- **Free plugins, only with your OK.** Synth recipes can use free plugins; the AI shows you the official download first
  and only opens the official installer after you say yes. Without plugins everything still works with built-in effects.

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
- **Claude (Anthropic)**: Roccia Music MCP was designed and built in collaboration with Claude.

Code licensed under the [Apache License 2.0](LICENSE). Sounds under their own free licences ([CREDITS.md](CREDITS.md)).
