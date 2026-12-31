# Conservare la regia e riutilizzare i movimenti

## Archivio automatico sul sito

Apri rocciamcp.com da desktop in Chrome o Edge, seleziona la cartella comune e consenti lettura e scrittura. Studio rileva Vision nella cartella. Per un’installazione separata usa **Collega Vision**. Apri **Archivio** per controllare lo stato, cercare progetti e revisioni, leggere documenti, vedere le curve camera supportate e copiare il riferimento di un componente.

**I tuoi progetti** mostra anteprime di video, modelli e immagini. Il lettore si apre dopo la decodifica. Una ripresa in `assets/` non diventa un film in elenco. Scene e revisioni che richiamano modelli presenti restano disponibili nel lettore. Le sole mappe AV rimandano all’archivio.

Un progetto misto compare una sola volta in **Tutti** e può comparire in più filtri. Da **Modelli** apri la geometria, da **Video** il film. Conserva le anteprime in `assets/`, i video in `film/`, i banner anche statici in `film/banner/` e le immagini indipendenti in `images/`. I file nelle sottocartelle di importazione `.source` sono originali e non diventano anteprime aggiuntive.

## Seguire una produzione

Per un film in lavorazione, l’agente può scrivere nel progetto `studio-live.json` con i dati reali dell’uscita.

```json
{"schema":"roccia.live/1","title":"Studio · Film 01","production":"film01","frames":900,"fps":30,"final":"film/Film 01 Master.mp4","stills":["images/Studio.jpg"]}
```

Scrivi nel progetto un fotogramma effettivo ridotto in `images/live.jpg` e sostituiscilo in modo atomico mentre lavori. Per il contatore aggiorna `film01/avanzamento.log` con righe come `119 | 9.5 fps` (indice da zero). Usa un nuovo percorso per ogni film finale. Sposta il file completo al percorso previsto solo a codifica terminata. In **Video** con **Segui modifiche** attivo il lettore segue i fotogrammi e passa al film. Se manca un flusso di fotogrammi, mostra una delle immagini disponibili. Il sito non cattura lo schermo dell’agente.

## Pulizia

**Sposta nel cestino** permette di scegliere le esportazioni del progetto e i modelli RVP derivati con ricevuta e sorgente presenti (fino a 64 MiB per modello). Controlla i percorsi prima di confermare. Un modello spostato può servire ad altre scene. Studio verifica la copia prima di rimuovere ciascun file dal progetto. Se l’operazione si interrompe, controlla entrambe le cartelle. Il comando **Cestino** nella libreria ripristina le voci selezionate nel progetto originale ancora esistente, senza sostituire file omonimi.

Il cestino locale `Roccia Vision/.studio/cestino-vision/` occupa spazio sullo stesso disco. Per liberare spazio, verifica prima le sorgenti e le copie indipendenti. Puoi poi spostare i gruppi che hai deciso di scartare nel cestino del sistema operativo dal gestore file. Il sito non lo svuota.

In **Archivio** ogni progetto ha una sola voce per gruppo. Usa il selettore per le revisioni precedenti e il filtro **Istruzioni** per le note. Il salvataggio automatico di Vision esclude i rapporti tecnici numerati di verifica e consegna. Per mettere un lavoro da parte senza spostarne le sorgenti, puoi chiedere alla tua AI di aggiungere il nome esatto della cartella progetto all’elenco JSON locale `Roccia Vision/.studio/archive-only.json`, per esempio `["studio-preliminare"]`. Rimuovilo dall’elenco per rivederne le anteprime. Questa preferenza riguarda solo quella cartella Vision.

La scheda visibile controlla Audio e Vision all’apertura, quando torna attiva e circa ogni 20 secondi dopo il controllo precedente. Aspetta il completamento prima di spostare un lavoro. La pagina chiusa non aggiorna l’archivio. I cambiamenti intermedi tra due controlli possono sfuggire.

Le copie locali in `.studio/archivio-live` sono indipendenti dalle cartelle progetto. Ogni indice in `revisions` è identificato dal suo SHA-256 e rinvia ai dati gzip in `objects/xx/<sha256>.gz`. La verifica riguarda i byte decompressi. I file restano sul computer anche se si cancella un progetto. Per rimuovere l’archivio chiudi prima Studio e gestisci la cartella dedicata con il sistema operativo.

Il salvataggio riguarda dati di controllo, testi e codice nei formati riconosciuti, con un limite di 32 MiB per documento. Sono esclusi media, simulazioni binarie, modelli e file non idonei. Prima di eliminare una sorgente controlla le dipendenze e conserva una copia esterna. Il comando di archiviazione di un brano resta separato.

## Toolkit facoltativo per singolo progetto

Il toolkit del portale include `roccia_archive.py`. Eseguilo con Python 3.10 o successivo dalla cartella del toolkit sul computer che contiene il progetto. I comandi lavorano localmente, anche senza un client AI. Scegli un solo progetto e interrompi le modifiche a quel progetto durante la pulizia. Gli esempi usano la sintassi di Terminale su macOS.

## Salvare il progetto

```sh
P="$HOME/Desktop/Roccia MCP/Roccia Vision/projects/ritratto"
python3 -B roccia_archive.py "$P"
python3 -B roccia_archive.py "$P" --archive
```

Il primo comando esamina il progetto senza scrivere. Il secondo salva una revisione delle ricette e aggiorna l’indice privato. Per una canzone usa il percorso `Roccia Audio/progetti/<id>`. L’archivio rimane nella cartella del progetto. Copia l’intero progetto su un altro disco se devi proteggerti dalla perdita del computer. Cancellare la cartella da Finder elimina anche l’archivio.

