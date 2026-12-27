# Spazio voce

In **Tela** seleziona la registrazione e le battute su cui intervenire. Apri **Azioni → Spazio voce**. Se selezioni più voci, Studio dà precedenza alla principale. Senza battute selezionate usa il loop attivo o, in sua assenza, tutto il brano.

1. I segmenti arancioni indicano dove la voce e uno strumento hanno energia nelle stesse frequenze. A destra trovi la durata stimata delle sovrapposizioni e la riduzione massima proposta.
2. Togli la spunta agli strumenti che vuoi lasciare invariati. Regola **Intensità**.
3. Premi **Ascolta**. Passa da **A · Originale** a **B · Prova** mentre la base suona. Il confronto usa lo stesso motore di anteprima.
4. Su **B**, scegli **Applica**. Tutte le tracce cambiano in un’unica operazione annullabile. Per ritoccare una sola frase apri **Movimento → Volume** sulla traccia interessata.

## Come leggere la proposta

Il browser confronta brevi campioni ogni 50 ms, tra 1 e 3 kHz, separatamente a sinistra e a destra. Tiene conto di posizione e tagli della registrazione, ripetizioni, note suonate, volume e pan statico. Cerca sovrapposizioni persistenti in tre sottobande ed esclude il silenzio. Una sovrapposizione può essere musicale e desiderata. Ascolta sempre A e B nel contesto del brano.

La stima precede gli insert della traccia. Gli effetti nativi, il riverbero, il pan automatizzato e i filtri possono cambiare il risultato percepito. La riduzione agisce sul volume dello strumento, quindi interessa tutte le frequenze. Si avvicina alla frase in circa 40 ms e torna al livello iniziale entro 160 ms, con rampe più brevi vicino alle estremità della selezione.

- Studio propone solo tracce dei bus musicali e di accompagnamento. Salta le voci, i canali muti, i bassi e le percussioni riconoscibili, le curve multiple e le tracce con volume o automazioni bloccati. Se un unico file contiene tutta la base, la riduzione riguarda anche gli strumenti già presenti in quel file.
- Il limite è 2,5 dB per traccia. Se Auto voce è attivo, Studio sottrae dal limite la massima attenuazione dinamica prevista da Auto. Un progetto con Auto già incorporato richiede la versione precedente.
- Le curve conservano i punti manuali e l’andamento esterno alla selezione. Una nuova prova sullo stesso intervallo sostituisce la riduzione precedente se la curva è ancora intatta. Per modifiche sovrapposte o già ritoccate usa Movimento.

## Consegna al master

La modifica è scritta nella curva `automation` di tipo `volume`. La voce e i file originali restano immutati. In `meta.voice_space.moves` ogni intervento riporta lo strumento `id`, la traccia vocale `voice`, l’intervallo in battute `range`, la riduzione massima positiva `db` e i punti di volume `before` e `after`. I punti effettivi della traccia prevalgono se la curva è stata modificata a mano.

Prima di attivare altre riduzioni nel motore locale, confronta le automazioni già presenti e i processori attivi. Per conservare gli interventi di Studio puoi eseguire `vocal_produce` con `duck=False` o escludere gli strumenti già trattati dall’elenco `backing_ids`.
