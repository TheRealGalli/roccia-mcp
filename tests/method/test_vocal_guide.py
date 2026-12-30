"""Check the model-facing guide and its worked listening examples against the shipping engine."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.audio import SR
from roccia_music.engine import inserts, vocal_recipes, voice_plugins
from roccia_music.method.mcp_tools import guide_text
from roccia_music.studio import folder, processor_trials
from roccia_music.studio.guide import _text

DOC = Path(__file__).resolve().parents[2] / "docs" / "voce-creativa.md"


def test_vocal_guide_covers_available_recipes_and_mix_checks(monkeypatch):
    monkeypatch.setattr(voice_plugins, "locate", lambda *_: None)
    guide = guide_text("vocals")["text"]
    manual = DOC.read_text(encoding="utf-8")
    for recipe in vocal_recipes.catalog("list")["recipes"]:
        assert recipe["id"] in guide and recipe["id"] in manual
    for term in ('vocal_plugins(recipe="list")', "vocal_finish", "studio_diagnose", "studio_audition",
                 "native_swap", "publish=true", "monitor_gain_db", "duck=false", "save=false",
                 "preview_id", "studio_compare", "studio_masters"):
        assert term in guide and term in manual
    for link in re.findall(r"\]\(([^)]+\.md)\)", manual):
        assert (DOC.parent / link).is_file()
    studio = _text(None, None, "offline", False, {}, 0, [])
    assert "guide(topic='vocals')" in studio and "vocal_plugins(recipe='list')" in studio
    assert "studio_audition" in studio and "publish=true" in studio


def test_documented_combination_uses_blocks_in_order(monkeypatch):
    monkeypatch.setattr(voice_plugins, "locate", lambda *_: None)
    blocks = re.findall(r"`(\w+)\.blocks\.(\w+)`", DOC.read_text(encoding="utf-8"))
    assert [slot for _, slot in blocks] == ["tone", "character", "space"]
    steps = [step for key, slot in blocks for step in vocal_recipes.catalog(key)["blocks"][slot]]
    assert [step["effect"] for step in steps] == ["highpass", "deess", "compressor", "delay"]
    inserts.chain(steps, bpm=112)


def test_documented_vocoder_audition_is_playable(tmp_path, monkeypatch):
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22:
        pytest.skip("Studio processor trials need Node.js 22+")
    monkeypatch.setenv("ROCCIA_MUSIC_NO_LOCK", "1")
    (tmp_path / "project.json").write_text("{}")
    arr = folder.empty_arrangement("Trial", 120)
    arr["tracks"] = [{"id": "voce", "stem": "test.wav", "bus": "voce",
                      "parts": [{"from": 0, "to": 2}]}]
    noise = np.random.default_rng(42).standard_normal(SR * 4)
    sf.write(tmp_path / "test.wav", noise * .035, SR)
    folder.write_new_version(tmp_path, arr)
    saved = tmp_path / "arrangements" / "v1.json"
    original = saved.read_bytes()
    sample, = re.findall(r"```json\n(.*?)\n```", DOC.read_text(encoding="utf-8"), re.S)
    args = json.loads(sample)
    args["project_dir"] = str(tmp_path)
    report = processor_trials.audition(**args)
    assert report["published"] and report["comparable"] == 2, report
    assert all(Path(item["wav"]).is_file() for item in [report["reference"], *report["candidates"]])
    assert saved.read_bytes() == original and not (saved.parent / "v2.json").exists()


def test_vocal_guide_sections_keep_full_reference():
    titles = guide_text("vocals", section="?")["sections"]
    assert "One production pass" in titles
    content = [guide_text("vocals", section=title)["text"] for title in titles]
    assert "".join(content) == guide_text("vocals")["text"]
