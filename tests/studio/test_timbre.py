"""Forma native note previews. No plugins or audio rendering required."""
import json
import subprocess
from collections import OrderedDict
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from roccia_music.core import plugins
from roccia_music.studio import timbre
from roccia_music.synth import host, presets

NOTE = dict(preset="surge:Leads/Test", note=60, seconds=2, tone=.2, db=3, at=.1)


def _reply(data):
    return SimpleNamespace(returncode=0, stdout="plugin noise\nROCCIA_JSON " + json.dumps(data))


@pytest.fixture
def worker(monkeypatch, tmp_path):
    bundle = tmp_path / "Surge XT.vst3"
    module = bundle / "Contents" / "MacOS" / bundle.stem
    module.parent.mkdir(parents=True)
    module.write_bytes(b"v1")
    source = tmp_path / "Test.fxp"
    source.write_bytes(b"v1")
    monkeypatch.setattr(plugins, "find", lambda name: bundle)
    monkeypatch.setattr(host, "find_surge_patch", lambda patch: source)
    monkeypatch.setattr(presets, "get", lambda name: {"engine": "surge", "layer": {"patch": source.name}})
    monkeypatch.setattr(timbre, "_cache", OrderedDict())
    run = Mock(return_value=_reply({"wav": "YWJj", "knobs": {"a_filter_1_cutoff": .4}}))
    monkeypatch.setattr(subprocess, "run", run)
    return run, source, module


def test_cache_exact_controls_and_no_shared_knob_state(worker):
    run, _, _ = worker
    result = timbre.preview(NOTE)
    result["knobs"].clear()
    assert timbre.preview(dict(NOTE, note="60"))["knobs"] == {"a_filter_1_cutoff": .4}
    assert run.call_count == 1
    for k, v in dict(preset="surge:Leads/Other", note=61, seconds=3, at=.6, tone=-.2, db=2).items():
        assert timbre.preview(dict(NOTE, **{k: v}))
    assert run.call_count == 7


def test_cache_invalidates_on_preset_or_plugin_replacement(worker):
    run, source, module = worker
    assert timbre.preview(NOTE)
    source.write_bytes(b"new preset")
    assert timbre.preview(NOTE)
    module.write_bytes(b"new plugin")
    assert timbre.preview(NOTE)
    assert run.call_count == 3


def test_cache_skips_updates_during_render_and_hits_while_worker_busy(worker):
    run, source, _ = worker

    def update(*args, **kwargs):
        source.write_bytes(b"updated while rendering")
        return run.return_value

    run.side_effect = update
    assert timbre.preview(NOTE)
    assert not timbre._cache
    run.side_effect = None
    assert timbre.preview(NOTE)
    with timbre._slot:
        assert timbre.preview(NOTE)
        assert timbre.preview(dict(NOTE, note=62)) is None
    assert run.call_count == 2


def test_cache_is_bounded_and_refreshes_recent_notes(worker, monkeypatch):
    run, _, _ = worker
    monkeypatch.setattr(timbre, "_MAX_NOTES", 2)
    for n in (60, 61, 60, 62, 60, 61):
        assert timbre.preview(dict(NOTE, note=n))
    assert run.call_count == 4
    monkeypatch.setattr(timbre, "_MAX_WAV_BYTES", 4)
    assert timbre.preview(dict(NOTE, note=64))
    assert len(timbre._cache) == 1


def test_neutral_busy_and_failed_renders_are_never_cached(worker):
    run, _, _ = worker
    assert timbre.preview(dict(NOTE, tone=0, db=0)) is None
    with timbre._slot:
        assert timbre.preview(NOTE) is None
    run.assert_not_called()
    run.side_effect = [subprocess.TimeoutExpired("worker", 1), _reply({}), run.return_value]
    assert timbre.preview(NOTE) is None
    assert timbre.preview(NOTE) is None
    assert timbre.preview(NOTE)
    assert run.call_count == 3


def test_worker_limits_and_restores_parameter_discovery(monkeypatch):
    from pedalboard import _pedalboard

    ignored = set()
    monkeypatch.setattr(_pedalboard, "PARAMETER_NAME_REGEXES_TO_IGNORE", ignored, raising=False)
    with pytest.raises(RuntimeError), timbre._preview_parameters(host.KNOBS["surge"]):
        skip, = ignored
        assert skip.match("B Filter 2 Resonance")
        for label in ("A Filter 1 Cutoff", "A Osc 1 Unison Detune", "A Amp EG Release", "Program"):
            assert not skip.match(label)
        raise RuntimeError("native error")
    assert not ignored
    monkeypatch.delattr(_pedalboard, "PARAMETER_NAME_REGEXES_TO_IGNORE")
    with timbre._preview_parameters(host.KNOBS["dexed"]):
        assert not ignored
