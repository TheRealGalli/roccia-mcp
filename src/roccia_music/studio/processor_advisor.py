"""Rank independent listening trials. No audio, project writes or plugin instances."""
from __future__ import annotations

import math

from ..core import plugins
from ..core.errors import RocciaError
from ..core.toolkit import tool_result
from ..engine import inserts, voice_plugins
from ..fx import vocal
from ..fx.inserts import CONTROLS, VST

ZL = voice_plugins.ZL
NATIVE = {**voice_plugins.PARAMS, **VST}
# The vocal DSP functions validate these limits in their bodies. All other
# control ranges come straight from the render engine's parameter tables.
_VOCAL = {
    "deess": {"hz": (5500, 2000, 12000), "threshold_db": (-30, -90, 0), "max_db": (6, 0, 24), "release_ms": (65, 5, 500)},
    "vocal_level": {"target_db": (-20, -48, -6), "max_gain_db": (6, 0, 18), "floor_db": (-50, -96, -20), "smooth_ms": (160, 20, 1500)},
    "pitch_correct": {"amount": (.65, 0, 1), "retune_ms": (60, 0, 500), "max_cents": (100, 0, 200)},
    "vocal_double": {"delay_ms": (20, 5, 80), "cents": (7, 0, 30), "mix": (.25, 0, 1)},
    "harmony": {"semitones": (7, -24, 24), "mix": (.25, 0, 1), "keep_formants": [True, False]},
}
_INTERNAL = {**CONTROLS, **_VOCAL}

# Musical role and what to check on bypass, including all 15 native processors.
_GUIDE = {
    ZL: ("Isolate a persistent ring or dip one competing band.", "Check several notes before cutting a musical harmonic."),
    "ZL Compressor": ("Control loud syllables or glue a bus with a soft knee.", "Listen for pumping and dulled attacks."),
    "DeBess": ("Soften sharp consonants on a close vocal.", "Back off if S sounds start to lisp."),
    "ADT": ("Thicken a single vocal with two short delays.", "Check hollow vowels when folded to mono."),
    "DragonflyHallReverb": ("Give sustained parts a long acoustic tail.", "Check the tail across chord changes."),
    "DragonflyRoomReverb": ("Put dry drums or instruments in a shared room.", "Check that attacks stay distinct."),
    "DragonflyPlateReverb": ("Keep a lead forward with a short bright tail.", "The tail can exaggerate consonants."),
    "DragonflyEarlyReflections": ("Add depth without a long wash.", "Short reflections can color transients in mono."),
    "ChowMatrix": ("Place a diffuse echo in rhythmic gaps.", "Avoid repeats that cover the next line."),
    "BYOD": ("Blend a small amount of pedal distortion into an isolated part.", "Match loudness and check brittle highs."),
    "Quackapella": ("Guide a solo voice gently toward chromatic notes.", "Keep bends and vibrato intact. Avoid chords."),
    "RNNoise": ("Test speech denoising on an isolated noisy take.", "It can remove breaths, sung tails and room detail."),
    "Signalsmith Stretch": ("Transpose an isolated part by a specified interval.", "Check transient blur and changed vowel color."),
    "CHOWTapeModel": ("Round hard edges with a little tape color.", "Compare at equal level for smeared transients."),
    "Airwindows Consolidated": ("Blend Density2 into a thin instrument or bus.", "Check low-mid buildup and lost punch."),
    "gain": ("Trim level before downstream effects.", "A trim cannot restore clipped samples."),
    "highpass": ("Remove subsonic rumble.", "Check the lowest fundamental and the weight of the kick."),
    "lowpass": ("Push a bright layer behind the lead.", "Listen for loss of articulation."),
    "eq": ("Correct one stationary band.", "A fixed cut also affects notes outside the conflict."),
    "gate": ("Reduce room noise between phrases.", "Check word endings and quiet pickups."),
    "compressor": ("Catch peaks while keeping the attack.", "Check the groove on release."),
    "chorus": ("Animate a sustained layer with subtle modulation.", "Check pitch drift and mono compatibility."),
    "delay": ("Add a quiet tempo-locked repeat.", "Keep the return clear of the next phrase."),
    "reverb": ("Add a small ambient return.", "Avoid low-frequency haze and truncated tails."),
    "saturate": ("Bring out harmonics in a quiet layer.", "Watch new peaks and compare at equal loudness."),
    "widen": ("Lift the sides above the low midrange.", "Check mono and the center image."),
    "mono_below": ("Center bass energy in a stereo part.", "Opposing channels may cancel instead of reinforcing."),
    "bitcrush": ("Blend grain into a deliberately rough texture.", "Check aliasing and hiss on quiet tails."),
    "deess": ("Tame high-band peaks on isolated vocals.", "Check that air returns between consonants."),
    "vocal_level": ("Smooth phrase levels slowly before compression.", "Do not bring up breaths or background noise."),
    "pitch_correct": ("Guide sustained solo notes with a limited correction.", "Check slides and expressive pitch."),
    "vocal_double": ("Add a quiet delayed, detuned copy.", "Check mono and consonant timing."),
    "harmony": ("Blend a specified fixed interval into a vocal.", "Check each chord. A fixed interval can clash."),
    "vocoder": ("Shape a pitched synth with a vocal's moving spectral envelope.",
                "Set MIDI to a note in the song. Check consonants and reduce the wet mix if words become unclear."),
}

