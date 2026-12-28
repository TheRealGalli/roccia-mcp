# Forma, Catena e Auto con l'assistente

> Schiarisci il synth tra le battute 8 e 10. Lascia intatti il campione, le note e il compressore che ho bloccato. Fammi vedere quali parametri cambiano prima di salvare.

L'assistente parte da una versione numerata, verifica gli ID con `studio_rows` e legge la catena con `studio_inspect`. Usa le battute a partire da zero e gli ID effettivi delle tracce. Ogni anteprima restituisce i parametri prima e dopo, le eventuali avvertenze del motore e un `preview_id`. L'anteprima descrive le modifiche, senza produrre un file audio.

Per salvare, ripetere la stessa richiesta con `save=true` e il `preview_id` ricevuto. Indicare il titolo già nella richiesta iniziale oppure lasciare il titolo automatico in entrambe le chiamate. Se nel frattempo cambia la versione di partenza o ne viene salvata un'altra, rifare l'anteprima. La verifica riguarda l'arrangiamento e i parametri proposti. Non verifica il contenuto di tutti i file audio su disco.

Il risultato è una nuova versione modificabile. Per aggiungere una seconda modifica usare come `base` la `version` restituita dalla prima. Confrontare le revisioni con `studio_compare`. Il master resta un'operazione distinta. Prima di renderizzare, verificare gli strumenti locali con `studio_inspect` sulla nuova versione e controllare che le modifiche già incorporate nell'audio vengano rispettate.

## Forma

Esempio per `studio_shape` con un intervento leggero limitato alla zona richiesta.

```json
{
  "project_dir": "/progetti/Sessione",
  "base": "v3",
  "tracks": ["synth"],
  "band": 3,
  "y": 0.35,
  "eq_only": true,
  "bars": [8, 10],
  "title": "Aria sul synth"
}
```

Le bande da 0 a 3 corrispondono a fondo, calore, attacco e aria. `x` sposta il centro e `y` attenua o enfatizza la banda, entrambi tra −1 e 1. `width` ed `energy` vanno da 0 a 1. La risposta cambia con la famiglia dello strumento. Se si selezionano tutte le tracce insieme usa la risposta del mix.

**Adatta al suono** è attivo in Forma completa. In Catena → Impostazioni del gesto puoi disattivarlo per il prossimo tocco. Su un campione Forma legge la zona del gesto. Se i picchi lasciano poco margine, riduce la spinta. Un attacco molto marcato allunga il tempo di attacco del compressore. Su un suono già ampio interviene meno sull’ambiente. Con più sorgenti confronta il peso di ciascuna nella banda scelta per contenere le sovrapposizioni. Nel mix l’adattamento riguarda la dinamica e l’ambiente. I punti di EQ continuano a seguire la mano. I pennelli locali lavorano solo sulla zona con i parametri scelti.

Nel mix il tocco prende come riferimento le sorgenti udibili alla posizione di ascolto. In pausa osserva fino a un sedicesimo in avanti, durante la riproduzione guarda indietro per lo stesso intervallo. La finestra arriva al massimo a 180 ms. La modifica resta applicata alle righe scelte. Sulle forme collegate viene misurata la zona di ogni campione, con l’allineamento indicato in Catena. Le tracce escluse dall’ascolto non contribuiscono alla stima di sovrapposizione. Per mantenere la risposta immediata, il browser può usare finestre distribuite su intervalli estesi.

### Come leggere il risultato di studio_shape

Il motore locale mappa le battute richieste sui file sorgente. Considera attacchi, velocità di lettura delle note, durata, interruzione al colpo successivo, ripetizioni e punto iniziale degli stem. Omettendo `bars` osserva il brano intero, inclusa la coda. Conta una volta ogni porzione di file ripetuta e legge ogni campione degli intervalli risultanti. Per esempio, se la voce entra a metà di uno stem, il silenzio iniziale non sostituisce la sezione scelta.

- `changes[].measurement` indica durata complessiva nel file (`source_seconds`), numero di intervalli distinti (`source_windows`) e posizione del picco nel file sorgente (`peak_at_s`).
- `status` vale `measured` quando c’è segnale, `no_events` se la traccia non suona nella selezione, `silent` sotto la soglia di misura. Negli ultimi due casi compare un avviso e il gesto mantiene la risposta standard.
- Con segnale misurabile trovi in `changes[].adaptive` il motivo (`why`), il picco di campione (`peakDb`, dBFS), la differenza tra picco e RMS (`crestDb`, dB) e la correzione di guadagno del rack rispetto al gesto di partenza (`trimDb`, dB). Usa `adaptive=false` per la risposta precedente.

