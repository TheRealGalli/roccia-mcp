# Fare spazio alla voce in un progetto V6

Dopo aver registrato e salvato le take in Tela, puoi chiedere a Claude di controllare l’ingresso della voce rispetto alla base. Servono l’accesso alla cartella di progetto e il tool MCP locale `vocal_finish`. Il tool lavora in sola lettura. Non avvia un server web, non invia l’audio e non modifica il brano. Il client MCP riceve i tempi, le misure e l’eventuale testo fornito.

> Analizza le due voci del ritornello nella versione 13. Dove entrano, fammi una proposta per abbassare appena gli strumenti che le coprono. Lascia intatti il basso e la batteria. Mostrami i tempi e aspetta il mio OK.

## Prima di posizionare un effetto sul testo

Usa `song_context` sullo stesso arrangiamento. Con `language="auto"` Whisper stima la lingua.
Puoi indicarla con `language="it"`, cercare una frase con `find` e ottenere i tempi delle parole con
`word_timestamps=true`. Al primo utilizzo scarica il modello. La voce resta sul computer e il modello
collegato riceve il testo e le misure. Verifica le parole incerte e controlla i cambi di intensità
e brillantezza del mix insieme alle frasi. Per il brano intero usa `job_start` e `job_status`.
La [guida alla produzione vocale](vocal-production.md) spiega come passare dai secondi alle battute.

## Chiamata

```json
{
  "arrangement_path": "progetti/demo/arrangements/v13.json",
  "bars": [8, 24],
  "style": "reggaeton",
  "voice_ids": ["voce", "voce-2"],
  "backing_ids": ["pad", "lead"]
}
```

Solo `arrangement_path` è obbligatorio. Usa il percorso assoluto se il client parte da un’altra cartella. Specifica gli ID presenti nella versione salvata. `bars` conta da zero, include la prima battuta ed esclude l’ultima. Ammette frazioni di battuta. Se omesso copre il brano fino alla battuta finale.

- Senza `voice_ids` vengono considerate tutte le linee vocali attive su file del progetto.
- Senza `backing_ids` vengono proposte fino a tre tracce musicali con la sovrapposizione più lunga. Batteria e basso richiedono una scelta esplicita. Con `backing_ids: []` ottieni solo l’analisi delle voci.
- `lyrics` è un testo facoltativo fornito dall’utente. Viene restituito come dato, senza trascrizione o allineamento. Non attribuire parole o intenzioni alle singole frasi.

## Lettura del risultato

`voices` include il picco di ogni file nella selezione, prima degli effetti e del guadagno del mixer. `phrases` elenca inizio, fine, battute e sezione di ingresso. Le stime usano il livello RMS dei canali in finestre di 20 ms e riuniscono pause fino a 220 ms. Rumori o respiri possono essere scambiati per canto. Una registrazione molto bassa può sfuggire all’analisi.

`backing` riporta per ogni strumento i secondi di sovrapposizione con la voce. Le voci simultanee contano una volta sola. Per uno stem si misura il segnale del file (`stem_energy`). Per una parte suonata si stima la durata dagli eventi scritti (`written_rhythm`), usando un sedicesimo in assenza di durata. La sovrapposizione suggerisce dove ascoltare. Non dimostra che uno strumento stia coprendo la voce.

Ogni voce di `proposals` contiene l’ID di traccia e una curva di volume `append_automation` in battute e dB relativi. La curva scende in prossimità delle frasi, poi torna a zero. Le frasi ravvicinate condividono l’attenuazione. Gli estremi della selezione rimangono a zero. Se la stessa curva è già presente, il tool la esclude. Controlla comunque le altre automazioni prima di approvare una seconda passata.

| Stile | Riduzione della base | Anticipo | Rilascio |
| --- | ---: | ---: | ---: |
| `pop` | 2,5 dB | 70 ms | 270 ms |
| `rap` | 3,5 dB | 35 ms | 140 ms |
| `reggaeton` | 2,8 dB | 45 ms | 180 ms |
| `intimate` | 1,8 dB | 100 ms | 420 ms |

`auto` legge il genere dell’arrangiamento o del progetto e usa `pop` se manca una corrispondenza. Si tratta di punti di partenza da confrontare all’ascolto.

## Rumore, timbro e spazio per la voce

`voices[].analysis` descrive il file prima degli effetti. `active_dbfs` e `noise_floor_dbfs` stimano il livello delle frasi e quello dei passaggi deboli. Un valore nullo indica che mancano dati sufficienti. `noise_detected` segnala un fondo persistente. `tail_detected` richiede almeno due decadimenti graduali. Potrebbero essere respiri o finali di frase. Quando questi indizi sono presenti, `vocal_produce` propone un’espansione parallela leggera. Se rileva code ripetute evita di aggiungere delay e riverbero. Questo intervento può attenuare le code nelle pause. Non separa un’eco sovrapposta al canto.

`resonance_hz` indica una concentrazione ricorrente fra 500 e 700 Hz. `resonance_db` la confronta con le bande vicine. Potrebbe coincidere con una nota della voce. Ascolta il taglio proposto anche in bypass. `presence_db` e `air_db` misurano il contributo relativo di 2–5 kHz e 8,5–14 kHz. La catena adatta i piccoli aumenti al genere e al contenuto. La corsia `voce-2` è trattata come doppia, salvo un ruolo esplicito da voce principale.

Sugli strumenti musicali coincidenti, `append_inserts` propone anche un taglio intorno ai 500 Hz limitato alle battute della frase. Restano disponibili fino a 32 insert per traccia, compresi quelli esistenti. Se necessario hanno precedenza le frasi più lunghe. Con `vocal_produce`, una catena personalizzata sullo strumento esclude questo EQ automatico e `duck:false` disattiva anche le curve di volume.

## Solo dopo l’approvazione

1. Ricontrolla la versione e le take. Se nel frattempo sono cambiate, ripeti l’analisi prima di applicare la proposta.
2. Crea una copia di lavoro nuova in `compose/`. Per ciascuna traccia approvata aggiungi una volta l’oggetto `append_automation` alla lista `automation`, creandola se manca. Aggiungi alla lista `inserts` solo i passaggi approvati di `append_inserts`. Conserva i punti e gli effetti precedenti, le note e i file voce.
3. Chiama `arrangement_validate` sulla copia con `project_dir` impostato sulla cartella del brano. Se passa, salva con il comando locale `versione`, poi esegui `render` sul numero di versione appena restituito. Nell’esempio il numero è `v14`.

```sh
./motore/.venv/bin/python motore/scripts/loops.py versione progetti/demo progetti/demo/compose/proposta.json
./motore/.venv/bin/python motore/scripts/loops.py render progetti/demo v14
```

Confronta le stesse battute nelle due versioni. Ascolta l’attacco delle parole, le pause e il ritorno della base alla fine della frase. La versione di partenza resta disponibile. Per le richieste dalla pagina vedi [il flusso locale con Claude](loops-claude.md).

In V6 puoi anche usare [vocal_produce](../skill/roccia-music/references/vocals.md) per preparare e salvare
una proposta con effetti, montaggio e automazioni sulla base. `vocal_finish` rimane in sola lettura.
