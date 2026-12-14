from __future__ import annotations

from ..core.toolkit import tool_result
from . import analyze as _an
from . import ear, index, licences, pack, user
from . import search as _s


def register(server) -> None:
    @server.tool()
    def sounds_search(query: str | None = None, category: str | None = None, role: str | None = None,
                      genre: str | None = None, key: str | None = None, near_note: str | None = None,
                      bpm: float | None = None, licence: str | None = None, kind: str | None = None,
                      similar_to: str | None = None, describe: str | None = None, limit: int = 20) -> dict:
        """Search the sound library (installed pack + starter set + the user's registered folders) by text, category,
        role, genre, key, nearest note, bpm, licence ("free" = CC0/PD only), kind (oneshot|loop|multisample|ir).
        similar_to / describe rank by CLAP similarity if the analysis extra is installed. Returns refs usable in
        arrangements ("pack:...")."""
        def run():
            from ..core.notes import note_to_midi
            return _s.search_ex(query, category=category, role=role, genre=genre, key=key,
                                root_midi_near=note_to_midi(near_note) if near_note else None, bpm=bpm,
                                licence=licence, kind=kind, similar_to=similar_to, text_clap=describe, limit=limit)
        return tool_result(run)

    @server.tool()
    def sound_info(ref: str) -> dict:
        """Everything known about one sound (path, licence, credit, pitch, loudness, description)."""
        return tool_result(index.info, ref)

    @server.tool()
    def sound_analyze(ref_or_path: str, bpm: float | None = None) -> dict:
        """Analyse a sound: pitch/note, envelope (attack, decay times), loudness, crest, band balance, stereo width,
        loop/bpm/key guesses and (if available) CLAP tags. Use it to choose sounds without ears."""
        return tool_result(_an.analyze, ref_or_path, bpm=bpm)

    @server.tool()
    def sound_listen(files: list[str], describe: list[str] | None = None, references: list[str] | None = None,
                     seconds: float = 4.0) -> dict:
        """CLAP "artificial ear": how close each file sounds to text descriptions and/or reference files.
        Needs the optional analysis extra (torch). Heavy: waits for the heavy-job lock."""
        def run():
            if not ear.available():
                from ..core import NotInstalled
                raise NotInstalled("CLAP needs the analysis extra", hint="pip install 'roccia-music-mcp[analysis]' (~2 GB, ask the user)")
            return {"results": ear.similarity(files, describe, references, seconds)}
        return tool_result(run)

    @server.tool()
    def sounds_install(name: str = "all", version: str | None = None) -> dict:
        """Download and install the free sound library from the project's GitHub Release (free-licence sounds only,
        with credits). The default "all" installs everything (core + every section: keys, band, drums-plus, winds-orch,
        synths-vintage, textures-space, world, crate; about 5.6 GB), one file at a time, checking disk space first.
        This is the normal setup: on first use tell the user the size (sounds_status(check_updates=true)), ask once,
        then call it with no arguments. A single name ("core", "keys") is only for repairs or updates.
        Search and instruments cover every section, so you can mix sounds across them."""
        return tool_result(pack.install, name, version)

    @server.tool()
    def sounds_status(check_updates: bool = False) -> dict:
        """Installed packs and parts, starter set, user folders, disk space. check_updates=true also reads the release
        manifest (network) and lists every available part with its size and status (installed / update / available)."""
        return tool_result(lambda: {**pack.status(check_updates=check_updates), "user_folders": user.list_folders()})

    @server.tool()
    def user_samples_add(path: str, licence: str, music_use: str, alias: str | None = None, author: str = "",
                         credit: str = "", redistributable: bool = False) -> dict:
        """Register a folder of the user's own samples (files stay in place). ASK the user for the licence first:
        licence e.g. "own-recording", "CC0-1.0", "royalty-free-kit"; music_use: free | attribution | personal-only | unknown."""
        return tool_result(user.add_folder, path, alias=alias, licence=licence, music_use=music_use, author=author,
                           credit=credit, redistributable=redistributable)

    @server.tool()
    def licence_audit(arrangement_path: str, project_dir: str | None = None) -> dict:
        """Check every sound used by an arrangement (including inside rendered parts): free, needs credit, or blocked.
        Run before exporting/publishing. Returns credit lines for CREDITS.txt."""
        return tool_result(licences.audit, arrangement_path, project_dir)
