from __future__ import annotations

from ..core.toolkit import tool_result
from . import api


def _listing(family, pack, installed_only, details, query=None, verify=False, verify_audio=None) -> dict:
    rows = api.list_instruments(family, pack, installed_only, query, verify, verify_audio)
    info = {}
    if verify_audio is not None:
        info["verification"] = ("sample_check.status covers the SFZ map. audio counts present files only. "
                                "Avoid failed files. Unchecked files remain uncertain. Audition the actual phrase.")
    elif verify:
        info["verification"] = ("SFZ dependencies only. Prefer complete, skip empty, check partial or unchecked "
                                "before use. Audition the actual phrase. Ask before repairing a pack.")
    if details:
        return {"instruments": rows, **info}
    keep = ("id", "family", "star", "notes") if family or pack or query else ("id", "family", "star")
    if verify or verify_audio is not None:
        keep += ("sample_check",)
    here = [{**{k: r[k] for k in keep if r.get(k)}, "range": "-".join(map(str, r.get("range") or []))} for r in rows if r["installed"]]
    absent: dict[str, list[str]] = {}
    for r in rows:
        if not r["installed"]:
            absent.setdefault(r.get("pack") or "user", []).append(r["id"])
    return {"instruments": here, **info, **({"not_installed": absent} if absent else {}),
            "more": "Pass family for the character of each one, details=true for licence and credit."}


