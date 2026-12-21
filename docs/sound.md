# Suono · cosa stai ascoltando

In **Suono → Catena** trovi una fotografia della battuta corrente. Aprila mentre provi un gesto per vedere i filtri che stai applicando. Chiudila e riaprila dopo il gesto per confrontare i valori. La finestra indica le impostazioni delle righe, comprese quelle momentaneamente in silenzio. Il misuratore accanto alla riga indica se sta arrivando audio. L’elenco **Bus e master** riguarda il render del progetto.

## Scolpire l’onda

In pausa resta una linea colorata. Puoi prendere un punto direttamente sulla linea e trascinarlo in alto per aumentare il livello o in basso per ridurlo. In riproduzione la linea si apre in una nuvola 3D. La profondità rende visibile il volume della forma e lascia fissa la posizione dei controlli.

Su un campione il colore passa dall’arancione al blu seguendo il tempo. L’anello arancione indica dove sta suonando il campione. In pausa fai clic per sentirlo oppure muovi il puntatore tenendo premuto **Alt** per ritrovare i bordi. In un gruppo ogni strato identifica uno strumento.

Sulla base e sulle linee vocali i colori identificano **Bassi**, **Corpo**, **Presenza** e **Aria**. I sei punti per fascia restano disponibili anche in pausa. Il punto finale a destra chiude la forma.

- **Forma su una o più onde** mostra il tempo da sinistra a destra, per un massimo di quattro sorgenti caricate. Porta il puntatore in un punto qualsiasi del suono. I due anelli indicano lo stesso istante. Trascina verso l’esterno per espandere il tratto, verso il centro per stringerlo. Spostati anche di lato per variarne il timbro. L’effetto diminuisce fino a zero ai margini della zona. Nei gruppi il gesto raggiunge la posizione corrispondente su ciascuna onda e la risposta varia secondo lo strumento.
- **Taglio**. Trascina l’anello sinistro verso destra per togliere l’inizio oppure quello destro verso sinistra per togliere la coda. Sul nuovo bordo si applica una dissolvenza fino a 3 ms. Un campione conserva almeno 12 ms quando la sorgente lo consente. Su uno stem il taglio azzera la parte esclusa e sfuma il bordo in 4 ms, così la registrazione resta a tempo. Tab crea copie WAV a 24 bit e registra il gesto in `meta.roccia_forme`. Esc scarta la prova.
- **Forma del mix o di un gruppo numeroso** mostra le frequenze da sinistra a destra. Trascinando un punto si aprono o si chiudono i due lati. La zona determina quali filtri parametrici applicare. Lo spostamento verticale crea una campana, quello orizzontale sposta il centro e combina due campane con guadagni diversi. Ogni strumento ha una sensibilità propria e conserva i filtri preesistenti. Il gesto complessivo può regolare anche livello, passa-basso, mandata al riverbero e pan. I rinforzi ricevono fino a 3 dB di compensazione. Le regolazioni automatiche di passa-basso e riverbero rispettano le curve già scritte.
- **Gesti**. Muovi un punto o il corpo dell’onda. I piccoli spostamenti correggono l’EQ. Quelli ampi combinano saturazione, compressione, compensazione e riverbero. L’energia al contatto e la famiglia dello strumento determinano la risposta. Il gesto più marcato guida il timbro, ogni punto conserva il proprio EQ. Con un gesto deciso, una o due parti melodiche compatibili possono cambiare preset. I nomi compaiono sotto l’onda. Trascina il nome di una fascia per regolarne solo l’EQ.
- **Voce**. Le frecce cambiano la sorgente. In Principale o Doppie si lavora sulle tracce del gruppo. Le doppie ricevono più spazio. Gli insert e le automazioni scritti per le singole frasi restano indipendenti. La macro aggiunge effetti in coda, riconosciuti tramite `meta.roccia_sculpt`. Per la pulizia delle registrazioni e lo spazio sulla base consulta [la guida vocale](vocal-finish.md).
- **Live** usa lo spettro stereo. Per una selezione preleva la somma delle uscite delle sole righe interessate, prima del ritorno di riverbero condiviso e del master. Sul mix intero usa l’uscita stereo. Le quattro fasce hanno un riferimento comune. Ogni fascia contiene cinque intervalli logaritmici per il disegno. La scala comprime le differenze di livello per lasciare visibili le parti deboli. Quando manca la misura diretta, **Stima live** usa l’attività delle tracce e il profilo dei campioni. In pausa puoi ancora selezionare una fascia per vedere il contributo stimato degli strumenti.

