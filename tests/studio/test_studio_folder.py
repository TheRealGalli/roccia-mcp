"""Roccia Studio folder logic (contract §3, §4): safe paths, project scan, version order, render pairing, snapshots,
the .studio files, the "vuoto" template, Range parsing. Stdlib only, temp folders only."""
import json
import os
import sys
import tempfile
import time
from pathlib import Path

_SRC = Path(__file__).resolve().parents[2] / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

os.environ["ROCCIA_STUDIO_CONFIG_DIR"] = tempfile.mkdtemp(prefix="roccia-studio-cfg-")
os.environ.pop("ROCCIA_STUDIO_DIR", None)

from roccia_music.studio import folder as F  # noqa: E402
from roccia_music.studio.server import parse_range  # noqa: E402


def tmpdir() -> Path:
    return Path(tempfile.mkdtemp(prefix="roccia-studio-f-"))


def proj(d: Path) -> Path:
    d.mkdir(parents=True, exist_ok=True)
    (d / "project.json").write_text(json.dumps({"title": d.name, "bpm": 90}), encoding="utf-8")
    (d / "arrangements").mkdir(exist_ok=True)
    return d


def test_safe_path():
    root = tmpdir()
    assert F.safe_path(root, "progetti/a/arrangements/v1.json") == root / "progetti/a/arrangements/v1.json"
    assert F.safe_path(root, "./progetti//a/") == root / "progetti/a"
    for bad in ["", "  ", "../x", "a/../../x", "/etc/passwd", "~/x", "C:/x", "c:\\x", "a\\..\\..\\x", "a/\x00b", None, 3]:
        try:
            F.safe_path(root, bad)
        except F.PathError:
            continue
        raise AssertionError(f"accepted {bad!r}")
    assert F.inside(root, root / "a/b") and not F.inside(root, root.parent / "x")
    assert F.inside(root, str(root / "a/../b")) and not F.inside(root, str(root / "../x"))


def test_scan_depth_and_skips():
    root = tmpdir()
    proj(root / "progetti/a")
    proj(root / "x/y/z/deep")           # depth 4: found
    proj(root / "x/y/z/w/too-deep")     # depth 5: not
    proj(root / ".nascosta/p")
    proj(root / "interfaccia/p")
    proj(root / "node_modules/p")
    proj(root / ".studio/p")
    (root / "motore/src/roccia_music").mkdir(parents=True)
    proj(root / "motore/fixtures/example")
    proj(root / "progetti/a/parts/inner")   # inside a project: not looked at
    found = sorted(F.rel_of(root, p) for p in F.scan_projects(root))
    assert found == ["progetti/a", "x/y/z/deep"], found


def test_version_order_and_next_name():
    root = tmpdir()
    d = proj(root / "p")
    for n in ["v2", "v10", "v1", "zeta", "alfa"]:
        (d / "arrangements" / f"{n}.json").write_text("{}")
        time.sleep(0.01)
    (d / "arrangements/.hidden.json").write_text("{}")
    (d / "arrangements/notes.txt").write_text("")
    assert F.version_names(d) == ["v1", "v2", "v10", "zeta", "alfa"]     # numbers, then others by date
    assert F.next_version_name(d) == "v11"
    name, path = F.write_new_version(d, {"a": 1})
    assert name == "v11" and json.loads(path.read_text()) == {"a": 1}
    assert F.next_version_name(proj(root / "empty")) == "v1"


def test_render_pairing():
    root = tmpdir()
    d = proj(root / "p")
    for n in ["v1", "v2", "v3"]:
        (d / "arrangements" / f"{n}.json").write_text("{}")
    r = d / "renders"
    (r / "v1").mkdir(parents=True)
    (r / "v1/mix.wav").write_bytes(b"x")
    (r / "old").mkdir()
    (r / "old/mix.mp3").write_bytes(b"x")
    (r / "old/mix.roccia.json").write_text(json.dumps({"arrangement": "C:\\music\\p\\arrangements\\v1.json"}))
    (r / "named").mkdir()
    (r / "named/mix.mp3").write_bytes(b"x")
    (r / "named/mix.roccia.json").write_text(json.dumps({"params": {"arrangement": "/a/b/arrangements/v3.json"}}))
    (r / "empty").mkdir()                       # no mix: ignored
    (r / "empty/mix.roccia.json").write_text(json.dumps({"arrangement": "v2.json"}))
    m = F.renders_by_version(d, ["v1", "v2", "v3"])
    assert m["v1"]["dir"] == "renders/v1"       # the folder named like the version wins
    assert m["v3"]["dir"] == "renders/named" and m["v3"]["mix"] == "renders/named/mix.mp3"
    assert "v2" not in m


