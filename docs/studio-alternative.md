# Confrontare timbri e proteggere le decisioni

## Dalla Tela

Seleziona una o più righe e apri **Azioni → Alternative e blocchi**. Per esempio, per confrontare due casse nel ritornello seleziona la cassa e le battute del ritornello.

1. Controlla **Da** e **Fino a**. Con 8 e 12 cambiano gli attacchi dalla battuta 8 fino a prima della 12. Il conteggio parte da 0. Se selezioni celle separate, il confronto include gli attacchi intermedi. Con righe intere il pannello riprende il loop attivo. **Righe intere** estende la prova a tutto il pezzo.
2. Usa **Proponi** per scorrere i timbri compatibili o scegline uno nel menu della riga. **Da versione** recupera i suoni indicizzati di una versione salvata sullo stesso ID e bus. Per combinare più versioni, richiamale in successione e poi scegli il timbro desiderato su ogni riga. **Mantieni A** lascia uno strumento com'è.
3. Premi **B · Prova**, quindi alterna **A · Originale** e **B · Prova**. Il loop continua sulla stessa posizione. Entrambi gli ascolti usano il motore del browser e il mix della Tela. I plugin disponibili soltanto in locale si verificano sul render.
4. **Esc** chiude e ripristina il loop precedente. **Applica B** conferma le modifiche in un singolo passaggio annullabile. Salva una versione per passarla all'agente.

La prova cambia il timbro e stima il livello relativo del nuovo campione. Sul tratto selezionato gli attacchi passano a una riga figlia quando rimangono eventi fuori dall'intervallo. La riga eredita automazioni, insert, blocchi e collegamenti sidechain. Nell'interfaccia puoi prendere strumenti dalla libreria per le righe con note e campioni. Le piste audio e le registrazioni personali restano intatte.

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
  "query": "kick",
  "count": 3
}
```

La risposta contiene `proposals` con i riferimenti precedenti, le nuove scelte e un `preview_id` per ciascuna alternativa. Può arrivare una lista più corta se mancano timbri compatibili. La prima chiamata verifica la partitura senza scrivere né renderizzare. Per salvare, ripeti gli stessi parametri aggiungendo il `preview_id` scelto, `title` e `save=true`. Se la base o la proposta sono cambiate, richiedi nuove anteprime. La versione di partenza rimane al suo posto.

Ometti `tracks` per includere l'insieme degli strumenti idonei. Nel motore locale rientrano anche gli stem strumentali con una parte MIDI associata. Ometti `ranges` per produrre una versione completa da usare con `studio_montage` sulla stessa base. Per indicare direttamente i riferimenti dei suoni usa `studio_constellation` con `overrides`. Dopo il salvataggio, usa `studio_compare` per controllare le differenze.
