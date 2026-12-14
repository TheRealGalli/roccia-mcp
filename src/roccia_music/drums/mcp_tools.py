from __future__ import annotations

from ..core.toolkit import tool_result
from . import factory


def register(server) -> None:
    @server.tool()
    def drum_make(role: str, layers: list[dict], out_path: str, tune: str | None = None, gate_s: float | None = None,
                  drive: float | None = None, crest_db: float | None = None, fx: list[dict] | None = None,
                  transient_db: float = 0.0, tail_db: float = -60.0) -> dict:
        """Make one drum hit by layering sounds and shaping it. Prefer real sampled layers (sounds_search); synth layers
        are a fallback or a supporting layer (sub body, click). layers: [{"source": pack id | file | {"synth": "kick",
        "note": "G1", "L": 170} | {"voice": ...}, "gain_db", "tune_st", "hp", "lp", "offset_ms", "start_s", "length_s"}].
        {"voice": ...} = modelled drum voices (DaisySP/Plaits/Peaks ports, numpy): presets "808_boom", "hardtekk_kick"
        (distorted 200->52 Hz sweep), "909_kick", "snare_analog", "snare_synth_crack", "hat_closed", "hat_open",
        "tom_low", "zap", e.g. {"voice": "hardtekk_kick", "note": "G#1"}; or a model "kick" | "snare" | "hat" |
        "fm_drum" with 0..1 knobs (model "analog"/"synthetic" for kick and snare, "square"/"ring" for hat; tone,
        decay, accent, fm_amount, attack_fm, self_fm, drive, dirtiness, snappy, noisiness, noise; freq Hz or note);
        or {"voice": "phisem", "kind": "tambourine" | "maraca" | "cabasa" | "sekere" | "sleighbells" | "bamboo" |
        "guiro" | "water", "intensity", "decay", "tune", "seed"} (one physically modelled shake).
        Shaping (same chain for every hit = a coherent kit): tune to a note (e.g. "G1"), gate_s, saturation `drive`
        or `crest_db` target (default per role), transient_db, tail trim at tail_db. fx before shaping:
        [{"gated_reverb": {"rt60_s": 2, "hold_s": 0.24}}, {"room": {"rt60_s": 0.5}}, {"tape": {"drive": 0.55}},
        {"pb": "Compressor", "args": {...}}]. Writes WAV + manifest. role: kick, kick_hard, snare, clap, rim,
        hat_closed, hat_open, shaker, ride, crash, tom, perc, 808, sub, impact, reverse, fill."""
        return tool_result(factory.drum_make, role, layers, out_path, tune=tune, gate_s=gate_s, drive=drive,
                           crest_db=crest_db, fx=fx, transient_db=transient_db, tail_db=tail_db)

    @server.tool()
    def drum_kit_build(spec: dict, out_dir: str) -> dict:
        """Build a whole kit from a spec {"name", "bpm", "key", "hits": {role: {"layers": [...], "shape": {"tune",
        "gate_s", "drive", "crest_db"}, "fx": [...]}}} (a hit may be a list of variants). Writes one folder with
        <role>_<n>.wav + manifests + kit.json (pitch, crest, sources per hit)."""
        return tool_result(factory.build_kit, spec, out_dir)
