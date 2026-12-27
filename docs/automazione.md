# Disegnare e registrare i movimenti in Suono

Per aprire il filtro del synth solo nelle ultime due battute del ritornello, seleziona quella zona in **Tela** e apri **Suono → Controlli del suono → Movimento → Disegna o registra…**. Scegli **Passa basso**. La finestra indica le tracce e le battute interessate. Senza una zona selezionata usa il loop attivo o, se manca anche il loop, tutto il brano. Per un singolo colpo passa prima a **Tutta la riga**.

- **Disegna** toccando il grafico per aggiungere un punto. Trascinalo, oppure usa le frecce e i campi numerici. Il primo e l’ultimo punto restano ai confini della zona. Puoi regolarne il valore.
- **Registra** avvia il loop dall’inizio della zona. Muovi il cursore. Al giro successivo ascolti la curva registrata. Premi **Fine gesto** prima del giro per mantenere la parte successiva della curva precedente. Con **Stop** fermi anche l’ascolto.
- **Impara MIDI** associa alla finestra la prossima manopola mossa, distinguendo porta, canale e numero CC. Per rimuovere l’assegnazione premi il numero CC o chiudi la finestra. Il pedale e i messaggi di canale restano riservati. Vedi [MIDI in Studio](midi-studio.md).
- **Ascolta loop** riproduce la prova. **Originale** permette di confrontarla a tempo. **Annulla gesto** torna indietro di un intervento. **Esc** scarta la prova e ripristina il trasporto.
- **Applica** conferma un parametro su tutte le tracce indicate in un’unica modifica annullabile. Se sono collegate più tracce, la curva iniziale è quella della prima. Controlla l’elenco prima di confermare. Per un altro parametro riapri la finestra. Salva una versione per conservare le modifiche.

| Parametro | Intervallo | Valore esterno per una nuova curva parziale |
| --- | --- | --- |
| Volume | −80…+12 dB rispetto al livello della traccia | 0 dB |
| Pan | −1 sinistra, 0 centro, +1 destra | 0 |
| Passa basso | 20…22.000 Hz | 20.000 Hz |
| Passa alto | 20…22.000 Hz | 20 Hz |
| Riverbero | 0…1 di mandata | 0 |

## Cosa resta nella versione

La curva viene salvata come punti nelle battute assolute dell’arrangiamento. I filtri interpolano in frequenza su scala logaritmica. Gli altri parametri seguono segmenti lineari. Quando sostituisci una parte della curva, lo Studio mantiene i valori precedenti fuori dalla zona e raccorda i bordi al suo interno in un massimo di 4 ms. Su una traccia senza filtro precedente resta attivo il taglio esterno indicato in tabella. Una coda di riverbero può proseguire dopo la chiusura della mandata.

La protezione delle automazioni blocca i movimenti. La protezione del livello blocca il volume e quella dell’EQ blocca i due filtri. Se una traccia ha più curve dello stesso parametro oppure la zona supera la finestra di un filtro V5, lo Studio segnala il conflitto prima della modifica.

La registrazione segue il tempo della riproduzione, con un campionamento massimo di 50 punti al secondo e rimozione dei punti ridondanti nei tratti costanti. Tieni visibile la finestra durante il gesto. Il confronto usa il motore del browser. Verifica nel render locale la risposta dei plugin nativi e del riverbero.
