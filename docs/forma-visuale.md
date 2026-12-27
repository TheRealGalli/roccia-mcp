# Leggere Forma

Apri un suono e passa sulla linea. Sul telefono, tocca e trascina. La fascia evidenziata mostra **dove agirà il pennello**. Il tratto centrale segue il punto scelto e le due estremità indicano i limiti della zona. Le parti più deboli occupano meno spazio sullo schermo. Per posizionarti con precisione usa i tempi scritti sotto l’onda, riferiti all’inizio della sorgente.

## Una prova di pochi secondi

1. Apri **Catena**, scegli **Volume** e imposta un raggio di 40 ms.
2. In **Precisione e stereo** porta il centro a 120 ms e chiudi il pannello. La zona si estende da 80 a 160 ms. Vicino ai bordi si ferma all’inizio o alla fine del file.
3. Trascina nella direzione indicata per alzare il volume. Muovendoti di lato ottieni una salita o una discesa. La curva sopra l’onda mostra come sfuma l’intervento e quanto pesa il mix.
4. Rilascia e ascolta. Con **Tab** tieni la prova, con **Esc** la scarti.

**Forma completa** può agire anche sulla catena della riga. Con **Adatta al suono** attivo, la risposta parte dalla banda più presente nella zona selezionata. Per esempio, un colpo di basso vicino alla fine del file continua a ricevere una risposta adatta ai bassi. La scritta sopra la forma spiega eventuali correzioni, come una spinta minore sui picchi.

In Forma completa trascina un bordo verso l’interno per tagliare. Sugli stem il tratto escluso diventa silenzio così il resto conserva la posizione sul beat.

## Leggere i valori

- **Intervallo e raggio** mostrano la finestra effettiva e la distanza dal centro al bordo prima di eventuali tagli. Il raggio automatico può cambiare durante il gesto.
- **≈ dBFS** indica una stima del picco del campione o della prova nella zona, prima degli insert. La lettura parte dal tratto selezionato. Se compare **a finestre**, la misura usa brevi intervalli distribuiti nella zona e può perdere un impulso isolato. Per il true peak del master serve misurare il WAV finale.
- **Bassi, Corpo, Presenza e Aria** indicano la banda prevalente nella zona. Il piccolo profilo colorato e la nuvola di un singolo suono in riproduzione passano dall’arancio dei bassi all’azzurro delle frequenze alte. Nel gruppo i colori della nuvola distinguono le tracce.
- **Lati** esprime la percentuale di energia della componente laterale stereo. Due canali identici danno 0%. Se il valore si avvicina al 100%, controlla anche l’ascolto in mono.

## Quando scegli più tracce

Seleziona cassa, basso e voce. Metti la voce in muto e passa sulla forma. **Gesto su 3 tracce** indica che il pennello agirà su tutta la selezione. **Ascolto 2/3** indica che la guida misura cassa e basso. Se vuoi lasciare intatta la voce, toglila dalla selezione prima del gesto.

Le barrette sotto la forma mostrano il livello delle tracce in ascolto. Il segmento sottile ripartisce l’energia della zona tra bassi, corpo, presenza e aria. Per esempio, **Bassi 60%** indica che sei decimi dell’energia misurata nella zona si concentrano nella fascia più bassa. La curva sopra le barrette mostra quanto il pennello agisce in ogni punto. Con l’allineamento al picco puoi vedere più segni verticali, uno per ciascun centro distinto.

La **durata** descrive la lunghezza delle zone interessate. Se vedi due valori, sono la durata più breve e quella più lunga. Allineando le tracce allo stesso istante, il tempo di riferimento viene dalla prima sorgente selezionata. Se una sorgente finisce prima di quel punto, sposta il centro verso l’inizio.

- **RMS** riassume l’energia media per traccia prima degli insert. Ogni sorgente contribuisce con la potenza media dei suoi canali nella propria zona. Uno stem lungo e una cassa breve hanno lo stesso peso a parità di livello. La somma effettiva al master dipende anche da fase, fader ed effetti.
- Con una sola traccia attiva la guida torna a mostrare l’onda, l’intervallo e il picco di quella sorgente. Con tutte le tracce mute compare **Nessuna traccia in ascolto**.

Su uno schermo stretto la guida abbrevia le indicazioni e mantiene il conteggio delle tracce in ascolto.

Per i dettagli sui controlli consulta la [guida ai pennelli](pennelli-v9.md).
