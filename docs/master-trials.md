# Provare tre master dalla stessa versione

Chiedi all’agente di confrontare **Naturale**, **Definito** e **Potente**. Usa una versione numerata già salvata. Se la cosa più importante è l’ingresso della voce, indica le battute attorno a quell’ingresso. In assenza di una selezione il motore cerca un passaggio continuo ad alta energia di 16 secondi, o più breve se la versione dura meno.

Prima della prova l’agente verifica con `studio_inspect` e `studio_diagnose` i processori installati, l’uso di Auto, la voce e le scelte già impresse. Le lavorazioni ancora da applicare vanno salvate nella versione di partenza. La prova rilegge quella versione dal disco.

## Confronto in Studio

1. Apri **Confronta master** da **Azioni** o cercalo nella tavolozza dei comandi. Scegli il passaggio automatico oppure una selezione, un loop o una sezione da 1 a 30 secondi.
2. Premi **Copia richiesta** e incolla il testo nella chat con l’assistente. Quando l’assistente ha preparato le prove, premi **Aggiorna**. Studio apre l’ultima serie disponibile per la versione corrente.
3. Premi **Ascolta** o scegli direttamente un profilo. I tasti **1**, **2** e **3** passano da Naturale a Definito e Potente mantenendo il punto di ascolto. Per tornare su un attacco trascina il cursore sulla forma d’onda. **Pausa** conserva la posizione e **Esc** chiude il confronto.
4. Apri **Misure e interventi** per vedere livello, picco, compensazione di ascolto e motivazioni delle scelte locali. Se un controllo blocca il salvataggio, puoi comunque ascoltare il profilo e leggere il motivo.
5. Con il profilo desiderato attivo, premi **Copia scelta** e incolla il testo nella chat. L’assistente salva una nuova versione quando riceve la richiesta. L’esportazione del brano completo richiede un passaggio separato.

## Ascolto

L’agente può lanciare `studio_masters` con `job_start` e controllare `job_status`. Per otto secondi a 120 BPM bastano quattro battute. Il conteggio parte da zero, l’estremo finale è escluso e sono ammesse anche frazioni di battuta.

```json
{
  "project_dir": "/progetti/prova",
  "version": "v3",
  "from_bar": 8,
  "to_bar": 12
}
```

Per scegliere il passaggio automaticamente, ometti entrambi gli estremi. La durata selezionata può andare da 1 a 30 secondi. Il motore elabora il mix completo una sola volta per conservare automazioni, sidechain, riverberi e interventi definiti su battute precise. Applica anche gli insert già presenti sul master. Le tre catene lavorano sullo stesso estratto con fino a due secondi di contesto per lato. I file di ascolto contengono soltanto il tratto scelto.

| Profilo | Scelta di partenza |
| --- | --- |
| Naturale | Mantiene la catena originale e riserva più margine agli attacchi. |
| Definito | Valuta i medio-bassi e la presenza. Se l’equilibrio è già adeguato mantiene il timbro. |
| Potente | Valuta corpo e dinamica, rispettando la compressione già impostata e il limite del progetto. |

La [guida ai profili](master-profiles.md) descrive i criteri delle tre catene.

I WAV stereo a 48 kHz e 24 bit si trovano in `auditions/masters/<preview_id>/`, accanto a `manifest.json`. Ogni prova ha una propria cartella. I tre ascolti sono compensati in volume. La [guida alle misure](master-audit.md) spiega gli avvisi e le condizioni che impediscono di scegliere una variante. Il campo `before` misura il segnale dopo gli insert comuni. Le motivazioni di ciascuna variante sono in `candidates[].reasons`.

## Salvare la scelta

Dopo l’ascolto, passa a `studio_masters` l’identificativo restituito dalla prova e il profilo scelto. Usa gli stessi progetto e versione, omettendo gli estremi della selezione.

```json
{
  "project_dir": "/progetti/prova",
  "version": "v3",
  "preview_id": "0123456789abcdef01234567",
  "choice": "definito",
  "save": true
}
```

L’identificativo nell’esempio è illustrativo. La scelta può essere `naturale`, `definito` o `potente`. Per assegnare un titolo aggiungi `title`. Il motore verifica l’arrangiamento, i file delle tracce attive, il manifest e il WAV scelto prima di salvare una nuova versione modificabile. L’attenuazione di confronto resta nei file di prova. Se ripeti il confronto da una versione appena creata, il motore recupera la catena di partenza per evitare di sommare le correzioni.

Gli identificativi dei file audio non coprono i cambiamenti ai plug-in installati. Dopo averli aggiornati, ripeti la prova. Per la consegna fai un render completo della nuova versione e controlla le misure sull’intero brano. Il livello e la risposta dei processori dinamici possono variare rispetto al solo estratto.
