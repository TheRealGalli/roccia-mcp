"""Work package D acceptance: genre templates, skill files, guide/resources/prompts, privacy of the skill folder."""
from __future__ import annotations

import asyncio
import json
import os
import re
from pathlib import Path

import pytest

from roccia_music.core.errors import NotImplementedYet
from roccia_music.core.paths import skill_dir
from roccia_music.method import genres, loader
from roccia_music.method.mcp_tools import guide_text

SKILL = skill_dir()
EXPECTED_GENRES = {"hardtekk", "synthwave-gta", "horror-drill", "neurofunk", "industrial-rock", "g-funk", "drift-phonk",
                   "hardstyle", "epic-japanese-trap", "cinematic-ballad", "orchestral-hip-hop", "film-game-cue"}
METHOD_TOPICS = {"method", "quality", "subagents", "research", "sound-casting", "arrangement-format", "fx",
                 "synth-recipes", "delivery"}


def _server():
    from roccia_music.server import build_server
    return build_server()


# ---------------------------------------------------------------- genre templates

def test_all_expected_genres_present():
    assert EXPECTED_GENRES <= {g["id"] for g in genres.list_genres()}


@pytest.mark.parametrize("gid", sorted(EXPECTED_GENRES))
def test_genre_json_validates(gid):
    problems = genres.validate_all()[gid]
    assert problems == [], problems
    assert (genres.genres_dir() / f"{gid}.md").is_file()


def test_validate_catches_errors():
    g = genres.get("hardtekk")
    g["drums"]["kick"] = "x..x"
    g["targets"]["drop_bands"] = [-7, -5]
    del g["targets"]["bounce"]
    g["free_sounds"].append({"role": "kick", "search": {"licence": "any"}})
    errs = " | ".join(genres.validate(g, "hardtekk"))
    for word in ("drums.kick", "drop_bands", "bounce", "free_sounds"):
        assert word in errs


def test_get_by_alias_and_unknown():
    assert genres.get("Hard Tekk")["id"] == "hardtekk"
    assert genres.get("rawstyle")["id"] == "hardstyle"
    assert genres.get("PHONK")["id"] == "drift-phonk"
    assert genres.get("dnb")["id"] == "neurofunk"
    assert genres.get("hardtekk slowed")["id"] == "hardtekk"
    with pytest.raises(genres.UnknownGenre) as e:
        genres.get("polka bossa")
    assert "research" in e.value.hint


def test_whole_words_only_and_common_names_say_what_they_got():
    from roccia_music.method.mcp_tools import guide_text
    with pytest.raises(genres.UnknownGenre):
        genres.get("rage")                       # it used to match "garage"
    for name, gid in {"rage": "trap", "Hip-Hop": "boom-bap", "rap": "boom-bap", "R&B": "neo-soul", "rock": "rock-pop-punk",
                      "afro house": "house", "edm": "house"}.items():
        template, note = genres.resolve(name)
        assert template["id"] == gid and f"no {name} template" in note and gid in note
    for name, gid in {"hardtekk": "hardtekk", "japanese trap beat": "epic-japanese-trap", "garage": "uk-garage", "drill": "horror-drill",
                      "sad trap slowed": "trap", "deep house": "house", "melodic techno": "techno", "pop": "pop"}.items():
        template, note = genres.resolve(name)
        assert template["id"] == gid and note is None, name
    ids = {g["id"] for g in genres.list_genres()}
    assert {gid for gid, _ in genres.NEAREST.values()} <= ids and ids.isdisjoint(genres.NEAREST)
    guide = guide_text("genre:hip hop")
    assert guide["topic"] == "genre:boom-bap" and "no hip hop template" in guide["note"]
    assert "note" not in guide_text("hardtekk")


def test_voice_style_uses_the_same_closest_templates():
    from roccia_music.method.voice_style import VARIANTS
    ids = {g["id"] for g in genres.list_genres()}
    assert {k: genres.resolve(k)[0]["id"] for k in VARIANTS} == {k: k if k in ids else v["base"] for k, v in VARIANTS.items()}


def test_exact_id_beats_another_templates_alias(tmp_path, monkeypatch):
    """An exact template id (or name) wins over an alias of a different template: "boom-bap" must not resolve to a
    template that merely lists "boom bap" among its aliases."""
    for gid, name, aliases in (("cinematic-ballad", "Cinematic ballad", ["boom bap", "piano ballad"]),
                               ("boom-bap", "Boom bap", ["golden era"]),
                               ("lofi", "Lo-fi hip hop", ["Boom-Bap Classic"])):
        (tmp_path / f"{gid}.json").write_text(json.dumps({"id": gid, "name": name, "aliases": aliases}))
    monkeypatch.setattr(genres, "genres_dir", lambda: tmp_path)
    assert genres.get("boom-bap")["id"] == "boom-bap"
    assert genres.get("Boom Bap")["id"] == "boom-bap"
    assert genres.get("piano ballad")["id"] == "cinematic-ballad"
    assert genres.get("golden era")["id"] == "boom-bap"
    assert genres.get("lo fi hip hop")["id"] == "lofi"


