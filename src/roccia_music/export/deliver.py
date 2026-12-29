from __future__ import annotations

import json
import math
import os
import re
import shutil
import tempfile
from pathlib import Path

from ..core import audio
from ..core.errors import LicenceError, NotImplementedYet, NotInstalled, RocciaError
from ..core.manifest import file_sha256

FOOTER = "Made with Roccia MCP, built in collaboration with Claude."


def fmt_bpm(bpm: float) -> str:
    return str(int(round(bpm))) if abs(bpm - round(bpm)) < 0.05 else f"{bpm:.1f}"


def safe_name(s: str) -> str:
    """File-name safe on every OS (keeps spaces, accents and case)."""
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", str(s)).strip().strip(".")
    return re.sub(r"\s+", " ", s) or "untitled"


def track_file_name(title: str, genre: str, bpm: float, slowed: bool = False, ext: str = "mp3") -> str:
    """"<Title> - <genre> (<bpm>).mp3" / "<Title> - <genre> (slowed <bpm>).mp3"."""
    tag = f"slowed {int(round(bpm))}" if slowed else fmt_bpm(bpm)
    return f"{safe_name(title)} - {safe_name(genre)} ({tag}).{ext}"


def _render_files(render_dir: str, slowed: bool) -> tuple[str, dict]:
    d = os.path.abspath(os.path.expanduser(render_dir))
    if os.path.lexists(os.path.join(d, ".studio-render")):
        raise RocciaError("unfinished Studio render", hint="wait for the render to finish before exporting")
    order = ("-slowed", "") if slowed else ("", "-slowed")
    for suf in order:
        mix = os.path.join(d, f"mix{suf}.wav")
        if os.path.isfile(mix):
            rep = os.path.join(d, f"report{suf}.json")
            report = {}
            if os.path.exists(rep):
                if os.path.getsize(rep) > 16 * 1024**2:
                    raise RocciaError("render report is too large")
                try:
                    with open(rep, encoding="utf-8") as f:
                        report = json.load(f)
                except (ValueError, RecursionError):
                    raise RocciaError("invalid render report") from None
            if not isinstance(report, dict):
                raise RocciaError("invalid render report")
            if suf and report.get("variant", "slowed") != "slowed":
                raise RocciaError("render variant does not match mix-slowed.wav")
            if slowed and not _is_slowed(mix, report):
                raise RocciaError("no slowed mix in slowed_render_dir", hint="supply the slowed render or omit slowed_render_dir")
            if "mix_sha256" in report and file_sha256(mix) != report["mix_sha256"]:
                raise RocciaError("no matching render: mix length or contents differ from the stored WAV checksum",
                                  hint="use the original WAV and its report together")
            return mix, report
    raise RocciaError(f"no mix.wav in {render_dir}", hint="render the arrangement first (render tool), then export")


def _is_slowed(mix: str, report: dict) -> bool:
    # Old reports may only carry a factor. A normal mix is never a fallback for a second delivery.
    factor = report.get("factor")
    return (os.path.basename(mix) == "mix-slowed.wav" or report.get("variant") == "slowed"
            or ("variant" not in report and type(factor) in (float, int) and 0.5 <= factor < 1))


def _slowed_bpm(report, original, warnings):
    factor = report.get("factor")
    if factor is not None and (type(factor) not in (float, int) or not .5 <= factor <= 1):
        raise RocciaError("invalid slowed render factor")
    if "bpm" in report and factor is not None:
        # bpm_out is rounded in Roccia reports. Preserve the full clock for long sessions.
        tempo = report["bpm"]
    elif "bpm_out" in report:
        tempo, factor = report["bpm_out"], 1.
    else:
        tempo = original
        if factor is None:
            factor = .89
            warnings.append("No slowed tempo in the report. Check the assumed 0.89 speed factor.")
    if type(tempo) not in (int, float) or not math.isfinite(tempo) or tempo <= 0:
        raise RocciaError("invalid slowed tempo")
    return tempo * factor


def _encode(src_wav: str, dst: str, fmt: str, warnings: list, ceiling_db: float | None = None) -> str | None:
    if fmt == "wav":
        shutil.copy2(src_wav, dst)
        return dst
    try:
        if fmt in ("mp3", "m4a") and ceiling_db is not None:
            audio.encode_delivery(src_wav, dst, ceiling_db)
            return dst
        return audio.save(audio.load(src_wav, cache=False), dst, bitrate="320k")
    except OSError as e:
        if fmt not in ("mp3", "m4a"):
            raise
        warnings.append(f"{fmt} not written: {e}. The original WAV is unchanged.")
        return None
    except NotInstalled as e:
        warnings.append(f"{fmt} not written: {e} ({e.hint}). The WAV is delivered instead.")
        return None