GOALS = ("auto", "dynamics", "resonance", "kick_bass", "voice_backing", "sibilance", "warmth", "density",
         "space", "delay", "double", "texture", "noise", "pitch", "presence", "trim", "rumble", "darken",
         "width", "mono_bass", "transpose", "harmony")
_VOICES = {"vocal", "voice", "vocals", "voce", "lead_vocal"}
_MIX = {"mix", "master", "bus"}
_DRUMS = {"kick", "drums", "percussion", "snare"}
_PAIR = {"kick_bass": ("bass", 25, 220, 30), "voice_backing": ("backing", 500, 5000, 150)}


def available(name):
    """Discovery only. Resolve via the same allowlists used by engine.inserts."""
    if name in voice_plugins.PARAMS:
        return bool(voice_plugins.locate(name))
    if name in VST:
        return bool(plugins.find(name))
    return name in CONTROLS or name in vocal.PROCESSORS


def _bounds(spec):
    return {k: ({"choices": list(v), "default": v[0]} if isinstance(v, list)
                else dict(zip(("default", "min", "max"), v, strict=True)))
            for k, v in spec.items()}


def describe(name):
    if not isinstance(name, str) or name not in _GUIDE:
        raise RocciaError("Unknown processor. Call studio_processors() for exact names.")
    use, pitfall = _GUIDE[name]
    controls = _bounds(NATIVE.get(name, _INTERNAL.get(name)))
    if name == ZL:
        controls["bands"] = dict(min_items=1, max_items=24, required=["hz", "db"], fields=_bounds(voice_plugins.BAND),
                                 rule="Include target_db to enable dynamics. threshold_db requires target_db.")
    elif name == "ChowMatrix":
        controls["beats"]["max_delay_ms"] = 1500
    elif name == "delay":
        controls["beats"]["max_delay_ms"] = 10000
    elif name == "bitcrush":
        controls["decimate"]["integer"] = True
    elif name == "vocoder":
        controls["bands"]["integer"] = True
    elif name == "pitch_correct":
        controls.update(key=dict(default="C", format="tonic"), scale=dict(default="chromatic", format="mode or 1–12 offsets in 0..11"))
    return dict(processor=name, native=name in NATIVE, available=available(name), use=use, pitfall=pitfall, controls=controls)


def _number(value):
    return type(value) in (float, int) and -1e9 < value < 1e9


