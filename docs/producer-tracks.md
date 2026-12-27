# Portare le singole tracce nella DAW

Per modificare il rullante senza toccare la cassa, chiedi all'agente di esportare **le tracce singole**. Per regolare tutta la batteria insieme con la sua compressione, scegli **gli stem dei gruppi**. Puoi avere entrambi nella stessa consegna.

## Richiesta all'agente

> Salva questa versione, renderizzala con gli stem e prepara una nuova cartella per il mix. Voglio anche le tracce singole, il MIDI e le due sessioni REAPER.

L'agente usa `render` con `stems=true` e passa la cartella del render a `export_track`. Per lavori lunghi può eseguire il tool tramite `job_start` e verificare l'esito con `job_status`.

```json
{
  "render_dir": "/progetto/render/v3",
  "export_dir": "/progetto/consegne/v3",
  "arrangement_path": "/progetto/arrangements/v3.json",
  "title": "Sessione",
  "genre": "Pop",
  "bpm": 120,
  "daw_pack": true,
  "individual_tracks": true
}
```

Per le tracce singole serve una destinazione nuova o vuota. Se il rapporto di render è vecchio o l'arrangiamento è cambiato, rifai il render. L'impronta controlla il JSON salvato. Se sostituisci i file audio o aggiorni i plug-in, rifai il render anche a parità di JSON. Le tracce vengono ricalcolate in locale una alla volta, quindi gli effetti con componenti casuali possono suonare leggermente diversi.

## Come aprire il materiale

| File | Cosa contiene |
| --- | --- |
| `DAW/Sessione.rpp` | Gruppi con effetti, riferimento master e MIDI. Disponibile con `daw_pack=true`. |
| `DAW/Tracks/Tracks.rpp` | Sessione indipendente con le sole tracce audio attive e i marcatori delle sezioni. |
| `DAW/Tracks/001 ….wav` | Una traccia stereo a 48 kHz in virgola mobile a 32 bit. Sono inclusi tagli, posizione, guadagno, pan, equalizzazione, automazioni e insert della traccia. |
| `DAW/Tracks/manifest.json` | BPM effettivi, variante, durata in campioni, ID delle tracce, file corrispondenti, gruppo di destinazione e tracce escluse perché in mute. |

Nelle altre DAW imposta i BPM del manifest e trascina tutti i WAV numerati di **una sola cartella** alla prima battuta, disattivando l'adattamento automatico al tempo. Silenzi iniziali e coda finale conservano l'allineamento al mix. Abbassa il master prima di avviare l'ascolto, perché i dati float conservano anche i picchi sopra 0 dBFS.

Le tracce singole precedono sidechain, arresti del nastro, effetti di gruppo e mastering. Sommandole puoi quindi ottenere un suono diverso. Per ripartire dai gruppi già trattati usa la sessione principale. Tieni in mute il riferimento master quando ascolti gli stem.

`individual_tracks=true` funziona anche da solo e senza stem di gruppo. Il risultato MCP contiene `tracks` con i percorsi per ID, `track_project` e `track_manifest`. Il set segue il mix principale in `render_dir`. Per le singole tracce rallentate indica una cartella di render contenente solo la variante rallentata. L'opzione `slowed_render_dir` aggiunge il secondo mix alla consegna.

Il controllo licenze della consegna riguarda l'uso dei suoni nel brano. Prima di distribuire le parti isolate verifica anche i termini delle singole sorgenti.
