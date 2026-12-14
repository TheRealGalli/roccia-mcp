"""Roccia Music MCP: make real music with an AI through code.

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

__version__ = "0.1.0.dev0"
