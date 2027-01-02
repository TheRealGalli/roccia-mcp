<p align="center">
  <a href="#modules"><img src="site/roccia-mcp.jpg" width="100%" alt="Roccia MCP · Audio + Vision"></a>
</p>

# Roccia MCP · A studio for music and visuals

**[Download Roccia MCP.zip ↓](https://rocciamcp.com/Roccia%20MCP.zip)** · [Italiano](README.it.md) · [Open Studio](https://rocciamcp.com/)

1. Download the ZIP above and extract **Roccia MCP** to your Desktop.
2. Open that folder in Claude Code or another MCP client with access to local files.
3. Paste this into your AI chat.

> Read AGENTS.md and check which modules I have. Verify each active MCP server with a read-only call. If a connection is missing, guide me through setup. Ask before downloading libraries or changing settings. Then show me what you can do with the available tools and suggest a first project.

The ZIP includes **Roccia Audio 0.15.4** and **Roccia Vision 1.1.0** in separate folders. Your AI can help install the dependencies and connect both servers. GitHub’s **Code → Download ZIP** contains the portal source.

If you enjoy Roccia MCP, give it a **★ Star** at the top of this page.

## Roccia Karats · RE01

[![RE01, silver mask, emeralds in orbit and the silver breaking into points](site/demo/re01.jpg)](https://rocciamcp.com/demo/re01.mp4?v=09)

**[▶ Watch Il Sigillo · Discesa 09 with vocals and music · 2:18](https://rocciamcp.com/demo/re01.mp4?v=09)** · [Open Studio → Demo → Vision](https://rocciamcp.com/)

One request in chat changed the choreography. Keep the centre emerald still, send the other 78 into orbit and return each one to its seat. [Before · Velo 06, silent excerpt](https://rocciamcp.com/demo/re01-06.mp4) · [After · Discesa 09 at 01:00](https://rocciamcp.com/demo/re01.mp4?v=09#t=60)

| Model | Film | Mac |
| --- | --- | --- |
| 1,986,804 points · 565 groups | 1080 × 1920 · 30 fps | M1 · 8 GB RAM |

In the final film [Discesa 09 at 01:08](https://rocciamcp.com/demo/re01.mp4?v=09#t=68), the camera follows the emeralds back into their settings. **272 of 4,140 frames** changed from Volo 08. The other 93.4% of the frames and the audio track stayed identical.

With the model and song ready, the Velo 06 film took **about 26 minutes** from chat request to delivery. The earlier Danza 07 revision took **about 12 minutes**.

The artist directed both passes in chat without opening a 3D app or video editor. Vision handled the particle model and scene, with custom Metal code for the optics and motion. These times describe this project and exclude earlier design work. Open the demo to rotate the reduced model and compare revisions.

## Modules

<p align="center">
  <a href="https://github.com/TheRealGalli/RocciaAudio"><img src="https://img.shields.io/badge/Audio-0.15.4-48ed80?style=for-the-badge" alt="Roccia Audio 0.15.4"></a>
  <a href="https://github.com/TheRealGalli/RocciaVision"><img src="https://img.shields.io/badge/Vision-1.1.0-ffda44?style=for-the-badge" alt="Roccia Vision"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-262626?style=for-the-badge" alt="Apache 2.0"></a>
</p>

| Module | What you can do | Availability |
|---|---|---|
| [Roccia Audio](https://github.com/TheRealGalli/RocciaAudio) | Play sampled instruments, arrange parts, record vocals, refine the mix and export audio, stems and MIDI | [Audio only · 0.15.4](https://github.com/TheRealGalli/RocciaAudio/releases/download/v0.15.4/RocciaAudio.zip) · [Source and updates](https://github.com/TheRealGalli/RocciaAudio/releases) |
| [Roccia Vision](https://github.com/TheRealGalli/RocciaVision) | Design objects, animate particles and direct a visual agent that changes expression as it speaks | [Vision only · 1.1.0](https://github.com/TheRealGalli/RocciaVision/releases/download/v1.1.0/RocciaVision.zip) · [Install](https://github.com/TheRealGalli/RocciaVision/blob/main/docs/install.md) |
| Both | Connect a saved song version to a visual project. Let a camera move follow a drum hit or a mask blink between words | Requires both modules |

On desktop, **Your projects** brings together songs, videos, models and images. Open a song and choose **+ Voice** to record. Review Vision files as they change and check the exact linked song version. Choose **Link Vision** if the engines live in separate folders. Phones show the public showcase.

**[Archive and reuse](ARCHIVE.md)** · While the workspace is open, **Archive** automatically keeps local revisions of project data, including direction, parameters and scores. Review them even after removing a project. Keep source media and models separately.

**Getting started with Vision** · Ask your AI to read `Roccia Vision/AGENTS.md`. [The 1.0 workflow](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/vision-one.md) covers editable solids, camera checks, particles and film exports. Use Node.js 20+ and run `npm install` in the Vision folder. Films also need FFmpeg. [Try a speaking mask](https://github.com/TheRealGalli/RocciaVision#a-face-for-a-visual-agent) · [Follow a 3D path](https://github.com/TheRealGalli/RocciaVision#leave-a-trail)

### Play with movement

Open [interactive zones](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/realtime.md) with a pointer, a camera or a local video. Move your hands to reshape a particle projection or map a sound to a shape. Export the contacts and [turn them into editable tracks](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/contacts.md). The camera and microphone are off by default.

## Listen and review

Open **Roccia MCP.html** and choose Audio. In Chrome or Edge, use **Open folder** to select the main folder or Roccia Audio. Try the 46 starter sounds before connecting your AI. The complete Audio install requires additional downloads. [Already have a studio?](MIGRATION.md)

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
└── Roccia Vision/                 included, with its own MCP server
    └── projects/                  visual projects and versions, created on first use
```

Try *“Check whether the backing covers the lead vocal in bars 9 to 16. Show me where before changing anything.”* With access to both engines, try *“Use version 3 of this song. On the first kick of the chorus, open the mechanism one part at a time.”*

The chat uses the selected song version, its timing and the visual project revision. Other chats can resume with these IDs. Keep recordings, client settings and creative work local.

## Developer tools

This repository hosts the portal, [workspace rules](workspace/AGENTS.md), [module catalog](catalog.json) and installer assembly. The [Audio repository](https://github.com/TheRealGalli/RocciaAudio) builds the standalone module and its Studio interface. The portal packages both pinned modules intact and serves the web interface at rocciamcp.com.

With Python 3.10+ and this repository, inspect a trusted folder without installing dependencies.

```sh
python3 roccia.py doctor "/path/to/Roccia MCP"
python3 roccia.py claude "/path/to/Roccia MCP"
```

With Vision installed, append `--vision-profile ai` to the second command for compact tool discovery or `--vision-profile full` to expose all tools directly, including live speech and drawing.

The second command prints Claude Desktop entries for modules with the expected runtime files. It leaves settings untouched. Check the paths, preserve any custom entries and verify the tools in your client. [Migration and compatibility](MIGRATION.md) · [Build and verification](RELEASE.md) · [SHA-256 of the public download](https://rocciamcp.com/SHA256SUMS.txt)

Original portal code and documentation are available under [Apache 2.0](LICENSE). See [NOTICE](NOTICE) and the [Audio credits](https://github.com/TheRealGalli/RocciaAudio/blob/main/CREDITS.md) for separate sound licenses. The bundled Vision module includes its own LICENSE and NOTICE.
