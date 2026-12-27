"""Both Studio entry points derive the same short review from one temporary project."""
import asyncio
import hashlib
import json

import numpy as np
import pytest
import soundfile as sf

from roccia_music.core.errors import RocciaError
from roccia_music.engine import voice_plugins
from roccia_music.server import build_server
from roccia_music.studio import diagnosis, folder, mix_review
from roccia_music.studio.api import ApiError, Studio
from roccia_music.studio.multiverse import _hash


@pytest.fixture()
def song(tmp_path, monkeypatch):
    root = tmp_path / "studio"
    project = root / "progetti" / "test"
    project.mkdir(parents=True)
    (project / "project.json").write_text('{"schema":"roccia.project/1"}')
    score = folder.empty_arrangement("Prova", 120)
    score.update(sections={"Strofa": [1, 2]}, tracks=[
        dict(id=name, bus=bus, stem=name + ".wav", parts=[{"from": 1, "to": 2, "offset_s": 1}])
        for name, bus in (("kick", "drums"), ("sub", "bass"))])
    score["meta"]["roccia_locks"] = {"sub": ["gain"]}
    folder.write_new_version(project, score)
    for name in ("kick", "sub"):
        sf.write(project / (name + ".wav"), np.sin(2 * np.pi * 60 * np.arange(3 * 24000) / 24000) * .2, 24000)
    monkeypatch.setattr(voice_plugins, "locate", lambda _name: None)
    return Studio(root, True), project, project / "arrangements" / "v1.json"


def request(song, **overrides):
    studio, _, path = song
    body = dict(p="progetti/test", versione="v1", sha256=hashlib.sha256(path.read_bytes()).hexdigest())
    body.update(overrides)
    code, report = studio.dispatch("POST", "/api/diagnosi", {}, json.dumps(body).encode())
    assert code == 200
    return report


def test_browser_is_read_only_mcp_publication_identical(song):
    studio, project, path = song
    original = path.read_bytes()
    before = {p: p.stat().st_mtime_ns for p in studio.root.rglob("*")}
    report = request(song)
    assert report["schema"] == mix_review.SCHEMA and report["version"] == "v1"
    assert report["sha256"] == hashlib.sha256(original).hexdigest()
    assert report["render"] == {"status": "missing"}
    assert report["coverage"] == dict(active=2, measured=2, limited=False, windows=1)
    issue, = report["issues"]
    assert issue["code"] == "kick_bass" and issue["tracks"] == ["kick", "sub"]
    assert issue["section"] == "Strofa" and issue["seconds"] == [2, 4] and issue["bars"] == [1, 2]
    assert issue["overlap_ms"] == 2000 and issue["band_hz"] == [35, 75]
    assert issue["protected"] and issue["holds"] == {"sub": "Controlli bloccati"}
    assert str(project) not in json.dumps(report, allow_nan=False)
    assert not diagnosis.diagnose(project, "v1")["published"]
    assert before == {p: p.stat().st_mtime_ns for p in studio.root.rglob("*")}
    args = {"project_dir": str(project), "version": "v1", "publish": True}
    result = asyncio.run(build_server().call_tool("studio_diagnose", args)).structured_content
    assert result["ok"] and result["published"] and result["review_file"] == ".studio/diagnosi/v1.json"
    dest = project / result["review_file"]
    assert json.loads(dest.read_bytes()) == report == result["review"]
    assert dest.read_bytes().endswith(b"\n")
    # New bytes for the same score must cause a fresh identity, including whitespace-only edits.
    path.write_bytes(original + b"\n")
    updated = diagnosis.diagnose(project, "v1", publish=True)
    assert updated["review"]["sha256"] != report["sha256"]
    assert json.loads(dest.read_bytes()) == updated["review"]
    assert list(dest.parent.iterdir()) == [dest]
    assert path.read_bytes() == original + b"\n"


