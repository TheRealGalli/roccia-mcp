"""End to end: "make me a hardtekk beat at 130 BPM", done the way an AI does it: ONLY MCP tool calls over stdio to a
fresh server process, the starter sounds and built-in effects (no plugins, no sound pack: the server runs with an empty
temporary home, so no user plugin folder and no downloaded pack is visible).

Acceptance (BUILD-PLAN §7E): mastered MP3 at -9 ± 0.5 LUFS, true peak <= -1 dBTP, a slowed version, CREDITS.txt, MIDI.
Writing the arrangement JSON is the AI's own job (no tool): here it starts from the engine's example template, as the
skill tells the AI to do, and swaps in the parts made through the tools.

Run:  pytest -m heavy tests/e2e -s       (set ROCCIA_E2E_OUT=<dir> to keep the project folder)
"""
import asyncio
import copy
import json
import os
import shutil
import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.heavy

BPM = 130
BAR_S = 240 / BPM


def _env(home: Path) -> dict:
    env = dict(os.environ)
    env.update({"HOME": str(home), "USERPROFILE": str(home), "XDG_DATA_HOME": str(home / ".local/share"),
                "XDG_CACHE_HOME": str(home / ".cache"), "XDG_CONFIG_HOME": str(home / ".config"),
                "LOCALAPPDATA": str(home / "AppData/Local"), "APPDATA": str(home / "AppData/Roaming"),
                "ROCCIA_MUSIC_HOME": str(home / "roccia-data")})
    # The plugin tests pin the host installation before pytest creates private homes.
    # This separate starter-only process must also drop that override.
    for k in ("ROCCIA_MUSIC_PLUGINS", "ROCCIA_MUSIC_VST3", "ROCCIA_MUSIC_PACKS",
              "ROCCIA_MUSIC_SURGE_DATA", "ROCCIA_MUSIC_DEXED_CARTRIDGES"):
        env.pop(k, None)
    return env


def _ok(res, name):
    assert not res.is_error, f"{name}: {res.content}"
    d = res.structured_content
    assert d is not None and d.get("ok") is True, f"{name}: {json.dumps(d)[:2000]}"
    return d


