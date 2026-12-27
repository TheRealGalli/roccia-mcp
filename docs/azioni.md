# Azioni in Tela

Seleziona un punto, una riga o più battute e premi **Azioni** nel pannello della selezione. Puoi usare anche **Maiusc+A** oppure cercare **Azioni sulla selezione** in **⌘K** o **Ctrl+K**. La finestra indica le righe interessate. Senza selezione trovi MIDI e la richiesta di esportazione della versione aperta.

## Prova e modifica

Usa **Play** per avviare il trasporto. **Prova** fa ascoltare il valore scelto nel mix. **Originale** ripristina l’ascolto di partenza. Cambiare valore o chiudere con Esc scarta la prova. **Applica** effettua una singola modifica, annullabile con **⌘Z** o **Ctrl+Z**. Salva la versione per riprenderla con l’assistente.

Le operazioni sui colpi riguardano le righe con eventi modificabili. La selezione di un punto comprende tutte le note della sua cella. Restano valide le protezioni impostate in **Alternative e blocchi**.

| Comando | Risultato |
| --- | --- |
| Velocity | Scala gli accenti in proporzione. Con 80% ogni colpo mantiene quattro quinti della sua intensità scritta. |
| Trasponi | Sposta le note di un numero intero di semitoni. Occorre la nota di base del campione su tutte le righe interessate. |
| Swing | Sposta il secondo sedicesimo di ogni coppia. A 120 BPM il 20% ritarda di 25 ms. I valori negativi anticipano. Se un colpo cambierebbe cella, riduci il valore. |
| Varia batteria | Aggiunge un colpo leggero un sedicesimo prima dei colpi sui quarti. Usa celle libere, rispetta l’inizio della zona e conserva gli accenti originali. |
| Duplica | Copia i colpi in avanti. Una battuta vale 16 passi. La copia si ferma se incontra un colpo attivo o spento o supera la fine del brano. Dopo l’applicazione la selezione passa alle copie. |

Per confrontare altri timbri apri **Alternative e blocchi**. Seleziona una singola take registrata per **Intona voce**. Il pulsante **MIDI** apre le impostazioni dello strumento e della registrazione.

## Copia per l’AI

Scegli una richiesta e incollala nella chat collegata a Roccia MCP. Il browser copia testo con il progetto, la versione numerata e, quando servono, gli ID delle righe e le take. Se gli appunti sono bloccati, copia manualmente il testo evidenziato. Le operazioni locali iniziano dopo l’invio in chat.

- Su un file sorgente puoi chiedere tagli sugli attacchi. Su uno stem puoi anche chiedere la separazione con Demucs o la trascrizione MIDI di una tua registrazione monofonica isolata. Queste operazioni usano il file sorgente intero, anche quando selezioni una zona.
- Per righe o zone strumentali puoi richiedere fino a tre alternative di timbro con le stesse note. L’assistente usa `studio_variations` e salva la proposta che scegli con il suo `preview_id`. Per righe o zone vocali puoi richiedere una proposta di automazione della base sotto le frasi cantate.
- **Stem, MIDI e REAPER** riguarda l’intera versione indicata. La richiesta include il controllo degli effetti e delle risorse locali, la verifica dell’arrangiamento, il render e la consegna in una cartella nuova. Le tracce singole con i rispettivi effetti precedono il trattamento dei bus e il master.

Nella demo le richieste sono nascoste. Salva prima le modifiche locali. Per una bozza AI in diretta attendi la pubblicazione della versione numerata.
