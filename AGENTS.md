# Roccia MCP

This repository is the public portal and workspace toolkit. On a user's machine, work in the existing Roccia MCP folder. Check for an installed module before fetching code. Read the [workspace rules](workspace/AGENTS.md). Use the language of the conversation.

- For a fresh install use the [starter](https://rocciamcp.com/Roccia%20MCP.zip) in an empty location. The public starter contains Roccia Audio and Roccia Vision. Check for both before downloading anything. A GitHub source archive of this portal is a developer checkout.
- For an existing Audio installation, use the actual parent of `motore/`. If this portal was pulled into an old `motore/` checkout, stop before changing dependencies. Keep local work and restore the Audio sources in a separate location using the [migration guide](MIGRATION.md).
- For music, follow the Audio module instructions and [Audio source](https://github.com/TheRealGalli/RocciaAudio). For Vision, use only an authorized local module. Never copy private engine files, workspaces, credentials, recordings or AV maps into this repository.
- For portal development run `python3 -B -m unittest discover -s tests`. See [release instructions](RELEASE.md) for staging. Never publish from a user's installation.
