# Roccia MCP

This is the shared workspace. The folder that contains this file is the root. Keep the music here.
Read `motore/AGENTS.md` before setup, updates or production. Use the user's language.

1. Reuse this workspace and the sources already under `motore/`. Do not clone again, create a second workspace or move existing projects. Keep user edits and existing client settings.
2. Check the existing Python environment, Node.js and the MCP connection. If needed, finish installation in `motore/` as described in `motore/AGENTS.md`. The included offline interface and starter index can open before full setup. They do not prove the MCP client is connected.
3. Run `doctor` and `guide(topic="studio")`. Check that the selected folder is this one. Open `Roccia MCP.html` or https://rocciamcp.com and choose this folder. Read `.studio/stato.json` and the matching project before revising anything.
4. Keep each song under `progetti/<slug>/`. Use `project_new` once for a new title, then `studio_live` for each change. Match Tela numbers with `studio_rows` using version, track ID and active take. Keep scores in `compose/`, recordings in `parts/` and versions in `arrangements/`. Save revisions with a new number. Never overwrite takes, manual edits or previous masters.
5. Before mastering use `studio_inspect` and `studio_diagnose` for the chosen version. Check local plugin and sound availability, locks, Auto and any edits already printed. Preserve Spazio voce automation and the chosen master profile. Check relevant processors with `studio_processors` and `studio_audition`. Use `studio_masters` for matched comparisons and save only a confirmed choice. Compare any proposed changes in a new version and verify the actual WAV.
6. For vocals read `guide(topic="vocals")`, check `vocal_plugins(recipe="list")` and audition the chosen steps on the recorded phrase. Preserve originals. Use `studio_diagnose(publish=true)` for a diagnosis visible in folder Studio. Only index explicitly licensed external files with `user_samples_add`. Run `licence_audit` before delivery.
7. Keep reusable user sounds and original stars under `suoni-miei/`. Keep editor state in `.studio/`. Reserve `motore/` for the engine and its dependencies. Use `renders/vN/` only on request for the matching version, and `export/` for delivery. Keep the root clear of individual songs, downloads and temporary copies.