## Cosa modifica un gesto nel tempo

Il livello locale va da −15 a +7 dB. Il trattamento include bilanciamento delle frequenze, filtro a risonanza variabile, enfasi di presenza, saturazione morbida e contenimento dei picchi. La posizione del gesto determina il tratto di audio effettivamente ricalcolato. I punti si aggiornano dal segnale elaborato.

| Sorgente | Risposta del gesto |
| --- | --- |
| Basso e cassa | Colore centrato su 320 Hz e filtro con riferimento a 410 Hz. Escursione timbrica ridotta sulle basse e niente chorus. |
| Cassa, rullante, clap, piatti, shaker e percussioni | Enfasi del transiente progressivamente minore nel primo terzo del suono. Filtro con riferimento a 5.200 Hz salvo la cassa. |
| Voce | Colore centrato su 2.300 Hz e filtro con riferimento a 2.700 Hz. |
| Altri strumenti | Colore centrato su 1.400 Hz e filtro con riferimento a 2.100 Hz. |
| Synth | Risonanza e saturazione più ampie. Chorus modulato più presente verso la coda sulle parti diverse da basso e cassa. |

### Preset originali

La Libreria parte dal file originale del catalogo. Con un gesto ampio su un synth puoi sentire un secondo preset compatibile miscelato nella zona modificata. Il browser applica subito i gesti locali. Con il server Studio aggiornato e il plugin disponibile, al rilascio del mouse il motore può anche ricalcolare una nota del preset e miscelarla nella sola zona modificata. Sono ammessi preset riconosciuti, con nota di base e durata fino a 15 secondi. Il motore conserva le modifiche locali se il plugin è occupato, indisponibile o restituisce silenzio.

- **Surge XT** varia cutoff e risonanza del primo filtro della scena A, detune dell’unisono dell’oscillatore 1 e, secondo la posizione del gesto, attacco o rilascio dell’inviluppo di ampiezza.
- **Dexed** varia cutoff e risonanza.
- **Catena** elenca i valori effettivamente ricevuti dal motore, normalizzati fra 0 e 1. Per includerli aspetta che scompaia «Synth · in elaborazione» prima di tenere la modifica. Tab attende che il timbro sia pronto. Premi di nuovo per confermare dopo l’ascolto. Un altro gesto invalida il risultato precedente. L’HTML autonomo usa l’elaborazione locale. Il progetto salva la copia audio, la storia dei gesti e il riferimento al preset, senza sovrascrivere il banco.

## Come cambia lo stesso gesto

| Fascia | Intervallo | Centro iniziale | Fattore Q dei punti |
| --- | --- | --- | --- |
| Bassi | 30–200 Hz | 85 Hz | ×1 |
| Corpo | 200–1.000 Hz | 450 Hz | ×1,10 |
| Presenza | 1–4 kHz | 2,2 kHz | ×1,23 |
| Aria | 4–16 kHz | 8,5 kHz | ×1,28 |

I numeri nelle quattro colonne sono moltiplicatori del gesto, non dB già applicati. Un punto verticale a fondo corsa vale fino a +6 o −9 dB moltiplicati per la sensibilità. Per esempio, un rinforzo massimo sui Bassi dà +4,92 dB al basso e +1,98 dB all’hi-hat. Una Q maggiore restringe il filtro.

