# Suoni e voci da altre librerie

Per modificare una take con [sette catene vocali](voce-creativa.md) e il vocoder basta il motore locale. Se manca un timbro, puoi indicare a Roccia un file che hai sul computer. Questa strada funziona senza chiavi API. Le autorizzazioni per il materiale di partenza dipendono dal servizio, dal piano e dalla licenza dell’elemento scelto.

## Passare un solo file all’agente

1. Conserva la licenza o la ricevuta insieme al file in una posizione stabile. Roccia legge il file sul posto. Se lo sposti, dovrai ripristinarlo o aggiornare il riferimento.
2. Nella chat collegata indica il file, la provenienza e gli usi consentiti. Chiedi di usare `user_samples_add` sul file scelto. Sono accettati WAV, FLAC, AIFF, OGG e MP3. Una cartella intera va indicata solo quando tutti i file condividono la stessa licenza.
3. Usa il riferimento `user:` restituito per una proposta in una nuova versione. Il file è audio. Il progetto mantiene modificabili il posizionamento, le ripetizioni, i livelli, gli effetti e le parti scritte in codice. Il campione importato non contiene la partitura degli strumenti che si sentono al suo interno.
4. Prima della consegna verifica `licence_audit`, gli eventuali crediti e il permesso di fornire tracce separate. Il controllo si basa sulle dichiarazioni registrate. Conserva `redistributable=false` se non hai un permesso esplicito di redistribuzione del campione isolato.

Per esempio, per una registrazione personale già autorizzata, passa questi argomenti a `user_samples_add` dopo aver sostituito il percorso.

```json
{"path":"/percorso/voce.wav","alias":"risposta-voce","licence":"own-recording","music_use":"free","redistributable":false}
```

Per materiale in licenza indica il contratto effettivo e l’uso confermato. Le opzioni «Creato da me», «Registrato da me» e «CC0» del browser si applicano esclusivamente a quelle origini. Per le altre licenze usa il percorso MCP descritto qui.

## Collegamenti facoltativi

L’agente può avere Roccia e un secondo server MCP configurati nello stesso client. Lascia la scelta del servizio e l’autorizzazione di eventuali spese all’utente. Non inviare registrazioni o parti del progetto senza consenso. Roccia non incorpora credenziali di terzi e non attiva servizi esterni.

| Esigenza | Servizio da valutare | Limiti da controllare |
| --- | --- | --- |
| Campioni e singoli colpi | [Splice MCP in beta](https://splice.com/tools/mcp-server) permette di cercare e preparare combinazioni. I download richiedono [piano e crediti](https://splice.com/plans). | La [licenza](https://support.splice.com/en/articles/8652642-splice-sounds-licensing-faq) distingue il brano dal campione isolato. Evita la redistribuzione come libreria e l’uso come dati di addestramento. |
| Parlato, risposte ed effetti | [ElevenLabs MCP](https://elevenlabs.io/docs/eleven-api/resources/mcp-server) usa OAuth e i crediti del proprio spazio. È possibile anche passare un file ottenuto separatamente. | Verifica [piano](https://elevenlabs.io/pricing), autorizzazioni della voce e licenza al momento della creazione. |
| Audio e bozze esterne | [Suno MCP](https://help.suno.com/en/articles/14486145) è disponibile anche sul piano gratuito. [Studio](https://help.suno.com/en/articles/13670529) offre anche tracce MIDI, sintesi ed effetti. | La disponibilità del connettore è distinta dai [diritti commerciali e dai crediti](https://suno.com/pricing). |

Il punto di scambio è un file locale autorizzato. La registrazione di un campione nel catalogo MCP non lo trasforma automaticamente in una take di Studio e non lo pubblica nella libreria distribuita con Roccia.
