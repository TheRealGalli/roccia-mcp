# For AI agents: install and use Roccia Music MCP

The user gave you this repository so you can make music for them. Do the setup yourself, briefly, in the user's
language; ask only where marked **(ask)**.

## Install (once)

Roccia Music MCP is **one package**: the code, every library (the CLAP "ear" and Demucs stem separation included),
the whole free sound library and the listening models. **Nothing is optional and there is nothing to choose: install
all of it.** Before you start, tell the user the size (about 8 GB of disk: libraries 1.3 GB, sounds 5.6 GB, models
0.7 GB) and ask once **(ask)**.

1. Get the code into the current folder (or a new folder the user names):
   `git clone https://github.com/TheRealGalli/rocciamusic-mcp` (no git: download
   `https://github.com/TheRealGalli/rocciamusic-mcp/archive/refs/heads/main.zip` and unzip).
2. Create a virtual environment with Python 3.10-3.13 and install (this also downloads PyTorch: a few minutes):
   - macOS/Linux: `python3 -m venv .venv && .venv/bin/pip install -e .`
   - Windows: `py -3 -m venv .venv && .venv\Scripts\pip install -e .`
3. Download everything else: `.venv/bin/python -m roccia_music install` lists what is missing with the exact size;
   the same command with `--apply` downloads it (the whole sound library, the ear model, the separation model;
   resumable and verified). Run it in the background if your client limits how long a command may run.
4. Register the server with YOUR client. Preview first, then apply after the user's yes **(ask)**:
   `.venv/bin/python -m roccia_music setup <client>` then the same with `--apply`.
   Clients: `claude-code` (also installs the skill), `claude-desktop`, `cursor`, `vscode`, `windsurf`, `codex`.
   Claude Code directly: `claude mcp add --scope user roccia-music -- <abs path>/.venv/bin/python -m roccia_music`.
5. Tell the user to restart/reload the client if it needs it, then continue.

With uv and no clone: `uvx --from git+https://github.com/TheRealGalli/rocciamusic-mcp roccia-music-mcp` starts the
server and `... roccia-music-mcp install --apply` downloads the rest.

## First use

1. Call `guide(topic="start")` and follow it; call `doctor()` and read `installation` and `next_steps`.
2. If `installation.complete` is false (step 3 above was skipped or interrupted), `sounds_install()` finishes it from
   inside the conversation: it downloads only what is missing. Tell the user the size first **(ask)**.
3. Two things belong to the setup but need the user's computer: ffmpeg for MP3 (`doctor` gives the command) and the
   free synth plugins (`plugins_install(names)` returns a plan; show it; after a yes call it with
   `user_confirmed=true` and the user clicks through the official installers) **(ask)**.
4. Make the music: follow the skill (research -> sound design -> arrangement -> render -> measure -> fix -> deliver).
   Long calls: `job_start(tool, arguments)` + `job_status(job_id)`.

Never print to the server's stdout, never install anything silently, never use sounds whose licence is unknown.
Details: `docs/install.md`.
