# Keep your existing Studio

**If your current folder contains `motore/`, keep using it.** Choose **Open folder** and select that folder. Existing songs, takes, packs, personal sounds, settings and MCP server names can stay where they are. Never extract a starter over a populated folder.

## Which setup do I have?

| What you see | Next step |
|---|---|
| `Roccia MCP/motore/` | Existing Audio installation. Keep this folder and its environment. |
| `Roccia MCP/Roccia Audio/motore/` | Shared workspace. Choose the root or the Audio module in Studio. |
| `Roccia Audio/motore/` alone | Standalone Audio. Select Roccia Audio directly. |
| Two Audio locations | Check which one contains the intended songs. Select that module explicitly. Avoid merging libraries. |
| Shared workspace with Audio only | To add [Vision](https://rocciamcp.com/modules.html#vision), check for an existing copy first. For a fresh installation put `Roccia Vision/` next to `Roccia Audio/` and follow its own instructions. Run `npm install` inside Vision with Node.js 20 or later. |
| Only a Vision module | Use the module through its own AI instructions. To add Audio, first verify there is no previous Studio, then extract the [Audio-only ZIP](https://github.com/TheRealGalli/RocciaAudio/releases/download/v0.15.3/RocciaAudio.zip) inside the shared parent. |
| Missing engine files or starter index | Inspect the incomplete folder first. Preserve any user material. Test a new starter separately in an empty location. |

## If you cloned the original music repository

**Check the remote before any Git pull.** The main branch of TheRealGalli/roccia-mcp now hosts this portal. Pulling that branch into an old Audio checkout can remove the Python engine from the working tree. The last combined source is [d2f6fd4](https://github.com/TheRealGalli/roccia-mcp/tree/d2f6fd421f1ed5c381b395fcf2d780b1d5b9482b). Audio has an independent Git history.

Check `git status`, `git remote -v` and `git rev-parse HEAD` in the old checkout. Preserve local changes and the entire workspace before updating. For a new environment use a separate location and the [Audio setup instructions](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/install.md). Compare project and recording counts, check a saved version and test the connection before switching over. Rebuild virtual environments at their final path. Keep the original until the owner confirms the new setup. Avoid resetting or merging unrelated histories.

Existing clients use `roccia-mcp` for Audio and `roccia-visions` for Vision. The old Git-based uvx entry resolves the Audio wheel via the portal. For a new uvx installation use `uvx --from git+https://github.com/TheRealGalli/RocciaAudio roccia-mcp`. Existing sound and plugin release URLs remain available.

## Inspect without changing settings

Run `python3 roccia.py doctor "/path/to/Roccia MCP"` from the portal checkout. Resolve conflicting overrides before making changes. With two copies you can compare reports by appending `--layout legacy` or `--layout modules`. The workspace manifest records the original package. The tool also checks which modules are physically present.

`python3 roccia.py claude "/path/to/Roccia MCP"` prints a configuration preview. Keep the user's custom commands, arguments and environment. After a move, inspect the new absolute paths and check the client tools again. The preview sets Audio's root through `ROCCIA_STUDIO_DIR` and `ROCCIA_MUSIC_DIR`. When available, Vision uses `ROCCIA_VISION_DIR` and `VISIONS_HOME` for the engine and its projects. Each process runs locally. An AI provider may process requests under its own terms.
