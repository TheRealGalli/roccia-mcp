# Forma · modellare un dettaglio del suono

Per ridurre la brillantezza di un singolo colpo, selezionalo in **Tela**, apri **Suono → Catena** e scegli **Pennello → Luce**. Scrivi **40** in **Raggio · ms**. Chiudi il pannello e trascina verso sinistra sulla parte aspra dell’onda. Il gesto agisce fino a 40 millisecondi per lato. Ascolta, riapri **Catena** per confrontare con l’originale e premi **Tab** per tenere la modifica oppure **Esc** per scartarla dopo aver chiuso il pannello.

**Modella** mantiene la sorgente. Con **Forma completa** possono cambiare anche EQ e processori della riga. In **Impostazioni del gesto** puoi disattivare **Adatta al suono** per escludere l’adattamento alla dinamica della sorgente. **Esplora** autorizza variazioni della sorgente e riattiva Forma completa. Quando scegli un pennello specifico torni a Modella.

## Precisione e stereo

Scegli un pennello specifico e apri **Precisione e stereo**. Il grafico resta lo strumento per dosare l’intervento. Le impostazioni descrivono il prossimo gesto.

- **Centro · ms** fissa la posizione nel file. Se scrivi 150 con raggio 40, tocchi l’intervallo da 110 a 190 ms. Lascia il campo vuoto per seguire il tocco. Su più file usa **Allinea** per seguire la forma di ciascuno, lo stesso istante o il picco di ogni file.
- **Raggio · ms** a zero segue il suono. A inizio o fine del file la zona si ferma al bordo.
- **Intensità** miscela il risultato con il suono originale. **Sfumatura** indica la percentuale del raggio che raccorda la zona al resto del file. A 100% la transizione arriva fino al centro.
- **Canale** permette di lavorare su sinistra, destra, centro (Mid) o lati (Side). Una correzione sul centro lascia invariata la differenza tra i canali. Una correzione sui lati mantiene la somma mono.
- **Ripristina precisione** riporta il centro al tocco, l’intensità al 100%, la sfumatura al 65% e il parametro del pennello al valore iniziale.

| Pennello | Cosa puoi ottenere |
| --- | --- |
| Volume | Muovi in verticale per il livello, di lato per una salita o discesa. |
| Corpo, Luce | Riduci o rinforza i bassi o gli alti. Puoi regolare la frequenza in Hz. |
| Attacco, Coda | Regola la durata dell’accento o la curva del finale. |
| Materia | Aggiungi saturazione o smussa le armoniche alte. |
| Spazio | Regola il ritardo della riflessione breve tra i canali. La riflessione resta nella zona. |
| Ampiezza stereo | Stringi o allarga i lati sopra la frequenza scelta. Su un file mono trascina a destra per creare due canali con una riflessione opposta sui lati. La somma mono resta invariata. |
| Movimento | Regola in Hz la velocità del tremolo. |
| Pulizia | Attenua le parti sotto soglia rispettando l’inviluppo del segnale. |
| Dinamica | Comprimi verso destra o espandi verso sinistra gli accenti sopra la soglia. Il rilevatore sui due canali evita spostamenti dell’immagine stereo. |

I pennelli specifici agiscono sul file in prova. Quando confermi, la versione conserva il campione elaborato. Prima del master verifica quali modifiche sono già nel file e quali appartengono al [percorso del segnale](catena-v9.md). **Annulla modifica** riguarda il rack aperto. Il pareggio di ascolto si disattiva a ogni modifica dei parametri e resta escluso dal salvataggio.
