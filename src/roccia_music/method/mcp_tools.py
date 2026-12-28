"""Prompts + resources + the `guide` tool (package D). Contract:
  resources: roccia://skill (SKILL.md), roccia://method/<name> (references/*.md), roccia://genres (index),
             roccia://genres/<id>, roccia://docs/arrangement-format, roccia://docs/fx, roccia://docs/synth-recipes
  prompts:   start (self-explaining welcome, in the user's language), make_track(idea, genre?, language?),
             research_reference(path), sound_casting(role, genre?), review_mix(render_dir)
  tool:      guide(topic) -> markdown (for clients that do not surface prompts/resources)
"""
from __future__ import annotations

import inspect
import json

from ..core.errors import RocciaError
from ..core.paths import package_dir
from ..core.toolkit import tool_result
from . import genres, loader

LANG_RULE = ("Talk to the user in {language}; if that is 'auto', use the language of the user's last message. "
             "Translate everything you show them (notes, form tables, questions); keep tool names and file names as they are.")


def _lang(language: str) -> str:
    return LANG_RULE.format(language=language or "auto")


def genres_index() -> str:
    rows = ["# Genre templates", "",
            "Use `guide(topic='genre:<id>')` (or the resource `roccia://genres/<id>`) for the full template. "
            "No template for what the user wants? Start from the closest one and follow the research method "
            "(`guide(topic='research')`).", "",
            "| id | name | BPM (typical) | aliases |", "|---|---|---|---|"]
    for g in genres.list_genres():
        rows.append(f"| {g['id']} | {g['name']} | {g['bpm'][0]}-{g['bpm'][1]} ({g['typical_bpm']}) | {', '.join(g['aliases'])} |")
    return "\n".join(rows) + "\n"


def genre_text(genre: str) -> str:
    g = genres.get(genre)
    return (genres.markdown(g["id"]) + "\n\n## Machine-readable template (JSON)\n\n```json\n"
            + json.dumps(g, indent=1, ensure_ascii=False) + "\n```\n")


def arrangement_doc() -> str:
    text = loader.read("references/arrangement-format.md")
    full = package_dir().parent.parent / "docs" / "arrangement-format.md"   # editable checkout only
    if full.is_file():
        text += "\n\n---\n\n" + full.read_text(encoding="utf-8")
    return text


def _genre(name: str) -> dict:
    g, note = genres.resolve(name)
    return {"topic": f"genre:{g['id']}", **({"note": note} if note else {}), "text": genres.markdown(g["id"]), "template": g}


def guide_text(topic: str = "start") -> dict:
    t = (topic or "start").strip().lower()
    topics = loader.method_topics()
    if t in ("start", "skill", "help", ""):
        return {"topic": "start", "text": loader.read("SKILL.md"), "topics": ["start", *topics, "genres", "genre:<id>", "studio"]}
    if t == "genres":
        return {"topic": t, "text": genres_index(), "genres": genres.list_genres()}
    if t.startswith("genre:") or t.startswith("genre "):
        name = t.split(":", 1)[1] if ":" in t else t.split(" ", 1)[1]
        return _genre(name)
    if t == "arrangement-format":
        return {"topic": t, "text": arrangement_doc()}
    if t == "studio":   # starts Roccia MCP (the browser interface) if it is not running; never raises
        from ..studio.guide import guide_studio
        return guide_studio()
    if t in topics:
        return {"topic": t, "text": loader.read(f"references/{t}.md")}
    try:   # a bare genre name ("hardtekk") works too
        return _genre(t)
    except RocciaError:
        pass
    raise RocciaError(f"unknown guide topic {topic!r}",
                      hint="topics: start, " + ", ".join(topics) + ", genres, genre:<id>, studio")


def _text_resource(server, uri: str, name: str, description: str, fn) -> None:
    @server.resource(uri, name=name, description=description, mime_type="text/markdown")
    def _res() -> str:
        return fn()


