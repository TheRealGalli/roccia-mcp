# Confrontare i master allo stesso volume

Una variante più forte può sembrare più nitida anche quando è cambiato soltanto il livello. In `studio_masters` le tre prove partono dallo stesso passaggio e usano un volume di ascolto compensato. La scelta resta a chi produce.

1. Ascolta il passaggio da **Naturale** e cambia profilo mentre suona. Controlla se distingui meglio voce, corpo del basso e attacchi della batteria.
2. Confronta le sezioni che ti interessano, soprattutto le transizioni. Se il passaggio contiene una sola sezione, chiedi una seconda prova a cavallo di due sezioni.
3. Leggi eventuali avvisi. Un calo in mono si verifica ascoltando anche con un solo canale ottenuto dalla somma dei due. Un cambio di timbro si valuta ascoltando se il carattere desiderato rimane.
4. Scegli il profilo e verifica il WAV completo della nuova versione. Il comportamento di compressori e limiter può cambiare quando il motore elabora tutto il brano.

## Come leggere le misure

Le misure descrivono l'estratto scelto. `before` contiene i valori di partenza e `candidates[].metrics` quelli dei singoli profili. Il motore applica le impostazioni del profilo scelto nel render finale. La compensazione di ascolto riguarda esclusivamente i WAV di prova. Il confronto parte dal segnale dopo gli insert comuni già impostati sul master.

| Campo | Significato |
| --- | --- |
| `lufs`, `true_peak_db` | Volume integrato e picco reale stimato a 4× prima della compensazione |
| `trim_db` | Attenuazione applicata al file di prova |
| `matched_lufs`, `matched_true_peak_db` | Volume ricalcolato e picco stimato dopo l'attenuazione, prima della codifica WAV |
| `plr_db` | Differenza tra picco reale e volume integrato. Una diminuzione importante invita a controllare gli attacchi |
| `correlation`, `mono_vs_stereo_db` | Correlazione sinistra/destra e potenza media della somma mono rispetto alla media dei due canali |
| `bands_pct` | Quota percentuale della potenza fra 20 Hz e 20 kHz in quattro fasce. Le potenze dei canali sono sommate prima del confronto |
| `tonal_shift_pp` | Variazione fra fasce in punti percentuali, pari alla metà della somma delle differenze assolute fra le quote |
| `sections` | Finestra di ciascuna sezione in secondi relativi all'estratto, RMS stereo, variazione in mono e possibili segnalazioni |
| `sections.<id>.relative_gain_db` | Variazione RMS della sezione a cui è sottratta la variazione di volume integrato dell'intero estratto |

Il volume comune `target_lufs` rispetta tre limiti. Le prove arrivano al massimo a −14 LUFS, mantengono almeno 1 dB di margine sul picco stimato e non ricevono amplificazione. Si usano i profili ammessi per calcolare il livello comune. Le misure di ascolto vengono rifatte dopo il pareggio perché a livelli molto bassi può cambiare il contributo dei blocchi al volume integrato.

## Quando fermarsi per una verifica

Queste soglie servono al confronto tecnico. Il gusto musicale e la destinazione del brano possono giustificare scelte diverse.

- **Blocco della versione** (`blocked`). Segnale silenzioso o sotto la soglia del misuratore, picco oltre il limite di oltre 0,05 dB o sopra 0 dBTP, perdita locale superiore a 15 dB dopo il pareggio, oppure nuova cancellazione grave in mono. La cancellazione è grave se il rapporto in mono scende sotto −12 dB con un peggioramento superiore a 6 dB sull'estratto o in una sezione attiva.
- **Avviso di ascolto** (`warnings`). Correlazione sotto 0,2, potenza mono sotto −4 dB rispetto allo stereo, riduzione del rapporto picco/volume di oltre 4 dB, spostamento di oltre 20 punti percentuali tra le fasce, scostamento dal volume comune superiore a 0,3 LU.
- **Avvisi locali**. Controlla le sezioni con variazione relativa maggiore di ±2,5 dB o con potenza mono sotto −4 dB peggiorata di oltre 2 dB.

Per le verifiche locali contano le sezioni lunghe almeno 100 ms. Le parti di origine con RMS inferiore a −70 dB o di oltre 30 dB sotto la media dell'estratto restano fuori dai controlli di perdita. Quando manca una sezione utilizzabile, il controllo lavora su finestre consecutive di quattro secondi.

Un secondo controllo scorre l’intero estratto con finestre da mezzo secondo ogni 25 ms. Cerca cali superiori a 15 dB e nuove cancellazioni gravi in mono, anche dentro una sezione lunga o fra due sezioni. Le finestre sovrapposte vengono riunite in `dropout_intervals_s` e `mono_cancellation_intervals_s`, in secondi relativi all’estratto. Gli intervalli indicano dove riascoltare la prova. Il render completo resta necessario per verificare il brano fuori dall'estratto.
