# Installing Roccia MCP

The short version for AIs is [AGENTS.md](../AGENTS.md). This page has the details for every client and OS.

Roccia MCP is one package and nothing in it is optional. A complete installation is about 8 GB:

| part | size | how it arrives |
|---|---|---|
| code and libraries (PyTorch, CLAP "artificial ear", Demucs stem separation, Signalsmith stretch and ffmpeg included) | ~1.2 GB | `pip install -e .` |
| the five free plugins for this computer, with Surge XT's patches and Dexed's cartridges | ~0.35 GB (0.6 GB unpacked) | `python -m roccia_music install --apply` (or the `sounds_install` tool) |
| the whole free sound library (core + every section) | ~5.6 GB | same command |
| listening models (CLAP ear 0.6 GB, Demucs 0.1 GB) | ~0.7 GB | same command |

Requirements: Python 3.10-3.13 (64-bit). For Studio constellations install Node.js 22.12 or later. Nothing has to be installed by hand: no plugin installers, no clicks, no
admin password. The plugins exist for macOS (Apple Silicon and Intel), Windows x64 and Linux x64; on other
processors (Windows or Linux on ARM) everything else works and the synth recipes and plugin colours are skipped.

## 1. Get the code and install it

### Fresh Studio installation

Use the same **Roccia Studio** folder for the assistant and the browser. If you have already
[downloaded the ZIP](https://github.com/TheRealGalli/roccia-mcp/archive/refs/heads/main.zip),
replace the git clone step below by unpacking the **contents** of the archive into the empty
`motore` directory. Check that `motore/pyproject.toml` exists before continuing.
After the index is built, open [Vibe Producer](https://rocciamcp.com/) in Chrome
or Edge on desktop and select the parent **Roccia Studio** folder. Allow read and write access to
save takes and edits. The browser checks the local installation files, environment and library index.
You can also open the local HTML file or start the Studio server.
Reuse an existing Studio installation and its paths
when present. Run this sequence only for a new installation. The empty `.studio/locale` marker lets the
editable install find its packs, plugins and model caches inside `motore` when launched from another directory.
Client configuration and system tool caches are managed by their respective applications.

```bash
studio="$HOME/Desktop/Roccia Studio"
mkdir -p "$studio/motore" "$studio/progetti" "$studio/suoni-miei" "$studio/.studio"
touch "$studio/.studio/locale"
git clone https://github.com/TheRealGalli/roccia-mcp "$studio/motore"
cd "$studio/motore"
python3 -m venv .venv
.venv/bin/pip install -e .            # Windows: .venv\Scripts\pip install -e .
.venv/bin/python -m roccia_music install            # what is missing and how big it is
.venv/bin/python -m roccia_music install --apply    # download everything: plugins + sounds + listening models
.venv/bin/python -m roccia_music doctor             # "installation": {"complete": true}
.venv/bin/python scripts/loops_html.py ..          # local index and Roccia Loops.html
```

`install --apply` can be run again at any time: it only downloads what is missing (and small fixes to the library).
The names `.[analysis]`, `.[separation]` and `.[dsp]` from older versions still work and install the same thing.

### Separate CLI use with uv / uvx (no clone)

```bash
uvx --from git+https://github.com/TheRealGalli/roccia-mcp roccia-mcp      # starts the server over stdio
uvx --from git+https://github.com/TheRealGalli/roccia-mcp roccia-mcp doctor
```

From a local checkout: `uvx --from . roccia-mcp`. The `setup` command below accepts `--uvx` to register this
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
| `claude-code` | runs `claude mcp add --scope user roccia-mcp -- <cmd>` and copies the skill to `~/.claude/skills/roccia-music` | managed by the `claude` CLI |
| `claude-desktop` | adds `mcpServers.roccia-mcp` | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json` |
| `cursor` | adds `mcpServers.roccia-mcp` | `~/.cursor/mcp.json` (`--scope project`: `.cursor/mcp.json`) |
| `vscode` | adds `servers.roccia-mcp` (`"type": "stdio"`) | user `Code/User/mcp.json` (`--scope project`: `.vscode/mcp.json`) |
| `windsurf` | adds `mcpServers.roccia-mcp` | `~/.codeium/windsurf/mcp_config.json` |
| `codex` | adds `[mcp_servers.roccia-mcp]` | `~/.codex/config.toml` |

Any other MCP client: add a stdio server named `roccia-mcp` with the command above. Restart the client afterwards.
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
- Plugins: the same step installs the five free plugins. The release manifest lists one file per OS
  (`roccia-plugins-mac|win|linux-v1.zip` on the release `plugins-v1`); the one for this computer is downloaded
  (resumable, SHA-256 verified) and unpacked into `<data folder>/plugins` (`ROCCIA_MUSIC_PLUGINS` overrides it). They
  are found there before any copy installed by hand, so every computer plays the same versions. `plugins_install()`
  repairs or updates them alone. What is inside, and where it comes from:

  | plugin | version | licence | official source |
  |---|---|---|---|
  | Surge XT (+ its patches and wavetables) | 1.3.4 | GPL-3.0 | surge-synthesizer.github.io |
  | Dexed (+ its built-in cartridges) | 1.1.1 | GPL-3.0 | asb2m10.github.io/dexed |
  | Odin2 | 2.4.2 | GPL-3.0 | thewavewarden.com/odin2 |
  | CHOW Tape Model | 2.11.4 | GPL-3.0 | chowdsp.com |
  | Airwindows Consolidated | 2026-12-13 build | MIT | airwindows.com/consolidated |

  Each file is built from the authors' official release files (sha256-pinned in `scripts/build_plugins.py`), with
  the bundles unchanged (macOS code signatures intact), `LICENSES/` and `SOURCES.md`; the complete source code of every
  plugin is attached to the same release. The `Plugins` workflow builds the three files, installs each one the way
  users get it and plays every recipe on macOS, Windows and Linux before publishing.
  On Linux the plugins need the usual desktop libraries (freetype, fontconfig, X11, ALSA), present on any desktop.
- OTT (Xfer) and TDR Nova (Tokyo Dawn) are free but closed source, so they cannot be redistributed and are not part of
  the package. Nothing needs them: the bus key `"ott"` and recipes that name OTT use Roccia's own multiband
  (`fx/multiband.py`) when Xfer OTT is not installed, and the real one when it is. If a user asks for them,
  `plugins_install(["OTT"])` shows the maker's installer and, after a yes, opens it for them.

- ffmpeg (MP3/M4A delivery) comes with the package (the `imageio-ffmpeg` dependency ships the program for every OS).
  If a system ffmpeg is on PATH it is used instead; `doctor` shows which one (`ffmpeg_source`).

## 4. Long renders and timeouts

Tools run off the server's event loop, so the server stays responsive. If your client gives up on long tool calls,
use `job_start(tool="render", arguments={...})` and poll `job_status(job_id, wait_s=30)`.

## 5. Environment variables

`ROCCIA_MUSIC_HOME` (data root), `ROCCIA_MUSIC_PACKS` (pack folder), `ROCCIA_MUSIC_LOCK` (heavy-job lock file),
`ROCCIA_MUSIC_NO_LOCK=1` (disable the lock on big machines/CI), `ROCCIA_MUSIC_PLUGINS` (where the package's plugins
are unpacked), `ROCCIA_MUSIC_VST3` (extra plugin folder, searched first), `ROCCIA_MUSIC_SURGE_DATA`,
`ROCCIA_MUSIC_DEXED_CARTRIDGES`, `ROCCIA_MUSIC_DOWNLOADS` (where the OTT / TDR Nova installers go, if asked for),
`ROCCIA_MUSIC_MANIFEST_URL` (alternative sound-pack manifest).

## 6. Uninstall

Remove the client entry (`claude mcp remove roccia-mcp`, or delete the `roccia-mcp` entry from the config file),
delete the repository folder, and optionally the data folder shown by `doctor` (`data_dir`: sound packs, indexes).

## 7. Development

```bash
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -m "not heavy and not plugins and not pack and not network"   # light tests (CI)
.venv/bin/pytest -m heavy tests/e2e -s                                          # end-to-end beat through stdio
.venv/bin/ruff check src tests
```
