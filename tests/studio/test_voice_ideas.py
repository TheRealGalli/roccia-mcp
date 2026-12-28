"""Storage, routes and the MCP tool of the beat described by voice. The ear, the style and the draft are faked here."""
from __future__ import annotations

import io
import json
import sys
import types

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.engine.project import new_project
from roccia_music.studio import voice_ideas as V
from roccia_music.studio.api import ApiError, Studio
from roccia_music.studio.folder import create_layout, empty_arrangement

CLICK = {"click_bpm": 92, "count_in_beats": 4, "first_beat_s": .5}


def wav(seconds=1., rate=48000, level=.1):
    data = io.BytesIO()
    sf.write(data, level * np.sin(np.arange(round(seconds * rate)) * .05), rate, format="WAV")
    return data.getvalue()


@pytest.fixture
def studio(tmp_path, monkeypatch):
    monkeypatch.setenv("ROCCIA_STUDIO_CONFIG_DIR", str(tmp_path / "cfg"))
    monkeypatch.setenv("ROCCIA_MUSIC_HOME", str(tmp_path / "home"))
    monkeypatch.setenv("ROCCIA_STUDIO_PORT", "0")
    root = tmp_path / "Roccia MCP"
    create_layout(root)
    monkeypatch.setenv("ROCCIA_STUDIO_DIR", str(root))
    return Studio(root, True)


@pytest.fixture
def project(studio):
    from pathlib import Path
    return Path(new_project("Città di notte", str(studio.root / "progetti"))["project_dir"])


@pytest.fixture
def ear(monkeypatch):
    calls = []

    def listen(path, **kw):
        calls.append(kw)
        return {"schema": "roccia.voice-idea/1", "tempo": {"bpm": kw["bpm"] or 90}, "words": {"text": "cupa"},
                "segments": [] if path.endswith("idea-9.wav") else [{"id": 1, "kind": "speech"}]}

    def draft(report, *, title, genre, bpm, key, bars, choices):
        if choices:
            calls.append({"choices": choices})
        arr = empty_arrangement(title, bpm or report["tempo"]["bpm"], key or "A minor", genre or "boom-bap")
        arr["bars"], arr["end"]["bar"] = bars, bars
        del arr["meta"]
        arr["tracks"][0]["parts"] = [{"hits": [[0, 0, 1.0], [0, 8, .8]]}]
        return {"arrangement": arr, "from_voice": ["kick"], "added": [], "assumptions": [], "next": []}

    for name, attrs in (("roccia_music.research.voice_idea", {"listen": listen}),
                        ("roccia_music.method.voice_style", {"style_from": lambda r: {"candidates": []}}),
                        ("roccia_music.studio.voice_draft", {"draft": draft})):
        module = types.ModuleType(name)
        module.__dict__.update(attrs)
        monkeypatch.setitem(sys.modules, name, module)
        parent, leaf = name.rsplit(".", 1)
        monkeypatch.setattr(sys.modules[parent], leaf, module, raising=False) if parent in sys.modules else None
    return calls


def send(studio, method, path, query=None, body=None):
    raw = body if isinstance(body, bytes) else json.dumps(body or {}).encode()
    return studio.dispatch(method, path, query or {}, raw)[1]


def test_recordings_keep_their_bytes_and_never_reuse_a_number(project):
    first, second = wav(1), wav(2)
    assert V.store(project, first)["file"] == "references/idea-1.wav"
    row = V.store(project, second, CLICK)
    assert row == {"n": 2, "file": "references/idea-2.wav", "durata_s": 2.0}
    assert (project / "references/idea-1.wav").read_bytes() == first
    assert not (project / "references/idea-1.click.json").exists()
    assert json.loads((project / "references/idea-2.click.json").read_text()) == CLICK
    assert [(r["n"], r["durata_s"], r["analisi"]) for r in V.listing(project)] == [(1, 1.0, None), (2, 2.0, None)]
    (project / "references/idea-2.wav").unlink()
    assert V.store(project, first)["n"] == 3   # the click of a deleted recording must not attach to another one
    assert not list((project / "references").glob(".idea-*"))