def test_hardtekk_130_end_to_end(tmp_path):
    from mcp.client.session import ClientSession
    from mcp.client.stdio import StdioServerParameters, stdio_client

    keep = os.environ.get("ROCCIA_E2E_OUT")
    work = Path(keep) if keep else tmp_path / "work"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    home = tmp_path / "home"
    home.mkdir()
    log: dict = {}

    async def run():
        params = StdioServerParameters(command=sys.executable, args=["-m", "roccia_music"], env=_env(home), cwd=str(work))
        async with stdio_client(params) as (r, w), ClientSession(r, w) as s:
            await s.initialize()

            async def call(_tool, **args):
                return _ok(await s.call_tool(_tool, args), _tool)

            doc = await call("doctor")
            log["plugins_visible"] = {k: v for k, v in doc["plugins"].items() if v}
            assert not log["plugins_visible"], "e2e must run without plugins"
            assert doc["sounds"]["installed"] == [] and doc["sounds"]["starter"]["count"] > 0
            await call("guide", topic="start")

            proj = await call("project_new", name="hardtekk-130", parent_dir=str(work), bpm=BPM, key="G minor",
                              genre="hardtekk", language="en")
            pd = Path(proj["project_dir"])
            parts = pd / "parts"
            parts.mkdir(exist_ok=True)

            # sound casting from the starter set
            kicks = (await call("sounds_search", role="kick", licence="free", near_note="G1", limit=10))["results"]
            assert kicks, "no free kick in the starter set"
            hard = next((k for k in kicks if "hardtekk" in k["ref"]), kicks[0])
            other = next((k for k in kicks if k["ref"] != hard["ref"]), None)
            claps = (await call("sounds_search", query="clap", licence="free", limit=10))["results"]
            assert claps

            # drum design: the hard kick, layered with a second kick for the click, tuned to the key
            layers = [{"source": hard["ref"]}]
            if other:
                layers.append({"source": other["ref"], "gain_db": -10, "hp": 1500, "length_s": 0.06})
            kick = await call("drum_make", role="kick_hard", layers=layers, out_path=str(parts / "kick.wav"),
                              tune="G1", tail_db=-50)
            log["kick"] = {k: kick.get(k) for k in ("path", "pitch", "pitch_midi", "peak_db")}

            # a real sampled instrument (starter: cello section) for the break and the drops
            inst = (await call("instruments_list"))["instruments"]
            usable = [i for i in inst if i.get("installed", True)]       # the compact list holds only what plays
            log["instruments_installed"] = [i["id"] for i in usable]
            strings_ok = False
            pick = None
            if usable:
                pick = next((i for i in usable if "cello" in i["id"] or "string" in i.get("family", "")), usable[0])["id"]
            else:   # the starter set ships multisampled instruments as SFZ: find one and play it by path
                found = (await call("sounds_search", query="cello", kind="multisample", licence="free", limit=5))["results"]
                if found:
                    pick = found[0]["path"]
            if pick:
                beats = [[0, 43, 8, 0.7], [8, 46, 8, 0.7], [16, 41, 8, 0.7], [24, 43, 8, 0.75]]   # G Bb F G, 2 bars each
                ir = await call("instrument_render", instrument=pick, notes=beats, out_path=str(parts / "strings.wav"),
                                bpm=BPM, time_unit="beats", section_voices=3, loop_bars=8)
                log["strings"] = {"instrument": Path(pick).name, "lufs": ir.get("lufs"), "credit": ir.get("credit")}
                strings_ok = True

            # sound design in time with the track
            riser = await call("sound_design", kind="riser", out_path=str(parts / "riser.wav"), bpm=BPM, bars=2)
            impact = await call("sound_design", kind="impact", out_path=str(parts / "impact.wav"), bpm=BPM, bars=2, note="G1")
            log["fx"] = [riser["path"], impact["path"]]

            # the AI writes the arrangement (template from the skill + the parts made above)
            from roccia_music.engine.arrangement import example
            arr = copy.deepcopy(example("hardtekk"))
            arr["title"] = "e2e hardtekk"
            arr["genre"] = "hardtekk"
            arr["sounds"]["kick"] = {"file": "parts/kick.wav", "root_midi": 31.0, "role": "kick"}
            arr["sounds"]["clap"] = {"file": claps[0]["ref"], "root_midi": None, "role": "clap"}
            arr["sounds"]["riser"] = {"file": "parts/riser.wav", "root_midi": None}
            arr["sounds"]["impact"] = {"file": "parts/impact.wav", "root_midi": None}
            if strings_ok:
                arr["tracks"].append({"id": "strings", "bus": "music", "stem": "parts/strings.wav", "gain_db": -8,
                                      "parts": [{"from": 16, "to": 28, "length_bars": 8}]})
            arr["master"]["console"] = False     # built-in effects only
            for b in arr["buses"].values():
                b.pop("density", None)
                b.pop("ott", None)
            ap = pd / "arrangements" / "e2e.json"
            ap.parent.mkdir(exist_ok=True)
            ap.write_text(json.dumps(arr, indent=1))

            v = await call("arrangement_validate", arrangement_path=str(ap), project_dir=str(pd))
            assert not v.get("errors"), v
            log["validate_warnings"] = v.get("warnings")

            # render normal as a background job (what an AI does when its client may time out), slowed directly
            job = await call("job_start", tool="render",
                             arguments={"arrangement_path": str(ap), "out_dir": str(pd / "renders/normal"), "project_dir": str(pd)})
            st = {"status": "running"}
            for _ in range(60):
                st = await call("job_status", job_id=job["job_id"], wait_s=30)
                if st["status"] != "running":
                    break
            assert st["status"] == "done", st
            normal = st["result"]
            assert normal["ok"] is True, normal
            slowed = await call("render", arrangement_path=str(ap), out_dir=str(pd / "renders/slowed"), variant="slowed",
                                project_dir=str(pd))

            m = await call("measure_mix", path=normal["mix_wav"] if "mix_wav" in normal else str(pd / "renders/normal/mix.wav"),
                           bpm=BPM, sections=arr["sections"], intro=arr["intro"], end_bar=28, genre="hardtekk")
            log["measure_mix_wav"] = {"total": m.get("total"), "flags": m.get("flags"),
                                      "sections": {k: (v or {}).get("lufs") for k, v in (m.get("sections") or {}).items()}
                                      if isinstance(m.get("sections"), dict) else m.get("sections")}

            audit = await call("licence_audit", arrangement_path=str(ap), project_dir=str(pd))
            log["audit"] = {k: audit.get(k) for k in ("verdict", "blocked", "summary") if k in audit}

            exp = await call("export_track", render_dir=str(pd / "renders/normal"), export_dir=str(pd / "export"),
                             title="E2E Beat", genre="hardtekk", bpm=BPM, slowed_render_dir=str(pd / "renders/slowed"),
                             wav=False, midi_file=True, arrangement_path=str(ap))
            files = [Path(f) for f in exp["files"]]
            log["files"] = [f.name for f in files]

            mp3 = [f for f in files if f.suffix == ".mp3" and "slowed" not in f.name]
            smp3 = [f for f in files if f.suffix == ".mp3" and "slowed" in f.name]
            assert mp3 and smp3, log["files"]
            mm = await call("measure_mix", path=str(mp3[0]), bpm=BPM)
            sm = await call("measure_mix", path=str(smp3[0]), bpm=BPM * float(slowed.get("factor") or 0.89))
            log["mp3"] = {**mm["total"], "duration_s": mm.get("duration_s")}
            log["slowed_mp3"] = {**sm["total"], "duration_s": sm.get("duration_s")}
            mid = await call("export_midi", arrangement_path=str(ap), out_path=str(pd / "export/e2e.mid"), project_dir=str(pd))
            log["midi_tracks"] = mid.get("tracks")
            return pd, files

    pd, files = asyncio.run(run())
    (work / "e2e-summary.json").write_text(json.dumps(log, indent=1, default=str))
    print(json.dumps(log, indent=1, default=str))

    lufs, tp = log["mp3"]["lufs"], log["mp3"]["true_peak_db"]
    assert abs(lufs - (-9.0)) <= 0.5, log["mp3"]
    assert tp <= -1.0, log["mp3"]
    assert abs(log["slowed_mp3"]["lufs"] - (-9.0)) <= 0.5 and log["slowed_mp3"]["true_peak_db"] <= -1.0, log["slowed_mp3"]
    names = [f.name for f in files]
    assert "CREDITS.txt" in names, names
    assert any(f.suffix == ".mid" for f in files), names
    credits = next(f for f in files if f.name == "CREDITS.txt").read_text()
    assert "starter" in credits.lower() or "cc0" in credits.lower(), credits[:500]
    import mido
    mf = mido.MidiFile(str(next(f for f in files if f.suffix == ".mid")))
    assert len(mf.tracks) >= 5
    # slowed is longer (factor 0.89) and the normal one is ~28 bars + tail
    assert log["slowed_mp3"]["duration_s"] > log["mp3"]["duration_s"] * 1.08
    assert 28 * BAR_S <= log["mp3"]["duration_s"] <= 28 * BAR_S + 4
