# Confrontare timbri e proteggere le decisioni

## Dalla Tela

Seleziona una o più righe e apri **Azioni → Alternative e blocchi**. Per esempio, per confrontare due casse nel ritornello seleziona la cassa e le battute del ritornello.

1. Controlla **Da** e **Fino a**. Con 8 e 12 cambiano gli attacchi dalla battuta 8 fino a prima della 12. Un suono allineato alla fine (`align_end`) appartiene al tratto in cui arriva. Un crescendo che termina a 12 fa quindi parte della prova, uno che termina a 8 resta fuori. Il conteggio parte da 0. Se selezioni celle separate, il confronto include gli attacchi intermedi. Con righe intere il pannello riprende il loop attivo. **Righe intere** estende la prova a tutto il pezzo.
2. Scegli **Simili**, **Compatibili** o **Inaspettati**. Usa **Proponi** per scorrere fino a otto timbri per riga o scegline uno nel menu della riga. **Da versione** recupera i suoni indicizzati di una versione salvata sullo stesso ID e bus. Per combinare più versioni, richiamale in successione e poi scegli il timbro desiderato su ogni riga. **Mantieni A** lascia uno strumento com'è.
3. Premi **B · Prova**, quindi alterna **A · Originale** e **B · Prova**. Il loop continua sulla stessa posizione. Entrambi gli ascolti usano il motore del browser e il mix della Tela. I plugin disponibili soltanto in locale si verificano sul render.
4. **Esc** chiude e ripristina il loop precedente. **Applica B** conferma le modifiche in un singolo passaggio annullabile. Salva una versione per passarla all'agente.

La prova cambia il timbro e stima il livello relativo del nuovo campione. Sul tratto selezionato gli attacchi passano a una riga figlia quando rimangono eventi fuori dall'intervallo. La riga eredita automazioni, insert, blocchi e collegamenti sidechain. Nell'interfaccia puoi prendere strumenti dalla libreria per le righe con note e campioni. Le piste audio e le registrazioni personali restano intatte.

## Come scegliere il timbro

| Criterio | Quando usarlo |
| --- | --- |
| Simili | Vuoi conservare il carattere della cassa cambiando campione. Studio cerca un colore, un ruolo e una durata vicini all’originale. |
| Compatibili | Vuoi fare spazio al basso nel ritornello. È il criterio iniziale. Tiene conto del registro, del ritmo e, se ci sono misure per banda, della sovrapposizione con gli strumenti udibili nel tratto scelto. |
| Inaspettati | Cerchi un colore diverso per una parte già scritta. Studio privilegia il contrasto fra i timbri che possono suonarla. |

Su una melodia, una nota lunga e in primo piano pesa di più di un abbellimento breve e debole. Per ogni nota il confronto stima la durata disponibile dopo la trasposizione e i tagli previsti. **Durata insufficiente stimata** indica che il candidato copre meno di tre quarti della durata delle note con un limite scritto, rispetto a quanto suonava la sorgente originale. Il calcolo tiene conto della velocità degli attacchi e del volume medio durante ogni nota nel tratto scelto. **Coda più breve** segnala una riduzione sulla frase completa, comprese le note lasciate decadere. Ascolta in particolare le note alte tenute. Il file può contenere silenzio o decadere prima della fine.

Sotto la riga trovi una breve spiegazione del suggerimento. Queste preferenze ordinano i candidati usando partitura e dati indicizzati. Se mancano misure, alcune proposte possono coincidere. Cambiare criterio lascia intatta la prova B. Premi **Proponi** per seguire il nuovo ordine, poi ascolta di nuovo **B · Prova**. Puoi usare **Azzera B** per ripartire dalla prima proposta.

## Cambiare timbro mentre il loop suona

Usa **‹** o **›** accanto al timbro della riga. Il pannello prepara il candidato precedente o successivo e lo fa ascoltare in B. Puoi poi premere **A** e **B** sulla tastiera per confrontare i due ascolti. Con il cursore in un campo o un menu usa i pulsanti del pannello. Se cambi rapidamente scelta, conta l’ultimo timbro caricato.

