# Azioni in Tela

Seleziona un punto, una riga o più battute e premi **Azioni** nel pannello della selezione. Puoi usare anche **Maiusc+A** oppure cercare **Azioni sulla selezione** in **⌘K** o **Ctrl+K**. La finestra mostra in alto il nome della traccia o del brano e l’intervallo attivo. **Cambia** apre il selettore di tracce e battute. Se parti senza selezione, usa **Scegli tracce e battute**.

## In Studio

Le prime due proposte dipendono dalla selezione. Con una nota puoi regolare **Intensità** direttamente dal pannello. Per un’intera riga di batteria puoi confrontare i timbri o aggiungere colpi leggeri quando c’è spazio. Per le altre regolazioni apri **Altri strumenti**. I comandi incompatibili con i blocchi della selezione restano nascosti.

Con una voce selezionata, **Intona voce** interviene sulle note e **Spazio voce** misura dove la base copre il cantato. **Allinea voce** anticipa o ritarda l’intera take attiva, anche se hai scelto un intervallo da riascoltare. **MIDI** apre le impostazioni dello strumento e della registrazione.

### Sul brano intero

Salva la versione per usare questi strumenti. Anche se hai selezionato una traccia, entrambi riguardano il mix.

- **Diagnosi del mix** cerca i passaggi da riascoltare. Con il server locale Studio analizza la versione sul computer. Se hai aperto una cartella, Studio legge il rapporto della versione salvata. Se manca, usa **Copia richiesta** nella finestra di diagnosi, invia il testo alla chat con Roccia MCP e premi **Aggiorna** quando il rapporto è pronto. Il comando `studio_diagnose` con `publish=true` salva il rapporto nella cartella del progetto.
- **Confronta master** apre il confronto tra tre prove della versione salvata a volume pareggiato. Se mancano le prove, puoi copiare la richiesta per prepararle.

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

Apri **Copia per l’AI** e scegli una richiesta. Le etichette distinguono selezione, file sorgente e brano intero. Incolla e invia il testo nella chat collegata a Roccia MCP per avviare il lavoro. Il browser copia testo con il progetto, la versione numerata e, quando servono, gli ID delle righe e le take. Se gli appunti sono bloccati, copia manualmente il testo evidenziato.

- Su un file sorgente puoi chiedere tagli sugli attacchi. Su uno stem puoi anche chiedere la separazione con Demucs o la trascrizione MIDI di una tua registrazione monofonica isolata. Queste operazioni usano il file sorgente intero, anche quando selezioni una zona.
- Per righe o zone strumentali puoi richiedere fino a tre alternative di timbro con le stesse note. L’assistente usa `studio_variations` e salva la proposta che scegli con il suo `preview_id`. Per righe o zone vocali puoi richiedere una proposta di automazione della base sotto le frasi cantate.
- **Stem, MIDI e REAPER** riguarda l’intera versione indicata. La richiesta include il controllo degli effetti e delle risorse locali, la verifica dell’arrangiamento, il render e la consegna in una cartella nuova. Le tracce singole con i rispettivi effetti precedono il trattamento dei bus e il master.

Nella demo le richieste sono nascoste. Salva prima le modifiche locali. Per una bozza AI in diretta attendi la pubblicazione della versione numerata.


### Effetti sulla voce registrata

Seleziona una sola riga vocale con la take attiva e apri **Azioni → Copia per l’AI → Effetto voce**. Il primo suggerimento dipende dal ruolo. Puoi cambiare il trattamento, per esempio da Intima a Vocoder, prima di premere **Copia prova voce A/B**. Studio copia la richiesta, senza avviare il microfono o trasmettere la registrazione.

Incolla il testo nella chat collegata a Roccia MCP. Chiede di verificare la disponibilità locale degli effetti e preparare due brevi WAV a volume pareggiato nella cartella del progetto. A è la sorgente isolata, B aggiunge gli effetti scelti. La prova precede la catena già presente e il mix. Se la take è già elaborata, gli insert sono protetti o Auto è incorporato, il pannello indica il motivo per cui manca il comando.

In **Menu ⌘K → Mix e master → Confronta effetti** ascolta entrambi i file e indica se vuoi tenere B. La richiesta prevede una nuova versione solo dopo la tua approvazione. Su una riga intera usa `vocal_produce`. Su una selezione di battute usa `studio_chain` con effetti limitati all’intervallo. In entrambi i casi il motore locale usa `studio_audition` per il confronto e conserva la take originale.