def test_unusable_recordings_and_clicks_are_refused(project, monkeypatch):
    for data in (b"", b"not audio", wav(0)):
        with pytest.raises(RocciaError):
            V.store(project, data)
    for click in ({"click_bpm": 5}, {"click_bpm": "x"}, {"click_bpm": float("nan")}, {"count_in_beats": 4}, [1]):
        with pytest.raises(RocciaError, match="click"):
            V.store(project, wav(), click)
    monkeypatch.setattr(V, "MAX_SECONDS", 1)
    with pytest.raises(RocciaError, match="minutes"):
        V.store(project, wav(4, 8000))
    assert V.numbers(project) == []


def test_a_memo_from_elsewhere_is_imported_once(project, tmp_path):
    memo = tmp_path / "Memo vocale.flac"
    sf.write(memo, np.column_stack([np.linspace(-.2, .2, 44100)] * 2), 44100)
    assert V.import_file(project, str(memo)) == V.import_file(project, str(memo)) == 1
    info = sf.info(str(project / "references/idea-1.wav"))
    assert (info.samplerate, info.channels) == (48000, 1)
    assert V.import_file(project, "references/idea-1.wav") == 1
    with pytest.raises(RocciaError, match="not found"):
        V.import_file(project, str(tmp_path / "missing.m4a"))
    (tmp_path / "fake.mp3").write_bytes(b"nope")
    with pytest.raises(RocciaError, match="Cannot read"):
        V.import_file(project, str(tmp_path / "fake.mp3"))


def test_listening_is_cached_and_a_correction_reuses_the_words(project, ear):
    V.store(project, wav(), CLICK)
    first = V.voice_idea(str(project))
    assert first["idea"] == 1 and not first["cached"] and ear[0]["click"] == CLICK and ear[0]["reuse"] is None
    assert V.voice_idea(str(project))["cached"] and len(ear) == 1
    assert V.voice_idea(str(project), bpm=140)["report"]["tempo"]["bpm"] == 140
    assert ear[1]["reuse"]["words"]["text"] == "cupa"
    V.voice_idea(str(project), bpm=140, again=True)
    assert ear[2]["reuse"] is None
    (project / "references/idea-1.wav").write_bytes(wav(3))   # replaced by hand: the old report no longer applies
    assert V.saved(project, 1) is None


def test_draft_previews_then_appends_versions(project, ear):
    V.store(project, wav())
    preview = V.voice_idea(str(project), "draft", bpm=100)
    assert not preview["saved"] and preview["bpm"] == 100 and not list((project / "arrangements").glob("*.json"))
    done = V.voice_idea(str(project), "draft", bpm=100, save=True)
    arr = json.loads((project / "arrangements/v1.json").read_text())
    assert done["version"] == "v1" and "studio" not in arr["meta"]
    assert arr["meta"]["voice_idea"] == {"file": "references/idea-1.wav", "report": "references/idea-1.json"}
    assert (project / "compose/notes.mid").is_file()
    meta = json.loads((project / "project.json").read_text())
    assert (meta["bpm"], meta["genre"], meta["title"]) == (100, "boom-bap", "Città di notte")
    variation = V.voice_idea(str(project), "draft", save=True)
    assert variation["version"] == "v2"
    assert variation["variant"] == {**done["variant"], "revision": 2}
    assert json.loads((project / "project.json").read_text())["bpm"] == 100
    meta["genre"] = "musica strana mia"                       # free text in the project: the style comes from the voice
    (project / "project.json").write_text(json.dumps(meta))
    assert V.voice_idea(str(project), "draft")["genre"] == "boom-bap"
    (project / "arrangements/live.json").write_text("{}")
    with pytest.raises(RocciaError, match="live draft"):
        V.voice_idea(str(project), "draft", save=True)


