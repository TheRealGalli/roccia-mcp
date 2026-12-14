# Claude: read AGENTS.md

This repository is the Roccia Music MCP (make music through code). If the user asked you to install it or to make a
beat, song, film/game cue or sound effect: follow [AGENTS.md](AGENTS.md) (install, register, first use), then the skill
`skill/roccia-music/SKILL.md` (also served by the `guide` tool). Speak the user's language.

Working on the code itself: Python package in `src/roccia_music/` (one folder per work package, contracts in
`docs/BUILD-PLAN.md`), tests with `pytest -m "not heavy and not plugins and not pack and not network"`, heavy renders
inside `roccia_music.lock.heavy_job`. Never print to stdout inside the package (it is the MCP channel).
