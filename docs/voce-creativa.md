# Dare un carattere alla voce

> Sulla voce principale tieni il respiro della strofa. Fammi ascoltare la stessa frase del ritornello in due modi, una volta vicina e una con un accenno di sintetizzatore. Lascia la base e il master come sono. Scelgo dopo averle confrontate con l’originale.

Per cominciare basta indicare **quale voce, in che punto e cosa deve arrivare a chi ascolta**. Salva la versione con la [take attiva](registrare-voce.md). Se hai una seconda voce, specifica se rafforza la prima, canta un’armonia o risponde negli spazi vuoti. Puoi usare la stessa registrazione per più prove senza riscrivere il file.

## Scegliere la frase

Cerca una frase con un attacco piano, una vocale forte, una S e un respiro. Includi l’inizio della frase dopo. È lì che si sente se un’eco copre una parola. Ascoltala una volta da sola e una nel punto più pieno del brano.

L’agente usa `studio_rows` per risalire dalla riga di Tela alla take attiva e `studio_inspect` per verificare versione, posizione, livelli, blocchi, Forma, Auto ed effetti già applicati. La [diagnosi del mix](studio-diagnosis.md) con `studio_diagnose` individua i passaggi da ricontrollare. Per leggere le frasi della sola voce bastano `vocal_finish`, il percorso di `arrangements/vN.json`, `voice_ids` e `backing_ids=[]`. Se serve collocare un effetto su una parola, `song_context` trascrive in locale e invia il testo al modello collegato. Verifica l’attacco a orecchio.

| Cosa senti | Cosa provare | Quando fermarti |
| --- | --- | --- |
| Le ultime parole spariscono anche in solo | Confronta frasi forti e deboli. Prova un livellamento leggero o una curva solo sulla parola. | Abbassa `max_gain_db` se nelle pause sale il rumore della stanza. |
| Le S pungono ma le vocali sono chiare | Prova un solo de-esser. Riduci prima un eventuale aumento degli alti. | Se la dizione perde nitidezza, riduci `max_db` o torna alla versione asciutta. |
| C’è una coda nella registrazione | Controlla `tail_detected` e ascolta il silenzio fra due frasi. Ometti il blocco di ambiente. | Se il respiro si tronca, alleggerisci l’espansione. Una riflessione già sovrapposta alla voce può richiedere un’altra take. |
| Una nota rimbomba | Confronta il picco di `resonance_hz` su note diverse. Prova un piccolo taglio solo se ricorre alla stessa frequenza. | Se il picco segue la melodia, potresti togliere corpo alla nota. |
| La voce è chiara da sola e scompare sul ritornello | Controlla `voice_backing` in `context.findings`. Prova [Spazio voce](spazio-voce.md) o confronta la coppia voce e strumento intervenendo su quest’ultimo. | Se esiste già una curva efficace, conservala. Evita un secondo abbassamento automatico della base. |
| Le sillabe più forti gracchiano | Controlla i picchi della sorgente e prova un’altra take allo stesso volume. | Se la registrazione è già distorta, abbassare il master lascia la distorsione nella voce. |
| Una nota scivola | Su una voce singola usa [Intona voce](intonazione.md) solo sul tratto scelto dopo aver verificato tonalità e intenzione. | Conserva i portamenti espressivi. Verifica in `meta.voice_edits` se la correzione è già nel file. |

## Provare un’idea per ruolo e genere

Chiedi all’agente di elencare le ricette con `vocal_plugins(recipe="list")`. Per ciascuna trova il ruolo, i generi suggeriti, il carattere, la disponibilità e cosa ascoltare. Una ricetta è un punto di partenza modificabile.

| Obiettivo | Prima prova | Seconda prova |
| --- | --- | --- |
| Cantautorato, folk o soul vicino al microfono | `intimate_lead` sulla principale | Togli il piccolo riverbero e mantieni il respiro più convincente. |
| Trap o drill con sillabe ben scandite | `trap_bright` sulla principale | Abbassa la brillantezza oppure togli l’eco se si accavalla al verso seguente. La ricetta lascia libera l’intonazione. |
| Pop o reggaeton con una base fitta | `pop_forward` sulla principale | Riduci l’enfasi sulle medie se le vocali forti diventano dure. |
| Rap con una risposta filtrata | `phone_adlib` sulla risposta | Allarga la banda se le parole si capiscono poco. Lascia la frase principale al centro. |
| Ritornello rock o pop con una vera doppia | `wide_doubles` sulla seconda take | Riduci la copia artificiale se le consonanti si sdoppiano. Controlla in mono insieme alla principale. |
| Cori R&B o dream pop | `ambient_backing` sui cori | Accorcia la coda prima di un cambio di accordo o togli il chorus per stabilizzare le note. |
| Frase parlata o cantata in un ritornello elettronico | `synth_vocoder` su una risposta | Riduci la quota sintetica e verifica il ritorno alla voce naturale. |

### Combinare parti di ricette

Per una strofa morbida con una risposta rapida, recupera i dettagli con `vocal_plugins(recipe="intimate_lead")` e ripeti con `pop_forward` e `phone_adlib`. Controlla `available` e unisci le liste in `block_order`, scegliendo al massimo un blocco per colonna.