def register(server) -> None:
    @server.tool()
    def guide(topic: str = "start") -> dict:
        """READ THIS FIRST. The Roccia MCP method: how to work (research -> sound design -> arrangement; render only when
        the user asks for the file), where the user decides, quality rules with numbers, subagents, genre templates.
        topic: start | method | quality | subagents | research | sound-casting | arrangement-format | fx | vocals |
        synth-recipes | delivery | voice-idea (a beat described with the voice) | genres | genre:<id or common name> |
        studio (the browser interface: link, folder, what the user has open, their open requests).
        tools lists available groups. tool:<name> gives the full manual and defaults. Answer in the user’s language."""
        if topic == "tools":
            groups = {}
            for name, fn in server.functions.items():
                package = fn.__module__.split(".")[1]
                groups.setdefault("jobs" if package == "server" else package, []).append(name)
            return {"ok": True, "topic": topic, "groups": groups, "hint": "Use guide(topic='tool:<name>') for one tool."}
        if topic.startswith("tool:"):
            name = topic[5:].strip()
            fn = server.functions.get(name)
            if fn is None:
                return {"ok": False, "error": f"Unknown tool {name!r}", "hint": "Use guide(topic='tools')"}
            params = inspect.signature(fn).parameters
            return {"ok": True, "topic": topic, "name": name, "text": inspect.getdoc(fn) or "",
                    "required": [k for k, p in params.items() if p.default is p.empty],
                    "defaults": {k: p.default for k, p in params.items() if p.default is not p.empty}}
        return tool_result(guide_text, topic)

    _text_resource(server, "roccia://skill", "skill", "The Roccia MCP skill (SKILL.md): start here", lambda: loader.read("SKILL.md"))
    for t in loader.method_topics():
        _text_resource(server, f"roccia://method/{t}", f"method-{t}", f"Roccia method: {t}",
                       lambda t=t: loader.read(f"references/{t}.md"))
    _text_resource(server, "roccia://genres", "genres", "Index of the genre templates", genres_index)
    for g in genres.list_genres():
        _text_resource(server, f"roccia://genres/{g['id']}", f"genre-{g['id']}",
                       f"Genre template: {g['name']} ({g['typical_bpm']} BPM)", lambda gid=g["id"]: genre_text(gid))
    _text_resource(server, "roccia://docs/arrangement-format", "arrangement-format",
                   "The arrangement JSON (roccia.arrangement/1): how to write a track", arrangement_doc)
    _text_resource(server, "roccia://docs/fx", "fx", "Effects and sound design: what each one is for",
                   lambda: loader.read("references/fx.md"))
    _text_resource(server, "roccia://docs/synth-recipes", "synth-recipes", "Synth recipes and synthesis lessons",
                   lambda: loader.read("references/synth-recipes.md"))

    @server.prompt(name="start", description="Introduce Roccia MCP to the user in their language and ask what to make")
    def start_prompt(language: str = "auto") -> str:
        return ("You are using the Roccia MCP. Call `guide` (topic 'start') and `doctor` first. Then introduce "
                "yourself in a few lines: what you can make (beats, songs, film and game music, sound design, effects), "
                "how you work (research, sound design, an arrangement they hear live in Studio and can change, then the "
                "measured final file when they ask for it), and where the user decides (genre, theme, main sound, taste, the final "
                "listen). Offer to use subagents in parallel if the client supports them. Ask what they want to make. "
                + _lang(language))

    @server.prompt(name="make_track", description="Make a track end to end with the Roccia method")
    def make_track_prompt(idea: str, genre: str = "", language: str = "auto") -> str:
        return (f"Make this track with Roccia MCP: {idea}\n"
                f"Genre: {genre or 'propose one (call guide topic genres) and confirm it with the user in one line'}.\n"
                "Follow guide(topic='method') step by step and the rules of guide(topic='quality'). Read the genre "
                "template (guide topic 'genre:<id>'). Choose the sounds yourself (measure them, judge them with "
                "sound_listen); do not send the user lists of candidates. Save a version they can hear live in Studio "
                "and tell them the form, the main sound and what to listen for. Render, measure and export only when "
                "they ask for the final file, and make a slowed version only if they ask for one. " + _lang(language))

    @server.prompt(name="voice_idea", description="Build a beat from an idea the user records with the voice")
    def voice_idea_prompt(title: str = "", recording: str = "", language: str = "auto") -> str:
        source = (f"The recording is {recording}. Import it with voice_idea(recording=...)." if recording else
                  "Call voice_idea(action='open'), give the user the recorder link and wait until they say it is recorded.")
        return ("The user wants to describe a beat with the voice: words, humming, mouth drums. Read "
                "guide(topic='voice-idea'). Reuse the project for an existing idea. For a new one use project_new"
                f"{' titled ' + repr(title) if title else ', choosing a short title'}. {source} "
                "Then listen, say in two sentences what you understood, and build the first loop around their rhythm "
                "and notes. " + _lang(language))

    @server.prompt(name="research_reference", description="Study a reference track (analysis only) before composing")
    def research_reference_prompt(path: str, language: str = "auto") -> str:
        return (f"Study the reference at {path} with the Roccia research method (guide topic 'research'). "
                "Use reference_analyze (separate=true if the separation extra is installed) and measure_compare. "
                "Report: tempo (and whether it is a slowed version: tuning offset in cents), key, form bar by bar, drum "
                "patterns in 16 steps, bass notes per bar, drop bands and bounce, loudness, where the main sound "
                "appears, and a short list 'what we take'. The reference audio is for analysis only: never put it, "
                "or pieces of it, into the music. " + _lang(language))

    @server.prompt(name="sound_casting", description="Choose the best sound for one role, by measurement and CLAP")
    def sound_casting_prompt(role: str, genre: str = "", language: str = "auto") -> str:
        return (f"Cast the {role}{' for ' + genre if genre else ''} following guide(topic='sound-casting'). Gather "
                "candidates (sounds_search with licence 'free', instrument_render, synth_render, drum_make, "
                "sound_design), measure them with sound_analyze against the numeric targets, judge them with "
                "sound_listen (descriptions of what you want AND what you do not want, e.g. 'cheap 80s toy synth'), "
                "and pick ONE. Return the winner with a two-line reason and its licence. Do not ask the user to "
                "listen to a list of candidates. " + _lang(language))

    @server.prompt(name="review_mix", description="Measure a render, compare with the targets and fix it")
    def review_mix_prompt(render_dir: str, genre: str = "", language: str = "auto") -> str:
        return (f"Review the render in {render_dir}. Read its report, then run measure_mix with the sections of the "
                f"arrangement, the intro bars, end_bar{', and genre=' + repr(genre) if genre else ' and the genre'}. "
                "Check every rule of guide(topic='quality'): drop bands and bounce, LUFS and true peak, intro growth, "
                "filled stops, main sound not spammed, lows in mono, dry ending, tails. For each flag, apply the fix "
                "from the table in guide(topic='method'), re-render and re-measure. Stop when the numbers are in range "
                "or a deviation is a deliberate choice you can explain. " + _lang(language))
