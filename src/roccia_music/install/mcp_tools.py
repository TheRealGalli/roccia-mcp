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
        """Install free plugins (Surge XT, Dexed, Odin2, CHOWTapeModel, OTT, TDR Nova, Airwindows Consolidated) from
        their official sites. First call with user_confirmed=false to get the plan (official source, file, size), show
        it to the user, and only after a clear yes call again with user_confirmed=true: the installers are downloaded
        to the user's Downloads folder and OPENED (the user clicks through them; never silent, no accounts).
        Everything works without plugins (built-in effects); synth recipes and some bus effects need them."""
        return tool_result(plugins.install, names, user_confirmed=user_confirmed)

    @server.tool()
    def client_register(client: str, scope: str = "user", apply: bool = False, mode: str = "venv") -> dict:
        """Register this MCP server with another AI client: claude-code, claude-desktop, cursor, vscode, windsurf,
        codex. apply=false (default) returns the exact command or config diff to show the user; apply=true writes it
        (backup kept) after the user's yes. mode: "venv" (this Python) or "uvx"."""
        return tool_result(clients.register, client, scope=scope, dry_run=not apply, mode=mode)
