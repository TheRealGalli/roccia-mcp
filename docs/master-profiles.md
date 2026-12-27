# Come scegliere il carattere del master

Nella [prova dei tre master](master-trials.md) parti da un passaggio che conosci bene. Tieni fermo il volume di ascolto. Oltre alla voce, segui gli attacchi, lo spazio fra i colpi e le code che si sentono nel silenzio.

| Profilo | Cosa ascoltare | Come interviene il motore |
| --- | --- | --- |
| **Naturale** | L’attacco della cassa resta leggibile? Si distinguono i suoni più lontani? | Conserva la catena del progetto e sceglie l’obiettivo di volume più basso dei tre. |
| **Definito** | Le parole si capiscono meglio? Piatti e consonanti restano piacevoli? | Se i medio-bassi sono in evidenza, li alleggerisce a 310 Hz fino a 1,1 dB. A 3.100 Hz può aggiungere fino a 0,75 dB di presenza o ridurla fino a 0,85 dB. |
| **Potente** | Il basso ha più corpo? Dopo ogni colpo, la voce mantiene la sua posizione? | Valuta un rinforzo fino a 0,65 dB a 90 Hz e una compressione leggera sui picchi variabili. Ha l’obiettivo di volume più alto dei tre. |

Se un intervento non serve, il profilo lo salta. Una banda quasi assente resta tale. Con una catena già elaborata le differenze a volume compensato possono essere piccole. Il campo `candidates[].reasons` riassume gli interventi previsti per ogni estratto. La [guida al confronto](master-audit.md) spiega come leggere le misure e gli avvisi dopo l’elaborazione.

## Se provi una strofa tranquilla

Il motore controlla anche il picco dei campioni dell’intero mix dopo gli insert comuni. Se il picco altrove è almeno 6 dB più alto, nelle motivazioni compare il minuto e secondo da riascoltare. Prova anche quel punto. Da 8 dB di differenza in su, Potente evita di aggiungere un compressore che potresti sentire solo fuori dall’estratto. Un compressore che hai già impostato resta al suo posto.

Il controllo riguarda il segnale prima del master. Una prova breve può comunque reagire diversamente dall’esportazione, soprattutto se le sezioni hanno volumi molto diversi. Il motore regola il livello finale sul materiale che elabora, comprensivo del contesto dell’estratto durante la prova e dell’intero brano durante l’esportazione.

## Per chi vuole controllare i parametri

Il motore misura lo stereo a 48 kHz dopo gli insert esistenti, prima dei processori finali del master. In `profile_metrics` trovi i dati che guidano la scelta.

- **Dinamica**. `plr_db` è la differenza tra picco reale stimato a 4× e volume integrato in LUFS. All’aumentare della differenza, il motore riserva più margine agli attacchi. La distanza fra obiettivi consecutivi varia da 0,9 a 2 LU. L’obiettivo più alto resta entro il valore impostato nel progetto e al massimo a −8 LUFS. Il limite di picco del progetto rimane invariato.
- **Picchi**. Il motore misura i picchi dei due canali in blocchi di 50 ms ed esclude quelli oltre 40 dB sotto il più alto. `peak_p90_db` è il 90° percentile dei picchi rimasti. `peak_spread_db` misura la distanza dal 25° percentile. Potente può aggiungere il compressore se questa distanza raggiunge 2 dB, il PLR arriva ad almeno 7 dB e il picco reale resta entro +3 dBTP. La soglia segue il 90° percentile. Rapporto da 1,3∶1 a 1,55∶1, attacco da 14 a 28 ms, rilascio pari a un sedicesimo al tempo del progetto, fra 75 e 180 ms.
- **Controllo sul brano**. `mix_sample_peak_dbfs` e `mix_sample_peak_s` indicano livello e posizione assoluta del campione più alto nel mix. `peak_gap_db` indica quanto supera il picco dei campioni dell’estratto. Per la nuova compressione il motore usa come riferimento il maggiore fra il picco reale stimato dell’estratto e il picco dei campioni del mix. Tiene la soglia al massimo 8 dB sotto questo riferimento ed evita il nuovo compressore oltre +3 dB. Il filtro del master, l’EQ e i tempi di attacco e rilascio influenzano la riduzione effettiva.
- **Timbro**. Il motore somma le potenze dei canali per misurare anche le componenti in opposizione di fase. `body_db` copre 55–130 Hz, `low_mid_db` 200–480 Hz e `presence_db` 2.000–4.600 Hz. I valori esprimono la quota di potenza di ciascuna fascia in dB rispetto al totale da 20 Hz in su. Le correzioni usano filtri a campana larghi. Le soglie servono a formulare proposte da ascoltare e possono dare risultati diversi passando da una strofa a un ritornello.

## Rispettare il lavoro già fatto

L’agente verifica i plug-in locali e le scelte già impresse prima del confronto. Le tre proposte mantengono gli insert nello stesso ordine, la console e l’eventuale compressore `glue` del progetto. Anche il master Naturale attraversa i processori finali del motore, inclusi il filtro passa-alto e il limiter. I nuovi filtri e la compressione usano processori nativi. Le eventuali aggiunte vanno in coda agli insert esistenti e rispettano il limite di 32.

Un EQ già presente sul master, compreso ZL Equalizer 2, esclude nuovi filtri a campana. Una scelta esplicita per `glue`, un compressore o un saturatore fra gli insert del master escludono un secondo compressore. Queste precauzioni valgono anche per processori in bypass. Tracce, suoni, automazioni e blocchi restano invariati.

Quando scegli una proposta il motore conserva le impostazioni del master originale in `meta.roccia_master_profile.base_master`. Ripetendo il confronto recupera queste impostazioni per evitare di sommare le correzioni. Se nel frattempo hai modificato il master, la prova si ferma per conservare le tue modifiche. Puoi ripartire dalla versione precedente al profilo. Prima della consegna verifica il render dell’intero brano.
