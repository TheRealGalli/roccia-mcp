# Diagnosi di una versione di Studio

Dopo `studio_inspect`, chiedi all'agente di controllare una versione salvata. Con `studio_diagnose` legge il progetto, misura brevi estratti delle sorgenti e cerca il rapporto del mix normale nella cartella `renders/vN`. Puoi farlo prima di avere un master. Il controllo lascia intatti progetto e audio, senza caricare plug-in o avviare un render.

```json
{"project_dir": "/percorso/progetto", "version": "v4", "tracks": ["lead", "cori"]}
```

Usa gli ID di traccia restituiti da `studio_inspect`. Ometti `tracks` per esaminare tutte le sorgenti. Il rapporto del mix riguarda sempre il brano intero.

## Riepilogo in Studio

Su una versione salvata, **Diagnosi del mix** mostra fino a tre punti da riascoltare. Dà precedenza a eventuali problemi del master e alle sorgenti mancanti o con picchi elevati. Per evitare ripetizioni mostra un solo esempio per tipo di problema. L'agente conserva nell'output completo anche gli altri rilievi.

Ogni voce indica il motivo, una prova di ascolto e le tracce interessate. Per le coppie trovi le battute, i secondi, la banda e la durata stimata della sovrapposizione. Per una sorgente singola il punto compare solo se la finestra misurata rientra interamente in una delle sue posizioni nel brano. Le indicazioni sul master riguardano il mix intero. I blocchi e i trattamenti esistenti restano invariati.

Con il server locale il pannello usa `POST /api/diagnosi` con `p`, `versione` e `sha256` dei byte di `arrangements/vN.json`. Il server ricontrolla l'impronta dopo le misure e risponde con HTTP 409 se la versione è cambiata. Il pannello non salva alcun file.

In modalità cartella, per pubblicare il riepilogo chiedi all'agente di chiamare `studio_diagnose` sull'intera versione senza selezionare singole tracce.

```json
{"project_dir": "/percorso/progetto", "version": "v4", "publish": true}
```

Il solo file pubblicato è `.studio/diagnosi/v4.json` nel progetto. Una seconda pubblicazione sostituisce atomicamente il rapporto precedente della stessa versione. Senza `publish` il riepilogo rimane nel campo `review` della risposta MCP. L'impronta riguarda il file di arrangiamento. Dopo la sostituzione di un audio con lo stesso nome o un nuovo render, ripeti l'analisi per aggiornare le misure.

## Dove una parte rischia di coprirne un'altra

Per capire se il basso copre la cassa, includi **entrambe** le tracce in `tracks`. Lo stesso vale per voce principale e accompagnamento. `context.pairs` riporta le coppie esaminate in base ai ruoli e ai nomi di tracce, suoni e bus. `windows` indica quante finestre sono state controllate. Zero significa che le parti scritte non si incontrano o che il confronto è rimasto parziale.

In `context.findings` cerca prima la sezione e le battute. Se la voce si perde solo al ritornello, riascolta quel punto insieme alla traccia indicata in `competing`. I campi `seconds` e `bars` partono dallo zero del **brano**. Il parametro `source_seconds` di `studio_audition` parte invece dallo zero del **file**. Tieni conto del punto di ingresso, dei tagli, delle ripetizioni e della trasposizione prima di provare un intervento.

| Dato | Interpretazione |
|---|---|
| `goal`, `focus`, `competing` | `kick_bass` confronta cassa e basso fra 35 e 180 Hz. `voice_backing` confronta voce e accompagnamento fra 1 e 3 kHz. |
| `band_hz`, `focus_dbfs`, `competing_dbfs` | Sottobanda condivisa e livelli medi dei due segnali in quella banda, nel passaggio segnalato. |
| `overlap_ms`, `spectral_overlap` | Millisecondi di attività simultanea e frazione condivisa dello spettro nella banda, da 0 a 1. Il confronto tiene separati i canali stereo. |
| `hold`, `holds` | Sospendi la proposta e consulta i motivi per traccia. Per esempio verifica prima il sidechain già indirizzato al basso. |
| `audition` | Un'unica ipotesi d'ascolto per traccia concorrente, scelta tramite lo stesso catalogo di `studio_processors`. Verifica il risultato nel passaggio segnalato a volume equivalente. |

