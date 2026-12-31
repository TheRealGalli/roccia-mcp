# Roccia MCP

**One workspace for making music and directing visual work with AI.**

[Try Studio](https://rocciamcp.com/) · [Choose a module](https://rocciamcp.com/modules.html) · [Download Roccia MCP with Audio](https://rocciamcp.com/Roccia%20MCP.zip) · [Italiano](README.it.md)

Start with a sound, a line of dialogue or a movement. Ask Claude or another MCP client to work in one folder. Each engine has its own files and version. You choose which modules to use.

| Module | What you can do | Availability |
|---|---|---|
| [Roccia Audio](https://github.com/TheRealGalli/RocciaAudio) | Play sampled instruments, arrange parts, record vocals, refine the mix and export audio, stems and MIDI | [Audio only · 0.15.0](https://github.com/TheRealGalli/RocciaAudio/releases/download/v0.15.0/RocciaAudio.zip) · [Source and updates](https://github.com/TheRealGalli/RocciaAudio/releases) |
| Roccia Vision | Design objects, animate particles and direct a visual agent that changes expression as it speaks | Private access through an authorized local AI client such as Claude |
| Both | Connect a saved song version to a visual project. Let a camera move follow a drum hit or a mask blink between words | Requires both modules |

## Start with the public download

1. Extract [Roccia MCP.zip](https://rocciamcp.com/Roccia%20MCP.zip) into an empty location. GitHub’s **Download ZIP** provides the portal source. [Already have a studio?](MIGRATION.md)
2. Open **Roccia MCP.html** and choose Audio. In Chrome or Edge, select the main folder or Roccia Audio. Try the 46 indexed starter sounds. The complete Audio install requires additional downloads.
3. Open the **Roccia MCP** folder in an AI client with local file access. Ask it to follow the instructions below.

> Read AGENTS.md. Tell me what you found, check the selected folder and verify the MCP connection. Ask before downloading large libraries or changing my settings.

Opening a folder alone does not connect a server. Follow the [Audio installation guide](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/install.md) for client and platform details.

## Inside the workspace

```text
Roccia MCP/
├── Roccia MCP.html
├── AGENTS.md · CLAUDE.md · LEGGIMI.md · roccia.json
├── Roccia Audio/                  public starter
│   ├── motore/                    Python, instruments and Studio
│   ├── progetti/                  songs and revisions
│   ├── suoni-miei/                personal samples
│   └── .studio/                   local state
└── Roccia Vision/                 optional, private
    └── projects/                  visual projects and versions
```

Try *“Check whether the backing covers the lead vocal in bars 9 to 16. Show me where before changing anything.”* With access to both engines, try *“Use version 3 of this song. On the first kick of the chorus, open the mechanism one part at a time.”*

The chat uses the selected song version, its timing and the visual project revision. Other chats can resume with these IDs. Keep recordings, client settings and creative work local.

## Developer tools

This repository hosts the portal, [workspace rules](workspace/AGENTS.md), [module catalog](catalog.json) and installer assembly. The [Audio repository](https://github.com/TheRealGalli/RocciaAudio) builds the standalone module and its Studio interface. The portal packages that release intact and serves the web interface at rocciamcp.com.

With Python 3.10+ and this repository, inspect a trusted folder without installing dependencies.

```sh
python3 roccia.py doctor "/path/to/Roccia MCP"
python3 roccia.py claude "/path/to/Roccia MCP"
```

For an authorized Vision installation, append `--vision-profile ai` to the second command for compact tool discovery or `--vision-profile full` to expose all tools directly, including live speech and drawing.

The second command prints Claude Desktop entries for modules with the expected runtime files. It leaves settings untouched. Check the paths, preserve any custom entries and verify the tools in your client. [Migration and compatibility](MIGRATION.md) · [Build and verification](RELEASE.md) · [SHA-256 of the public download](https://rocciamcp.com/SHA256SUMS.txt)

Original portal code and documentation are available under [Apache 2.0](LICENSE). See [NOTICE](NOTICE) and the [Audio credits](https://github.com/TheRealGalli/RocciaAudio/blob/main/CREDITS.md) for separate sound licenses. Vision is distributed privately.
