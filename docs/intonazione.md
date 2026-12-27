# Intona voce

In **Tela** scegli una take della voce principale o di una doppia registrata. Per correggere una sola parola, seleziona le battute che la contengono e apri **Azioni → Intona voce**.

1. Rifinisci l’inizio e la fine in secondi dall’inizio del brano. **Tutta la take** ripristina gli estremi della registrazione.
2. Verifica la tonalità. Se il progetto specifica una scala maggiore o minore, Studio la propone. **Cromatica** segue il semitono più vicino.
3. Prova **A · Originale** e **B · Intonata**. Senti la sola frase senza gli insert della traccia. Ogni modifica riparte dalla take aperta.
4. Sulla voce principale puoi chiedere anche di ricalcolare **Auto voce**. Studio misura la nuova take insieme alla base e adatta il mix di ascolto. Con una base presente e bus musicali compatibili, Auto attenua la zona dei 2 kHz mentre canti. Puoi disattivarlo con Auto.
5. Con **Salva nuova take**, Studio crea un WAV e rende attiva la nuova presa. Per tornare alla precedente usa il selettore delle take o Annulla.

| Controllo | Effetto |
| --- | --- |
| Intonazione | Determina quanto avvicinare ogni nota alla scala. Al 65% preservi una parte dello scarto originale. |
| Naturalezza | Aumentala per conservare le oscillazioni del vibrato, abbassala per una nota più ferma. |
| Velocità | Valori in millisecondi più bassi seguono più rapidamente i cambi di intonazione. |

## Cosa viene elaborato

Studio lavora dopo la registrazione, in locale nel browser. Il rilevatore cerca note stabili su una singola voce e applica una correzione massima di un semitono. Una frase breve, sussurrata o parlata può restare invariata. Cori sovrapposti, musica rientrata nel microfono e riverberi già registrati possono confondere il rilevamento. Per più voci, lavora su una presa alla volta.

Il nuovo WAV float a 32 bit contiene la correzione ascoltata in B. Per una singola parte WAV mantiene la frequenza di campionamento originale, i tagli, la posizione e il guadagno della parte. Per più parti o ripetizioni, la nuova presa riunisce le occorrenze in un unico file con le pause e i guadagni delle parti. Così una modifica alla seconda ripetizione lascia intatta la prima. La take iniziale conserva la disposizione modificabile.

## Passaggio al master locale

Prima del master controlla il file attivo della traccia e `meta.voice_edits[stem]`. La ricetta conserva la take di partenza in `base` e la correzione in `steps`. Per `action="pitch_correct"`, `from` e `to` sono secondi assoluti nella versione al momento dell’intervento. `amount` e `naturalness` sono frazioni da zero a uno, `retune_ms` è il tempo di risposta. Se la take deriva da altre correzioni, segui anche `base.stem`.

La correzione è già nel WAV. Evita una seconda intonazione automatica sulla stessa frase. Conserva gli insert della traccia e controlla separatamente le impostazioni di ascolto Auto. Verifica il risultato con la catena locale, dove possono essere disponibili processori ulteriori rispetto all’anteprima del browser. Se occorre una correzione diversa, torna alla take originale.
