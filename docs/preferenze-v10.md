# Ritrovare un suono

In **Costellazione**, fissa l'ascolto di un suono e premi **F** o tocca **☆** per aggiungerlo ai preferiti. Ripeti il gesto per toglierlo. **Maiusc + F** apre l'elenco dei tuoi **Preferiti** e dei **Recenti**. Puoi provare un suono salvato prima di decidere se tenerlo.

In **Alternative** ritrovi le stesse due raccolte filtrate per gli strumenti compatibili con la parte. **Suggeriti** conserva l'ordine musicale di [Simili, Compatibili e Inaspettati](affinita-v9.md). Aggiungere una stella personale lascia invariata la classifica.

**Recenti** conserva gli ultimi 24 suoni applicati, una sola volta per suono. Passare sopra una stella, ascoltare una proposta o annullare una prova lascia invariato questo elenco. Per cancellarlo apri **Recenti** in Costellazione e premi **Svuota recenti**. I preferiti restano disponibili. Un suono assente dal catalogo resta nascosto finché ricompare con lo stesso riferimento.

## Dove restano le scelte

Le due raccolte appartengono alla cartella di lavoro e al profilo del browser. Puoi condividerle tra i progetti in quella cartella. Restano sul dispositivo, fuori dal progetto, dai messaggi per l'agente e dal registro delle attività. Nessun caricamento in rete. La demo lascia intatte le tue scelte.

Il browser conserva in `localStorage` identificativi derivati dai riferimenti dei suoni. Nomi, percorsi e registrazioni sono esclusi dall'elenco. Gli identificativi servono per ritrovare le voci del catalogo e non offrono cifratura. Eliminare i dati del sito elimina anche queste raccolte.

- Con il server locale, l'identità della cartella dipende dal percorso assoluto. Con l'accesso diretto dal browser dipende dall'identità della cartella autorizzata. Aprendo lo stesso studio da un altro indirizzo o con un altro metodo di accesso puoi trovare una raccolta separata.
- Nei browser privi di un identificativo stabile della cartella, IndexedDB conserva un riferimento alla sola cartella corrente e un codice casuale. Due cartelle omonime restano separate. Dopo aver cambiato cartella, tornando alla precedente potresti ripartire da una raccolta vuota.
- Se il browser blocca il salvataggio, lo spazio è esaurito o manca un'identità affidabile, compare **Solo per questa sessione**. Le modifiche, comprese le rimozioni, valgono per la pagina aperta. Al successivo caricamento potresti ritrovare l'ultimo elenco salvato con successo.