| 1 · Timbro | 2 · Carattere | 3 · Ambiente |
| --- | --- | --- |
| `intimate_lead.blocks.tone` | `pop_forward.blocks.character` | `phone_adlib.blocks.space` |
| Filtro passa-alto e de-esser | Compressione | Eco breve |

La prima prova usa i primi tre processori. La seconda aggiunge solo l’eco. Se scegli la catena intera di una singola ricetta, trovi già tutto in `steps`. Controlla eventuali processori esistenti prima di aggiungerne altri. Per un’alternativa locale, `native_swap.step` può sostituire lo stadio `native_swap.number` della ricetta originale solo con `native_swap.available=true`. La numerazione parte da uno. Se hai combinato blocchi, ricontrolla quale effetto occupa quella posizione. Verifica i controlli con `vocal_plugins(name=...)` e il risultato con una prova audio.

### Sentire quanto sintetizzatore serve

Il vocoder integrato usa il ritmo e l’articolazione della voce per modellare un sintetizzatore a nota fissa. Scegli una nota adatta agli accordi del passaggio. L’esempio presuppone che il Do3 sia adatto alla frase. Per sentire il cambiamento si varia solo `mix`.

- `midi` imposta l’altezza fra 24 e 84, anche frazionaria. 48 corrisponde a Do3.
- `bands` va da 12 a 48, in numeri interi. Parti da 24, scendi per un effetto più ruvido o sali per cercare più dettaglio.
- `clarity` da 0 a 1 lascia passare parte delle consonanti. Prova 0,7 e ascolta gli attacchi.
- `mix` sta fuori da `params`. A 1, valore predefinito, senti tutta la parte elaborata. A 0 resta la registrazione di partenza.

Esempio per `studio_audition`. Sostituisci progetto, versione, ID e intervallo con quelli della registrazione. Per questa prova scegli una sorgente pulita senza Auto attivo o già incorporato.

```json
{
  "project_dir": "/progetti/Sessione",
  "base": "v1",
  "track": "voce",
  "source_seconds": [1, 3],
  "candidates": [
    {"label": "Accenno sintetico", "steps": [
      {"effect": "vocoder", "params": {"midi": 48, "bands": 24, "clarity": 0.7}, "mix": 0.3}
    ]},
    {"label": "Sintetizzatore in primo piano", "steps": [
      {"effect": "vocoder", "params": {"midi": 48, "bands": 24, "clarity": 0.7}, "mix": 0.6}
    ]}
  ],
  "publish": true
}
```

## Scegliere prima di salvare

Dopo la pubblicazione, nella versione aperta scegli **Menu ⌘K → Mix e master → Confronta effetti**. Premi **Ascolta** e passa da A a una delle B mantenendo la posizione. Se ci sono più prove della stessa versione, qui appare l’ultima riuscita. Le precedenti restano nella cartella `auditions`. Se il brano è cambiato riapri la versione e chiedi un nuovo confronto.

1. **Ascolta la stessa frase a volume pareggiato.** Con `publish=true` l’agente prepara in locale l’originale A e le alternative B confrontabili nella nuova cartella `auditions/ab-…` del progetto. Ogni prova ammette da una a tre alternative con un massimo di quattro effetti ciascuna. Puoi tenere A e lasciare intatta la versione. Con `comparable=0` leggi il motivo dell’esclusione. Rispetta blocchi, Auto e trattamenti già impressi.
2. **Controlla il punto di ascolto.** `source_seconds` indica da 20 ms a 10 secondi nel file attivo. `apply_bars` limita la proposta nel brano, con battute da zero e fine esclusa. Lascia spazio alle code. La prova isolata precede il guadagno della traccia, gli altri insert, i gruppi e il master. La compensazione `monitor_gain_db` serve solo per il confronto.
3. **Salva la scelta una volta sola.** Per aggiungere gli effetti in Catena segui la [procedura di confronto](processor-trials.md). In alternativa, per una produzione vocale, usa `vocal_produce` con `arrangement_path`, `voice_ids` limitato alla traccia con la take scelta, `chains` che associa il suo ID di traccia agli stadi ascoltati, `duck=false`, `master="project"` e `save=false`. Riporta eventuali `apply_bars` in `bars` su ogni stadio. L’anteprima mostra i parametri. Controlla la destinazione e le modifiche, poi conferma la scelta con gli stessi argomenti, `save=true` e il `preview_id` di quella anteprima. Si crea una nuova versione. Se cambi take o processori ripeti l’ascolto.
4. **Riascolta nel mix locale.** Confronta le versioni con `studio_compare` e rileggi `studio_inspect`. Controlla Forma, le curve di Spazio voce, Auto e i processori disponibili sul computer. Il browser approssima parte della catena. Con [Confronta master](master-trials.md) e `studio_masters` ascolta nel motore locale l’ingresso della voce, le code e il passaggio più pieno. Verifica cosa è stato applicato, anche in mono. Conserva l’equilibrio scelto e controlla LUFS e picco reale del render completo quando chiedi l’esportazione.