def _decision(goal, role, evidence, protected):
    # Refuse to stack effects even when a caller pastes a whole inspection row.
    guarded = ("protected", "hold", "holds", "locks", "locked", "muted", "printed", "inserts", "automation", "eq", "auto",
               "auto_incorporated", "auto_master", "stale_forma", "baked_forma", "edited_take", "baked_take_steps",
               "same_source_and_parts", "baked_tracks", "sidechain", "mute", "partial")
    rack = evidence.get("rack")
    monitor = evidence.get("monitor")
    production = evidence.get("production")
    if (protected or role in {"vocal_double", "vocal_fx"} or evidence.get("role") in ("vocal_double", "vocal_fx")
            or any(evidence.get(k) for k in guarded)
            or rack and (not isinstance(rack, dict) or rack.get("locked"))
            or monitor and (not isinstance(monitor, dict) or monitor.get("auto") or monitor.get("incorporato"))
            or isinstance(production, dict) and production.get("monitor_reference_db") is not None):
        return goal, "protected_or_already_processed"
    flags = evidence.get("flags", [])
    if not isinstance(flags, list) or not all(isinstance(f, str) for f in flags):
        raise RocciaError("evidence.flags must be a list of strings")
    if evidence.get("status", "measured") not in ("measured", "matched_score"):
        return goal, "check_source_first"
    if any(evidence.get(k) is not None and (not _number(evidence[k]) or evidence[k] > threshold)
           for k, threshold in (("sample_peak_dbfs", 0), ("true_peak_db", .05), ("full_scale_frames", 2))):
        return goal, "check_source_first"
    if any(evidence.get(k) is not None and (not _number(evidence[k]) or evidence[k] < threshold)
           for k, threshold in (("mono_vs_stereo_db", -4), ("correlation", .2))):
        return goal, "check_source_first"
    if set(flags) & {"possible_clipping", "intersample_peak", "mono_loss", "low_correlation", "gated_or_silent", "above_ceiling"}:
        return goal, "check_source_first"
    if goal == "auto":
        if "vocal_level_range" in flags and role in _VOICES:
            goal = "dynamics"
        elif "possible_resonance" in flags:
            goal = "resonance"
        elif "wide_lows" in flags:
            goal = "mono_bass"
        elif "possible_masking" in flags and evidence.get("goal") in ("kick_bass", "voice_backing"):
            goal = evidence["goal"]
        else:
            return goal, "no_clear_need"
    if goal in {"sibilance", "noise", "pitch", "harmony"} and role not in _VOICES:
        return goal, "requires_isolated_vocal"
    if goal in {"texture", "double", "transpose", "space", "delay"} and role in _MIX:
        return goal, "choose_an_isolated_part"
    if goal in {"width", "double"} and role in {"kick", "bass", "sub"}:
        return goal, "keep_low_end_centered"
    if goal in {"width", "mono_bass"} and evidence.get("channels") == 1:
        return goal, "no_stereo_side_signal"
    if goal == "resonance":
        f = evidence.get("resonance_hz")
        if not _number(f) or not 20 <= f <= 20000:
            return goal, "confirm_resonance_hz"
    if goal in {"harmony", "transpose"}:
        interval = evidence.get("semitones")
        if not _number(interval) or not 0 < abs(interval) <= 24:
            return goal, "specify_semitones"
    if goal in _PAIR:
        target, low, high, min_overlap = _PAIR[goal]
        bars = evidence.get("bars")
        if "bars" in evidence and not (isinstance(bars, list) and len(bars) == 2 and all(_number(v) for v in bars)
                                        and 0 <= bars[0] < bars[1] <= 1e6):
            return goal, "check_pair_in_context"
        if "focus" in evidence or "competing" in evidence:
            if not (bars and all(isinstance(evidence.get(k), str) and evidence[k].strip() for k in ("focus", "competing"))
                    and evidence["focus"] != evidence["competing"]):
                return goal, "check_pair_in_context"
        if "spectral_overlap" in evidence and not (_number(evidence["spectral_overlap"]) and .45 <= evidence["spectral_overlap"] <= 1):
            return goal, "check_pair_in_context"
        band = evidence.get("band_hz")
        if not (role == target and evidence.get("goal", goal) == goal and "possible_masking" in flags
                and isinstance(band, list) and len(band) == 2
                and all(_number(v) for v in band) and low <= band[0] < band[1] <= high
                and all(_number(evidence.get(k)) for k in ("focus_dbfs", "competing_dbfs", "overlap_ms"))
                and evidence["overlap_ms"] >= min_overlap and evidence["competing_dbfs"] >= evidence["focus_dbfs"] - 6.1):
            return goal, "check_pair_in_context"
    return goal, None