def test_silence_is_not_an_idea(project, ear):
    (project / "references/idea-9.wav").write_bytes(wav())
    assert "microphone" in V.voice_idea(str(project), idea=9)["next"]
    assert "idea=9" in V.voice_idea(str(project), idea=9)["next"]
    with pytest.raises(RocciaError, match="No words, tune or rhythm"):
        V.voice_idea(str(project), "draft", idea=9)
    assert V.voice_idea(str(project), "draft", idea=9, genre="trap")["genre"] == "trap"
    assert not V.voice_idea(str(project), "draft", idea=9, choices={"text": "una base lenta"})["saved"]


def test_silent_wav_with_click_never_suggests_a_draft(project):
    V.store(project, wav(level=0), CLICK)
    heard = V.voice_idea(str(project))
    assert heard["report"]["tempo"]["source"] == "click"
    assert "microphone" in heard["next"] and "draft" not in heard["next"]
    with pytest.raises(RocciaError, match="No words"):
        V.voice_idea(str(project), "draft", save=True, choices={"text": " "})
    assert not (project / "arrangements/v1.json").exists()


def test_cached_style_respects_grid_without_rewriting_report(project):
    V.store(project, wav(level=0), CLICK)
    V.analyse(project)
    path = project / "references/idea-1.json"
    old = json.loads(path.read_text())
    old["analisi"]["segments"] = [{"id": 1, "kind": "speech"}]
    old["analisi"]["words"]["text"] = "Una trap a 140 bpm"
    old["stile"] = {"spoken": {"bpm": 140}, "candidates": []}
    path.write_text(json.dumps(old))
    result = V.voice_idea(str(project))
    assert result["cached"] and "92 BPM" in str(result["style"]["candidates"])
    assert json.loads(path.read_text()) == old


def test_noise_without_transcription_cannot_write_a_template(project, monkeypatch):
    from roccia_music.research import speech, voice_idea

    def offline(*args):
        raise RocciaError("No local model")

    monkeypatch.setattr(voice_idea, "_transcribe", offline)
    monkeypatch.setattr(speech, "model_ready", lambda: False)
    samples = np.zeros(32000)
    samples[9000:20200] = np.random.default_rng(42).normal(0, .02, 11200)
    data = io.BytesIO()
    sf.write(data, samples, 16000, format="WAV")
    V.store(project, data.getvalue())
    heard = V.voice_idea(str(project))
    assert heard["report"]["segments"] and not heard["report"]["words"]["available"]
    assert "again=true" in heard["next"] and "save=true" not in heard["next"]
    before = (project / "project.json").read_bytes()
    with pytest.raises(RocciaError, match="No words, tune or rhythm") as exc:
        V.voice_idea(str(project), "draft", save=True, bpm=100)
    assert "again=true" in exc.value.hint
    assert (project / "project.json").read_bytes() == before
    assert (project / "references/idea-1.wav").read_bytes() == data.getvalue()
    assert not list((project / "arrangements").glob("*.json")) and not (project / "compose/notes.mid").exists()


def test_listen_keeps_the_selected_take_and_previews_first(project, ear):
    V.store(project, wav())
    V.store(project, wav(2))
    answer = V.voice_idea(str(project), idea=1)
    assert "idea=1" in answer["next"] and "save=false" in answer["next"]


def test_retry_for_weak_parts_but_never_lose_a_valid_take():
    report = {"segments": [{"id": 1, "kind": "unclear"}], "words": {"text": ""}}
    assert "twice" in V._retry_hint(report, 1)
    report["melodies"] = [{"notes": [[0, 60, 1]], "confidence": .24}]
    report["drums"] = [{"hits": [[0, "kick", .7, .2]], "pattern16": {"kick": ["x..."]}, "confidence": .6}]
    assert V._retry_hint(report, 1)
    report["melodies"][0]["confidence"] = .9
    assert V._retry_hint(report, 1) is None
    report["melodies"] = []
    del report["drums"][0]["hits"]
    assert V._retry_hint(report, 1) is None


def test_tool_errors_tell_what_to_do(project):
    with pytest.raises(RocciaError) as e:
        V.voice_idea(str(project))
    assert "open" in e.value.hint
    for kw in ({"action": "x"}, {"bpm": 5}, {"idea": 4}):
        with pytest.raises(RocciaError):
            V.voice_idea(str(project), **kw)