def _audit(arrangement: str | None, project_dir: str | None, warnings: list) -> tuple[dict, str]:
    if not arrangement:
        warnings.append("no arrangement given or recorded in the render report: licence audit skipped; check CREDITS by hand")
        return {"available": False}, ""
    from ..sounds import licences
    try:
        res = licences.audit(arrangement, project_dir)
    except NotImplementedYet as e:
        warnings.append(f"licence audit not available yet ({e}); check the licences of the sounds by hand before publishing")
        return {"available": False}, ""
    if res.get("blocked") or res.get("ok") is False:
        names = [b.get("ref") or b.get("file") or str(b) if isinstance(b, dict) else str(b) for b in res.get("blocked") or []]
        raise LicenceError("export refused: these sounds cannot be used in released music: " + ", ".join(names),
                           hint="replace them with free sounds (sounds_search licence='free') or user samples with a licence "
                                "that allows it; drafts can still be rendered")
    try:
        text = licences.credits_text(res)
    except NotImplementedYet:
        text = "\n".join(res.get("credits") or [])
    return res, text


def _stem_names(sd, report, slowed, warnings):
    stems = sorted(f for f in os.listdir(sd) if f.endswith(".wav") and f.endswith("-slowed.wav") == slowed) \
        if os.path.isdir(sd) else []
    # Ignore stale buses when an old render directory is reused, still supporting moved projects.
    if isinstance(report.get("stems"), dict):
        expected = {re.split(r"[\\/]", path)[-1] for path in report["stems"].values() if isinstance(path, str)}
        stems = [name for name in stems if name in expected]
        if len(stems) != len(expected):
            warning = "one or more rendered stems are missing from the render folder"
            if warning not in warnings:
                warnings.append(warning)
    return stems


