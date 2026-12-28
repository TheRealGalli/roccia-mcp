"""Opt-in full V7 smoke test. Run with PYTHONPATH=src python tests/studio/browser/live.py.

Append --folder to test File System Access via the browser's private storage.
Set STUDIO_TIMELINE=1 to follow a new project from idle Home through a burst
of revisions during playback. STUDIO_STRESS=1 adds a 32-track test dataset.
For --folder, STUDIO_HTML can point to the installed standalone HTML.
Requires Node with Playwright and local Chrome. All writes, including the user
sound index and the Studio run file, are isolated in a temporary directory.
"""
import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


async def run(root):
    from roccia_music.engine.arrangement import EXAMPLE_SOUNDS
    from roccia_music.server import build_server
    from roccia_music.sounds import index
    from roccia_music.studio.server import start_in_thread

    fixtures = []
    for instrument in ("kick", "bass"):
        source = EXAMPLE_SOUNDS[instrument]
        ref = source["file"]
        original = Path(index.resolve(ref))
        file = "motore/" + instrument + original.suffix
        shutil.copyfile(original, root / file)
        fixtures.append({**source, "ref": ref, "file": file, "role": instrument, "kind": "oneshot",
                         "category": "drums" if instrument == "kick" else "bass", "music_use": "free"})
    (root / "motore/libreria.json").write_text(json.dumps({"schema": "roccia.library/1", "suoni": fixtures}))
    mcp = build_server()
    srv = start_in_thread(root, port=0)
    try:
        with subprocess.Popen(["node", str(Path(__file__).with_suffix(".cjs"))],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as browser:
            info = {"url": srv.url, "root": str(root), "folder": "--folder" in sys.argv,
                    "fixtures": [f["file"] for f in fixtures]}
            browser.stdin.write(json.dumps(info) + "\n")
            browser.stdin.flush()
            for request in browser.stdout:
                name, args = json.loads(request)
                result = (await mcp.call_tool(name, args)).structured_content
                browser.stdin.write(json.dumps(result) + "\n")
                browser.stdin.flush()
            if browser.wait():
                raise SystemExit("V7 browser smoke test failed")
    finally:
        srv.stop()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        os.environ.update(ROCCIA_STUDIO_DIR=str(root), ROCCIA_STUDIO_CONFIG_DIR=str(root / "config"),
                          ROCCIA_MUSIC_HOME=str(root / "motore/home"), ROCCIA_MUSIC_PACKS=str(root / "motore/packs"))
        for directory in ("progetti", "suoni-miei", "motore", ".studio"):
            (root / directory).mkdir()
        (root / ".studio/claude-live.json").write_text('{"attivo":false}')
        (root / ".studio/richieste.json").write_text(json.dumps({
            "schema": "roccia.studio.requests/1", "richieste": [
                {"id": "old", "stato": "aperta", "testo": "Previous session"},
                {"id": "reply", "stato": "fatta", "testo": "Earlier reply"},
            ]}))
        (root / "suoni-miei/loops").mkdir()
        (root / "suoni-miei/loops/indice.json").write_text('{"schema":"roccia.library/1","suoni":[]}')
        asyncio.run(run(root))
