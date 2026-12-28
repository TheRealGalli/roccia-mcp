from __future__ import annotations

from ..core.toolkit import tool_result
from . import api


def register(server) -> None:
    @server.tool()
    def fx_apply(input_path: str, effect: str, out_path: str, params: dict | None = None, bpm: float | None = None) -> dict:
        """Process a sound or part (file path or sound ref) and write a WAV + manifest. Effects and main params:
        vocal_level(target_db, max_gain_db), deess(hz, threshold_db, max_db), pitch_correct(key, scale, amount, retune_ms),
        harmony(semitones, mix, keep_formants), vocal_double(delay_ms, cents, mix), edit_audio(edits; needs bpm).
        See guide(topic='vocals') for phrase cuts, comping and ordered track inserts. Use a fresh out_path.
        tape_stop(duration_s, shape, start_s), stutter(grid "1/16", repeats, pitch_from_st, pitch_to_st, accelerate; needs bpm),
        reverse, reverse_swell(reverb_tail_s, with_dry, ir), echo_throw(repeats, feedback, division "1/8d", degrade; bpm),
        granular(duration_s, from_s, to_s, semitones, grain_s, hop_s), convolution_reverb(ir, mix, tail_s, predelay_ms,
        lowcut, highcut; ir = plate-short/medium/long, room-small/medium, chamber, hall-large/huge, bottle-hall, church,
        gated-80s, or a pack IR / file), gated_reverb(rt60_s, hold_s, release_s, wet), underwater(amount 0..1 or
        {"from":0,"to":1} to dive / surface, cutoff_hz, resonance, wobble, reverb_mix), radio(degrade, static),
        tune_to(target "G2", root, keep_length, keep_formants), saturate(drive), filter_sweep(mode lp/hp/bp, from_hz,
        to_hz, resonance), bitcrush(bits, decimate, mix), widen(db, above_hz), mono_below(hz),
        stretch(one of: ratio = new/old length | to_bpm (+ from_bpm, default the bpm argument) | to_length_s; quality
        auto/signalsmith/pedalboard/numpy/wsola/pv, transients) = length changes, pitch stays,
        pitch_shift(semitones, keep_formants, quality) = pitch changes, length stays,
        paulstretch(factor 2..1000, window_s) = extreme ambient stretch,
        multiband(preset ott | gentle | bass_glue | upward_only | squash_pad, depth 0..1, upward, downward, time,
        in_gain_db, out_gain_db, xover [low_hz, high_hz], bands {"low": {...}}) = OTT-style 3-band upward+downward
        compression in pure numpy (no plug-in): "ott" depth 0.3-0.6 on a beat or 1.0 on a pad/vocal chop for the
        huge, bright sound; "gentle" = bus glue; "bass_glue" = 808/bass that reads on small speakers.
        See resource roccia://docs/fx."""
        return tool_result(api.fx_apply, input_path, effect, out_path, params=params, bpm=bpm)

    @server.tool()
    def sound_design(kind: str, out_path: str, bpm: float, bars: float = 2, note: str | None = None,
                     source: str | None = None, params: dict | None = None, library: bool | None = None) -> dict:
        """Create transition/impact sounds in time with the track: riser, downlifter, impact, sub_drop, drone
        (exact length in bars at bpm; risers peak on the last sample, so place them ending on the downbeat).
        note = the key note (e.g. "G1" for sub_drop/impact, "G2" for drone). `source` (sound ref or file) builds them
        from a given sound (e.g. a riser made from the main sound). Any fx_apply effect name also works with a source.
        Studio project generators automatically publish a star. library=False skips it. library=True also
        publishes other traced effects and paths. Use cinematic_sound for layered synthesis and resynthesis."""
        from ..studio.design import design_star
        return tool_result(design_star, kind, out_path, bpm, bars, note, source, params, library)

    @server.tool()
    def cinematic_sound(kind: str, name: str, duration_s: float = 4., seed: int | None = None,
                        root_midi: float | None = None, motion: float = .62, grit: float = .58, color: float = .55,
                        space: float = .48, width: float = .68, sub: float = .5, source: str | None = None,
                        pitch: float = 0., offset_s: float = 0., role: str | None = None,
                        layers: list[dict] | None = None, inserts: list[dict] | None = None,
                        modulation: dict | None = None, bus_inserts: list[dict] | None = None,
                        bpm: float = 120., preview: bool = False) -> dict:
        """Design a 48 kHz sound. preview=true returns a temporary 24-bit WAV without adding a star.
        Only the last four distinct trials stay in cache. Call again with save_args to publish the chosen recipe.
        By default this adds a permanent star to the active Studio and MCP library.
        Synthesis: braam, impact, growl, choir, texture, signal. Resynthesis: freeze, swarm, fracture
        require a licensed source ref or traced WAV, optional pitch in semitones (-24..24) and offset_s.
        Duration .4–20 s, root_midi 16–55, 0..1 motion, grit, color, space, width, sub (.5 neutral).
        New seed by default, pass a returned seed to repeat. Role fx, bass, choir, pad, brass or synth.
        Up to four extra layers: [{kind, start_s, duration_s, gain_db, pan, reverse, root_midi, motion,
        grit, color, source, pitch, offset_s}]. Use returned sound directly in studio_live patch.sounds.
        kind="sample" plays a licensed source directly, with offset_s and pitch (-24..24 semitones).
        Search the library for suitable attacks and bodies first. For sample (0..127) or grains set root_midi
        to the resulting pitch only if known. Use mcp_ref for further DSP.
        Base and layers each accept inserts (up to 8 ordered Studio steps including approved plugin names)
        and modulation with 2..64 evenly spaced values per curve, e.g. {"cutoff_hz":[500,6200,900],
        "gain_db":[-12,0,-6],"pan":[-0.4,0.4]}. Filter precedes inserts, then gain and pan.
        bus_inserts processes the sum before final spatial and peak processing. bpm sets delay timing."""
        from ..studio.design import create
        return tool_result(create, kind, name, duration_s, seed, root_midi, motion, grit, color, space, width, sub,
                           source, pitch, offset_s, role, layers, inserts, modulation, bus_inserts, bpm, preview)
