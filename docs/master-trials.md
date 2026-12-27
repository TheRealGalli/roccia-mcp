# Provare tre master dalla stessa versione

Confronta **Naturale**, **Definito** e **Potente**. Usa una versione numerata già salvata. Se la cosa più importante è l’ingresso della voce, indica le battute attorno a quell’ingresso. In assenza di una selezione il motore cerca un passaggio continuo ad alta energia di 16 secondi, o più breve se la versione dura meno.

Quando chiedi la prova in chat, l’agente usa `studio_inspect` e `studio_diagnose` per verificare i processori installati, l’uso di Auto, la voce e le scelte già impresse. Le lavorazioni ancora da applicare vanno salvate nella versione di partenza. La prova rilegge quella versione dal disco.

## Confronto in Studio

Le prove usano il mix scritto nella versione salvata. Se in Studio stai ascoltando con Auto o livelli diversi, il pannello ti avvisa. Per includere quegli interventi nel confronto, chiedi all’assistente di verificare `meta.roccia_monitor` e di preparare una versione che li applichi una sola volta.

1. Apri **Confronta master** da **Azioni** o cercalo nella tavolozza dei comandi. Scegli il passaggio automatico oppure una selezione, un loop o una sezione da 1 a 30 secondi.
2. Se hai aperto Studio con il collegamento autenticato del server locale, premi **Prepara prove**. Il motore elabora i tre profili sullo stesso tratto e li mostra appena pronti. Puoi continuare ad ascoltare le prove precedenti durante la preparazione.
3. Premi **Ascolta** o scegli direttamente un profilo. I tasti **1**, **2** e **3** passano da Naturale a Definito e Potente mantenendo il punto di ascolto. Per tornare su un attacco trascina il cursore sulla forma d’onda. **Pausa** conserva la posizione e **Esc** chiude il confronto.
4. Apri **Misure e interventi** per vedere livello, picco, compensazione di ascolto e motivazioni delle scelte locali. Se un controllo blocca il salvataggio, puoi comunque ascoltare il profilo e leggere il motivo.
5. Con il profilo desiderato attivo, premi **Salva** sul pulsante che riporta il suo nome. Studio crea una nuova versione modificabile. L’esportazione del brano completo richiede un passaggio separato.

### Se vedi «Copia richiesta»

Quando usi la cartella dal browser o il server locale è irraggiungibile, premi **Copia richiesta** e incolla il testo nella chat con l’assistente. Lascia aperto il confronto. Quando la scheda è visibile, Studio controlla se sono arrivate nuove prove per quella versione. Se stai già ascoltando un profilo, il confronto continua fino a quando premi **Aggiorna**.

Per salvare un profilo ascoltato, usa **Copia scelta** e incolla il testo in chat. Se la connessione si è interrotta durante un salvataggio diretto, controlla prima se la nuova versione è già presente.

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

## Richieste locali di Studio

Il server locale riceve le richieste autenticate su `POST /api/prove-master`. La pagina invia il progetto relativo `p`, la versione `version` e `source_bytes_sha256`, calcolato sul file JSON aperto. Per preparare un passaggio può indicare `from_bar` e `to_bar`. Per confermare una scelta invia `save: true`, `preview_id` e `choice` con l’eventuale `title`.

Studio segue il lavoro su `GET /api/lavori` e legge gli ascolti su `GET /api/prove-master`. Se il brano è occupato, attendi il completamento del lavoro. Se cambi cartella o modifichi la versione durante la preparazione, riapri la versione aggiornata e ripeti il confronto.