Dopo l’ascolto di B, premi **☆** sulla riga per ricordare quel timbro. **★** lo rimuove dai preferiti. La stella riguarda il timbro anche se stai ascoltando A o decidi di uscire senza applicare B.

- **Suggeriti** mostra l’ordine musicale del criterio scelto, indipendente dalle preferenze.
- **Preferiti** mostra i timbri segnati in Alternative o in Libreria che puoi usare sulla riga.
- **Recenti** ricorda gli ultimi 24 timbri confermati. L’ascolto di una prova da solo lascia intatto l’elenco.

Scegli un elenco e usa le frecce della riga per richiamare uno dei suoi timbri. La scelta dell’elenco mantiene la prova B corrente. Preferiti e recenti sono condivisi con Costellazione sul dispositivo e separati per spazio di lavoro. Quando manca uno spazio persistente, rimangono in memoria per la sessione. Nella demo le preferenze sono disattivate.

## Blocchi

Espandi **Blocchi** sotto la riga, spunta le decisioni da conservare e premi **Applica blocchi**. Puoi anche proteggere il risultato di una prova mentre confermi B. Il blocco riguarda la riga intera. Per rimuoverlo togli la spunta, applica e riapri il pannello.

- **Sorgente** mantiene il campione o la pista audio.
- **Note** protegge intonazione e velocity. **Tempo** protegge attacchi e durate. Per una riga così protetta usa un cambio timbrico sull'intera riga, perché la suddivisione sposterebbe eventi.
- **Livello** conserva i gain della traccia e del campione anche durante il bilanciamento automatico.
- **EQ**, **Effetti** e **Automazioni** proteggono separatamente i rispettivi interventi.

I blocchi persistono in `meta.roccia_locks` nella versione salvata. Gli strumenti Studio che aggiornano la versione controllano le decisioni protette. Un editor esterno che riscrive il JSON può ignorarle.

## Con l'agente

Usa `studio_rows` per ricavare gli ID e `studio_inspect` per verificare la versione. Su una cartella progetto locale puoi chiedere fino a tre proposte con `studio_variations`. Il motore richiede Node.js 22.12 o successivo.

```json
{
  "project_dir": "/percorso/del/progetto",
  "base": "v4",
  "tracks": ["kick"],
  "ranges": [[8, 12]],
  "mode": "compatibili",
  "query": "kick",
  "count": 3
}
```

L'esempio chiede tre alternative per la cassa del ritornello. Usa `mode` con `simili`, `compatibili` o `inaspettati` per applicare gli stessi criteri della Tela. Omettendo `mode` resta la selezione classica. Con più righe, `query` filtra il suono di partenza (`seed`). Per le altre righe il motore cerca accompagnamenti compatibili anche fuori dal filtro.

La prima chiamata verifica la partitura senza scrivere né renderizzare. Ogni elemento di `proposals` contiene un `preview_id` e l'elenco `changes`. Le tre modalità aggiungono a ciascun cambio una breve motivazione (`reason`) e, se disponibili, licenza e crediti. Le motivazioni sono stime basate sui dati di catalogo e sulla parte da suonare. Se la libreria offre poche alternative adatte, puoi ricevere meno proposte di quante ne hai chieste.

Per salvare ripeti gli stessi parametri aggiungendo il `preview_id` scelto, `title` e `save=true`. La versione di partenza rimane al suo posto. Se l'anteprima è scaduta, chiedi nuove proposte. Le tre modalità controllano anche che i campioni usati per bilanciare il livello siano rimasti uguali nella finestra di analisi iniziale, fino a 1,5 secondi.

Ometti `tracks` per includere l'insieme degli strumenti idonei. Nel motore locale rientrano anche gli stem strumentali con una parte MIDI associata. Ometti `ranges` per produrre una versione completa da usare con `studio_montage` sulla stessa base. Per indicare direttamente i riferimenti dei suoni usa `studio_constellation` con `overrides`. Dopo il salvataggio, usa `studio_compare` per controllare le differenze.
