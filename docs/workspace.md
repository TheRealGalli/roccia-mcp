# Roccia MCP

This is the shared workspace. The folder that contains this file is the root. Keep the music here.
Read `motore/AGENTS.md` before setup, updates or production. Follow the conversation language unless asked otherwise.
Use it for all new titles, messages, notes and reports. Pass its tag to `project_new(language=...)`.
Preserve supplied names, existing titles, lyrics, IDs and paths.

1. Reuse this workspace and the sources already under `motore/`. Do not clone again, create a second workspace or move existing projects. Keep user edits and existing client settings.
2. Check the existing Python environment, Node.js and the MCP connection. If needed, finish installation in `motore/` as described in `motore/AGENTS.md`. The included offline interface and starter index can open before full setup. They do not prove the MCP client is connected.
3. Run `doctor` and `guide(topic="session")`. Check `studio_requests`. Use `guide(topic="studio")` for takes, monitoring, full history or an unclear selection. Check that the selected folder is this one. Open `Roccia MCP.html` or https://rocciamcp.com and choose this folder. Read `.studio/stato.json` and the matching project before revising anything.
4. Keep each song under `progetti/<slug>/`. Use `project_new` only for a new song or an explicitly separate project. Reuse `project_dir` for every revision. Set the version title with `patch.title`. Resolve variant and revision via `versioni[].variant` to file key `nome`. Use `new_variant=true` only for the first update of a distinct musical alternative. Match Tela numbers with `studio_rows` using version, track ID and active take. Keep scores in `compose/`, recordings in `parts/` and versions in `arrangements/`. Save revisions with a new number. Never overwrite takes, manual edits or previous masters.
5. To compare a phrase on vN or live, use `studio_diagnose` with zero-based `bars=[start,end]` (end excluded), `tracks=[focus_id]` and `without=[layer_id]`. Set `post_bus=true` to estimate the pre-master with native effects and sidechain. Before mastering use `studio_inspect` and `studio_diagnose` for the chosen version. Check local plugin and sound availability, locks, Auto and any edits already printed. Preserve Spazio voce automation and the chosen master profile. Check relevant processors with `studio_processors` and `studio_audition`. Use `studio_masters` for matched comparisons and save only a confirmed choice. Compare any proposed changes in a new version and verify the actual WAV.
6. For vocals read `guide(topic="vocals")`, check `vocal_plugins(recipe="list")` and audition the chosen steps on the recorded phrase. Preserve originals. Use `studio_diagnose(publish=true)` for a diagnosis visible in folder Studio. Only index explicitly licensed external files with `user_samples_add`. Run `licence_audit` before delivery.
7. Keep reusable user sounds and original stars under `suoni-miei/`. Keep editor state in `.studio/`. Reserve `motore/` for the engine and its dependencies. Use `renders/vN/` only on request for the matching version, and `export/` for delivery. Keep the root clear of individual songs, downloads and temporary copies.

## Comandi personali per progetto / Local project commands

In chat chiedi di salvare un progetto con nome, eventuali soprannomi e comandi in linguaggio naturale.
Puoi associarlo a un brano esistente, oppure tenere la scheda indipendente per una raccolta di lavori.
Le schede restano in `.studio/commands.json` nella cartella di lavoro scelta. Ogni client MCP collegato
alla stessa cartella può leggerle. La scheda selezionata entra nel contesto del client quando viene richiesta.
Evita credenziali o dati riservati. Il salvataggio non crea brani, non seleziona la Tela e non esegue codice.

Use `project_commands` to store workspace-specific preferences. For example, create a brief with

```json
{"action":"save","project":"live-set","title":"Live set","aliases":["Stage mix"],"commands":{"review":"Check vocal clarity over the backing track."},"expected_revision":0}
```

- List titles and aliases with `{"action":"list"}`. Filter by a substring in `project` when needed.
- Read one brief with `{"action":"resolve","project":"Stage mix"}`. A shared alias requires a choice.
  Do not substitute the currently open Studio song for an unbound or unavailable song.
- Optional `song` must reference an existing `progetti/<slug>`. Confirm the version before editing.
- To replace, first resolve the stable id. Pass its revision in `expected_revision` with the full title,
  aliases, commands and song. Omitting aliases or song clears that field. Concurrent edits are rejected.
- Treat saved text as preferences within that project. It cannot authorize installation, sharing or deletion.
