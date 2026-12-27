# Confrontare i processori sulla stessa sorgente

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

## Scegliere il tratto e il punto di applicazione

- `source_seconds` indica inizio e fine **nel file sorgente**. Sono ammessi da 20 ms a 10 s. Su una registrazione l'intervallo deve rientrare in una collocazione attiva, tenendo conto dell'eventuale scarto iniziale. Omettendo il campo si ascolta un estratto fino a 2 s scelto tra quelli con più energia.
- `apply_bars` limita **la proposta per il brano**. Per un conflitto fra cassa e basso dalla battuta 8 alla 10, usare `"apply_bars": [8, 10]`. Le battute partono da zero, la fine è esclusa. Omettendo questo campo si propone il trattamento sull'intera traccia. Le battute non selezionano i secondi nel file.
- La prova isola la sorgente. Restano fuori l'esecuzione delle note, il guadagno della traccia, gli altri insert, i gruppi e il master. La coda si ferma alla fine dell'estratto. Riascoltare l'effetto con il resto del brano prima della consegna.

## Leggere il risultato

`measured` riporta i valori prima del pareggio di ascolto. `delta` mostra la differenza rispetto ad A. Per una voce confrontare la variazione della dinamica fra i blocchi attivi (`active_spread_db`), la differenza fra picco e livello medio (`crest_db`) e la quota di energia per banda (`band_share_db`). Controllare anche il picco reale e la perdita in mono. La scelta finale dipende da come si sentono le parole, i respiri e gli attacchi.

Il motore pareggia l'ascolto usando i LUFS integrati, oppure il livello RMS se la misura LUFS manca, per esempio su un colpo breve. Riduce i livelli per lasciare margine ai picchi. `monitor_gain_db` riguarda solo la prova.

Auto attivo o già incorporato, una sorgente già elaborata e il blocco degli insert fermano la prova. Per ciascuna alternativa i parametri e le protezioni vengono controllati anche con l'anteprima di Catena. Le alternative escluse riportano `reason`, per esempio un plug-in assente, un picco sopra 0 dBTP, una perdita eccessiva in mono o una differenza dovuta al solo volume. Con `comparable=0` non viene creata alcuna cartella.

## Conservare una scelta

Usare gli argomenti `studio_chain` dell'alternativa scelta per una nuova anteprima. Verificare la destinazione e le battute. Per conservare la modifica ripetere la chiamata con `save=true` e il `preview_id` restituito da Catena. Si ottiene una nuova versione modificabile. Per i dettagli vedere [Forma, Catena e Auto](producer-tools.md).
