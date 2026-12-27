# Suonare e registrare in MIDI

Apri un brano in **Tela**, poi scegli **Azioni → MIDI** oppure premi **⇧M**. Il pannello permette di scegliere una traccia anche senza una selezione iniziale.

1. Collega il controller e premi **Attiva MIDI** in Chrome o Edge. Consenti l’accesso agli ingressi e verifica quali sono attivi.
2. Scegli una traccia strumento e suona un tasto. Il pannello mostra nota, canale e intensità. Puoi continuare a provare senza scrivere nulla.
3. Premi **Registra MIDI** per partire subito. Se vuoi partire dalla Tela, premi **Arma per dopo**, chiudi il pannello e usa la barra spaziatrice. Il simbolo accanto al titolo passa da ○ MIDI a ● MIDI durante la registrazione.
4. Suona. Ogni attacco va alla prima traccia selezionata in quel momento. Al cambio di riga le note già premute conservano la loro destinazione. Gli stem audio non ricevono note.
5. Fermati con **Ferma e tieni** o la barra spaziatrice in Tela. Le note diventano una nuova parte per ciascuna traccia suonata. Puoi annullare tutta la presa insieme. Premi **Disarma** per tornare al solo ascolto e salva una versione per conservare le modifiche.

Se si scollega l’ultimo ingresso, lo Studio disarma il MIDI e prova a inserire le note già suonate. Se non riesce a inserirle, le mantiene in memoria. Premi **⇧M** e scegli **Riprova** dopo aver risolto il problema. **Scarta presa** richiede conferma. Prima di chiudere il browser salva una versione.

## Quanto correggere

**Quantizza a 1/16** regola la distanza che ogni attacco percorre verso il sedicesimo più vicino. Con un anticipo di 30 ms, il 50% lascia 15 ms di anticipo. A zero mantieni il tempo originale. Al 100% ogni attacco cade sulla griglia. **Dinamica** moltiplica la forza del tasto dal 50% al 150%, con limite alla massima intensità. Entrambi i controlli agiscono sui nuovi attacchi.

## Accordi, batteria e pedale

Su uno strumento con nota di base, lo Studio conserva insieme le diverse altezze, la durata di ogni tasto e il pedale sustain (CC64). La durata udibile dipende anche dalla lunghezza del campione e dal limite della traccia. Per il pitch bend, scegli l’intervallo in semitoni. Lo Studio legge la posizione della rotella all’attacco e conserva anche le frazioni di semitono. I movimenti successivi sulla nota tenuta non vengono registrati.

Sulla batteria e sui campioni senza nota di base, ogni cella conserva il colpo più forte. Restano attive le regole originali di interruzione tra i colpi. Su uno strumento melodico, se più attacchi della stessa altezza finiscono nella stessa cella, resta quello più forte con la sua durata.

## Assegnare le manopole

Apri **Pedale, pitch bend e MIDI Learn**, premi **Impara** accanto a Quantizza o Dinamica e muovi una manopola. Il primo movimento associa il controllo, i successivi cambiano il valore. La mappa distingue ingresso, canale e numero CC. Il browser la ricorda localmente quando lo spazio di archiviazione è disponibile. Per cancellarla premi **Rimuovi**. CC64 e i comandi di canale da 120 a 127 restano riservati.

Quando l’editor delle automazioni usa una manopola per un movimento, quella finestra ha la precedenza sull’assegnazione generale. La mappa MIDI resta disponibile quando la chiudi.
