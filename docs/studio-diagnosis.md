# Diagnosi di una versione di Studio

Dopo `studio_inspect`, chiedi all'agente di controllare una versione salvata. Con `studio_diagnose` legge il progetto, misura brevi estratti delle sorgenti e cerca il rapporto del mix normale nella cartella `renders/vN`. Puoi farlo prima di avere un master. Il controllo lascia intatti progetto e audio, senza caricare plug-in o avviare un render.

```json
{"project_dir": "/percorso/progetto", "version": "v4", "tracks": ["lead", "cori"]}
```

Usa gli ID di traccia restituiti da `studio_inspect`. Ometti `tracks` per esaminare tutte le sorgenti. Il rapporto del mix riguarda sempre il brano intero.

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