def _options(goal, role, e, bpm):
    """Ordered per objective, then per source. Each entry is an independent trial."""
    voice, mix, drum = role in _VOICES, role in _MIX, role in _DRUMS
    if goal == "dynamics":
        peak = e.get("sample_peak_dbfs")
        threshold = round(max(-55, min(-6, peak - (4 if mix else 8))), 1) if _number(peak) else (-14 if mix else -20)
        comp = dict(threshold_db=threshold, ratio=1.4 if mix else 2, attack_ms=25 if drum or mix else 12,
                    release_ms=round(max(65, min(200, 15000 / bpm)), 1))
        choices = [("ZL Compressor", dict(comp, knee_db=6, makeup_db=0)), ("compressor", comp)]
        if voice:
            choices.append(("vocal_level", dict(max_gain_db=3, smooth_ms=220)))
        return "Check phrase gain first." if voice else "Keep the attack and listen to the release on the beat.", choices
    if goal in _PAIR or goal in {"resonance", "presence"}:
        if goal in _PAIR:
            lo, hi = e["band_hz"]
            f = math.sqrt(lo * hi)
            diff = e["competing_dbfs"] - e["focus_dbfs"]
            band = dict(hz=round(f, 1), db=-1.5 if diff > 3 else -1, q=round(min(4, f / (hi - lo)), 2))
            why = f"Try the cut on {role} only during the {lo}–{hi} Hz overlap. Check both parts together before keeping it."
        elif goal == "resonance":
            band = dict(hz=e["resonance_hz"], db=-1.5, q=3)
            why = "Confirm the same peak on different notes before keeping this narrow cut."
        else:
            band = dict(hz=2700 if voice else 1800, db=.6 if mix else 1, q=.8)
            why = "Check intelligibility in the arrangement at matched level."
        native_band = band
        if goal in _PAIR:
            # The insert listens to its own signal. This is not a keyed sidechain.
            threshold = round(max(-78, min(-3, e["competing_dbfs"] - 3)), 1)
            native_band = dict(band, target_db=band["db"], db=0, threshold_db=threshold)
        choices = [(ZL, dict(bands=[native_band])), ("eq", band)]
        if goal == "presence" or goal in _PAIR:
            choices.reverse()
        return why, choices
    if goal == "space":
        room = ("DragonflyRoomReverb", dict(dry_level=100, early_level=4, late_level=5, decay_s=.7))
        early = ("DragonflyEarlyReflections", dict(dry_level=100, wet_level=6))
        hall = ("DragonflyHallReverb", dict(dry_level=100, early_level=3, late_level=7, decay_s=1.8))
        plate = ("DragonflyPlateReverb", dict(dry_level=100, wet_level=7, predelay_ms=30, decay_s=1.1))
        if voice:
            choices = [plate, early, room]
        elif role in {"pad", "strings", "ambient"}:
            choices = [hall, room, plate]
        elif drum or role == "bass":
            choices = [early, room]
        else:
            choices = [room, early, hall]
        return "Keep the dry onset clear and listen through the following phrase.", [*choices, ("reverb", dict(wet=.07))]
    if goal == "delay":
        beats = .5 if drum or bpm < 35 else .75
        return "Listen for a free rhythmic gap.", [
            ("ChowMatrix", dict(beats=beats, feedback=.15, wet_db=-22)), ("delay", dict(beats=beats, feedback=.15, mix=.08))]
    if goal in {"warmth", "density"}:
        choices = [("CHOWTapeModel", dict(drive=.3, saturation=.3, mix=.1 if mix else .2)),
                   ("Airwindows Consolidated", dict(density=.1, mix=.1 if mix else .2))]
        if goal == "density":
            choices.reverse()
        return "Keep the original crest and low-end balance.", [*choices, ("saturate", dict(drive=1.12))]
    if goal == "double":
        choices = [("ADT", dict(a_level=.1, b_level=.08)), ("chorus", dict(depth=.12, mix=.09))]
        if voice:
            choices.insert(1, ("vocal_double", dict(cents=5, mix=.12)))
        else:
            choices.reverse()
        return "Keep a centered dry lead.", choices
    if goal == "transpose":
        return "Check the requested interval against the harmony.", [
            ("Signalsmith Stretch", dict(semitones=e["semitones"])), ("harmony", dict(semitones=e["semitones"], mix=1))]
    if goal == "harmony":
        return "Check the chosen parallel interval against every chord.", [
            ("harmony", dict(semitones=e["semitones"], mix=.15)), ("Signalsmith Stretch", dict(semitones=e["semitones"]))]
    choices = {
        "sibilance": [("DeBess", dict(intense=.25, depth=.3)), ("deess", dict(max_db=3))],
        "noise": [("RNNoise", {}), ("gate", dict(threshold_db=-52, ratio=1.5, release_ms=180))],
        "pitch": [("Quackapella", dict(scale="Chromatic", correction=.3, retune_ms=90)),
                  ("pitch_correct", dict(scale="chromatic", amount=.3, max_cents=60))],
        "texture": [("BYOD", dict(program="Centaur", dry_wet=8)), ("bitcrush", dict(bits=12, decimate=2, mix=.1))],
        "trim": [("gain", dict(db=-2))],
        "rumble": [("highpass", dict(hz=65 if voice else 25))],
        "darken": [("lowpass", dict(hz=12500 if mix else 9000))],
        "width": [("widen", dict(db=.6 if mix else 1.2, above_hz=1800))],
        "mono_bass": [("mono_below", dict(hz=110 if mix else 95))],
    }
    if goal == "width" and not mix:
        choices[goal].append(("chorus", dict(mix=.06)))
    if goal == "texture" and voice:
        choices[goal].append(("vocoder", dict(midi=e.get("midi", 48), bands=24, clarity=.7)))
    return "Check input headroom." if goal == "trim" else "Compare against bypass at matched volume.", choices[goal]


