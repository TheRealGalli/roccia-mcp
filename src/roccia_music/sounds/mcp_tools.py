from __future__ import annotations

from typing import Literal

from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from . import analyze as _an
from . import ear, index, licences, pack, user
from . import search as _s


def _inspect_shortlist(result, compact):
    """Keep rankings intact. A failed file should not hide the rest of the shortlist."""
    from .quality import inspect_file
    hits = result["results"]
    actions = {}
    for hit in hits[:6]:
        if hit["kind"] in {"multisample", "collection"} or not hit.get("path"):
            hit["quality"] = {"coverage": "unavailable", "hint": "Inspect a rendered note or check instruments_list(verify=true)."}
            continue
        try:
            row = inspect_file(hit["path"])
        except RocciaError as exc:
            hit["quality"] = {"coverage": "unavailable", "hint": exc.hint or str(exc)}
            continue
        if compact:
            actions.update(zip(row["flags"], row.pop("actions"), strict=True))
            for key in ("sample_rate", "duration_s", "channels", "analyzed_s"):
                if key != "duration_s" or hit.get("duration_s") is not None:
                    row.pop(key, None)
        hit["quality"] = row
    if actions:
        result["checks"] = actions
    if len(hits) > 6:
        result["warnings"].append("Dry inspection limited to the first six results.")


def register(server) -> None:
    @server.tool()
    def sounds_search(query: str | None = None, category: str | None = None, role: str | None = None,
                      genre: str | None = None, key: str | None = None, near_note: str | None = None,
                      bpm: float | None = None, licence: str | None = None, kind: str | None = None,
                      similar_to: str | None = None, describe: str | None = None, limit: int = 20,
                      component: Literal["sub", "body", "mids", "highs"] | None = None, compact: bool = False,
                      inspect: bool = False) -> dict:
        """Search the sound library (installed pack + starter set + the user's registered folders) by text, category,
        role, genre, key, nearest note, bpm, licence, kind (oneshot|loop|multisample|ir|preset).
        "open" filters packaged metadata for redistributable licences including BY and BY-SA. Check credits.
        "free" includes CC0, public domain, Unlicense and qualifying user declarations.
        compact keeps identity, musical use, tuning and rights. Fetch descriptions and file details with sound_info.
        inspect measures up to six dry files at native rate (up to 12 seconds each). Check quality.coverage,
        timing, sample peaks, mono loss and flags. Compact results share actions in checks. Listen in the mix.
        For cinematic_sound layers, component ranks measured local audio by relative energy in sub (20-70 Hz),
        body (70-500), mids (500-2000) or highs (2000-20000). Filter with query/category/role and near_note.
        component_db closer to zero means a greater share. With near_note, pitch gives a sample layer's semitone
        shift when within 24 semitones. Use separately from describe/similar_to. No model or download required.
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
                                  available_only=True, component=component)
            if kind == "preset" and not any((category, genre, key, near_note, bpm, licence, similar_to, describe, component)):
                from ..synth import presets
                from .terms import filter_name
                result["catalog"] = presets.find(query, role=filter_name(role, preset=True), limit=limit)
            if inspect:
                _inspect_shortlist(result, compact)
            if compact:
                omit = {"path", "genre_tags", "description", "star"}
                result["results"] = [{k: v for k, v in hit.items() if k not in omit and v is not None}
                                     for hit in result["results"]]
                if "catalog" in result:
                    for preset in result["catalog"]["presets"]:
                        for key_name in ("path", "layer", "author"):
                            preset.pop(key_name, None)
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
    def sound_analyze(ref_or_path: str, bpm: float | None = None, gate_ms: float | None = None,
                      transpose: float = 0, clap: bool = True, quality: bool = False) -> dict:
        """Measure pitch, envelope, loudness, stereo and bands. Set clap=false to skip semantic tags.
        For a dry one-shot, pass the intended gate_ms and sampler transpose in semitones (-48 to 48)
        to check attack, sustain and energy before note-off. quality=true adds source flags, coverage and
        reversible audition suggestions. Technical flags alone cannot certify musical quality."""
        return tool_result(_an.analyze, ref_or_path, bpm=bpm, gate_ms=gate_ms, transpose=transpose, clap=clap, quality=quality)

    @server.tool()
    def sound_listen(files: list[str], describe: list[str] | None = None, references: list[str] | None = None,
                     seconds: float = 4.0) -> dict:
        """CLAP semantic similarity to text or reference files. Use to narrow candidates, never to score quality
        or claim listening. Checks an opening excerpt. Near mono cancellation uses the stronger channel for
        matching only. Check actual mono compatibility separately. Heavy model load on first call."""
        def run():
            if not ear.available():
                from ..core import NotInstalled
                raise NotInstalled("the CLAP ear did not start (torch/transformers failed to import)", hint=ear.BROKEN_HINT)
            return {"results": ear.similarity(files, describe, references, seconds)}
        return tool_result(run)

    @server.tool()
    def sounds_install(name: str = "all", version: str | None = None, repair: bool = False) -> dict:
        """Complete the installation: download everything that is not on this computer yet. The default "all" gets the
        five free plugins made for this computer (Surge XT, Dexed, Odin2, CHOW Tape Model, Airwindows Consolidated;
        about 0.35 GB, no installer, no clicks), the whole free sound library from the project's GitHub Release (core +
        every section: keys, band, drums-plus, winds-orch, synths-vintage, textures-space, world, crate; about 5.6 GB)
        and the two listening models (CLAP ear, Demucs; about 0.7 GB), one file at a time, checking disk space first.
        It is one package and nothing in it is optional: on first use tell the user the total size (doctor() or
        sounds_status(check_updates=true)), ask once, then call it with no arguments (long: use job_start). Safe to repeat:
        it resumes and fetches only what is missing. repair=true downloads again a pack whose files were
        deleted (missing_files in sounds_status): ask first."""
        def run():
            if str(name).strip().lower() in ("all", ""):
                from ..install.complete import install_all
                return install_all(version, repair=repair)
            return pack.install(name, version, repair=repair)
        return tool_result(run)

    @server.tool()
    def sounds_status(check_updates: bool = False) -> dict:
        """What is installed: packs and parts, starter set, user folders, disk space, and "installation" (complete or
        not: sound library, ear, stem-separation and speech models). check_updates=true also reads the release manifest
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
