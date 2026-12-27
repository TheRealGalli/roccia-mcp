# Suono · Catena

Apri **Catena** mentre ascolti una riga. I parametri fotografano la battuta in cui apri il pannello. Il brano può continuare a suonare.

La prima riga riassume il percorso nel progetto. **B** indica le differenze della prova e la testata mostra quale versione ascolti. Con più righe selezionate, usa le frecce o l’elenco per ispezionare un altro strumento. La selezione del brano resta invariata. In **Loop zona** ascolti la zona della sola riga in dettaglio. Le modifiche di un gesto collegato riguardano il gruppo.

Se hai modificato il rack e vuoi passare a un’altra riga, scegli **Rimani** e poi **Tieni catena** per conservare la modifica. Con **Scarta e passa a…** interrompi la prova e passi alla riga scelta. L’editor del bus e il rack di traccia si aprono uno alla volta.

## Capire il percorso

**Percorso del segnale** mostra la versione su cui stai lavorando. Durante una prova trovi **Percorso prima della prova** e **Parametri della prova**. Gli insert conservano il numero che legge l’assistente con `studio_inspect`, compresi gli effetti esclusi e quelli aggiunti fuori da Forma.

| Indicatore | Cosa ascolti |
| --- | --- |
| Nel file | Il campione o la take contiene già la modifica. Evita di applicarla una seconda volta al master. |
| Live | Il browser esegue questo passaggio direttamente. |
| Stima live | Il browser approssima il processore locale. Un compressore può reagire diversamente ai picchi. |
| Motore | Per valutare questo insert ascolta una stampa o un render della stessa versione. Il conteggio indica gli insert attivi della riga da verificare. |
| Escluso | Bypass attivo o mix a zero. |

Su una riga recente il rack Forma segue EQ e automazioni. Una versione precedente può avere un ordine diverso nel render. Il pannello segnala questi casi. Se due gruppi di insert coincidono e il rack risulta ambiguo, controlla il progetto prima di intervenire.

Il compressore di Forma compensa automaticamente il guadagno che Web Audio aggiunge anche ai segnali sotto soglia. Questa correzione di anteprima precede lo stadio successivo, quindi puoi ascoltare quanto cambia la risposta di un saturatore spostandolo prima o dopo il compressore. Il motore locale usa un altro compressore e può rispondere diversamente agli attacchi.

La sezione **Bus e master** raccoglie i passaggi successivi. La compressione della somma riguarda tutte le righe del bus. Per giudicare insieme gli effetti nativi, le mandate e il master usa il render della versione scelta.

## Confrontare una prova

1. Apri **Modifica catena · riga intera**, modifica un parametro e scegli **Pareggia ascolto**.
2. Ascolta **A · Salvata** e **B · Modifica** nello stesso passaggio. La testata mostra A o B durante il confronto. Il pannello indica la differenza RMS, il picco di B e la correzione temporanea.
3. **Tieni catena** salva le impostazioni del rack. Il pareggio resta confinato all’ascolto. Esc chiude il pannello e annulla la prova del rack.

Il calcolo usa lo stesso rack Web Audio del preascolto su un massimo di quattro secondi del file dal primo segnale rilevato, più la coda. Considera i guadagni di riga e sorgente. Restano esclusi l’esecuzione delle note, l’EQ di traccia, le automazioni, gli insert esterni, i bus e il master. La correzione è limitata a ±12 dB e in salita conserva, quando possibile, 1 dB di margine sul picco misurato. Se il file è silenzioso o il browser non consente il calcolo, resta disponibile il confronto manuale.

In **Parametri della prova**, la misura della zona dell’ultimo gesto confronta il campione originale con la prova prima della catena. Le letture sono disponibili per zone fino a dodici secondi con audio confrontabile. In caso di taglio, cambio di sorgente o nota nativa, verifica direttamente la prova in ascolto.