def recommend(goal="auto", *, role="track", evidence=None, protected=False, bpm=120, limit=3):
    """Return mutually exclusive, dry-validated candidates suitable for studio_audition."""
    if goal not in GOALS or not isinstance(role, str) or not role.strip() or len(role) > 60:
        raise RocciaError(f"Provide a role and a goal from {GOALS}")
    if evidence is not None and not isinstance(evidence, dict):
        raise RocciaError("evidence must be a diagnosis object")
    if type(protected) is not bool or not _number(bpm) or bpm <= 0 or type(limit) is not int or not 1 <= limit <= 3:
        raise RocciaError("Use a boolean protected, positive bpm and integer limit 1..3")
    role, evidence = role.strip().lower(), evidence or {}
    if role == "track" and isinstance(evidence.get("role"), str) and evidence["role"].strip():
        role = evidence["role"].strip().lower()
        if len(role) > 60:
            raise RocciaError("Provide a concise source role")
    if role == "track" and isinstance(evidence.get("flags"), list) and "vocal_level_range" in evidence["flags"]:
        role = "vocal"
    if role == "track" and evidence.get("goal") in ("kick_bass", "voice_backing") and evidence.get("competing"):
        role = _PAIR[evidence["goal"]][0]
    goal, hold = _decision(goal, role, evidence, protected)
    ranked, candidates = [], []
    result = dict(goal=goal, role=role, rendered=False, hold=hold, recommendations=ranked, candidates=candidates)
    if hold:
        return result
    if goal in _PAIR:
        bars = evidence.get("bars")
        if isinstance(bars, list) and len(bars) == 2 and all(_number(v) for v in bars) and 0 <= bars[0] < bars[1] <= 1e6:
            result["apply_bars"] = list(bars)
        if evidence.get("competing") and evidence.get("focus"):
            result.update(track=evidence["competing"], masking=evidence)
        result["scope"] = ("Use the complete studio_diagnose finding as masking in studio_audition on the competing track. "
                           "Check the flagged bars with both parts audible before saving.")
    context, choices = _options(goal, role, evidence, bpm)
    for name, params in choices:
        if not available(name):
            continue
        native = name in NATIVE
        step = dict(effect="plugin", params=dict(name=name, **params)) if native else dict(effect=name, params=params)
        if name == "RNNoise":
            step["mix"] = .35
        elif name == "vocoder":
            step["mix"] = .5
        elif goal == "harmony" and name == "Signalsmith Stretch":
            step["mix"] = .15
        try:
            inserts.chain([step], bpm)
        except RocciaError:
            continue  # e.g. delay too long for this tempo
        use, risk = _GUIDE[name]
        if name == ZL and goal in _PAIR:
            risk = "This dynamic band responds to the selected part itself. Check for dips outside the overlap."
        if goal == "trim":
            risk = "Check pre-match levels. Equal-loudness audition cancels a pure trim. Clipped audio cannot be recovered."
        ranked.append(dict(processor=name, native=native, reason=f"{context} {use}", pitfall=risk, steps=[step]))
        candidates.append(dict(label=name, steps=[step]))
        if len(ranked) == limit:
            break
    if not ranked:
        result["hold"] = "no_compatible_processor"
    return result


def advise(goal="auto", role="track", evidence=None, protected=False, bpm=120, limit=3, name=None):
    if name is not None:
        return dict(rendered=False, detail=describe(name))
    result = recommend(goal, role=role, evidence=evidence, protected=protected, bpm=bpm, limit=limit)
    if result["hold"] == "no_clear_need":
        result.update(native={n: available(n) for n in NATIVE}, internal=list(_INTERNAL), goals=list(GOALS))
    result.setdefault("scope", "Local discovery and parameter checks only. Compare candidates individually with studio_audition "
                      "at matched level. Check the full mix after rendering.")
    return result


def register(server):
    @server.tool()
    def studio_processors(goal: str = "auto", role: str = "track", evidence: dict | None = None,
                          protected: bool = False, bpm: float = 120, limit: int = 3, name: str | None = None) -> dict:
        """List local processors. Pass name for controls and caveats. Pass a goal and source role for ranked
        alternatives, or auto with a studio_diagnose row. Set protected for locked/printed material.
        For masking pass the complete context.findings entry. Reuse its returned track and masking in studio_audition.
        Uses supplied context only. No audio or edits.
        Pass candidates directly to studio_audition."""
        return tool_result(advise, goal, role, evidence, protected, bpm, limit, name)
