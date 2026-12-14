# For AI agents: install and use Roccia Music MCP

The user gave you this repository so you can make music for them. Do the setup yourself, briefly, in the user's
language; ask only where marked **(ask)**.

## Install (once)

1. Get the code into the current folder (or a new folder the user names):
   `git clone https://github.com/TheRealGalli/rocciamusic-mcp` (no git: download
   `https://github.com/TheRealGalli/rocciamusic-mcp/archive/refs/heads/main.zip` and unzip).
2. Create a virtual environment with Python 3.10-3.13 and install:
   - macOS/Linux: `python3 -m venv .venv && .venv/bin/pip install -e .`
   - Windows: `py -3 -m venv .venv && .venv\Scripts\pip install -e .`
   - With uv instead: `uvx --from git+https://github.com/TheRealGalli/rocciamusic-mcp roccia-music-mcp` (no clone).
3. Register the server with YOUR client. Preview first, then apply after the user's yes **(ask)**:
   `.venv/bin/python -m roccia_music setup <client>` then the same with `--apply`.
   Clients: `claude-code` (also installs the skill), `claude-desktop`, `cursor`, `vscode`, `windsurf`, `codex`.
   Claude Code directly: `claude mcp add --scope user roccia-music -- <abs path>/.venv/bin/python -m roccia_music`.
4. Tell the user to restart/reload the client if it needs it, then continue.

## First use

1. Call `guide(topic="start")` and follow it; call `doctor()` and read `next_steps`.
2. The starter sounds work offline. For the full library: `sounds_status()`, then `sounds_install("core")` after
   telling the user the size **(ask)**.
3. Optional free plugins: `plugins_install(names)` returns a plan; show it; only after a yes call it with
   `user_confirmed=true` **(ask)**. ffmpeg is needed only for MP3: `doctor` says how to install it **(ask)**.
4. Make the music: follow the skill (research -> sound design -> arrangement -> render -> measure -> fix -> deliver).
   Long calls: `job_start(tool, arguments)` + `job_status(job_id)`.

Never print to the server's stdout, never install anything silently, never use sounds whose licence is unknown.
Details: `docs/install.md`.
