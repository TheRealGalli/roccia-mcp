from __future__ import annotations

from ..core.toolkit import tool_result
from . import clients, plugins
from . import doctor as _doctor


def register(server) -> None:
    @server.tool()
    def doctor() -> dict:
        """Check the environment: Python, ffmpeg, libraries, whether the installation is complete (free plugins, sound
        library, ear, separation and speech models), starter set, skill, heavy-job lock holder, RAM, disk. Returns next_steps.
        Call it once at the start of a session."""
        return tool_result(_doctor.doctor)

    @server.tool()
    def plugins_install(names: list[str] | None = None, user_confirmed: bool = False) -> dict:
        """Install, repair or update the five free plugins that are part of the package: Surge XT, Dexed and Odin2
        (they play the synth recipes), CHOW Tape Model and Airwindows Consolidated (tape, console and density on buses
        and master), with Surge XT's patches and Dexed's cartridges. One download made for this computer (macOS,
        Windows x64 or Linux x64; about 0.35 GB), unpacked into Roccia MCP's own folder: no installer, no clicks, no
        admin password. sounds_install() already does this as part of the whole installation; call this with no names
        only to repair or update the plugins alone. Xfer OTT and TDR Nova are closed-source freeware we may not
        redistribute and nothing needs them (without OTT the mix uses Roccia's own multiband): only if the user asks
        for them, names=["OTT"] returns the maker's installer plan and, after a clear yes, user_confirmed=true
        downloads it and opens it for the user to click through."""
        return tool_result(plugins.install, names, user_confirmed=user_confirmed)

    @server.tool()
    def client_register(client: str, scope: str = "user", apply: bool = False, mode: str = "venv") -> dict:
        """Register this MCP server with another AI client: claude-code, claude-desktop, cursor, vscode, windsurf,
        codex. apply=false (default) returns the exact command or config diff to show the user; apply=true writes it
        (backup kept) after the user's yes. mode: "venv" (this Python) or "uvx"."""
        return tool_result(clients.register, client, scope=scope, dry_run=not apply, mode=mode)