def test_recorder_link_opens_the_project(project, studio):
    from roccia_music.studio.guide import stop_here
    try:
        link = V.voice_idea(str(project), "open")
        assert link["url"].endswith("&idea=progetti/citta-di-notte") and "/?k=" in link["url"]
        outside = new_project("Altrove", str(studio.root.parent))["project_dir"]
        with pytest.raises(RocciaError, match="another folder"):
            V.voice_idea(outside, "open")
    finally:
        stop_here()


def test_routes_record_listen_and_build(studio, project, ear):
    p = "progetti/citta-di-notte"
    before = send(studio, "GET", "/api/cambiamenti")["token"]
    assert send(studio, "POST", "/api/idea", {"p": p, "click": json.dumps(CLICK)}, wav(2)) == {
        "n": 1, "file": "references/idea-1.wav", "durata_s": 2.0}
    changed = send(studio, "GET", "/api/cambiamenti", {"dopo": before})["cambiati"]
    assert f"{p}/references/idea-1.wav" in changed
    job = send(studio, "POST", "/api/idea/ascolta", body={"p": p, "n": 1, "bpm": 95})
    studio.jobs.wait(10)
    done = studio.jobs.get(job["id"])
    assert done["tipo"] == "idea" and done["stato"] == "fatto" and done["risultato"]["analisi"]["tempo"]["bpm"] == 95
    assert send(studio, "GET", "/api/idee", {"p": p})["idee"][0]["analisi"]["tempo"]["bpm"] == 95
    built = send(studio, "POST", "/api/idea/bozza", body={"p": p, "n": 1, "genere": "trap", "ruoli": {"2": "bass"}})
    assert ear[-1] == {"choices": {"roles": {"2": "bass"}}}
    assert built["versione"] == "v1" and built["bozza"]["genre"] == "trap" and built["bozza"]["bpm"] == 95
    assert send(studio, "GET", "/api/progetto", {"p": p})["ultima"] == "v1"


@pytest.mark.parametrize("path,query,body,status", [
    ("/api/idea", {"p": "../x"}, wav(), 403), ("/api/idea", {"p": "progetti/no"}, wav(), 404),
    ("/api/idea", {"p": "progetti/citta-di-notte"}, b"", 400),
    ("/api/idea", {"p": "progetti/citta-di-notte", "click": "{"}, wav(), 400),
    ("/api/idea/ascolta", {}, {"p": "progetti/citta-di-notte", "n": "1"}, 400),
    ("/api/idea/ascolta", {}, {"p": "progetti/citta-di-notte", "n": 1, "bpm": 5}, 400),
    ("/api/idea/ascolta", {}, {"p": "progetti/citta-di-notte", "n": 1, "tonalita": "Z"}, 400),
    ("/api/idea/bozza", {}, {"p": "progetti/citta-di-notte", "n": 1, "ruoli": {"1": "drums"}}, 400),
    ("/api/idea/bozza", {}, {"p": "progetti/citta-di-notte", "n": 1}, 409)])
def test_routes_refuse_bad_input(studio, project, path, query, body, status):
    with pytest.raises(ApiError) as e:
        send(studio, "POST", path, query, body)
    assert e.value.status == status


def test_linked_references_are_refused(project, tmp_path):
    (project / "references").rmdir()
    (project / "references").symlink_to(tmp_path)
    with pytest.raises(RocciaError, match="local references"):
        V.store(project, wav())


def test_compressed_memo_checks_duration_before_decoding_and_preserves_inverted_stereo(project, tmp_path, monkeypatch):
    from roccia_music.research import voice_idea
    memo = tmp_path / "stereo.flac"
    x = np.arange(44100) / 44100
    sf.write(memo, np.column_stack((x, -x)), 44100)
    n = V.import_file(project, str(memo))
    mono, sr = sf.read(project / f"references/idea-{n}.wav")
    assert sr == 48000 and mono.max() > .8

    monkeypatch.setattr(voice_idea, "MAX_SECONDS", 1)
    sf.write(memo, np.zeros(3 * 44100), 44100)
    monkeypatch.setattr(sf.SoundFile, "read", lambda *a, **k: pytest.fail("overlong memo was decoded"))
    with pytest.raises(RocciaError, match="minutes"):
        V.import_file(project, str(memo))
    assert V.numbers(project) == [1]