def test_shipped_boom_bap_resolves_to_itself():
    if not (genres.genres_dir() / "boom-bap.json").exists():
        pytest.skip("no boom-bap template in this checkout")
    assert genres.get("boom-bap")["id"] == "boom-bap"
    assert genres.get("boom bap")["id"] == "boom-bap"


def _mock_check_targets(report: dict, targets: dict) -> list[str]:
    """Reference reading of the contract in measure.report.check_targets (used until package A lands)."""
    flags = []
    lo, hi = targets["lufs"]
    if not lo <= report["total"]["lufs"] <= hi:
        flags.append("lufs")
    if report["total"]["true_peak_db"] > targets["true_peak_db"]:
        flags.append("true peak")
    tol = targets["band_tolerance_db"]
    for name, sec in report["sections"].items():
        if not name.startswith("drop"):
            continue
        for b, t in zip(sec["bands"], targets["drop_bands"], strict=True):
            if abs(b - t) > tol:
                flags.append(f"{name} band")
        if not targets["bounce"][0] <= sec["bounce"] <= targets["bounce"][1]:
            flags.append(f"{name} bounce")
    intro = report.get("intro_per_bar_db") or []
    if intro and intro[-1] - intro[0] < targets["intro_growth_db"]:
        flags.append("intro growth")
    return flags


def _report(t: dict, off: bool = False) -> dict:
    mid = lambda r: (r[0] + r[1]) / 2
    bands = [b + (8.0 if off and i == 0 else 0.0) for i, b in enumerate(t["drop_bands"])]
    intro = [-30.0, -30.0 + t["intro_growth_db"] + 2] if not off else [-12.0, -12.0]
    return {"total": {"lufs": mid(t["lufs"]) + (5 if off else 0), "true_peak_db": t["true_peak_db"] - 0.2 + (2 if off else 0)},
            "duration_s": 120.0,
            "sections": {"drop1": {"lufs": mid(t["lufs"]), "bands": bands, "bounce": mid(t["bounce"]) + (30 if off else 0)}},
            "per_bar_db": [-20.0] * 8, "intro_per_bar_db": intro, "correlation": 0.9, "side_below_150_db": -25.0,
            "tail_after_end_s": 1.5, "flags": []}


@pytest.mark.parametrize("gid", sorted(EXPECTED_GENRES))
def test_targets_work_with_check_targets(gid):
    from roccia_music.measure import report as rep
    t = genres.get(gid)["targets"]
    assert _mock_check_targets(_report(t), t) == []
    assert len(_mock_check_targets(_report(t, off=True), t)) >= 4
    try:
        good, bad = rep.check_targets(_report(t), t), rep.check_targets(_report(t, off=True), t)
    except NotImplementedYet:
        pytest.skip("measure.report.check_targets not implemented yet (package A); mock contract checked above")
    assert isinstance(good, list) and all(isinstance(f, str) for f in good)
    assert len(bad) > len(good)


# ---------------------------------------------------------------- skill files

def test_skill_frontmatter_and_length():
    text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
    assert len(text.splitlines()) < 500
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    assert m, "SKILL.md must start with YAML frontmatter"
    fm = dict(line.split(":", 1) for line in m.group(1).splitlines() if ":" in line)
    assert fm["name"].strip() == "roccia-music" == SKILL.name
    desc = fm["description"].strip()
    assert 50 < len(desc) <= 1024 and "<" not in desc and ">" not in desc


def test_references_written():
    topics = set(loader.method_topics())
    assert METHOD_TOPICS <= topics
    for t in topics:
        text = loader.read(f"references/{t}.md")
        assert "Placeholder" not in text and len(text) > 1500, t


def _skill_markdown() -> dict[Path, str]:
    return {p: p.read_text(encoding="utf-8") for p in SKILL.rglob("*.md")}


def test_every_tool_named_in_the_skill_exists():
    names = {t.name for t in asyncio.run(_server().list_tools())}
    called = set()
    for text in _skill_markdown().values():
        called |= set(re.findall(r"(?<![\w.])([a-z][a-z0-9_]*)\(", text))
    called -= {"log2"}                                  # math in prose
    missing = sorted(c for c in called if c not in names)
    assert not missing, f"the skill names tools that do not exist: {missing}"
    for core in ("guide", "render", "measure_mix", "export_track", "sound_listen", "sounds_search"):
        assert core in called


def test_genre_json_files_are_plain_json():
    for p in genres.genres_dir().glob("*.json"):
        json.loads(p.read_text(encoding="utf-8"))


# ---------------------------------------------------------------- privacy

FORBIDDEN = ["trillium", "radixnt", "sonatina", "musicradar", "sampleradar", "voxengo", "discord",
             "virtual playing orchestra"]
# built from pieces so that a repo-wide grep for home folders does not match this test itself
HOME_PATH = re.compile("|".join(["/" + "users/[a-z]", "/" + "home/[a-z]", r"[a-z]:\\" + "users" + r"\\"]))