| Famiglia | Bassi | Corpo | Presenza | Aria | Q di base |
| --- | ---: | ---: | ---: | ---: | ---: |
| Voce | 0,47 | 0,82 | 0,86 | 0,54 | 1,90 |
| Basso e 808 | 0,82 | 0,96 | 0,72 | 0,48 | 2,10 |
| Cassa | 0,86 | 0,78 | 0,96 | 0,56 | 2,40 |
| Rullante | 0,52 | 0,97 | 0,88 | 0,74 | 2,20 |
| Clap | 0,42 | 0,85 | 0,89 | 0,73 | 2,00 |
| Shaker | 0,35 | 0,58 | 0,82 | 0,86 | 2,50 |
| Piatti | 0,34 | 0,54 | 0,73 | 0,77 | 2,10 |
| Hi-hat | 0,33 | 0,52 | 0,79 | 0,84 | 2,60 |
| Percussioni | 0,67 | 0,95 | 0,93 | 0,79 | 2,30 |
| Melodia | 0,72 | 0,88 | 0,91 | 0,86 | 1,85 |
| Effetti | 0,67 | 0,84 | 0,91 | 0,92 | 1,75 |
| Altro | 0,77 | 0,88 | 0,89 | 0,81 | 2,00 |

Per il gesto macro conta anche quanta energia dello strumento ricade nella fascia. Cassa e basso restano stabili nel panorama e ricevono il minimo riverbero. Voce, percussioni e melodie ammettono progressivamente più spazio. Il pan macro modifica la distanza dal centro dei suoni già decentrati. Si possono ritoccare più punti prima di Tab e annullare tutto il gruppo con ⌘Z.

## Cosa passa sull’uscita

Gli effetti del gesto si ascoltano in Web Audio. Il render ricalcola saturazione, dinamica e riverbero nel motore Python, con gli insert di progetto, i bus e il master. La risposta può differire dall’anteprima. Per confrontare l’intera catena ascolta il nuovo render.

**Anteprima nel browser.** Web Audio gestisce il lettore di campioni con intonazione, durata e interruzione dei colpi, livello, EQ parametrico, passa-alto e passa-basso, bilanciamento stereo, automazioni e mandata a un riverbero condiviso a convoluzione con passa-alto a 250 Hz. Il master live ha un compressore di protezione a −1 dB con rapporto 20∶1, attacco di 2 ms e rilascio di 120 ms e, dove supportata, una curva morbida per i picchi. Le modifiche locali al campione lavorano direttamente sui dati audio. Le prove esplicite di saturazione, bitcrush e attacco dipendono dai controlli e dal motore disponibili. Il timbro dei file di partenza può incorporare lavorazioni precedenti che un WAV da solo non identifica.

## Effetti ulteriori che l’assistente può richiedere al motore

Il comando MCP `fx_apply` scrive una nuova elaborazione audio. L’elenco seguente descrive le opzioni disponibili su richiesta. Nessuna parte automaticamente trascinando una fascia.

| Scopo | Effetti |
| --- | --- |
| Dinamica e colore | `multiband`, `saturate`, `bitcrush`, `filter_sweep`, `radio`, `underwater` |
| Spazio e stereo | `convolution_reverb`, `gated_reverb`, `echo_throw`, `widen`, `mono_below` |
| Intonazione e durata | `tune_to`, `pitch_shift`, `stretch`, `paulstretch` |
| Manipolazione e transizioni | `tape_stop`, `stutter`, `reverse`, `reverse_swell`, `granular` |

Per la voce, `vocal_finish` analizza le frasi e propone automazioni in relazione alla base. È un’analisi in sola lettura. La voce registrata resta un file separato con posizione nel progetto. Eliminare una take dalla riga conserva il WAV sul disco. Per riprendere il lavoro in un’altra DAW, `render` con gli stem e `export_track` con `daw_pack` producono tracce per bus allineate dalla prima battuta. Per avere precisamente due file, è possibile preparare la somma dei bus strumentali e il bus voce, mantenendo partenza e durata comuni, su richiesta in chat. Per continuare il mix sono preferibili i WAV.
