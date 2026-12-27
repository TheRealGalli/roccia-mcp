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
        role, genre, key, nearest note, bpm, licence ("free" = CC0/PD only), kind (oneshot|loop|multisample|ir|preset).
        kind="preset" searches installed Surge XT and Dexed previews. Their ref plays the rendered note,
        and their preset id is the recipe for synth_render to play any melody. Similarity accepts either id.
        With only query/role/limit, kind="preset" also returns catalog.presets from native synths, including
        patches without audio previews. Use synth_recipes(presets=..., offset=...) for subsequent pages.
        similar_to (a ref or file) / describe (free text) rank the results by how they sound, with the CLAP ear.
        Without stored vectors, preset-to-preset similarity uses measured frequency bands and duration offline.
        Returns refs usable in arrangements ("pack:..."). For generated sounds use studio_ref in the same Studio's
        arrangements, and ref with sound_info or as a source for another design."""
        def run():
            from ..core.notes import note_to_midi
            result = _s.search_ex(query, category=category, role=role, genre=genre, key=key,
                                  root_midi_near=note_to_midi(near_note) if near_note else None, bpm=bpm,
                                  licence=licence, kind=kind, similar_to=similar_to, text_clap=describe, limit=limit,
                                  available_only=True)
            if kind == "preset" and not any((category, genre, key, near_note, bpm, licence, similar_to, describe)):
                from ..synth import presets
                result["catalog"] = presets.find(query, role=role, limit=limit)
            return result
        return tool_result(run)

    @server.tool()
    def sound_info(ref: str) -> dict:
        """Everything known about one sample (path, licence, credit, pitch, loudness, description).
        Generated sounds include their reusable recipe and sources. A surge:... or dexed:... native id returns
        the synth layer, availability and optional preview_ref."""
        from ..synth import presets
        if presets.is_preset_id(ref):
            return tool_result(presets.describe, ref)
        return tool_result(index.info, ref)

    @server.tool()
    def sound_analyze(ref_or_path: str, bpm: float | None = None) -> dict:
        """Analyse a sound: pitch/note, envelope (attack, decay times), loudness, crest, band balance, stereo width,
        loop/bpm/key guesses and CLAP tags (what the ear thinks it is). Use it to choose sounds."""
        return tool_result(_an.analyze, ref_or_path, bpm=bpm)

    @server.tool()
    def sound_listen(files: list[str], describe: list[str] | None = None, references: list[str] | None = None,
                     seconds: float = 4.0) -> dict:
        """CLAP "artificial ear": how close each file sounds to text descriptions and/or reference files. Use it to pick
        between candidates, to check a sound against a reference and to check that a kit is coherent. It does not
        judge a mix (use measure_mix). Heavy: waits for the heavy-job lock; the first call loads the model."""
        def run():
            if not ear.available():
                from ..core import NotInstalled
                raise NotInstalled("the CLAP ear did not start (torch/transformers failed to import)", hint=ear.BROKEN_HINT)
            return {"results": ear.similarity(files, describe, references, seconds)}
        return tool_result(run)

    @server.tool()
    def sounds_install(name: str = "all", version: str | None = None) -> dict:
        """Complete the installation: download everything that is not on this computer yet. The default "all" gets the
        five free plugins made for this computer (Surge XT, Dexed, Odin2, CHOW Tape Model, Airwindows Consolidated, with
        Surge's patches and Dexed's cartridges; about 0.35 GB, no installer, no clicks), the
        whole free sound library from the project's GitHub Release (core + every section: keys, band, drums-plus,
        winds-orch, synths-vintage, textures-space, world, crate; about 5.6 GB, free-licence sounds only, with credits)
        and the two listening models (CLAP ear about 0.6 GB, Demucs stem separation about 0.1 GB), one file at a
        time, checking disk space first. It is one package and nothing in it is optional: on first use tell the user
        the total size (doctor() / sounds_status(check_updates=true)), ask once, then call it with no arguments (long:
        use job_start). Safe to repeat: it fetches only what is missing and applies fixes. A single name ("core",
        "keys") is only for repairing one part. Search and instruments cover every section at once."""
        def run():
            if str(name).strip().lower() in ("all", ""):
                from ..install.complete import install_all
                return install_all(version)
            return pack.install(name, version)
        return tool_result(run)

    @server.tool()
    def sounds_status(check_updates: bool = False) -> dict:
        """What is installed: packs and parts, starter set, user folders, disk space, and "installation" (complete or
        not: sound library, ear model, stem-separation model). check_updates=true also reads the release manifest
        (network): every part with its size and status (installed / update / available) and the exact download size."""
        def run():
            from ..install.complete import components
            return {**pack.status(check_updates=check_updates), "user_folders": user.list_folders(),
                    "installation": components(check_remote=check_updates)}
        return tool_result(run)

    @server.tool()
    def user_samples_add(path: str, licence: str, music_use: str, alias: str | None = None, author: str = "",
                         credit: str = "", redistributable: bool = False) -> dict:
        """Index one authorized local audio file or a whole folder in place. Pass the file itself for a download
        or external voice. Only register a folder if all its samples share the same rights. Keep redistributable=false
        unless standalone redistribution is explicitly allowed. Confirm the licence with the user first.
        licence e.g. "own-recording", "CC0-1.0", "royalty-free-kit"; music_use: free | attribution | personal-only | unknown."""
        return tool_result(user.add_folder, path, alias=alias, licence=licence, music_use=music_use, author=author,
                           credit=credit, redistributable=redistributable)

    @server.tool()
    def licence_audit(arrangement_path: str, project_dir: str | None = None) -> dict:
        """Check every sound used by an arrangement (including inside rendered parts): free, needs credit, or blocked.
        Run before exporting/publishing. Returns credit lines for CREDITS.txt."""
        return tool_result(licences.audit, arrangement_path, project_dir)