def test_requests_state_log_files():
    root = tmpdir()
    F.create_layout(root)
    a = F.add_request(root, "progetti/x", "v1", "uno", {"tracce": ["kick"]})
    b = F.add_request(root, "progetti/x", "v1", "due", None)
    assert a["id"] != b["id"] and b["contesto"] == {}
    assert [r["testo"] for r in F.open_requests(root)] == ["uno", "due"]
    assert F.update_request(root, a["id"], "annullata")["stato"] == "annullata"
    assert [r["testo"] for r in F.open_requests(root)] == ["due"]
    assert F.update_request(root, "nope", "annullata") is None
    s = F.write_state(root, {"vista": "ruota"})
    assert s["schema"] == "roccia.studio.state/1" and s["aggiornato"] and F.read_state(root) == s
    for i in range(30):
        F.append_log(root, {"azione": "versione", "n": i})
    with (root / ".studio/registro.jsonl").open("a") as f:
        f.write("not json\n")
    recent = F.recent_log(root, 5)
    assert [e["n"] for e in recent] == [26, 27, 28, 29]          # the broken line is skipped


def test_snapshot_diff():
    root = tmpdir()
    F.create_layout(root)
    d = proj(root / "progetti/a")
    s0 = F.snapshot(root, [d])
    assert "progetti/a/project.json" in s0 and "LEGGIMI.md" in s0
    (d / "arrangements/v1.json").write_text("{}")
    (d / "parts").mkdir()
    (d / "parts/a.flac").write_bytes(b"x")
    (d / "parts/a.mp3").write_bytes(b"x")          # not watched
    (root / ".studio/stato.json").write_text("{}")
    s1 = F.snapshot(root, [d])
    assert F.diff_snapshots(s0, s1) == [".studio/stato.json", "progetti/a/arrangements/v1.json", "progetti/a/parts/a.flac"]
    assert F.diff_snapshots(s1, s0) == [".studio/stato.json", "progetti/a/arrangements/v1.json", "progetti/a/parts/a.flac"]


def test_layout_and_leggimi_once():
    root = tmpdir() / "Roccia Studio"
    made = F.create_layout(root)
    assert "LEGGIMI.md" in made and (root / "suoni-miei").is_dir() and not (root / "interfaccia").exists()
    (root / "LEGGIMI.md").write_text("cambiato")
    assert F.create_layout(root) == [] and (root / "LEGGIMI.md").read_text() == "cambiato"


def test_vuoto_template_validates_without_packs():
    from roccia_music.engine import arrangement as A
    root = tmpdir()
    a = F.empty_arrangement("prova", 120, "A minor", "trap")
    v = A.validate(A.load(a, str(root)), str(root))
    assert v["errors"] == [], v["errors"]
    assert a["bars"] == 8 and a["meta"]["studio"]["da"] is None
    for _sid, ref, _role in F.STARTER_DRUMS:
        assert os.path.isfile(A.resolve_ref(ref)), ref


def test_unique_names():
    d = tmpdir()
    assert F.unique_file(d, "voce", ".wav").name == "voce.wav"
    (d / "voce.wav").write_bytes(b"")
    (d / "voce-2.roccia.json").write_text("{}")
    assert F.unique_file(d, "voce", ".wav").name == "voce-3.wav"
    assert F.safe_name("Voce Take 1.WAV") == "voce-take-1" and F.safe_name("../../x") == "x" and F.safe_name("") == "senza-nome"


def test_parse_range():
    assert parse_range("bytes=0-99", 1000) == (0, 99)
    assert parse_range("bytes=900-", 1000) == (900, 999)
    assert parse_range("bytes=-100", 1000) == (900, 999)
    assert parse_range("bytes=0-5000", 1000) == (0, 999)
    assert parse_range("bytes=1000-", 1000) == "unsatisfiable"
    assert parse_range("bytes=5-1", 1000) == "unsatisfiable"
    assert parse_range("bytes=0-1,5-6", 1000) is None
    assert parse_range("items=0-1", 1000) is None


if __name__ == "__main__":
    import traceback
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_") and callable(f)]
    failed = []
    for name, fn in tests:
        try:
            fn()
            print(f"ok    {name}")
        except Exception:
            failed.append(name)
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)
