# Installing Roccia Music MCP

The short version for AIs is [AGENTS.md](../AGENTS.md). This page has the details for every client and OS.

Roccia Music MCP is one package and nothing in it is optional. A complete installation is about 8 GB:

| part | size | how it arrives |
|---|---|---|
| code and libraries (PyTorch, CLAP "artificial ear", Demucs stem separation, Signalsmith stretch and ffmpeg included) | ~1.2 GB | `pip install -e .` |
| the whole free sound library (core + every section) | ~5.6 GB | `python -m roccia_music install --apply` (or the `sounds_install` tool) |
| listening models (CLAP ear 0.6 GB, Demucs 0.1 GB) | ~0.7 GB | same command |

Requirements: Python 3.10-3.13 (64-bit). The last step of the setup is the free synth and effect plugins (Surge XT,
Dexed, Odin2, CHOW Tape, OTT, TDR Nova, Airwindows): they are other authors' programs with their own installers, so
the user finishes each one with a few clicks. They matter: without them the synth recipes cannot play and the tape,
console and multiband colour of the mix is skipped.

## 1. Get the code and install it

### pip + venv (tested path)

```bash
git clone https://github.com/TheRealGalli/rocciamusic-mcp
cd rocciamusic-mcp
python3 -m venv .venv
.venv/bin/pip install -e .            # Windows: .venv\Scripts\pip install -e .
.venv/bin/python -m roccia_music install            # what is missing and how big it is
.venv/bin/python -m roccia_music install --apply    # download everything: sounds + listening models
.venv/bin/python -m roccia_music doctor             # "installation": {"complete": true}
```

`install --apply` can be run again at any time: it only downloads what is missing (and small fixes to the library).
The names `.[analysis]`, `.[separation]` and `.[dsp]` from older versions still work and install the same thing.

### uv / uvx (no clone)

```bash
uvx --from git+https://github.com/TheRealGalli/rocciamusic-mcp roccia-music-mcp      # starts the server over stdio
uvx --from git+https://github.com/TheRealGalli/rocciamusic-mcp roccia-music-mcp doctor
```

From a local checkout: `uvx --from . roccia-music-mcp`. The `setup` command below accepts `--uvx` to register this
form instead of the venv's Python.

## 2. Register the server with your AI client

The server command is `<absolute path to the venv python> -m roccia_music` (or the uvx command above). The built-in
helper shows the exact change first (dry run) and writes it only with `--apply`; existing config files are backed up
(`.bak`) and other servers in them are kept:

```bash
.venv/bin/python -m roccia_music setup claude-code            # preview
.venv/bin/python -m roccia_music setup claude-code --apply    # do it
```

| client | what `setup` does | config file (user scope) |
|---|---|---|
| `claude-code` | runs `claude mcp add --scope user roccia-music -- <cmd>` and copies the skill to `~/.claude/skills/roccia-music` | managed by the `claude` CLI |
| `claude-desktop` | adds `mcpServers.roccia-music` | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json` |
| `cursor` | adds `mcpServers.roccia-music` | `~/.cursor/mcp.json` (`--scope project`: `.cursor/mcp.json`) |
| `vscode` | adds `servers.roccia-music` (`"type": "stdio"`) | user `Code/User/mcp.json` (`--scope project`: `.vscode/mcp.json`) |
| `windsurf` | adds `mcpServers.roccia-music` | `~/.codeium/windsurf/mcp_config.json` |
| `codex` | adds `[mcp_servers.roccia-music]` | `~/.codex/config.toml` |

Any other MCP client: add a stdio server named `roccia-music` with the command above. Restart the client afterwards.
Once the server runs, the `client_register` tool does the same from inside a conversation (preview, then `apply=true`).

The skill (`skill/roccia-music/`) is also served by the server itself: the `guide` tool, the `roccia://skill` and
`roccia://method/...` resources and the prompts, so clients without skill support get the same method.

## 3. First run

- `doctor` reports Python, ffmpeg, libraries, plugins, sound packs, the heavy-job lock, RAM and disk, with next steps.
- Sounds and models: if `doctor` says the installation is not complete, `sounds_install()` (no arguments) downloads
  everything that is missing: every part of the sound library from the GitHub Release (one file at a time, resumable,
  SHA-256 verified, each part needs ~2.2x its size free while it unpacks) into the user data folder
  (`ROCCIA_MUSIC_HOME` overrides it), then the CLAP and Demucs models into their usual caches
  (`~/.cache/huggingface`). The small starter set inside the code only keeps things working meanwhile.
- Plugins: `plugins_install(["Surge XT", "Dexed"])` returns a plan (official source, file, size). After the user's yes,
  `plugins_install([...], user_confirmed=true)` downloads the official installers into the Downloads folder and opens
  them; the user clicks through. Nothing is installed silently and no account is needed. Sources:

  | plugin | official source | macOS | Windows | Linux |
  |---|---|---|---|---|
  | Surge XT | surge-synthesizer.github.io (GitHub releases) | .dmg | setup .exe | .deb |
  | Dexed | asb2m10.github.io/dexed (GitHub releases) | .dmg | .exe | .zip |
  | Odin2 | thewavewarden.com/odin2 | .pkg | .exe | .deb |
  | CHOW Tape Model | chowdsp.com (GitHub releases) | .dmg | .exe | .deb |
  | OTT | xferrecords.com/freeware | .dmg | .exe | none |
  | TDR Nova | tokyodawn.net/tdr-nova | .zip (installers) | .zip (installers) | none |
  | Airwindows Consolidated | airwindows.com/consolidated (GitHub releases) | .dmg | setup .exe | .zip |

- ffmpeg (MP3/M4A delivery) comes with the package (the `imageio-ffmpeg` dependency ships the program for every OS).
  If a system ffmpeg is on PATH it is used instead; `doctor` shows which one (`ffmpeg_source`).

## 4. Long renders and timeouts

Tools run off the server's event loop, so the server stays responsive. If your client gives up on long tool calls,
use `job_start(tool="render", arguments={...})` and poll `job_status(job_id, wait_s=30)`.

## 5. Environment variables

`ROCCIA_MUSIC_HOME` (data root), `ROCCIA_MUSIC_PACKS` (pack folder), `ROCCIA_MUSIC_LOCK` (heavy-job lock file),
`ROCCIA_MUSIC_NO_LOCK=1` (disable the lock on big machines/CI), `ROCCIA_MUSIC_VST3` (extra plugin folder),
`ROCCIA_MUSIC_SURGE_DATA`, `ROCCIA_MUSIC_DEXED_CARTRIDGES`, `ROCCIA_MUSIC_DOWNLOADS` (where plugin installers go),
`ROCCIA_MUSIC_MANIFEST_URL` (alternative sound-pack manifest).

## 6. Uninstall

Remove the client entry (`claude mcp remove roccia-music`, or delete the `roccia-music` entry from the config file),
delete the repository folder, and optionally the data folder shown by `doctor` (`data_dir`: sound packs, indexes).

## 7. Development

```bash
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -m "not heavy and not plugins and not pack and not network"   # light tests (CI)
.venv/bin/pytest -m heavy tests/e2e -s                                          # end-to-end beat through stdio
.venv/bin/ruff check src tests
```
