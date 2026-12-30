"""Roccia MCP: make real music with an AI through code.

Package layout (each folder is owned by one work package, see docs/BUILD-PLAN.md):
  core/        shared primitives (audio I/O, paths, notes, plugin lookup). FROZEN: change only via the architect.
  engine/      JSON arrangement -> buses -> master (port of the "monta" engine)          [A]
  measure/     LUFS, true peak, bands, bounce, per-bar loudness, stereo, reference diff     [A]
  export/      mix / stems / MIDI / credits export                                         [A]
  instruments/ sampled real instruments (SFZ reader, multisample player, sections)         [B]
  synth/       plugin-hosted synth recipes (Surge XT, Dexed, Odin2)                         [B]
  fx/          sound design (tape stop, stutter, riser, downlifter, underwater, reverbs)    [B]
  drums/       drum kit factory (layering, gate, saturation, tuning)                        [B]
  sounds/      sound pack download/cache/index/search, user samples, licences, CLAP ear     [C]
  research/    reference analysis (tempo, key, form, patterns, Demucs)                      [C]
  method/      skill/method exposed as MCP prompts and resources                           [D]
  install/     doctor, free plugin installer, MCP client registration                      [E]
  server.py    tool registration only                                                      [E]
"""

__version__ = "0.14.0"


def _studio_paths():
    """Opt-in editable install. Resolve paths again when a client launches outside the checkout."""
    import os
    from pathlib import Path

    engine = Path(__file__).resolve().parents[2]
    studio = engine.parent
    if engine.name != "motore":
        return
    if not (studio / ".studio" / "locale").is_file():
        # Older bundles rely on the launcher to find local packs and plugins.
        # Keep terminal and MCP launches consistent without overriding client paths.
        if (not os.environ.get("ROCCIA_MUSIC_HOME")
                and (studio / "Apri Roccia MCP.command").is_file()
                and (engine / "home/plugins/plugins.json").is_file()
                and (engine / "packs/core-v1/index.sqlite").is_file()):
            os.environ.setdefault("ROCCIA_MUSIC_HOME", str(engine / "home"))
            os.environ.setdefault("ROCCIA_MUSIC_PACKS", str(engine / "packs"))
        return
    for key, path in {
        "ROCCIA_STUDIO_DIR": studio,
        "ROCCIA_MUSIC_HOME": engine / "home",
        "ROCCIA_MUSIC_PACKS": engine / "packs",
        "ROCCIA_MUSIC_CACHE": engine / "cache",
        "HF_HUB_CACHE": engine / "cache" / "hub",
        "TORCH_HOME": engine / "cache" / "torch",
    }.items():
        os.environ.setdefault(key, str(path))


_studio_paths()