- `.roccia-archive/index.json` elenca documenti e componenti dell’ultima revisione.
- `.roccia-archive/snapshots/<revision>/` contiene l’indice storico e le copie in `files/`, con i percorsi originali. Se i documenti non cambiano, la revisione viene riutilizzata.
- Le copie includono JSON di regia, versioni, mappe dei tempi, livelli degli effetti, ricette testuali, script, MIDI, SVG e sottotitoli. Le registrazioni, i video e i modelli binari restano separati. Conserva sempre le sorgenti. I parametri da soli possono essere insufficienti per ricostruire una scena.
- L’indice usa campi ricorrenti per riconoscere camere, movimenti, scene, effetti, arrangiamenti e collegamenti. Un movimento già incorporato soltanto nei fotogrammi non viene estratto dal filmato. Ogni JSON resta disponibile per intero. I componenti riportano il percorso relativo e il puntatore JSON, utile per recuperare una curva o una singola camera. L’archivio può contenere dati privati. Tienilo fuori da Git e dai pacchetti pubblici.

## Riutilizzare una parte

Scegli una voce in `components` nell’indice. Copia il valore di `revision` e la posizione della voce, a partire da zero. Il comando restituisce la parte salvata senza modificare il progetto.

```sh
python3 -B roccia_archive.py "$P" --component "$REVISION" 2
```

Puoi chiedere all’AI di leggere i valori della camera e adattarli a un altro progetto, controllando unità, durata, fotogrammi al secondo e riferimenti ai materiali. Prima di applicare modifiche conserva anche la revisione di destinazione.

## Liberare spazio sul Mac

Scegli i file uno alla volta con `--render` e `--model`. Sono ammessi solo file multimediali nelle cartelle di output previste e modelli derivati `assets/*.rvp` con ricevuta d’importazione Vision corrispondente e sorgente ancora presente. I render Vision sono in `out/`, `render/` o `renders/`. I render Audio sono in `renders/`. Conserva gli originali fuori dalle cartelle di output. La classificazione dei render si basa sul percorso e sul formato.

Per liberare spazio serve una seconda copia verificata. Se ancora manca, scegli una **nuova cartella** su un disco esterno già collegato. Sostituisci i percorsi con i tuoi. Puoi omettere il modello se vuoi liberare soltanto un video.

```sh
B="/Volumes/Archivio/ritratto-01"
python3 -B roccia_archive.py "$P" --render out/prova.mp4 --model assets/volto.rvp --backup-to "$B"
python3 -B roccia_archive.py "$P" --render out/prova.mp4 --model assets/volto.rvp --copy "$B"
```

Il comando con `--backup-to` copia solo la selezione, mantenendo i percorsi relativi. Se hai già una copia con la stessa struttura passa direttamente a `--copy`, che verifica i file senza scrivere. Controlla l’elenco, le dimensioni, la revisione e il campo `fingerprint` del piano. Chiedi conferma al proprietario prima di rimuovere i file. Solo dopo tale conferma imposta `PIANO` con l’impronta e ripeti la selezione identica.

```sh
python3 -B roccia_archive.py "$P" --render out/prova.mp4 --model assets/volto.rvp --copy "$B" --confirm "$PIANO"
```

Il comando controlla nuovamente entrambe le copie, salva le ricette e rimuove i soli file selezionati dal progetto, senza passare dal Cestino. Se cambia il piano, fermati e rivalutalo. La cancellazione avviene un file alla volta. Se il disco si scollega durante l’operazione, verifica quali file restano prima di riprovare.

Per ripristinare una risorsa, copia il file dal disco esterno nella stessa posizione relativa, evitando di sovrascrivere una versione successiva. Le revisioni che puntano a materiali rimossi richiedono il ripristino dei materiali per riprodursi integralmente.

## Limiti

Ogni documento può pesare fino a 32 MiB. Il totale dei documenti per revisione è limitato a 256 MiB, 10.000 file e 50.000 componenti. JSON incompleti, indici alterati e file selezionati tramite collegamenti interrompono la procedura. In caso di errore di copia conserva la sorgente e controlla la destinazione prima di ripartire in una nuova cartella.

## Revisione in Studio

Nella scheda Vision trovi il file corrente e le versioni audio collegate. Apri i gruppi per esplorare gli altri materiali. **Dati tecnici** conserva accesso alle informazioni archiviate, alle versioni audio precedenti e al fotogramma temporaneo dopo la consegna del film. Cambiare vista non elimina file.

**Mostra in cartella** chiede al browser di aprire il selettore di sistema nella cartella del file corrente. Puoi ispezionarla e chiudere la finestra. Studio ignora eventuali selezioni. Se il selettore non è disponibile, viene mostrato il percorso relativo.

Per un video fermati sul punto da correggere. **Indica** permette di toccare un punto o trascinare un rettangolo su foto e video. Su un modello seleziona direttamente un punto del campione 3D. Scrivere una nota fissa la vista. Espandi **Riferimento** per leggere il testo prima di copiarlo. **Copia per AI** usa gli appunti. Nessun invio automatico alla chat. Le bozze durano fino alla chiusura del lettore.

La posizione del cursore è espressa in minuti, secondi e millisecondi. Se disponibile compare anche il tempo di presentazione del fotogramma. La numerazione da zero usa gli fps di progetto solo per un master con durata compatibile o per la timeline di una scena. Per video a frequenza variabile usa il tempo di presentazione. Le coordinate 2D partono dall’angolo superiore sinistro dell’immagine, escluse le bande esterne. Gli XYZ si riferiscono al campione visualizzato.
