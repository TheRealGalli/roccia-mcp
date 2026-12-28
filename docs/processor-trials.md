# Confrontare i processori sulla stessa sorgente

In Studio apri **Menu ⌘K → Mix e master → Confronta effetti** nella versione della prova. Puoi cambiare sorgente durante il loop. Con `publish=true` l’ultimo confronto riuscito è indicato da `auditions/latest-vN.json`. Studio verifica la versione e i file audio prima di riprodurli. Le prove precedenti restano disponibili nelle cartelle dedicate.

> Sulla voce le sillabe più forti coprono le altre. Fammi ascoltare due compressioni leggere allo stesso volume dell'originale. Voglio scegliere prima di toccare la traccia.

Con `studio_inspect` l'assistente verifica la versione, Auto, le registrazioni e gli insert. Con `studio_diagnose` cerca un problema concreto e controlla i motivi per fermarsi. Se la traccia è adatta, `studio_processors` propone alternative disponibili sulla macchina. Si può passare il suo campo `candidates` direttamente a `studio_audition`, oppure specificare i parametri.

## Provare due regolazioni

```json
{
  "project_dir": "/progetti/Sessione",
  "base": "v4",
  "track": "voce",
  "candidates": [
    {
      "label": "Attacco rapido",
      "steps": [
        {"effect": "compressor", "params": {"threshold_db": -22, "ratio": 2, "attack_ms": 5}}
      ]
    },
    {
      "label": "Attacco morbido",
      "steps": [
        {"effect": "compressor", "params": {"threshold_db": -22, "ratio": 2, "attack_ms": 25}}
      ]
    }
  ],
  "source_seconds": [4, 8],
  "publish": true
}
```

Con `publish=true` si ottiene una nuova cartella `auditions/ab-…` nel progetto. Contiene l'originale A, le alternative B confrontabili in WAV stereo a 48 kHz e 24 bit e la scheda `audition.json`. Senza `publish` si ricevono solo le misure. L'arrangiamento e i file originali restano intatti.

Si possono confrontare da una a tre alternative, ciascuna con un massimo di quattro stadi attivi. Per un plug-in locale usare `effect="plugin"` e il nome esatto in `params.name`. Verificare i controlli con `studio_processors(name=...)`. Per confrontare ad esempio un compressore nativo e quello interno, inserirli in due alternative distinte.

## Provare una sorgente isolata

- `source_seconds` indica inizio e fine **nel file sorgente**. Sono ammessi da 20 ms a 10 s. Su una registrazione l'intervallo deve rientrare in una collocazione attiva, tenendo conto dell'eventuale scarto iniziale. Omettendo il campo si ascolta un estratto fino a 2 s scelto tra quelli con più energia.
- `apply_bars` limita **la proposta per il brano**. Per limitare una correzione alle battute da 8 a 10, usare `"apply_bars": [8, 10]`. Le battute partono da zero, la fine è esclusa. Omettendo questo campo si propone il trattamento sull'intera traccia. Le battute non selezionano i secondi nel file.
- La prova isola la sorgente. Restano fuori l'esecuzione delle note, il guadagno della traccia, gli altri insert, i gruppi e il master. La coda si ferma alla fine dell'estratto. Riascoltare l'effetto con il resto del brano prima della consegna.

## Verificare un conflitto fra due tracce

> La cassa sparisce sotto il basso nel ritornello. Fammi sentire entrambi con e senza un piccolo taglio sul basso, solo dove si sovrappongono.

1. In `studio_diagnose` includere entrambe le tracce. Scegliere una segnalazione in `context.findings` dopo aver ascoltato il passaggio. Rispettare eventuali blocchi (`hold`, `holds`).
2. Passare quella voce completa come `evidence` a `studio_processors`. Per una cassa coperta dal basso la traccia da trattare è il basso. Per una voce coperta dall'accompagnamento è l'accompagnamento.
3. In `studio_audition` usare lo stesso progetto e la stessa versione, insieme ai campi `track`, `candidates` e `masking` restituiti dal consulente. Omettere `source_seconds`. Con `publish=true` si ascoltano entrambe le parti in A e nelle alternative B. Il motore ricontrolla la diagnosi e limita la proposta di Catena al passaggio rilevato.

La prova ricostruisce le due parti a 48 kHz tenendo conto di ingressi, durata, intonazione, guadagno e pan. Il processore agisce soltanto su `competing`, con brevi dissolvenze interne al passaggio. Rimane invariata la traccia `focus`. Questo confronto precede automazioni, gruppi, sidechain e master. Si ferma se la diagnosi richiede di verificare un trattamento preesistente, se cambia il passaggio o se le tracce sono protette.

In `band` si leggono i livelli delle due parti nella banda segnalata. `margin_db` è il livello del focus meno quello della parte concorrente. Per esempio, da −3 a −2 dB si ottiene `margin_delta_db=+1`. Il segnale concorrente è sceso di 1 dB in quella banda. In `competing_delta` si vede se è sceso anche il resto dello strumento. `delta` descrive la somma delle due parti. I valori sono misurati prima della compensazione di ascolto. Una riduzione inferiore a 0,1 dB nella banda esclude la proposta. Una riduzione maggiore lascia comunque all'ascoltatore la verifica del risultato musicale.

## Leggere il risultato

`measured` riporta i valori prima del pareggio di ascolto. `delta` mostra la differenza rispetto ad A. Per una voce confrontare la variazione della dinamica fra i blocchi attivi (`active_spread_db`), la differenza fra picco e livello medio (`crest_db`) e la quota di energia per banda (`band_share_db`). Controllare anche il picco reale e la perdita in mono. La scelta finale dipende da come si sentono le parole, i respiri e gli attacchi.

Il motore pareggia l'ascolto usando i LUFS integrati, oppure il livello RMS se la misura LUFS manca, per esempio su un colpo breve. Riduce i livelli per lasciare margine ai picchi. `monitor_gain_db` riguarda solo la prova.

Auto attivo o già incorporato, una sorgente già elaborata e il blocco degli insert fermano la prova. Per ciascuna alternativa i parametri e le protezioni vengono controllati anche con l'anteprima di Catena. Le alternative escluse riportano `reason`, per esempio un plug-in assente, un picco sopra 0 dBTP, una perdita eccessiva in mono o una differenza dovuta al solo volume. Con `comparable=0` non viene creata alcuna cartella.

## Conservare una scelta

Con `preview.checked=true` il motore ha verificato che Catena aggiunga proprio i processori richiesti senza riscrivere quelli esistenti. Usare gli argomenti `studio_chain` dell'alternativa scelta per una nuova anteprima. Verificare la destinazione e le battute. Per conservare la modifica ripetere la chiamata con `save=true` e il `preview_id` restituito da Catena. Si ottiene una nuova versione modificabile. Per i dettagli vedere [Forma, Catena e Auto](producer-tools.md).
