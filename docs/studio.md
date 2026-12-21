# Vibe Producer · Roccia MCP V6

Avvia `roccia-mcp studio` oppure apri **Roccia Loops.html** in Chrome o Edge. Scegli la cartella **Roccia Studio** condivisa con l’assistente. Apri un progetto o creane uno partendo da un’idea. L’assistente ha bisogno di accesso alla cartella per leggere la richiesta e scrivere la prima versione. Puoi anche copiare la richiesta in chat.

Clicca sul titolo del brano per cambiare progetto. **Spazio** avvia e mette in pausa. Il pallino accanto al titolo segnala modifiche da salvare. **⌘S** salva una versione e **⌘Z** annulla l’ultima modifica.

## 1 · Tela

Un doppio clic sulla Tela disattiva il loop e il solo e cancella la selezione. In Suono e Libreria la ruota resta in basso a destra. Premi il centro per ripetere il giro. Trascina sugli anelli per isolare più famiglie e torna indietro per toglierle. Un clic su una famiglia già isolata la esclude.

- Passa su un punto per leggere strumento, nota se disponibile, battuta e tempo. A brano fermo un clic fa sentire il colpo.
- Trascina un colpo a sinistra per anticiparlo o a destra per ritardarlo. Tieni premuto un istante prima di trascinare oppure usa **Maiusc** per regolare i millisecondi con precisione. **Tab** tiene la prova ed **Esc** la scarta.
- Trascina sulle lineette di sinistra per scegliere più righe. **Maiusc + Spazio** isola la selezione o riattiva il mix. Trascina in verticale nella griglia per selezionare le righe intere.
- Per spostarti scegli la battuta sulla scala in alto, clicca nel vuoto o trascina in orizzontale da uno spazio libero. La posizione cambia al rilascio, senza scrivere note.
- Su un punto selezionato scegli **Spegni** o premi **M**. Il cerchio vuoto conserva le note e il ritmo. Cliccalo per riaccenderlo. **Canc** elimina i colpi selezionati. Un punto può raggruppare più colpi, quindi ingrandisci con **+** per separarli.

## 2 · Suono

Senza selezione modifichi il mix. Seleziona una o più righe sulla Tela e apri Suono. Sulla forma di un campione trascina verso l’esterno per espandere un tratto oppure verso il centro per stringerlo. Per accorciare l’inizio o la coda trascina uno degli estremi verso l’interno. Consulta [la catena audio](sound.md) per gli effetti applicati a ogni sorgente.

Le quattro zone sono **Bassi, Corpo, Presenza e Aria**. Trascina una fascia su o giù per regolarne il livello, a destra o sinistra per spostarne il centro. Per un intervento più preciso afferra uno dei sei punti di quella fascia. Il gesto verticale interviene sul rilievo locale, quello orizzontale sul colore. **Maiusc** riduce la sensibilità. Puoi provare più modifiche di seguito e poi scegliere **Tab** per tenerle o **Esc** per tornare al suono iniziale.

In Anteprima i dieci punti accanto a ogni strumento misurano il livello momentaneo in LUFS-M. Un render stereo contiene solo il mix complessivo. In alto trovi i picchi sinistro e destro in dBFS e, se disponibile, la loudness integrata del render in LUFS.

## 3 · Libreria

Ogni punto della nuvola è un suono. Il colore indica la categoria. Fermati un istante su un punto per provarlo nella base durante la riproduzione. In pausa lo Studio cerca una frase della traccia compatibile. Puoi scegliere se sentirla nella base o da sola. Quando ti allontani torna il suono precedente. Un clic blocca la prova. I puntini accanto alla lente richiamano fino a otto ascolti recenti. Scorri o usa due dita per ingrandire dove stai guardando, poi trascina per esplorare. **0** o il valore dello zoom con la freccia riportano alla vista completa.