@pytest.mark.parametrize(("params", "expected"), [
    ({"versione": "../v1"}, 400), ({"versione": "live"}, 400), ({"sha256": ""}, 400), ({"sha256": "0"*64}, 409),
    ({"p": "../elsewhere"}, 403), ({"versione": "v2"}, 404), ({"publish": True}, 400), ({"file": "x.wav"}, 400)
])
def test_bad_input_rejected_before_sampling(song, monkeypatch, params, expected):
    monkeypatch.setattr(diagnosis, "_source", lambda *_args: pytest.fail("No source reads"))
    with pytest.raises(ApiError) as err:
        request(song, **params)
    assert err.value.status == expected


def test_rescan_on_change_during_analysis(song, monkeypatch):
    _, project, path = song
    original = diagnosis._context

    def change(*args):
        path.write_bytes(path.read_bytes() + b" ")
        return original(*args)

    monkeypatch.setattr(diagnosis, "_context", change)
    with pytest.raises(ApiError) as err:
        request(song)
    assert err.value.status == 409
    with pytest.raises(mix_review.Changed):
        diagnosis.diagnose(project, "v1", publish=True)
    assert not (project / ".studio").exists()


def test_server_escapes_and_unsafe_sources(song, tmp_path, monkeypatch):
    studio, project, path = song
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (studio.root / "other").symlink_to(elsewhere)
    with pytest.raises(ApiError) as err:
        request(song, p="other")
    assert err.value.status == 403
    outside = elsewhere / "other.wav"
    outside.write_bytes((project / "kick.wav").read_bytes())
    (project / "sub.wav").unlink()
    (project / "sub.wav").symlink_to(outside)
    score = json.loads(path.read_bytes())
    score["tracks"][0]["stem"] = str(outside)
    path.write_text(json.dumps(score))
    monkeypatch.setattr(diagnosis, "_excerpt", lambda *_args: pytest.fail("No escaped source reads"))
    result = request(song)
    assert result["issues"][0]["code"] == "unavailable"
    assert result["coverage"]["limited"] and result["coverage"]["measured"] == 0
    assert str(outside) not in json.dumps(result)
    path.rename(elsewhere / "v1.json")
    path.symlink_to(elsewhere / "v1.json")
    with pytest.raises(ApiError) as err:
        request(song)
    assert err.value.status in (403, 422)


def test_no_scoped_publication_or_clobber(song, tmp_path):
    _, project, _ = song
    with pytest.raises(RocciaError):
        diagnosis.diagnose(project, "v1", tracks=["sub"], publish=True)
    other = tmp_path / "other"
    other.mkdir()
    directory = project / ".studio"
    directory.symlink_to(other)
    with pytest.raises(RocciaError):
        diagnosis.diagnose(project, "v1", publish=True)
    assert not list(other.iterdir())
    directory.unlink()
    report = directory / "diagnosi" / "v1.json"
    report.parent.mkdir(parents=True)
    report.write_text("custom file")
    with pytest.raises(RocciaError):
        diagnosis.diagnose(project, "v1", publish=True)
    assert report.read_text() == "custom file"


def test_priorities_source_location_and_matching_master(song):
    _, project, path = song
    target = project / "renders/v1/report.json"
    target.parent.mkdir(parents=True)
    sf.write(project / "kick.wav", np.ones(3 * 24000), 24000)
    data = dict(schema="roccia.render/1", variant="normal", master=dict(lufs=-14, true_peak_db=-.2),
                measurements=dict(phone=dict(mono_vs_stereo_db=-6), correlation=.1, side_below_150_db=-15),
                arrangement_fingerprint=_hash(json.loads(path.read_bytes())))
    target.write_text(json.dumps(data))
    result = request(song)
    assert result["render"]["status"] == "matched_score" and result["render"]["lufs"] == -14
    assert [issue["code"] for issue in result["issues"]] == ["above_ceiling", "mono_loss", "possible_clipping"]
    assert result["issues"][0]["tracks"] == [] and result["issues"][0]["seconds"] is None
    local = result["issues"][2]
    assert local["tracks"] == ["kick"] and local["seconds"] == [2, 4] and local["bars"] == [1, 2]
    data["arrangement_fingerprint"] = "stale"
    target.write_text(json.dumps(data))
    assert request(song)["render"] == {"status": "stale_score"}
