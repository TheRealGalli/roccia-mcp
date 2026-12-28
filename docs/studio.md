# Vibe Producer · Roccia MCP V11

[Novità della V11](v11.md) · [Idea a voce](idea-a-voce.md) · [Effetti sulla voce](voce-creativa.md) · [Confronta master](master-trials.md) · [Forma e interventi MCP](producer-tools.md) · [Automazioni](automazione.md) · [MIDI](midi-studio.md)

[Produzione in diretta e suoni cinematografici](v7.md). Apri il progetto appena compare il titolo.
La Tela segue i passaggi pubblicati con `studio_live`. Durante la bozza puoi ascoltare. Alla conferma della
versione puoi modificarla, registrare e salvarne una copia. Il master della versione si ascolta dal vinile.

Segui i [primi passi](primi-passi.md). Sul computer scegli **Scarica MCP** e autorizza la Scrivania oppure estrai lo ZIP. Apri **Roccia MCP**, la cartella che contiene `motore`. Usa **Come funziona → Copia istruzioni di installazione** per completare l’installazione e collegare il client. Se hai già una cartella, usa **Apri cartella**.

Chiedi un beat alla tua AI. Il brano appare in **I tuoi progetti** appena il modello crea `project.json`. Dalla Home libera, la prima bozza di un solo nuovo progetto apre la Tela. Per un progetto già presente seleziona **LIVE**. Studio segue gli aggiornamenti di `studio_live` e conserva le modifiche locali in corso. **Riprendi** torna al progetto aperto o al più recente. Il browser richiede l’accesso alla cartella sul computer.

Studio aggiorna in sottofondo una bozza delle modifiche confermate, anche quando torni da Suono alla Tela. La trovi nella cartella del brano in `.studio/bozza-vN.json`. Quando riapri la stessa versione, Studio ti propone di recuperarla. Le prove temporanee di ascolto restano fuori dalla bozza. Usa **Salva** prima di chiedere il master o di chiudere la pagina.

Clicca sul titolo per rinominare la versione. L’icona del dischetto o **⌘S** salva le modifiche con il primo numero successivo al più alto. La V arancione identifica la variante musicale. La V blu apre le revisioni della variante. Puoi ascoltare una stesura precedente e salvarne un’altra. Le revisioni esistenti restano disponibili. Il cestino consente di spostare e recuperare la singola revisione. Il loop in alto a sinistra torna ai progetti. **Spazio** avvia e mette in pausa. **⌘Z** annulla l’ultima modifica.

Ogni versione ha il proprio titolo e conserva tracce, riferimenti alle registrazioni, modifiche di Suono e livelli di Auto. Sceglila per numero e titolo dal progetto. Lo Studio carica le nuove versioni dell’AI appena la sessione è libera. Nell’elenco delle varianti compare un disco accanto alla revisione il cui master è pronto. Per ascoltarlo dalla Tela scegli **Menu → Ascolta il vinile**. Per esempio, `arrangements/v21.json` usa `renders/v21/`. Salvando la V22 parti senza vinile. I file precedenti restano disponibili.

Quando hai scelto la versione definitiva, con il motore collegato apri **⌘K → Conferma finale e pulisci**. La pulizia conserva anche le versioni necessarie al confronto con Auto spento e alla voce elaborata. Controlla la base, la versione finale, l’elenco delle vecchie versioni e lo spazio recuperabile. Solo la conferma elimina definitivamente gli arrangiamenti e i render generati elencati. Il comando conserva base, finale, eventuali versioni successive, registrazioni, MIDI ed esportazioni. Anche l’AI può mostrarti l’anteprima tramite `project_finalize`.

## Varianti e revisioni

Nella pagina del progetto, seleziona il titolo per rinominare il brano. Il nome della cartella rimane invariato.
La V arancione identifica una variante musicale. Apri la V blu per scegliere una sua revisione o spostarla
nel cestino. Puoi ripristinarla in seguito. Salvare una nuova revisione conserva le precedenti.