def _private_words() -> list[str]:
    """Extra private words (project/track titles, names) from a file OUTSIDE the repo, one per line."""
    f = os.environ.get("ROCCIA_PRIVATE_WORDS_FILE")
    if not f or not Path(f).is_file():
        return []
    return [w.strip().lower() for w in Path(f).read_text(encoding="utf-8").splitlines() if w.strip()]


def test_no_private_words_in_skill():
    words = FORBIDDEN + _private_words()
    hits = []
    for p in SKILL.rglob("*"):
        if not p.is_file():
            continue
        low = p.read_text(encoding="utf-8", errors="ignore").lower()
        hits += [f"{p.name}: {w}" for w in words if re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", low)]
        if HOME_PATH.search(low):
            hits.append(f"{p.name}: home path")
    assert not hits, hits


# ---------------------------------------------------------------- guide, resources, prompts

def test_guide_topics():
    assert "Roccia MCP" in guide_text("start")["text"]
    for t in METHOD_TOPICS:
        assert guide_text(t)["text"].strip()
    g = guide_text("genres")
    assert len(g["genres"]) >= 12 and "hardtekk" in g["text"]
    r = guide_text("genre:rawstyle")
    assert r["topic"] == "genre:hardstyle" and r["template"]["id"] == "hardstyle" and "```json" not in r["text"]
    assert guide_text("neurofunk")["topic"] == "genre:neurofunk"


def test_guide_tool_errors_are_dicts():
    async def run():
        s = _server()
        ok = await s.call_tool("guide", {"topic": "quality"})
        bad = await s.call_tool("guide", {"topic": "no-such-topic"})
        return ok, bad
    ok, bad = asyncio.run(run())
    assert json.loads(ok.content[0].text)["ok"] is True
    b = json.loads(bad.content[0].text)
    assert b["ok"] is False and "topics" in b["hint"]


def test_resources_registered_and_readable():
    expected = {"roccia://skill", "roccia://genres", "roccia://docs/arrangement-format", "roccia://docs/fx",
                "roccia://docs/synth-recipes"}
    expected |= {f"roccia://method/{t}" for t in loader.method_topics()}
    expected |= {f"roccia://genres/{g}" for g in EXPECTED_GENRES}

    async def run():
        s = _server()
        uris = {str(r.uri) for r in await s.list_resources()}
        texts = {u: await s.read_resource(u) for u in expected & uris}
        return uris, texts
    uris, texts = asyncio.run(run())
    assert expected <= uris, expected - uris
    for u, contents in texts.items():
        assert contents and len(contents[0].content) > 200, u


def test_prompts_registered_and_render():
    from roccia_music.server import INSTRUCTIONS
    from roccia_music.studio.guide import STUDIO_INSTRUCTIONS
    from roccia_music.tool_briefs import LANGUAGE_RULE

    args = {"start": {"language": "it"}, "voice_idea": {"title": "夜の雨", "language": "pt-BR"},
            "make_track": {"idea": "a dark beat", "genre": "hardtekk"},
            "research_reference": {"path": "ref.wav"}, "sound_casting": {"role": "kick", "genre": "hardtekk"},
            "review_mix": {"render_dir": "renders/v1"}}

    async def run():
        s = _server()
        names = {p.name for p in await s.list_prompts()}
        out = {n: await s.get_prompt(n, a) for n, a in args.items() if n in names}
        return names, out
    names, out = asyncio.run(run())
    assert set(args) <= names
    for n, res in out.items():
        assert res.messages and len(res.messages[0].content.text) > 80, n
        assert LANGUAGE_RULE in res.messages[0].content.text
    assert LANGUAGE_RULE in INSTRUCTIONS and LANGUAGE_RULE in STUDIO_INSTRUCTIONS
    assert " it" in out["start"].messages[0].content.text
    assert all(value in out["voice_idea"].messages[0].content.text for value in ("pt-BR", "夜の雨"))


def test_one_render_rule_everywhere():
    """Render on request, slowed only if asked: no text may ask for a render or a slowed version on its own."""
    from roccia_music.server import INSTRUCTIONS, build_server
    from roccia_music.studio import guide
    server = build_server()
    tools = {t.name: t.description for t in asyncio.run(server.list_tools())}
    prompt = asyncio.run(server.get_prompt("make_track", {"idea": "a beat"})).messages[0].content.text
    read = {n: (SKILL / n).read_text(encoding="utf-8") for n in ("SKILL.md", "references/method.md", "references/delivery.md")}
    texts = {**read, "instructions": INSTRUCTIONS, "studio": guide.STUDIO_INSTRUCTIONS, "make_track": prompt}
    for name, text in texts.items():
        flat = " ".join(text.replace("**", "").split()).lower()
        assert re.search(r"only (when|on|if)[^.]{0,40}(ask|request)", flat), name
        assert re.search(r"slowed[^.]{0,60}only (if|when) (they )?ask|slowed[^.]{0,40}\(?(only )?if asked", flat), name
    assert "normal + slowed" not in tools["guide"] and "only when" in tools["guide"]
    assert "studio_requests(action='done'" in guide._text(None, "/x", None, True, {}, 0, [])