def _daw_pack(mix: str, report: dict, out: str, title: str, bpm: float, arrangement: str | None,
              project_dir: str | None, warnings: list) -> list[str]:
    """<export>/DAW: numbered stems that all start at bar 1 and have the same length (so they fall in time when dragged
    to the start of a playlist), one MIDI file with a track per arrangement track and the tempo, the mastered mix as a
    reference, a REAPER project and HOW TO OPEN.txt. FL Studio's own project format is closed, so no .flp is written."""
    d = os.path.join(out, "DAW")
    os.makedirs(d, exist_ok=True)
    files: list[str] = []
    sd = os.path.join(os.path.dirname(mix), "stems")
    slowed = _is_slowed(mix, report)
    stems = _stem_names(sd, report, slowed, warnings)
    if not slowed:
        bpm = float(report.get("bpm") or bpm)
    if not stems:
        warnings.append("DAW folder without stems: REAPER plays the reference mix. Render with stems=true for separate tracks.")
    import soundfile as sf
    lengths = set()
    for i, f in enumerate(stems, 1):
        dst = os.path.join(d, f"{i:02d} {safe_name(f[:-4])}.wav")
        files.append(shutil.copy2(os.path.join(sd, f), dst))
        lengths.add(sf.info(dst).frames)
    if len(lengths) > 1:
        warnings.append("the stems do not all have the same length: align them at bar 1 by hand")
    audio_tracks = files.copy()
    reference = shutil.copy2(mix, os.path.join(d, f"00 {safe_name(title)} (mastered mix, reference).wav"))
    files.append(reference)
    key, notes, midi_path, sections = None, 0, None, None
    midi_warnings = []
    if arrangement and os.path.exists(arrangement):
        from .midi import arrangement_to_midi
        r = arrangement_to_midi(arrangement, os.path.join(d, safe_name(title) + ".mid"), project_dir=project_dir,
                                playback_bpm=bpm if slowed else None)
        midi_path = r["midi"]
        files.append(midi_path)
        notes = r.get("notes", 0)
        midi_warnings = r.get("warnings", [])
        known = set(warnings)
        warnings.extend(w for w in midi_warnings if w not in known)
        try:
            with open(arrangement, encoding="utf-8") as f:
                arr = json.load(f)
                key, sections = arr.get("key"), arr.get("sections")
        except (OSError, ValueError):
            key = None
    else:
        warnings.append("DAW folder without MIDI: no arrangement file")
    from .reaper import write_project
    project = os.path.join(d, f"{safe_name(title)}.rpp")
    files.append(write_project(project, bpm, audio_tracks, reference, midi_path, sections))
    if slowed:
        key = None  # The written key no longer describes the resampled WAV.
    lines = [f"{title}: {bpm:.12g} BPM" + (f", key {key}" if key else "") + ", 4/4", "",
             f"REAPER: open {os.path.basename(project)} and keep the WAV files beside it."]
    if stems:
        lines.append("The Stems folder plays the pre-master mix. Mute it before unmuting the mastered reference.")
    else:
        lines.append("Only the mastered reference is available. Render with stems=true for separate tracks.")
    if notes and slowed:
        lines.append("MIDI keeps written pitches. Retune the instrument to match the varispeed audio.")
    if notes:
        lines.append("The embedded MIDI tracks are muted. Assign an instrument and unmute a track to hear it.")
    lines += ["", "FL Studio (or any DAW):", f"1. Set the project tempo to {bpm:.12g} BPM."]
    if stems:
        lines += ["2. Drag the numbered WAVs starting with 01 into the Playlist at the very start, bar 1.",
                  "   These are the buses before mastering. Keep 00 muted as a reference."]
    else:
        lines.append("2. Drag the 00 mix into the Playlist at the very start, bar 1.")
    if midi_path:
        lines += [f"3. Drag {os.path.basename(midi_path)} in as well: one track per part ({notes} notes), tempo included.",
                  "   In FL Studio pick 'Import MIDI' and give each part the instrument you like."]
    if midi_warnings:
        lines += ["", "MIDI notes", *midi_warnings]
    lines += ["", FOOTER]
    rp = os.path.join(d, "HOW TO OPEN.txt")
    with open(rp, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    files.append(rp)
    return files


def export_track(render_dir: str, export_dir: str, title: str, genre: str, bpm: float,
                 slowed_render_dir: str | None = None, formats: tuple[str, ...] = ("mp3", "wav"),
                 stems: bool = False, midi: bool = True, credits: bool = True, arrangement: str | None = None,
                 daw_pack: bool = False, individual_tracks: bool = False) -> dict:
    """Copy/encode deliverables with clean names:
         "<Title> - <genre> (<bpm>).mp3" (320k), "<Title> - <genre> (slowed <bpm*factor>).mp3", optional WAV 24-bit,
         stems/<bus>.wav, <Title>.mid (export.midi), CREDITS.txt (sounds.licences.credits_for).
       Runs the licence audit first (sounds.licences.audit): sounds whose licence forbids distribution of the
       resulting music block the export with core.LicenceError; attribution-required sounds go in CREDITS.txt.
       The arrangement defaults to the one recorded in the render's report.json.
       daw_pack: also a "DAW" folder to finish the track in FL Studio or any DAW (see daw_pack()).
       individual_tracks adds post-strip WAVs in DAW/Tracks, with a separate session for remixing.
       Returns {"files": [...], "credits": str, "audit": {...}, "warnings": [...]}."""
    args = (title, genre, bpm, slowed_render_dir, formats, stems, midi, credits, arrangement, daw_pack)
    out = Path(os.path.abspath(os.path.expanduser(export_dir)))
    if not individual_tracks:
        return _deliver(render_dir, str(out), *args)

    from ..lock import heavy_job

    if out.is_symlink() or (out.exists() and (not out.is_dir() or any(out.iterdir()))):
        raise RocciaError("individual track export requires an empty destination", hint="choose a new export_dir")
    out.parent.mkdir(parents=True, exist_ok=True)
    # Stage the whole package so an unavailable plug-in, disk error or stale arrangement leaves no partial delivery.
    with heavy_job("export_tracks"), tempfile.TemporaryDirectory(dir=out.parent) as stage:
        result = _deliver(render_dir, stage, *args, individual_tracks=True)
        files = [str(out / Path(file).relative_to(stage)) for file in result["files"]]
        if os.name == "nt" and out.exists():
            out.rmdir()  # Windows cannot rename over an empty directory
        Path(stage).rename(out)
    tracks = out / "DAW" / "Tracks"
    return {**result, "export_dir": str(out), "files": files, "track_manifest": str(tracks / "manifest.json"),
            "track_project": str(tracks / "Tracks.rpp"),
            "tracks": {row["id"]: str(tracks / row["file"]) for row in result["tracks"]}}


def _deliver(render_dir: str, out: str, title: str, genre: str, bpm: float, slowed_render_dir: str | None,
             formats: tuple[str, ...], stems: bool, midi: bool, credits: bool, arrangement: str | None,
             daw_pack: bool, *, individual_tracks: bool = False) -> dict:
    warnings: list[str] = []
    mix, report = _render_files(render_dir, slowed=False)
    arrangement = arrangement or report.get("arrangement")
    project_dir = report.get("project_dir")
    if individual_tracks:
        if not arrangement or not os.path.isfile(os.path.expanduser(arrangement)):
            raise RocciaError("individual tracks require the saved arrangement", hint="supply arrangement_path and render again")
        arrangement = os.path.abspath(os.path.expanduser(arrangement))
    audit, credit_lines = _audit(arrangement, project_dir, warnings) if credits or individual_tracks else ({"available": False}, "")
    files: list[str] = []
    extra = {}
    fmts = [f for f in formats if f in ("mp3", "wav", "flac", "m4a")] or ["mp3"]
    primary_slowed = _is_slowed(mix, report)
    if primary_slowed:
        if slowed_render_dir:
            raise RocciaError("the primary mix is already slowed", hint="omit slowed_render_dir or supply a normal render_dir")
        bpm = _slowed_bpm(report, bpm, warnings)
        if (midi or daw_pack) and arrangement and os.path.exists(arrangement):
            warnings.append("MIDI follows the slowed tempo but keeps written pitches. Varispeed also detunes the audio.")
    jobs = [(mix, bpm, primary_slowed, report)]
    if slowed_render_dir:
        smix, srep = _render_files(slowed_render_dir, slowed=True)
        first, second = report.get("arrangement_fingerprint"), srep.get("arrangement_fingerprint")
        if ((first and second and first != second) or
                (individual_tracks and (first != second or srep.get("variant") != "slowed"))):
            raise RocciaError("no matching slowed render", hint="render the slowed variant from this same arrangement")
        jobs.append((smix, _slowed_bpm(srep, bpm, warnings), True, srep))
    if individual_tracks and not isinstance(report.get("stems"), dict):
        # A strip export must never include leftover bus files from other versions.
        report = {**report, "stems": {}}
    os.makedirs(out, exist_ok=True)
    if individual_tracks:
        from .tracks import checked_score, write_tracks
        folder = Path(out) / "DAW" / "Tracks"
        extra["tracks"] = write_tracks(folder, Path(mix), report, Path(arrangement))
        files.extend(str(file) for file in sorted(folder.iterdir()))
    for src, b, slow, metadata in jobs:
        ceiling = float((metadata.get("master") or {}).get("ceiling_db", -1.0))
        got = False
        for fmt in fmts:
            p = _encode(src, os.path.join(out, track_file_name(title, genre, b, slow, fmt)), fmt, warnings, ceiling)
            if p:
                files.append(p)
                got = True
        if not got:
            files.append(_encode(src, os.path.join(out, track_file_name(title, genre, b, slow, "wav")), "wav", warnings))
    if stems:
        sd = os.path.join(os.path.dirname(mix), "stems")
        if os.path.isdir(sd):
            os.makedirs(os.path.join(out, "stems"), exist_ok=True)
            for f in _stem_names(sd, report, primary_slowed, warnings):
                files.append(shutil.copy2(os.path.join(sd, f), os.path.join(out, "stems", f)))
        else:
            warnings.append("no stems in the render folder (render with stems=true)")
    if midi:
        if arrangement and os.path.exists(arrangement):
            from .midi import arrangement_to_midi
            r = arrangement_to_midi(arrangement, os.path.join(out, safe_name(title) + ".mid"), project_dir=project_dir,
                                    playback_bpm=bpm if primary_slowed else None)
            files.append(r["midi"])
            warnings += r.get("warnings", [])
        else:
            warnings.append("MIDI not written: no arrangement file")
    if daw_pack:
        files += _daw_pack(mix, report, out, title, bpm, arrangement, project_dir, warnings)
    text = ""
    if credits:
        head = f"{title} - {genre} ({fmt_bpm(bpm)} BPM)\n\nSound credits:\n"
        body = credit_lines.strip() or "No attribution required by the sounds used (CC0 / public domain / own sounds)."
        if not audit.get("available", True):
            body = "Licence audit not run: check the licences of the sounds used before publishing."
        # credits_text() already ends with the "Made with" footer: write it only once
        text = f"{head}{body.rstrip()}\n" if "Made with Roccia MCP" in body else f"{head}{body}\n\n{FOOTER}\n"
        cp = os.path.join(out, "CREDITS.txt")
        with open(cp, "w", encoding="utf-8") as f:
            f.write(text)
        files.append(cp)
    if individual_tracks:
        # MIDI and DAW metadata read the saved score again and may race a concurrent Studio save.
        checked_score(Path(arrangement), report)
    return {"files": files, "credits": text, "audit": audit, "warnings": warnings, "export_dir": out, **extra}