## Spostare un progetto nel cestino

In **I tuoi progetti** scorri verso sinistra sulla riga con il trackpad, trascinala con il mouse o apri **•••**. Con la tastiera puoi usare **←** sulla riga selezionata. Scegli **Elimina** e controlla il nome e il percorso prima di confermare.

Nel progetto aperto trovi **Elimina progetto** in **Azioni** e nell’elenco delle versioni. Per un progetto vuoto usa il cestino accanto al titolo. Il cestino di una singola versione riguarda solo quella versione.

Studio sposta la cartella intera, inclusi registrazioni e master, in `.studio/cestino-progetti/`. Per recuperarla, mostra le cartelle nascoste, riporta la cartella sotto `progetti/` e ridalle il nome originale se è libero. Evita di sovrascrivere un progetto esistente. Quando apri la cartella dal browser, Studio crea e verifica una copia prima di rimuovere i file originali. Lascia spazio libero sufficiente e tieni la pagina aperta fino alla conferma.

Il comando riguarda i progetti Roccia MCP direttamente sotto `progetti/`. Termina prima gli eventuali lavori in corso. Per progetti esterni, collegamenti o cartelle che contengono altri progetti, usa il gestore file del computer.

## Prova guidata

Su computer, scegli **Demo** accanto a **Come funziona**. Non serve una cartella. Usa **Indietro** e **Avanti** per seguire i passaggi.
**×**, **Esc** e **Fine** chiudono tutta la demo. Ritrovi la schermata di partenza e il progetto di prova viene eliminato dalla memoria.
Puoi ascoltare le take, confrontare le doppie e provare i controlli in un progetto temporaneo.
Gli interventi dell’AI e il montaggio sono preparati. Le voci sintetiche permettono di provare senza microfono.
I comandi per registrare ed esportare si eseguono sul proprio progetto. Le richieste si copiano in chat solo se lo decidi tu.

## 1 · Tela

Un clic sul numero a sinistra isola la riga. Un clic destro copia il riferimento per la chat.
Per tutte le righe usa **Menu → Copia righe per l’AI**. Salva prima le modifiche locali.
Incolla il testo nella chat collegata e aggiungi, per esempio, «Accorcia il basso nelle ultime due battute.
Lascia intatte cassa e voce. Salva una nuova versione».

I numeri seguono l’ordine visibile e possono cambiare. L’AI verifica la versione e gli ID con
`studio_rows(project_dir, version="v2", number=4)` o legge tutte le righe omettendo `number`.
Con `version="live"` riceve anche la revisione della bozza. Una riga vocale può riunire più tracce.
Per ciascuna trovi l’ID e la take attiva. Specifica quale vuoi modificare o se intendi l’intero gruppo.
Come per Costellazione, serve Node.js 22.12 o successivo sul computer dello Studio.

### Cambiare strumento conservando il gesto

