from __future__ import annotations

from ..core.toolkit import tool_result
from . import api


def register(server) -> None:
    @server.tool()
    def synth_recipes(role: str | None = None, genre: str | None = None, presets: str | None = None,
                      limit: int = 40, knobs: str | None = None, engine: str | None = None,
                      offset: int = 0, refresh: bool = False) -> dict:
        """List synth recipes (Surge XT / Dexed / Odin2 layered patches with fx): id, role, genres, description,
        available (all synths and their factory content installed), missing, optional_fx_missing (skipped with a warning).
        Also "voices": the built-in numpy voices for synth_voice (no plugins needed) with their presets.
        presets: search instead the synths' own presets, about 3,000 Surge XT patches (factory and third-party sound
        designers) and 1,056 Dexed DX7 voices: words that must all appear in engine, author, category or name, e.g.
        "bass", "warm pad", "luna bells", "dexed piano", "surge brass" ("" = everything, with counts per role).
        role filters them too (bass, pad, lead, pluck, keys, bell, brass, strings, winds, guitar, arp, perc, fx,
        chords, poly, other). Each preset has an id that synth_render plays directly as recipe (e.g.
        "surge:Basses/Sub 1", "dexed:SynprezFM_03/12") and a `layer` to put it in a saved recipe with fx.
        Use presets="" to page through every installed patch, or an exact id to look up one.
        engine="surge" or "dexed" filters the catalogue. Continue with offset=next_offset until null.
        available checks for the plugin. preview_ref is a separate, optional one-note sample.
        refresh=true rescans installed patches after a local content change.
        knobs: a recipe or preset id -> the knobs of its synths that synth_render can move (automation): the useful
        ones (filter cutoff and resonance, volume, envelope, unison, LFO rate, sends...) with the current raw value
        and what raw 0 / 0.25 / 0.5 / 0.75 / 1 mean (e.g. cutoff 0.5 = 587 Hz); with presets="words" too, every
        knob whose name has those words (Surge XT has ~775 knobs, Dexed ~184, Odin2 ~259)."""
        if knobs:
            return tool_result(api.knobs, knobs, presets, limit)
        if presets is not None or engine or offset or refresh:
            return tool_result(api.presets.find, presets, role=role, engine=engine, limit=limit,
                               offset=offset, refresh=refresh)
        return tool_result(lambda: {"recipes": api.list_recipes(role, genre), "voices": api.list_voices()})

    @server.tool()
    def synth_render(recipe: str, out_path: str, notes: list[list[float]] | None = None, bpm: float | None = None,
                     time_unit: str = "seconds", tail_s: float = 2.0, normalize: bool = True,
                     loop_bars: float | None = None, midi: str | dict | None = None,
                     automation: dict | None = None) -> dict:
        """Render notes with a synth recipe or a synth preset to a WAV part (+ .roccia.json manifest with notes, plugins,
        sources). recipe: a recipe id, native id from synth_recipes(presets="") such as "surge:Basses/Sub 1",
        or a pack:presets/... preview ref. Each plays the native synth, even when the preview is a single note.
        notes: [[start, midi, duration, velocity 0..1]] in seconds, or in beats with time_unit="beats" and bpm.
        Output about -16 LUFS, peak <= -1 dBFS (normalize=true). loop_bars + bpm: exact-length seamless loop with tails
        wrapped to the start. bpm also resolves note-value delay times ("1/8d") in recipe fx.
        midi: instead of notes, a .mid file (a melody from FL Studio or any DAW, a keyboard take) or {"path", "track":
        index or part of the name, "channel": 1..16, "transpose": semitones, "from_beat", "to_beat"}; its notes are
        read in beats and played at bpm (default: the file's tempo); the result lists the tracks it found.
        automation: knobs that move during the part, {knob: [[time, raw 0..1], ...]} with times in the notes' unit
        (beats when midi is given), straight lines between points: a filter opening into the drop
        {"a_filter_1_cutoff": [[0, 0.3], [16, 0.85]]}, a wobble (many points), a slow detune. synth_recipes(knobs=...)
        lists the knobs of a recipe or preset and what their values mean.
        Needs the free synths installed (synth_recipes shows 'available'; plugins_install if missing)."""
        return tool_result(api.synth_render, recipe, notes, out_path, bpm=bpm, time_unit=time_unit, tail_s=tail_s,
                           normalize=normalize, loop_bars=loop_bars, midi=midi, automation=automation)

    @server.tool()
    def synth_voice(voice: str, out_path: str, notes: list[list] | None = None, bpm: float | None = None,
                    time_unit: str = "beats", preset: str | None = None, params: dict | None = None, seed: int = 0,
                    tail_s: float | None = None, loop_bars: float | None = None, normalize: bool = True,
                    midi: str | dict | None = None) -> dict:
        """Render a part with a built-in synth voice (pure numpy: no plugins, works everywhere) to a WAV + manifest
        (CC0, our own output). notes: [[start, midi or "A1", duration, velocity 0..1, ...]] in beats (time_unit
        "beats", needs bpm; or "seconds"). Voices and their extra note values:
        - acid303: TB-303 acid line. 5th value = accent (default: velocity >= 0.8), 6th = slide into the next note.
          presets classic, squelch, rubber_square, hardtekk, dark_sub, screamer. params: cutoff (Hz), resonance,
          env_mod, decay_ms, accent, wave (0 saw..1 square), slide_ms, drive (1..4), automation {"cutoff": [[beat,
          hz], ...], "resonance": [...], "env_mod": [...]} (the knob turning of acid).
        - logdrum: amapiano log drum. 5th value = slide (glide from the previous note). presets classic, tube, deep,
          knock, slide. params: drive, glide (s), decay (s), wet (band-pass tube 0..1), drop_st, knock, tone.
        - padsynth: lush looping pads. presets choir_ah, strings, glass, warm_saw, hollow, air. params: attack_s,
          release_s, bw_cents, width.
        - wavetable: presets formant_vox, sync_lead, pwm_pad, organ_bank, harmonic_pluck, digital_grit. params:
          position (0..1 or [start, end]), position_time_s, lfo_hz, lfo_depth, unison (1..8), detune_cents, width,
          adsr [a, d, s, r], table (a .wt file path).
        - resonator: one tuned ring per note. presets pluck, dark_string, tuned_chop (Karplus string), bell,
          marimba, plate_gong (modal). params: excite = a file or sound ref to make ANY sound ring at the note
          (a snare, a vocal chop), decay_s, brightness, mix_dry, partials, n_modes.
        - phisem: shakers, every hit different. notes give the hit times and velocities (pitch ignored), or none +
          params.hits = N steps. presets trap_shaker, tamb_backbeat, sleigh_run, cabasa_hiss, guiro_scrape,
          rain_drops; or params.kind = maraca|cabasa|sekere|tambourine|sleighbells|bamboo|guiro|water with step,
          intensity, decay, tune, swing, humanize.
        tail_s: time after the last note. loop_bars (+ bpm): exact-length seamless loop. normalize: peak -1 dBFS.
        synth_recipes returns every voice with its presets. For drum hits use drum_make with a {"voice": ...} layer.
        midi: instead of notes, a .mid file (a melody from FL Studio or any DAW, a keyboard take) or {"path", "track":
        index or part of the name, "channel": 1..16, "transpose": semitones, "from_beat", "to_beat"}; its notes are
        read in beats and played at bpm (default: the file's tempo); the result lists the tracks it found."""
        return tool_result(api.synth_voice, voice, out_path, notes=notes, bpm=bpm, time_unit=time_unit, preset=preset,
                           params=params, seed=seed, tail_s=tail_s, loop_bars=loop_bars, normalize=normalize, midi=midi)

    @server.tool()
    def synth_recipe_save(recipe: dict, overwrite: bool = False) -> dict:
        """Save a new synth recipe (JSON, see resource roccia://docs/synth-recipes) to the user's recipe folder."""
        return tool_result(lambda: {"path": api.save_recipe(recipe, overwrite)})