def register(server) -> None:
    @server.tool()
    def instruments_list(family: str | None = None, pack: str | None = None, installed_only: bool = False,
                         details: bool = False, query: str | None = None, verify: bool = False,
                         verify_audio: str | None = None) -> dict:
        """Sampled instruments by range and role. star = curated pick. verify=true checks local SFZ dependencies
        for matches without decoding audio. verify_audio="recorder" selects one exact ID and also checks audio
        in blocks (up to 128 files, 12M channel samples). Skip empty, prefer complete. not_installed: ids by pack until the user
        agrees to sounds_install. family: keys|strings|brass|woodwind|guitar|bass|choir|synth|percussion|drums|world|...
        adds their character. query matches instrument, articulation and tone in English or Italian,
        e.g. 'felt piano' or 'violoncello pizzicato'. pack: core or a section. details=true includes credits."""
        return tool_result(_listing, family, pack, installed_only, details, query, verify, verify_audio)

    @server.tool()
    def instrument_render(instrument: str, out_path: str, notes: list[list[float]] | None = None, bpm: float | None = None,
                          time_unit: str = "seconds", style: str = "auto", section_voices: int = 0,
                          pedal: list[list[float]] | None = None, curves: list[dict] | None = None,
                          loop_bars: float | None = None, tail_s: float = 1.0, midi: str | dict | None = None) -> dict:
        """Render notes with a real sampled instrument to a WAV part (+ .roccia.json manifest with notes and credits).
        notes: [[start, midi, duration, velocity 0..1, (dynamics 0..1)], ...]; the optional 5th value is the mod-wheel
        dynamics (CC1) that crossfades soft/loud layers in wind, brass and string libraries (default = velocity);
        time_unit "seconds" or "beats" (needs bpm).
        style: produced chain (auto = instrument default, none = dry). section_voices > 1 makes a section (choir/strings).
        pedal: [[start, end], ...] sustain pedal (piano). curves: slides/bends [{"start", "points": [[dt, midi], ...],
        "duration", "velocity", "vibrato_cents", "vibrato_hz"}]. loop_bars: fold tails into a seamless loop of that length.
        midi: instead of notes, a .mid file (a melody from FL Studio or any DAW, a keyboard take) or {"path", "track":
        index or part of the name, "channel": 1..16, "transpose": semitones, "from_beat", "to_beat"}; its notes are
        read in beats and played at bpm (default: the file's tempo); the result lists the tracks it found. The file's
        sustain pedal (CC64) and mod wheel (CC1) are used too."""
        return tool_result(api.instrument_render, instrument, notes, out_path, bpm=bpm, time_unit=time_unit, style=style,
                           section_voices=section_voices, pedal=pedal, curves=curves, loop_bars=loop_bars, tail_s=tail_s,
                           midi=midi)

    @server.tool()
    def sample_chop(input: str, out_dir: str, mode: str = "onsets", bpm: float | None = None,
                    divisions: str | int | None = None, sensitivity: float = 0.5, to_bpm: float | None = None,
                    root: str = "C1", name: str | None = None, fmt: str = "flac", start_s: float = 0.0,
                    end_s: float | None = None, register_as: str | None = None) -> dict:
        """Chop any sound (a break, a loop, a rendered bus, a user/pack sample) into a playable slice kit.
        input: file path or sound ref (pack:/starter:/user:); start_s/end_s pick a region of it.
        mode: "onsets" (one slice per hit; sensitivity 0..1, higher = also soft hits/ghost notes),
              "grid" (fixed steps: divisions "1/4" | "1/8" | "1/16" | "1/32", "1/8t" triplets, at bpm),
              "equal" (divisions = number of equal parts, default 8),
              "transients+grid" (grid steps moved onto the nearest hit: musical slots, tight starts).
        bpm: tempo of the input (estimated from the audio when omitted; pass it for half/double-time material).
        to_bpm: time-stretch the whole sound to the project tempo first (pitch kept).
        Slices start on zero crossings with short fades (no clicks) and trimmed tails; silent slices are skipped.
        Output in out_dir: <name>.sfz (slice 1 on `root`, then one key per slice going up chromatically),
        <name>_samples/*.flac (each with a .roccia.json carrying the source licence), <name>_pattern.mid.
        Returns {"sfz", "slices": [{index, key, key_name, start_s, end_s, dur_s, peak_db, pitch_midi/pitch_note
        when pitched}], "pattern": [[start, key, dur, vel], ...] that replays the original order, "pattern_time_unit"
        ("beats" when the bpm is known), "bpm", "bpm_source", "key" (whole-sound key estimate), "warnings"}.
        To hear it: instrument_render(instrument=<sfz path or register_as id>, notes=pattern, bpm=bpm,
        time_unit=pattern_time_unit, style="none"). Re-sequence a break by rewriting the pattern's keys and times.
        register_as: also register the kit as a user instrument id (lowercase, digits, - or _)."""
        return tool_result(api.sample_chop, input, out_dir, mode=mode, bpm=bpm, divisions=divisions, sensitivity=sensitivity,
                           to_bpm=to_bpm, root=root, name=name, fmt=fmt, start_s=start_s, end_s=end_s, register_as=register_as)

    @server.tool()
    def sample_resample(input: str, out_dir: str, name: str, low: str = "C1", high: str = "C6", step_st: int = 3,
                        root: str | None = None, start_s: float = 0.0, end_s: float | None = None, fmt: str = "flac",
                        max_len_s: float = 12.0) -> dict:
        """Turn any sound into a playable instrument (resampling): a one-shot, a rendered bus, a vocal chop, a note
        cut from a loop (start_s/end_s). The sound is retuned sampler-style every `step_st` semitones from `low` to
        `high` (pitch and length move together, like an MPC/SP-404), written to out_dir as an SFZ multisample, and
        registered as a user instrument with id = name (lowercase): then play it with
        instrument_render(instrument=<id>, notes=[[start, midi, dur, vel], ...]).
        root: the note the sound plays ("A3", 57...). Omit it to detect it (YIN); unpitched sounds (drums, noise)
        need it given, any value works (e.g. "C4"). Long sounds are cut at max_len_s.
        Returns {"instrument", "sfz", "root_midi", "notes": [sampled MIDI notes], "files", "licence", "warnings"}.
        The licence and credit of the source travel with the instrument."""
        return tool_result(api.sample_resample, input, out_dir, name, low=low, high=high, step_st=step_st, root=root,
                           start_s=start_s, end_s=end_s, fmt=fmt, max_len_s=max_len_s)