Chiedi «Fammi vedere le note della riga 4 nelle prime quattro battute. Prova un altro strumento conservando gli accordi e il pedale». Con `studio_rows(project_dir, version="v2", number=4, notes=true, bars=[0,4])` l’assistente legge gli attacchi, la dinamica, l’intonazione e la durata in sedicesimi. Uno stem strumentale può avere `stem_notes` nel manifesto di produzione. In loro assenza, `score_notes` mostra la parte scritta disponibile per la prova. Confrontala con la registrazione. Per cambiare timbro usa un’anteprima di Costellazione e conserva il file originale. [Come viene letta la partitura MIDI](midi-studio.md#partitura-di-uno-strumento).

### Preparare un ingresso da DJ

Chiedi «Dove posso sovrapporre quattro o otto battute e quando entra il basso?». Con `studio_rows(project_dir, version="v2", cues=true)` l’assistente legge la griglia 4/4 della partitura senza aprire registrazioni, generare un mix o scrivere marcatori. Funziona anche con `version="live"`. Puoi limitare la ricerca con `bars=[16,48]`. Per leggere le note o una riga invia una richiesta separata.

- `sections` mostra fino a 32 sezioni in ordine temporale. Le battute partono da zero, la fine è esclusa e `at_s` è il tempo in secondi. I campi `kick_at`, `bass_at` e `voice_at` indicano la prima presenza scritta nel tratto, in battute assolute. Per gli stem conta l’intero intervallo posizionato, compresi eventuali silenzi. `end_aligned` elenca le righe con arrivi a fine suono che non valgono come attacchi.
- `windows` propone il primo e l’ultimo tratto idoneo, una sola volta se coincidono. Cerca blocchi di quattro o otto battute a partire dalla griglia della sezione. Richiede una cassa per ogni quarto entro 30 ms, senza voci contrassegnate o arresti del nastro sulla cassa. Esclude le righe mute e gli attacchi a −60 dB o meno dopo i livelli della sorgente, della riga e dell’automazione di volume. Un elenco vuoto significa che questo criterio prudente non trova una finestra.
- Usa `seconds` per provare l’ingresso. `start_offset_ms` indica se il primo colpo anticipa o ritarda rispetto alla griglia. `bass_after_s` indica dopo quanti secondi compare la prima nuova nota di basso o uno stem di basso già posizionato. Controlla se una nota precedente risuona ancora. Un arrivo vocale allineato alla fine esclude per prudenza la parte che lo precede, fino a `possible_voice_until`. Registrazioni libere e versioni rallentate richiedono un controllo del tempo sul file effettivo.

L’AI sceglie titoli e colori delle sezioni per ogni brano. Le scritte sullo sfondo seguono le battute dell’arrangiamento. Puoi cercare una sezione per titolo o per identificativo con **⌘K**.

Un doppio clic sulla Tela disattiva il loop e il solo e cancella la selezione. In Suono e Libreria la ruota resta in basso a destra. Premi il centro per ripetere il giro. Trascina sugli anelli per isolare più famiglie e torna indietro per toglierle. Un clic su una famiglia già isolata la esclude.

- Passa su un punto per leggere strumento, nota se disponibile, battuta e tempo. A brano fermo un clic fa sentire il colpo.
- Trascina un colpo a sinistra per anticiparlo o a destra per ritardarlo. Tieni premuto un istante prima di trascinare oppure usa **Maiusc** per regolare i millisecondi con precisione. **Tab** tiene la prova ed **Esc** la scarta.
- Clicca sulle lineette a sinistra per aggiungere una riga alla volta all’ascolto. Per esempio, scegli Voce e poi le righe dei drums. Un altro clic sulla stessa lineetta toglie solo quella riga. Puoi aggiungere più righe trascinando in verticale. Le lineette arancioni restano attive durante pausa, spostamenti e modifiche alle note. **Maiusc + Spazio** isola la selezione o riattiva il mix. Trascina in verticale nella griglia per selezionare le righe intere.
- Per spostarti scegli la battuta sulla scala in alto, clicca nel vuoto o trascina in orizzontale da uno spazio libero. La posizione cambia al rilascio, senza scrivere note.
- Su un punto selezionato scegli **Spegni** o premi **M**. Il cerchio vuoto conserva le note e il ritmo. Cliccalo per riaccenderlo. **Canc** elimina i colpi selezionati. Un punto può raggruppare più colpi, quindi ingrandisci con **+** per separarli.

## 2 · Suono

Usa le frecce accanto a **Base** per passare a **Voce** e tornare indietro. Base esclude le registrazioni vocali. In Voce scegli **Principale** o **Doppie**. Il gesto agisce sulle tracce di quel gruppo, conservando i singoli effetti e le loro automazioni. Se stai provando una modifica, tienila o scartala prima di cambiare sorgente. **· Catena** apre i dettagli della battuta corrente.

Senza selezione parti dalla base. Seleziona una o più righe sulla Tela e apri Suono. Sulla forma di un campione trascina verso l’esterno per espandere un tratto oppure verso il centro per stringerlo. Per accorciare l’inizio o la coda trascina uno degli estremi verso l’interno. Consulta [la catena audio](sound.md) per gli effetti applicati a ogni sorgente.

In pausa puoi intervenire direttamente sulla linea colorata. Con Play si apre la forma 3D. Su un campione segui l’attacco e la coda, sul mix segui lo spettro stereo. Le quattro zone del mix sono **Bassi, Corpo, Presenza e Aria**. Trascina una fascia su o giù per regolarne il livello, a destra o sinistra per spostarne il centro. Per un intervento più preciso afferra uno dei sei punti di quella fascia. Il gesto verticale interviene sul rilievo locale, quello orizzontale sul colore. **Maiusc** riduce la sensibilità. Puoi provare più modifiche di seguito e poi scegliere **Tab** per tenerle o **Esc** per tornare al suono iniziale.

In Anteprima i dieci punti accanto a ogni strumento misurano il livello momentaneo in LUFS-M. Un render stereo contiene solo il mix complessivo. In alto trovi i picchi sinistro e destro in dBFS e, se disponibile, la loudness integrata del render in LUFS.

## 3 · Libreria

Premi la **nota** accanto alla lente per passare da **Musica** a **Solo suono**, poi a **Costellazione** e di nuovo a **Musica**. Le barrette indicano l’ascolto nella base, la nota arancione isola lo strumento e la nota azzurra con le stelle cambia più suoni insieme.

In **Costellazione** fermati su un punto per ascoltare come cambia tutta la base. Allontana il puntatore per tornare alla versione precedente. Un clic sul punto durante l’anteprima tiene la combinazione che stai ascoltando. Puoi annullarla con **⌘Z**. Se il suono è ancora in caricamento o usi il touch, il primo clic avvia la prova e il secondo la tiene. Il motore valuta famiglia, registro, durata delle note, densità e distribuzione dell’energia nelle sezioni. Conserva voce, registrazioni personali e stem senza partitura adatta. I primi campioni possono richiedere un breve caricamento. **V** prova un’altra combinazione, **Tab** tiene la prova in un unico passaggio e **Esc** ripristina la base.

Ogni punto della nuvola è un suono. Il colore indica la categoria. Fermati un istante su un punto per provarlo nella base durante la riproduzione. In pausa lo Studio cerca una frase della traccia compatibile. Puoi scegliere se sentirla nella base o da sola. Quando ti allontani torna il suono precedente. Un clic blocca la prova. I puntini accanto alla lente richiamano fino a otto ascolti recenti. Scorri o usa due dita per ingrandire dove stai guardando, poi trascina per esplorare. **0** o il valore dello zoom con la freccia riportano alla vista completa.

Apri la lente con **/** e scrivi un nome o un effetto, per esempio “basso caldo” o “urlo intonato”. Nella nuvola restano solo i risultati compatibili. Da qui puoi anche usare **Carica** per aggiungere un suono locale agli altri progetti.

Durante l’ascolto fai clic su un punto per provare il suono nella base. Se hai selezionato una riga, il suono riprende le sue note. Lo Studio cerca una riga adatta al timbro e al ritmo, dando più peso ai colpi vicini durante la riproduzione. Può accordare il campione quando ne conosce la nota. **Tab** conferma, **Esc** annulla. **+** prova un secondo strato. **Porta in Tela** permette di scegliere dove inserire una frase.

## Registrare la voce

Il tasto rosso prepara **Voce** e **Doppie**. Le doppie sono verdi. Le due corsie raccolgono anche più tracce create dall’AI. Scegli la battuta, scegli l’ingresso e l’uscita cuffie con la **freccia** e premi il **punto** per registrare. Usa le cuffie. Dopo il conto alla rovescia registra, poi scegli **Ferma e tieni**. Premi ancora il punto per aggiungere una take. L’**altoparlante** silenzia tutta la linea in anteprima. Ripremilo per riascoltarla. Le registrazioni restano intatte.

Quando il browser mostra una sola Apollo Solo o Universal Audio Thunderbolt, lo Studio propone l’ingresso 1. Se il microfono è sul secondo ingresso, scegli **Mono · ingresso 2**. L’uscita vale per tutto il brano. Nei browser che non consentono di sceglierla, usa l’uscita del sistema. Con le registrazioni molto basse lo Studio ingrandisce il disegno senza alzare il volume.

In basso, accanto a Play, regola **Base**, **Voce** e, se presente, **Doppie**. Questi gain modificano soltanto l’ascolto della sessione. Durante la registrazione puoi ancora regolare **Base**. Premi il valore in dB per riportare un cursore a zero, oppure fai doppio clic sul cursore. I gain lasciano invariati i file e il mix esportato. Quando cambi take il cursore della linea si azzera.

**Auto** si accende al termine di una REC sulla linea principale se il segnale è sufficiente. Su una presa esistente premi **Auto** per avviare l’analisi locale. Il primo ascolto può richiedere più tempo per ricostruire la base. Lo Studio confronta le frasi con la base negli stessi istanti e regola i due gain. Il profilo dipende dal genere e dalle misure della presa. Comprende passa-alto, espansione, livellamento, EQ, compressione, de-esser, saturazione, ambiente e delay a tempo. Se rileva code ripetute evita di aggiungere altro ambiente. Le doppie mantengono la loro catena. Se trovi picchi a fondo scala, controlla il gain della scheda e valuta una nuova presa.

Durante l’anteprima la voce può attenuare leggermente la base melodica a 2 kHz. Sul master agiscono filtro, compressione e protezione dai picchi. Con Auto attivo la linea rossa segue la voce elaborata e i suoi ritorni dopo il gain, prima del master comune. Gli indicatori L/R in alto misurano il mix in uscita.

Premi **Auto** durante l’analisi per annullarla. Spegni **Auto** per ascoltare base e registrazione senza il trattamento automatico e senza il master AI. Restano i tagli, i livelli manuali e gli effetti creati in **Suono**. Riaccendilo per tornare al mix.

Tela, Suono e Libreria condividono il motore dal vivo. Auto mantiene il bilanciamento anche in Costellazione. L’AI trova i livelli salvati in `meta.roccia_monitor` e quelli attuali in `stato.in_ascolto`.

Per il master salva le modifiche e chiedi all’AI il render della versione scelta. Puoi copiare la richiesta dal menu **⌘K**. In Tela e Suono ascolti le tracce di produzione. Premi il vinile per confrontarle con il master della versione aperta.

Se esiste uno stem separato della voce principale compatibile con la take, Auto mantiene il trattamento e le automazioni già applicate dal motore. Cambiando take, tagli, posizione o catena originale si torna alle sorgenti. In modifica il browser può approssimare i plugin nativi e la dinamica del master. Chiedi un nuovo render per sentire il risultato definitivo delle modifiche.

Nella **Tela** trascina la clip colorata per spostarla. Trascina le lineette al centro dei bordi sinistro e destro per accorciarla o recuperare una frase. Tieni premuto **Maiusc** per regolare un millisecondo per pixel. Con **Esc** annulli il gesto in corso. Trascina l’altoparlante in verticale per regolare il volume della linea.

Trascina la singola take sul cestino per toglierla dall’arrangiamento. Il file originale rimane disponibile. **⌘Z** annulla. Usa **Voce** e **Traccia** per l’ascolto separato. I punti rossi segnalano il clipping.

## Lavorare con Claude

Con un client collegato al server locale MCP puoi chiedere a Claude di leggere la versione salvata e proporre interventi sulla base dopo una registrazione. Il comando `vocal_finish` analizza e propone regolazioni. Decidi quali applicare. L’apertura della Libreria e le prove nella base funzionano localmente.

### Controllare una frase

Chiedi di confrontare una frase con e senza una traccia a volume compensato. La diagnosi legge
una versione salvata o la bozza LIVE senza cambiare la musica. Per esempio, chiedi di controllare
se togliere il raddoppio modifica il rapporto tra voce e accompagnamento durante la strofa.

Per il client MCP, `studio_diagnose` accetta `bars=[inizio,fine]` da zero con fine esclusa, per 0,4–8 secondi.
Indica gli ID in `tracks` per la parte da seguire e in `without` per simulare il muto.
Con `post_bus=true` la stima include gli effetti nativi compatibili e il sidechain. Considera fino a quattro
secondi precedenti alla frase. Code più lunghe, compressione e saturazione possono cambiare sul mix completo.
Il master resta escluso. Per la verifica finale misura il file esportato.

### Dalla riga alla richiesta

Su **Tela** seleziona una sola riga intera in una versione salvata. Apri **⇧A → Copia per l’AI** oppure digita il comando in **⌘K**. La copia contiene versione, numero di riga e ID. Le registrazioni restano sul computer. Incolla tu il testo in chat quando vuoi avviare la prova.

- **Pulisci voce da telefono** propone una prova sulla take originale con `vocal_produce(cleanup="phone", duck=false, save=false)`. Se la voce ha inserti, Auto attivo o elaborazioni già stampate, verifica prima la catena. **Effetto telefono** serve invece a restringere la banda per un ad-lib.
- **Crea timbro dal suono** usa la sorgente della riga e cerca dettagli complementari con `sounds_search(component="highs")`, oppure `sub`, `body` e `mids`. `cinematic_sound(preview=true)` prepara un WAV temporaneo. Solo ripetendo la chiamata con i parametri `save_args` si aggiunge la scelta alla libreria. La cache conserva le ultime quattro prove distinte.

Per l’elenco dei comandi raggruppati usa `guide(topic="tools")`. Con `guide(topic="tool:cinematic_sound")` ottieni le istruzioni complete del singolo comando, i parametri obbligatori e i valori predefiniti. Sostituisci il nome dopo `tool:` per gli altri comandi.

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

- Call `project_new` only for a new song or an explicitly separate project.
- Keep the same `project_dir` for revisions. Check `studio_live(action="status")`, use the chosen base and
  set `patch.title`. Commit to append the next version. Do not add `meta.studio`: the studio
  marks its own versions with it, and its absence marks yours.
- Render into `renders/<version name>/` so the studio pairs the render with its version.
- After a request: close it with `studio_requests(action="done", id=..., answer=..., version=...)`. Answer in one sentence,
  in the user's language. Do not edit `.studio/richieste.json` by hand: the user may be adding another request.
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

The controls for percussion draw on the tuning and damping options in [Logic Pro Drum Kit Designer](https://support.apple.com/en-gw/guide/logicpro/lgsi5df170e9/mac) and the drive, filtering and transient controls in [Ableton Drum Buss](https://www.ableton.com/en/live-manual/12/live-audio-effect-reference/#drum-buss). Studio implements the previews with Web Audio and applies the saved effects with the V7 engine.

## Produrre voce e base nella stessa versione

Dopo **Ferma e tieni**, salva con **⌘S**. L’assistente può leggere le take della versione salvata con
`vocal_produce`, scegliere il numero di take per ogni linea, preparare una catena diversa per strofa e ritornello
e modificare anche gli strumenti. La prima chiamata mostra una proposta. Dopo la conferma, il tool salva una
nuova versione e restituisce i parametri per il render. Le registrazioni originali restano al loro posto.

Per esempio, puoi chiedere «Tieni la prima take della strofa, allarga la seconda voce solo nel ritornello,
manda in eco l’ultima sillaba e fai tacere il pluck quando risponde l’eco. Lascia intatti kick e basso».
Ascolta il **render** della proposta. L’anteprima dal vivo del browser non esegue questi inserti.
Vedi la [guida operativa](../skill/roccia-music/references/vocals.md) e le [tecniche per genere](vocal-production.md).
