# Azioni in Tela

Seleziona un punto, una riga o più battute e premi **Azioni** nel pannello della selezione. Puoi usare anche **Maiusc+A** oppure cercare **Azioni sulla selezione** in **⌘K** o **Ctrl+K**. La finestra indica la selezione attiva e propone fino a due azioni. Apri **Altri strumenti** per vedere gli altri comandi disponibili. Le modifiche incompatibili con i blocchi della selezione restano nascoste.

Con una nota selezionata puoi aprire **Intensità** direttamente dal pannello. Per un’intera riga di batteria puoi confrontare i timbri o aggiungere colpi leggeri quando c’è spazio. Con una take vocale, **Intona voce** interviene sulle note e **Spazio voce** misura dove la base copre il cantato e permette di ascoltare la correzione prima di applicarla.

Senza selezione, **MIDI** apre le impostazioni dello strumento e della registrazione. **Confronta master** apre il confronto tra tre prove della versione salvata a volume pareggiato. Se mancano le prove, puoi copiare la richiesta per prepararle. Con modifiche in corso usa prima **Salva versione**.

## Prova e modifica

Usa **Play** per avviare il trasporto. **Prova** fa ascoltare il valore scelto nel mix. **Originale** ripristina l’ascolto di partenza. Cambiare valore, tornare a **Tutte le azioni** o chiudere con Esc scarta la prova. **Applica** effettua una singola modifica, annullabile con **⌘Z** o **Ctrl+Z**. Salva la versione per riprenderla con l’assistente.

Le operazioni sui colpi riguardano le righe con eventi modificabili. La selezione di un punto comprende tutte le note della sua cella. Restano valide le protezioni impostate in **Alternative e blocchi**.

| Comando | Risultato |
| --- | --- |
| Intensità (velocity) | Scala gli accenti in proporzione. Con 80% ogni colpo mantiene quattro quinti della sua intensità scritta. |
| Trasponi | Sposta le note di un numero intero di semitoni. Occorre la nota di base del campione su tutte le righe interessate. |
| Swing | Sposta il secondo sedicesimo di ogni coppia. A 120 BPM il 20% ritarda di 25 ms. I valori negativi anticipano. Se un colpo cambierebbe cella, riduci il valore. |
| Varia batteria | Aggiunge un colpo leggero un sedicesimo prima dei colpi sui quarti. Usa celle libere, rispetta l’inizio della zona e conserva gli accenti originali. |
| Duplica | Copia i colpi in avanti. Una battuta vale 16 passi. La copia si ferma se incontra un colpo attivo o spento o supera la fine del brano. Dopo l’applicazione la selezione passa alle copie. |

Apri **Alternative e blocchi** per confrontare i timbri e scegliere quali caratteristiche proteggere.

## Copia per l’AI

Apri **Copia per l’AI**, scegli una richiesta e incollala nella chat collegata a Roccia MCP. Il browser copia testo con il progetto, la versione numerata e, quando servono, gli ID delle righe e le take. Se gli appunti sono bloccati, copia manualmente il testo evidenziato. Le operazioni locali iniziano dopo l’invio in chat.

- Su un file sorgente puoi chiedere tagli sugli attacchi. Su uno stem puoi anche chiedere la separazione con Demucs o la trascrizione MIDI di una tua registrazione monofonica isolata. Queste operazioni usano il file sorgente intero, anche quando selezioni una zona.
- Per righe o zone strumentali puoi richiedere fino a tre alternative di timbro con le stesse note. L’assistente usa `studio_variations` e salva la proposta che scegli con il suo `preview_id`. Per righe o zone vocali puoi richiedere una proposta di automazione della base sotto le frasi cantate.
- **Stem, MIDI e REAPER** riguarda l’intera versione indicata. La richiesta include il controllo degli effetti e delle risorse locali, la verifica dell’arrangiamento, il render e la consegna in una cartella nuova. Le tracce singole con i rispettivi effetti precedono il trattamento dei bus e il master.

Nella demo le richieste sono nascoste. Salva prima le modifiche locali. Per una bozza AI in diretta attendi la pubblicazione della versione numerata.
