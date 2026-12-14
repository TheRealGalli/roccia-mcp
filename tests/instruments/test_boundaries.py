"""Acceptance 7B.7: no module of package B imports engine/ or sounds/ internals other than sounds.index.resolve/info."""
import ast
import os
import re
from pathlib import Path

import roccia_music

PKG = Path(roccia_music.__file__).parent
B = ["instruments", "synth", "fx", "drums"]


def _modules():
    for d in B:
        yield from (PKG / d).rglob("*.py")


def test_b_imports_only_the_agreed_contracts():
    for f in _modules():
        src = f.read_text(encoding="utf-8")
        for node in ast.walk(ast.parse(src)):
            if isinstance(node, ast.ImportFrom):
                mod = node.module or ""
                names = {a.name for a in node.names}
                assert "engine" not in mod.split("."), f"{f}: imports {mod}"
                assert "measure" not in mod.split("."), f"{f}: imports {mod}"
                if mod.endswith("sounds.index") or mod == "sounds.index":
                    assert names <= {"resolve", "info"}, f"{f}: {names}"
                elif "sounds" in mod.split("."):
                    assert names <= {"index"}, f"{f}: imports {names} from {mod}"
            elif isinstance(node, ast.Import):
                for a in node.names:
                    assert "roccia_music.engine" not in a.name and "roccia_music.sounds" not in a.name, f"{f}: {a.name}"
        if re.search(r"from \.\.sounds import index", src):
            used = set(re.findall(r"\bindex\.(\w+)", src))
            assert used <= {"resolve", "info"}, f"{f}: uses index.{used}"


def test_no_private_paths_or_names():
    words = ["/Users/", r"\\Users\\", r"/home/\w", "trillium", "radixnt"]
    extra = os.environ.get("ROCCIA_PRIVATE_WORDS_FILE")
    if extra and Path(extra).is_file():
        words += [re.escape(w.strip()) for w in Path(extra).read_text(encoding="utf-8").splitlines() if w.strip()]
    bad = re.compile("|".join(words), re.I)
    for d in B:
        for f in (PKG / d).rglob("*"):
            if f.is_file() and f.suffix in (".py", ".json"):
                assert not bad.search(f.read_text(encoding="utf-8")), f
    tests = Path(__file__).parents[1]
    for d in B + ["fixtures"]:
        for f in (tests / d).rglob("*"):
            if f.is_file() and f.suffix in (".py", ".sfz", ".json") and f.resolve() != Path(__file__).resolve():
                assert not bad.search(f.read_text(encoding="utf-8")), f