def test_draft_respects_forced_transcription_and_click_corrections(project, ear):
    V.store(project, wav(), CLICK)
    V.voice_idea(str(project), "draft", language="it")
    assert ear[-1]["language"] == "it"
    V.voice_idea(str(project), "draft")
    assert len(ear) == 1
    V.voice_idea(str(project), "draft", again=True)
    assert len(ear) == 2 and ear[-1]["reuse"] is None
    (project / "references/idea-1.click.json").write_text(json.dumps({**CLICK, "click_bpm": 111}))
    V.voice_idea(str(project), "draft")
    assert len(ear) == 3 and ear[-1]["click"]["click_bpm"] == 111 and ear[-1]["reuse"]


def test_bad_cache_is_rebuilt_and_metadata_failure_does_not_duplicate_a_saved_draft(project, ear, monkeypatch):
    V.store(project, wav())
    V.voice_idea(str(project))
    path = project / "references/idea-1.json"
    old = json.loads(path.read_text())
    del old["richiesta"]
    path.write_text(json.dumps(old))

    def fail(*args):
        raise OSError("permission denied")

    monkeypatch.setattr(V, "_remember", fail)
    result = V.voice_idea(str(project), "draft", save=True)
    assert len(ear) == 2 and result["saved"] and result["version"] == "v1"
    assert (project / "arrangements/v1.json").is_file() and "project.json" in result["warnings"][-1]


def test_cached_missing_words_are_retried_after_model_install(project, ear, monkeypatch):
    from roccia_music.research import speech
    V.store(project, wav())
    V.analyse(project)
    path = project / "references/idea-1.json"
    old = json.loads(path.read_text())
    old["analisi"]["words"] = {"available": False}
    path.write_text(json.dumps(old))
    monkeypatch.setattr(speech, "model_ready", lambda: False)
    assert V.analyse(project)["cached"]
    monkeypatch.setattr(speech, "model_ready", lambda: True)
    assert not V.analyse(project)["cached"] and len(ear) == 2


def test_replaced_recording_during_analysis_never_publishes_stale_report_or_score(project, ear, monkeypatch):
    V.store(project, wav())
    module = sys.modules["roccia_music.research.voice_idea"]
    listen = module.listen

    def replace(path, **kw):
        (project / "references/idea-1.wav").write_bytes(wav(2))
        return listen(path, **kw)

    monkeypatch.setattr(module, "listen", replace)
    with pytest.raises(RocciaError, match="changed during analysis"):
        V.voice_idea(str(project), "draft", save=True)
    assert not (project / "references/idea-1.json").exists() and not (project / "arrangements/v1.json").exists()


def test_rename_saved_idea_keeps_folder_metadata_and_audio(project):
    old = json.loads((project / "project.json").read_text())
    args = dict(action="rename", title="Pioggia", expected_title=old["title"], idea=1)
    with pytest.raises(RocciaError):
        V.voice_idea(str(project), **args)
    sound = wav()
    V.store(project, sound)
    result = V.voice_idea(str(project), **args)
    assert result == {"project_dir": str(project), "title": "Pioggia", "idea": 1}
    with pytest.raises(RocciaError):
        V.voice_idea(str(project), **{**args, "title": "Obsoleto"})
    for version in ("live.json", "v1.json"):
        path = project / "arrangements" / version
        path.write_text("{}")
        with pytest.raises(RocciaError):
            V.voice_idea(str(project), action="rename", expected_title="Pioggia", title="Altro")
        path.unlink()
    assert json.loads((project / "project.json").read_text()) == {**old, "title": "Pioggia"}
    assert (project / "references/idea-1.wav").read_bytes() == sound
