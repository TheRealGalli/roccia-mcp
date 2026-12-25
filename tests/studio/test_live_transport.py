"""Public Studio routes with real files, including MCP writes from outside Studio."""
import json
import os
from pathlib import Path

import pytest

from roccia_music.engine.project import new_project
from roccia_music.studio import folder as F
from roccia_music.studio.api import ApiError, Studio


def test_new_score_then_live_replacements_and_commit(tmp_path):
    F.create_layout(tmp_path)
    api = Studio(tmp_path, True)
    state = api.r_cambiamenti({})

    def changes():
        nonlocal state
        state = api.r_cambiamenti({"dopo": state["token"]})
        return state["cambiati"]

    project = new_project("Scintilla", str(tmp_path / "progetti"))
    song = Path(project["project_dir"])
    p = "progetti/scintilla"
    assert changes() == [p + "/project.json"]
    row, = api.r_progetti({})["progetti"]
    assert row["schema"] == "roccia.project/1" and row["versioni"] == 0
    assert row["ultima"] is None and row["live"] is None

    score = song / "arrangements" / "live.json"
    arr = F.empty_arrangement("Scintilla", 102)
    score.write_text(json.dumps(arr), encoding="utf-8")
    initial = score.stat()
    assert changes() == [p + "/arrangements/live.json"]
    info = api.r_progetto({"p": p})
    assert info["live"] == api.r_progetti({})["progetti"][0]["live"]
    assert info["live"]["render"] is None and info["live"]["file"] == "arrangements/live.json"
    assert info["versioni"] == [] and info["ultima"] is None
    assert F.version_names(song) == [] and F.next_version_name(song) == "v1"
    assert changes() == []
    with pytest.raises(ApiError, match="Versione non valida"):
        api.r_render({}, {"p": p, "versione": "live"})
    with pytest.raises(ApiError, match="Attendi"):
        api.r_versione({}, {"p": p, "da": "live", "arrangement": arr})

    new = score.with_suffix(".tmp")
    arr["bpm"] = 103
    new.write_text(json.dumps(arr), encoding="utf-8")
    assert new.stat().st_size == initial.st_size
    os.utime(new, ns=(initial.st_atime_ns, initial.st_mtime_ns))
    new.replace(score)
    assert changes() == [p + "/arrangements/live.json"]
    assert api.r_progetto({"p": p})["live"]["rev"] != info["live"]["rev"]
    assert changes() == []

    score.rename(score.with_name("v1.json"))
    assert changes() == [p + "/arrangements/live.json", p + "/arrangements/v1.json"]
    done = api.r_progetto({"p": p})
    assert done["live"] is None and done["ultima"] == "v1"
    assert [v["nome"] for v in done["versioni"]] == ["v1"]


def test_catalogue_events_include_both_indexes_and_deletion(tmp_path):
    F.create_layout(tmp_path)
    api = Studio(tmp_path, True)
    start = api.r_cambiamenti({})
    indexes = ["motore/libreria.json", "suoni-miei/loops/indice.json"]
    for rel in indexes:
        path = tmp_path / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"schema":"roccia.library/1","suoni":[]}', encoding="utf-8")
    added = api.r_cambiamenti({"dopo": start["token"]})
    assert added["cambiati"] == indexes
    (tmp_path / indexes[1]).unlink()
    assert api.r_cambiamenti({"dopo": added["token"]})["cambiati"] == indexes[1:]