Apri la lente con **/** e scrivi un nome o un effetto, per esempio “basso caldo” o “urlo intonato”. Nella nuvola restano solo i risultati compatibili. Da qui puoi anche usare **Carica** per aggiungere un suono locale agli altri progetti.

Durante l’ascolto fai clic su un punto per provare il suono nella base. Se hai selezionato una riga, il suono riprende le sue note. Lo Studio cerca una riga adatta al timbro e al ritmo, dando più peso ai colpi vicini durante la riproduzione. Può accordare il campione quando ne conosce la nota. **Tab** conferma, **Esc** annulla. **+** prova un secondo strato. **Porta in Tela** permette di scegliere dove inserire una frase.

## Registrare la voce

Il tasto rosso prepara fino a due linee. Scegli la battuta, controlla l’ingresso **IN** e premi **REC**. Usa le cuffie. Dopo il conto alla rovescia registra, poi scegli **Ferma e tieni**. **+ Take** permette di riprovare.

Trascina la singola take sul cestino per toglierla dall’arrangiamento. Il file originale rimane disponibile. **⌘Z** annulla. Usa **Voce** e **Traccia** per l’ascolto separato. I punti rossi segnalano il clipping.

## Lavorare con Claude

Con un client collegato al server locale MCP V6 puoi chiedere a Claude di leggere la versione salvata e proporre interventi sulla base dopo una registrazione. Il comando `vocal_finish` analizza e propone regolazioni. Decidi quali applicare. L’apertura della Libreria e le prove nella base funzionano localmente.

## Your own page

Ask the studio to copy the page into `interfaccia/` and change it as you like: your files replace the original ones.
If something breaks, add `?base=1` to the address to get the original page back (`?base=0` returns to yours).

## Without the MCP

Opened from a copy of the page with no server, the studio can still use a folder through the browser (Chrome/Edge):
projects, versions, requests, recordings, local sounds and previews work in the browser. Engine renders and server validation need MCP.

## For AI clients

Call `guide(topic="studio")`. It starts the studio inside the MCP process if none is running and returns `url` (give
it to the user), `cartella` (the folder), `stato` (what the user has open and selected), `richieste_aperte` (do these)
and `registro_recente` (recent hand changes: do not undo them), plus the rules:

- New pieces: `project_new(name, parent_dir="<folder>/progetti")`.
- Write every change as a NEW `arrangements/v<N+1>.json`; never edit an old one. Do not add `meta.studio`: the studio
  marks its own versions with it, and its absence marks yours.
- Render into `renders/<version name>/` so the studio pairs the render with its version.
- After a request: set `stato: "fatta"`, `risposta` (one sentence, the user's language) and `versione_risposta` in
  `.studio/richieste.json`, writing it atomically (temp file + rename) and keeping every other field.
- Do not write `.studio/stato.json` or `.studio/registro.jsonl`: they belong to the browser.
- Tracks the studio split are the user's edits: `<id>-2`, `<id>-3`… (some hits of a track moved to their own track)
  and `<id>-fx-N` (a section of a stem with effects on the wave: a new part whose manifest has generator
  `studio-scolpisci`, the cut `taglio` and the effect chain `catena`). Keep them; do not merge or redo them unasked.

## For developers

The Python server lives in `src/roccia_music/studio/` and serves plain ES modules from `web/`. Run `python -m roccia_music.studio --folder PATH --port 8765 --no-open` for development. Run the tests with pytest or `node --test tests/studio/js/*.test.mjs`.

To draw a stem or a mix, the page asks `GET /api/onda?ref=&p=&hop_ms=10` instead of decoding the whole file: one byte
per hop (the RMS of both channels, 0 = -60 dB or less, 255 = 0 dB, base64), read in blocks and cached on disk in
`<cache dir>/studio-onda/` (key: path, modification time, size, hop; `ROCCIA_STUDIO_CACHE_DIR` moves it). A 163 s
stem takes about 0.2 s the first time and a few milliseconds after.

## Standalone build

Run `python scripts/loops_html.py OUTPUT_DIRECTORY --html-only` to build a single HTML file without embedding projects or the sound library.

The controls for percussion draw on the tuning and damping options in [Logic Pro Drum Kit Designer](https://support.apple.com/en-gw/guide/logicpro/lgsi5df170e9/mac) and the drive, filtering and transient controls in [Ableton Drum Buss](https://www.ableton.com/en/live-manual/12/live-audio-effect-reference/#drum-buss). Studio implements the previews with Web Audio and applies the saved effects with the V6 engine.

## Produrre voce e base nella stessa versione

Dopo **Ferma e tieni**, salva con **⌘S**. L’assistente può leggere le take della versione salvata con
`vocal_produce`, scegliere il numero di take per ogni linea, preparare una catena diversa per strofa e ritornello
e modificare anche gli strumenti. La prima chiamata mostra una proposta. Dopo la conferma, il tool salva una
nuova versione e restituisce i parametri per il render. Le registrazioni originali restano al loro posto.

Per esempio, puoi chiedere «Tieni la prima take della strofa, allarga la seconda voce solo nel ritornello,
manda in eco l’ultima sillaba e fai tacere il pluck quando risponde l’eco. Lascia intatti kick e basso».
Ascolta il **render** della proposta. L’anteprima dal vivo del browser non esegue questi inserti.
Vedi la [guida operativa](../skill/roccia-music/references/vocals.md) e le [tecniche per genere](vocal-production.md).
