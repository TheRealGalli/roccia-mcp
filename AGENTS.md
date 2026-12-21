# For AI agents: install and use Roccia MCP

The user gave you this repository so you can make music for them. Do the setup yourself, briefly, in the user's
language; ask only where marked **(ask)**.

## Install (once)

Roccia MCP is **one package**: the code, every library (the CLAP "ear" and Demucs stem separation included),
the five free plugins, the whole free sound library and the listening models. **Nothing is optional and there is
nothing to choose: install all of it.** Before you start, tell the user the size (about 8 GB of disk: libraries 1.2 GB
with ffmpeg, plugins 0.6 GB, sounds 5.6 GB, models 0.7 GB) and ask once **(ask)**. Nothing has to be clicked.

1. **Before downloading anything**, locate the user's existing Roccia Studio folder or create
   `~/Desktop/Roccia Studio`. Create the missing children `motore/`, `progetti/`, `suoni-miei/` and `.studio/` first.
   Reuse an existing installation, its configured paths and projects. Never replace a nonempty engine directory.
   For a fresh install, create an empty marker `.studio/locale` and clone into the empty `motore` directory.
   From the Studio folder run `git clone https://github.com/TheRealGalli/roccia-mcp motore` and `cd motore`.
   Without git, unpack the contents of the main branch archive into that same directory.
   The marker keeps library downloads, plugins and model caches inside the engine across client restarts.
2. Create a virtual environment with Python 3.10-3.13 and install (this also downloads PyTorch: a few minutes):
   - macOS/Linux: `python3 -m venv .venv && .venv/bin/pip install -e .`
   - Windows: `py -3 -m venv .venv && .venv\Scripts\pip install -e .`
3. Download everything else: `.venv/bin/python -m roccia_music install` lists what is missing with the exact size;
   the same command with `--apply` downloads it (the whole sound library, the ear model, the separation model;
   resumable and verified). Run it in the background if your client limits how long a command may run.
   Once complete run `.venv/bin/python scripts/loops_html.py ..` from motore to generate the local sound
   index and browser page. Keep recordings and songs outside motore.
4. Register the server with YOUR client. Preview first, then apply after the user's yes **(ask)**:
   `.venv/bin/python -m roccia_music setup <client>` then the same with `--apply`.
   Clients: `claude-code` (also installs the skill), `claude-desktop`, `cursor`, `vscode`, `windsurf`, `codex`.
   Claude Code directly: `claude mcp add --scope user roccia-mcp -- <abs path>/.venv/bin/python -m roccia_music`.
5. Tell the user to restart/reload the client if it needs it, then continue.

With uv and no clone: `uvx --from git+https://github.com/TheRealGalli/roccia-mcp roccia-mcp` starts the
server and `... roccia-mcp install --apply` downloads the rest.

## Vibe Producer V6

When the user works with the portal, call `guide(topic="studio")` for the shared folder and project workflow.
Check for an existing project before creating one. Read its request and make the first playable draft there.
The user may revise it in chat or in the DAW. Preserve recorded takes, timing, manual edits and older versions.
Write a new arrangement and render for each revision. Keep the score in `compose/notes.mid` with stable track IDs.
For recorded takes, use `guide(topic="vocals")` and preview `vocal_produce`. Check the take numbers, backing
moves and master target before saving a proposal. Audition its render because live preview omits inserts.

## First use

1. Call `guide(topic="start")` and follow it; call `doctor()` and read `installation` and `next_steps`.
2. If `installation.complete` is false (step 3 above was skipped or interrupted), `sounds_install()` finishes it from
   inside the conversation: it downloads only what is missing. Tell the user the size first **(ask)**.
3. The five free plugins (Surge XT, Dexed, Odin2, CHOW Tape Model, Airwindows Consolidated, with Surge's patches
   and Dexed's cartridges) are part of the same installation: `sounds_install()` / `install --apply` downloads the
   file made for this computer and unpacks it, no installer and no clicks. `plugins_install()` (no arguments) repairs
   or updates them alone. OTT and TDR Nova are closed source and not part of the package; nothing needs them (the mix
   uses Roccia's own multiband instead of OTT). ffmpeg comes with the package too.
4. Make the music: follow the skill (research -> sound design -> arrangement -> render -> measure -> fix -> deliver).
   Long calls: `job_start(tool, arguments)` + `job_status(job_id)`.

Never print to the server's stdout, never install anything silently, never use sounds whose licence is unknown.
Details: `docs/install.md`.
