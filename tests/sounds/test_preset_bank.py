"""Small synthetic fixtures for the preview pack, no model, plugin or network access."""
from __future__ import annotations

import os
import tempfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import numpy as np

from roccia_music.sounds import ear, index, preset_bank
from roccia_music.sounds.search import search_ex


def _vector(*values):
    x = np.zeros(512, dtype=np.float32)
    x[:len(values)] = values
    return x


def test_silent_register_retries_and_indexes_the_successful_note():
    entry = dict(id="surge:Keys/High", engine="surge", role="keys", category="Keys", name="High", author="Synth")
    silence = np.zeros((2, 4800))
    with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, ROCCIA_MUSIC_NO_LOCK="1"):
        target = Path(d) / "preview.flac"
        with patch.object(preset_bank.recipes, "render", side_effect=[silence, silence, silence + .2]) as render:
            row = preset_bank._render(entry, target)
            assert row["root_midi"] == 72 and row["licence"] == "plugin-render" and target.is_file()
            assert [call.args[1][0][1:] for call in render.call_args_list] == [
                (60, .9, .82), (48, 1.65, .99), (72, 1.65, .99)]
        target.unlink()
        with patch.object(preset_bank.recipes, "render", return_value=silence) as render:
            try:
                preset_bank._render(entry, target)
            except ValueError as exc:
                assert "silent" in str(exc)
            else:
                raise AssertionError("silent patch accepted")
            assert render.call_count == 3 and not target.exists()


def test_only_mpe_retries_quiet_residuals():
    entry = dict(id="surge:3rdparty/LinnStrument MPE/Vox/Quiet", engine="surge",
                 role="pad", category="Vox", name="Quiet", author="Synth")
    residual = np.full((2, 4800), .003)
    with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, ROCCIA_MUSIC_NO_LOCK="1"):
        target = Path(d) / "preview.flac"
        with patch.object(preset_bank.recipes, "render", side_effect=[residual, residual, residual + .2]):
            assert preset_bank._render(entry, target)["root_midi"] == 72
        with patch.object(preset_bank.recipes, "render", side_effect=[residual]):
            assert preset_bank._render(dict(entry, id="surge:Keys/Quiet"), target)["root_midi"] == 60


def test_preview_is_playable_and_resumes_after_clap_failure():
    entry = dict(id="surge:Keys/Blue Piano", engine="surge", role="keys", category="Keys", name="Blue Piano", author="Synth")
    with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, ROCCIA_MUSIC_PACKS=d, ROCCIA_MUSIC_NO_LOCK="1"):
        bank = Path(d) / "presets-v1"
        patchfile = Path(d) / "sample.fxp"
        patchfile.write_bytes(b"fixture")
        sample = np.zeros((2, 4800))
        sample[:, :3600] = .3
        with (patch.object(preset_bank, "_content", return_value=patchfile),
              patch.object(preset_bank.recipes, "render", return_value=sample) as render,
              patch.object(ear, "available", return_value=True), patch.object(ear, "model_ready", return_value=True),
              patch.object(ear, "embed_audio", side_effect=[RuntimeError("busy"), _vector(1, 0)])):
            first = preset_bank.build(bank, [entry])
            assert first["total"] == 1 and first["with_clap"] == 0 and first["failures"]
            second = preset_bank.build(bank, [entry])
            assert second["embedded"] == 1 and second["rendered"] == 0
            assert preset_bank.build(bank, [entry])["skipped"] == 1
            r = search_ex("blue", kind="preset", role="keys")["results"]
            assert len(r) == 1 and r[0]["preset"] == entry["id"]
            assert index.resolve(r[0]["ref"]).endswith(".flac")
            assert index.info(r[0]["ref"])["has_clap"]
            for corrupted in (b"\x00", bytes(2048), _vector(np.nan).tobytes()):
                with closing(index.connect(bank / "index.sqlite")) as con, con:
                    con.execute("UPDATE sounds SET clap=?", (corrupted,))
                assert not index.info(r[0]["ref"])["has_clap"]
                with patch.object(ear, "embed_audio", return_value=_vector(1, 0)):
                    fixed = preset_bank.build(bank, [entry])
                    assert fixed["embedded"] == 1 and fixed["rendered"] == 0
            Path(index.resolve(r[0]["ref"])).write_bytes(b"bad header")
            assert preset_bank.build(bank, [entry], clap=False)["rendered"] == 1
            os.remove(index.resolve(r[0]["ref"]))
            assert preset_bank.build(bank, [entry], clap=False)["rendered"] == 1
            assert not index.info(r[0]["ref"])["has_clap"] and render.call_count == 3


def test_offline_acoustic_ranking_uses_every_measured_preset_without_loading_a_model():
    with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, ROCCIA_MUSIC_PACKS=d):
        db = str(Path(d) / "presets-v1" / "index.sqlite")
        index.create(db, preset_bank.META)
        rows = [dict(id=f"preset{i:03d}", source=f"surge:Keys/{i}", category="synth", kind="oneshot",
                     role="keys", path=f"{i}.flac", bands=[-25.] * 7, duration_s=1.) for i in range(225)]
        rows[0]["bands"] = rows[1]["bands"] = rows[224]["bands"] = [-1., -8., -18., -22., -32., -36., -40.]
        rows[1]["duration_s"] = 3.
        index.add(db, rows)
        with patch.object(ear, "available", side_effect=AssertionError("unexpected ML import")):
            for source in ("pack:presets/preset000", "surge:Keys/0"):
                result = search_ex(kind="preset", similar_to=source, limit=2)
                assert [r["preset"] for r in result["results"]] == ["surge:Keys/224", "surge:Keys/1"]
                assert "frequency bands" in result["warnings"][0]


def test_full_catalogue_clap_rank_and_offline_neighbors():
    with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, ROCCIA_MUSIC_PACKS=d):
        db = str(Path(d) / "presets-v1" / "index.sqlite")
        index.create(db, preset_bank.META)
        rows = [dict(id=f"preset{i:03d}", source=f"surge:Keys/{i}", category="synth", kind="oneshot",
                     role="keys", path=f"{i}.flac", clap=_vector(0, 1)) for i in range(225)]
        rows[0]["clap"] = _vector(1, 0)
        rows[224]["clap"] = _vector(.9, .1)
        rows[222]["clap"] = _vector(.5, .5)
        index.add(db, rows)
        with patch.object(ear, "available", return_value=False):
            for source in ("pack:presets/preset000", "surge:Keys/0"):
                found = search_ex(kind="preset", similar_to=source, limit=1)
                assert found["results"][0]["preset"] == "surge:Keys/224"
                assert not found["warnings"]
            assert search_ex(kind="preset", text_clap="keys")["warnings"]
        with patch.object(ear, "available", return_value=True), patch.object(ear, "embed_text", return_value=[_vector(.9, .1)]):
            found = search_ex(kind="preset", text_clap="bell", limit=1)
            assert found["results"][0]["preset"] == "surge:Keys/224"
        xy = preset_bank.projection(db)
        assert xy == preset_bank.projection(db)
        assert len(xy) == 225 and all(0 <= v <= 1 for pair in xy.values() for v in pair)
