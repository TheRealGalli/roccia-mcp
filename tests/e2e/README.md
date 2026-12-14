End-to-end test (work package E): "make a hardtekk beat at 130 BPM" from an empty folder using only MCP tool calls
through a stdio client to a fresh server process with an empty temporary home (so no plugins and no sound pack are
visible): starter sounds + built-in effects only.

Flow: doctor -> guide -> project_new -> sounds_search -> drum_make (layered kick tuned to G1) -> instrument_render
(starter cello section, by SFZ path) -> sound_design (riser, impact) -> arrangement JSON (written by the "AI" from
engine.arrangement.example) -> arrangement_validate -> render normal (as a background job: job_start/job_status) ->
render slowed -> measure_mix -> licence_audit -> export_track -> measure_mix on the delivered MP3s -> export_midi.

Asserts: MP3 at -9 +/- 0.5 LUFS and true peak <= -1 dBTP (normal and slowed), slowed longer by 1/factor, CREDITS.txt,
a MIDI file with one track per arrangement track. Marked `heavy` (needs ffmpeg for MP3):

    pytest -m heavy tests/e2e -s            # ROCCIA_E2E_OUT=<dir> keeps the project folder and e2e-summary.json
