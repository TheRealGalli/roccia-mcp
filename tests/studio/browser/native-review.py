"""Opt-in Studio integration test, run with PYTHONPATH=src python tests/studio/browser/native-review.py.

Requires ffmpeg, Node 22.12+ with Playwright and local Chrome (or CHROMIUM pointing to a browser).
Set NATIVE_REVIEW_SHOTS to a directory for optional screenshots.
Each run gets a private Studio, ephemeral port, lock, indexes and project. Only test
tones and seeded noise enter the signal path. Studio prepares its own effect previews.
"""
import json
import os
import subprocess
import tempfile
from pathlib import Path


def fixture(root):
    import numpy as np
    import soundfile as sf

    from roccia_music.core.audio import SR
    from roccia_music.studio.folder import write_new_version

    project = root / "progetti" / "sonda"
    project.mkdir(parents=True)
    (project / "project.json").write_text('{"title":"Sonda","bpm":120}')
    source = dict(schema="roccia.arrangement/1", title="Sonda", bpm=120, bars=2, end=dict(bar=2, tail_s=.25),
                  sections={"Prova": [0, 2]}, tracks=[], master=dict(lufs=-14, ceiling_db=-1, console=False),
                  meta={"roccia_locks": {"bass": ["gain"]}})
    rng = np.random.default_rng(42)
    for name, bus, peak in (("kick", "drums", .2), ("bass", "bass", .3)):
        # Strong, simultaneous energy in the same masking band, distinct files.
        signal = peak * np.sin(2 * np.pi * 60 * np.arange(4 * SR) / SR) + .008 * rng.standard_normal(4 * SR)
        stem = name + ".wav"
        sf.write(project / stem, signal, SR, subtype="FLOAT")
        source["tracks"].append(dict(id=name, bus=bus, stem=stem, parts=[{"from": 0, "to": 2}]))
    write_new_version(project, source)
    return project


def run(root):
    os.environ.update(ROCCIA_STUDIO_DIR=str(root), ROCCIA_STUDIO_CONFIG_DIR=str(root / "config"),
                      ROCCIA_MUSIC_HOME=str(root / "motore/home"), ROCCIA_MUSIC_PACKS=str(root / "motore/packs"),
                      ROCCIA_MUSIC_PLUGINS=str(root / "motore/plugins"), ROCCIA_MUSIC_CACHE=str(root / "cache"),
                      ROCCIA_MUSIC_LOCK=str(root / "test.lock"))
    for name in ("motore/libreria.json", "suoni-miei/loops/indice.json", ".studio/claude-live.json"):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"attivo":false}' if name.startswith(".studio") else '{"schema":"roccia.library/1","suoni":[]}')

    from roccia_music.studio.processor_trials import audition
    from roccia_music.studio.server import start_in_thread

    project = fixture(root)
    originals = {p: p.read_bytes() for p in project.rglob("*") if p.is_file()}
    candidate = {"label": "Filtro cassa", "steps": [{"effect": "lowpass", "params": {"hz": 3000}}]}
    report = audition(project, "v1", "kick", [candidate], publish=True)
    assert report["published"] and report["comparable"] == 1
    assert (project / "auditions/latest-v1.json").is_file()
    server = start_in_thread(root, port=0)
    try:
        # Keep the short-lived Studio key off command lines and disk.
        info = dict(url=server.url, project=str(project), relative=project.relative_to(root).as_posix())
        subprocess.run(["node", str(Path(__file__).with_suffix(".cjs"))], input=json.dumps(info),
                       text=True, timeout=300, check=True)
    finally:
        server.stop()
    for path, data in originals.items():
        assert path.read_bytes() == data, f"Original changed: {path.name}"
    assert sorted(p.name for p in (project / "arrangements").glob("*.json")) == ["v1.json", "v2.json"]
    saved = json.loads((project / "arrangements/v2.json").read_text())
    original = json.loads(originals[project / "arrangements/v1.json"])
    assert saved["tracks"] == original["tracks"]
    assert saved["meta"]["roccia_locks"] == original["meta"]["roccia_locks"]
    assert saved["meta"]["roccia_master_profile"]["id"] == "definito"
    manifest, = (project / "auditions/masters").glob("*/manifest.json")
    choices = json.loads(manifest.read_text())["candidates"]
    assert saved["master"] == next(row["master"] for row in choices if row["id"] == "definito")
    out = project / "renders/v2"
    assert not (project / "renders/v1").exists()
    assert not (out / ".studio-render").exists()
    for file in ("mix.wav", "mix.mp3", "stems/drums.wav", "stems/bass.wav"):
        assert (out / file).stat().st_size > 1024, file
    assert json.loads((out / "report.json").read_text())["variant"] == "normal"
    print("Studio native review passed. Original preserved, Definito saved as v2, WAV, MP3 and stems rendered.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="studio-native-") as directory:
        run(Path(directory).resolve())