Un possibile mascheramento richiede attività simultanea, frequenze in comune e un livello della parte concorrente entro circa 6 dB sotto la parte in primo piano o superiore. Il controllo usa finestre da 100 ms e verifica l'attività ogni 10 ms. I suoni intenzionalmente sovrapposti possono soddisfare questi criteri. Prima di correggere qualcosa, ascolta se l'attacco della cassa o le parole si distinguono davvero.

La stima ricostruisce brevi estratti con tempo, posizioni, offset, note, volumi statici e panorama. Non simula insert, automazioni, bus e sidechain. Per sezione conserva il passaggio più evidente di ogni coppia. Analizza al massimo quattro coppie per tipo, sei sezioni distribuite sul brano e tre finestre di due secondi ciascuna per sezione e coppia. Senza sezioni indicate divide la durata in un massimo di tre parti. Con `context.limited` controlla la copertura e restringi la selezione alle due tracce d'interesse. Le coppie indicate come `partial` possono includere accordature personalizzate, troppe note simultanee o file illeggibili.

## Cosa ascoltare

- **Mono e fase**. Con `mono_loss` la somma mono perde più di 4 dB. Con `low_correlation` la correlazione sinistra/destra scende sotto 0,2. Controlla in mono le parti interessate e gli effetti di larghezza. `wide_lows` segnala nel mix un rapporto laterale/centrale sopra −20 dB sotto i 150 Hz.
- **Picchi**. `possible_clipping` indica almeno tre fotogrammi audio prossimi al fondo scala o un campione oltre il limite. `intersample_peak` indica un picco ricostruito superiore a +0,05 dBTP. Ascolta l'originale prima di intervenire. Questi indizi da soli non dimostrano una distorsione.
- **Voce**. `active_spread_db` misura la distanza tra il 90° e il 10° percentile RMS su almeno otto blocchi attivi di 100 ms. Sopra 12 dB verifica se si perdono parole. Una possibile risonanza tra 500 e 700 Hz va verificata su note diverse perché può coincidere con il canto.
- **Sovrapposizioni**. `same_source_and_parts` elenca le altre piste attive con lo stesso riferimento e parti scritte identiche, anche fuori dalla selezione. Controlla l'intenzione di una lavorazione parallela prima di aggiungere effetti.
- **Prova d'ascolto**. `audition` può proporre una sola verifica per voce, con ZL Compressor o ZL Equalizer 2 se rilevati in locale, oppure con il processore interno corrispondente. Il campo `hold` sospende le proposte in presenza di blocchi, Auto, modifiche già impresse, catene da rivedere o problemi da verificare prima. Confronta a pari volume in una nuova versione.

## Limiti delle misure

Per ogni traccia il controllo sceglie la finestra con più energia fra inizio, centro e fine, fino a due secondi ciascuna. Per uno stem considera la porzione più lunga indicata dalle parti, rispettando l'offset. `start_s` è riferito al file. Le misure precedono effetti, livelli e automazioni di mix. Una sorgente può già contenere Forma o tagli impressi nell'audio. Un estratto silenzioso o non leggibile lascia le misure indisponibili. Può sfuggire un difetto fuori dalla finestra scelta.

Con `render.status = matched_score` il rapporto corrisponde all'impronta dell'arrangiamento. `off_target_lufs` segnala uno scarto oltre 0,5 LU dall'obiettivo salvato. `above_ceiling` segnala il superamento del tetto di oltre 0,05 dB. I dati stereo restano vuoti se il render li ha omessi.

Un rapporto assente, incompleto, privo di impronta, riferito a un'altra versione o precedente al WAV o alle sorgenti controllate non fornisce valori di mix. L'impronta identifica la partitura e non garantisce l'integrità dei file audio. Per la consegna verifica il WAV definitivo con `measure_mix`.
