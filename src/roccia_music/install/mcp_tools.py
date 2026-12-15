from __future__ import annotations

from ..core.toolkit import tool_result
from . import clients, plugins
from . import doctor as _doctor


def register(server) -> None:
    @server.tool()
    def doctor() -> dict:
        """Check the environment: Python, ffmpeg, libraries, whether the installation is complete, free plugins, sound packs and
        starter set, skill, heavy-job lock holder, RAM, disk. Returns next_steps. Call it once at the start of a session."""
        return tool_result(_doctor.doctor)

    @server.tool()
    def plugins_install(names: list[str], user_confirmed: bool = False) -> dict:
        """Install the free synth and effect plugins (Surge XT, Dexed, Odin2, CHOWTapeModel, OTT, TDR Nova, Airwindows
        Consolidated) from their official sites. They are the last step of the setup and they matter: without Surge
        XT, Dexed and Odin2 the synth recipes cannot play, and without Airwindows, CHOW Tape, OTT and TDR Nova the
        console, tape and multiband colour of buses and master is skipped (a plainer mix). Propose ALL of them during
        the setup and tell the user why. They are programs by other authors that come as installers, so the user
        finishes each one with a few clicks: call with user_confirmed=false to get the plan (official source, file,
        size), show it, and after a clear yes call again with user_confirmed=true: the installers are downloaded to
        the Downloads folder and OPENED (never silent, no accounts). Then doctor() confirms they are found."""
        return tool_result(plugins.install, names, user_confirmed=user_confirmed)

    @server.tool()
    def client_register(client: str, scope: str = "user", apply: bool = False, mode: str = "venv") -> dict:
        """Register this MCP server with another AI client: claude-code, claude-desktop, cursor, vscode, windsurf,
        codex. apply=false (default) returns the exact command or config diff to show the user; apply=true writes it
        (backup kept) after the user's yes. mode: "venv" (this Python) or "uvx"."""
        return tool_result(clients.register, client, scope=scope, dry_run=not apply, mode=mode)