I picchi e il profilo delle bande descrivono il materiale originale. Per i gruppi, `adaptive.overlapMode` indica il metodo. Con `dry_10ms` il motore allinea l’energia delle tracce alla partitura ogni 10 ms, tenendo conto di velocità, guadagni e posizionamenti. `sharedEnergy` è la frazione di energia della riga presente insieme ad almeno un’altra sorgente selezionata. `overlap` è il peso da 0 a 1 usato per il gesto nella banda scelta. Con `source` il confronto resta globale per contenere il costo su brani molto lunghi o densi. La stima temporale usa il profilo di banda medio e precede pan, automazioni ed effetti. Per confermare un possibile mascheramento usa `studio_diagnose` sulle due righe e ascolta il passaggio. Verifica il risultato con il render locale prima del master. Una variazione delle misure restituite richiede una nuova anteprima per salvare.

- Omettendo `bars`, il gesto aggiunge una correzione all'EQ. Un gesto più ampio aggiorna anche la catena di Forma, conservando i processori bloccati. `eq_only=true` mantiene l'intera catena.
- Con `bars`, il motore aggiunge effetti locali dalla prima battuta fino alla seconda esclusa, senza duplicare i processori bloccati di Forma. Il motore applica le dissolvenze entro la selezione. Il rack globale rimane invariato. Si possono usare frazioni di battuta.
- Sorgente, note e registrazioni restano intatte. Gli insert locali si ascoltano nel render. Il browser approssima la catena di Forma.

## Catena

`studio_chain` esegue le azioni in ordine su una sola traccia. Le posizioni degli insert partono da 1 e si aggiornano dopo ogni operazione. Questo esempio aggiunge un filtro passa alto, poi esclude il primo processore alla sua destra.

```json
{
  "project_dir": "/progetti/Sessione",
  "base": "v4",
  "track": "synth",
  "edits": [
    {"action": "insert", "number": 1, "step": {"effect": "highpass", "params": {"hz": 55}}},
    {"action": "bypass", "number": 2, "value": true}
  ]
}
```

| Azione | Argomenti | Risultato |
| --- | --- | --- |
| `append` | `step` | Aggiunge un insert alla fine |
| `insert` | `number`, `step` | Inserisce nella posizione indicata |
| `replace` | `number`, `step` | Sostituisce lo stadio completo, compresi bypass e mix |
| `remove` | `number` | Elimina lo stadio |
| `move` | `number`, `to` | Posiziona lo stadio al numero di destinazione |
| `bypass` | `number`, `value` | Esclude con `true`, riattiva con `false` |

La catena può contenere fino a 32 stadi. Gli insert esterni accettano `mix` tra 0 e 1 e `bars` per limitare il trattamento, tranne `edit_audio` che ha intervalli propri. Con `replace`, ripetere le stesse `bars` dello stadio circoscritto. Per cambiare l'intervallo usare `remove` e `insert` insieme. I processori di Forma rimangono contigui, con il riverbero in fondo al rack. All'interno del rack sostituire solo con lo stesso effetto e rispettare i limiti dell'editor. Un blocco ambiguo o una modifica vietata annullano l'intera operazione.

## Auto

`studio_automate` usa coppie di battuta assoluta e valore, in ordine crescente. Questo esempio abbassa il volume al centro del passaggio e lo riporta al livello iniziale.

```json
{
  "project_dir": "/progetti/Sessione",
  "base": "v5",
  "tracks": ["synth", "pad"],
  "parameter": "volume",
  "points": [[8, 0], [9, -3], [10, 0]],
  "bars": [8, 10]
}
```

Sono disponibili `volume` da −80 a +12 dB, `pan` da −1 a +1, `lp` e `hp` da 20 a 22.000 Hz, `reverb` da 0 a 1. Con `bars` la curva conserva il suo andamento esterno e si raccorda entro la selezione. Omettere `bars` per sostituire l'intera curva di quel parametro. Le altre automazioni conservano il loro ordine.

La mandata di riverbero può generare una coda oltre la selezione. Un nuovo filtro automatico resta attivo alla frequenza di riposo fuori zona. Per un filtro fisso circoscritto usare un insert `lowpass` o `highpass` con `bars` in Catena.

I tre strumenti richiedono Node.js 22.12 o successivo sul computer di Studio.
