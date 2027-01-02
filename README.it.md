<p align="center">
  <a href="#moduli"><img src="site/roccia-mcp.jpg" width="100%" alt="Roccia MCP · Audio + Vision"></a>
</p>

# Roccia MCP · Lo studio per musica e immagini

**[Scarica Roccia MCP.zip ↓](https://rocciamcp.com/Roccia%20MCP.zip)** · [English](README.md) · [Apri Studio](https://rocciamcp.com/)

1. Scarica lo ZIP qui sopra ed estrai **Roccia MCP** sulla Scrivania.
2. Apri la cartella in Claude Code o in un’altra AI compatibile con MCP che possa leggere i file locali.
3. Incolla questa richiesta nella chat.

> Leggi AGENTS.md e controlla quali moduli ho. Verifica quali server MCP sono attivi con una chiamata di sola lettura. Se manca un collegamento, guidami nella configurazione. Prima di scaricare librerie o cambiare impostazioni, chiedimi conferma. Poi mostrami cosa puoi fare con i comandi disponibili e proponimi un primo progetto.

Lo ZIP contiene **Roccia Audio 0.15.4** e **Roccia Vision 1.1.0** in due cartelle separate. La tua AI può aiutarti a installare le dipendenze e collegare entrambi i server. Il menu GitHub **Code → Download ZIP** contiene i sorgenti del portale.

Se Roccia MCP ti piace, lascia una **★ Star** in alto su GitHub.

## Roccia Karats · RE01

[![Il Sigillo · Argento, orbita degli smeraldi e torsione della maschera](site/demo/re01.jpg)](https://rocciamcp.com/demo/re01.mp4?v=09)

**[▶ Guarda Il Sigillo · Discesa 09 · 2 min 18 s · voce e musica](https://rocciamcp.com/demo/re01.mp4?v=09)** · [Apri Studio → Demo → Vision](https://rocciamcp.com/)

Una richiesta in chat ha cambiato la coreografia. Lo smeraldo centrale resta fermo, gli altri 78 fanno un giro e tornano ciascuno nella propria sede. [Prima · Velo 06, estratto muto](https://rocciamcp.com/demo/re01-06.mp4) · [Dopo · Discesa 09, da 01:00](https://rocciamcp.com/demo/re01.mp4?v=09#t=60)

| Modello | Film | Mac |
| --- | --- | --- |
| 1.986.804 punti · 565 gruppi | 1080 × 1920 · 30 fps | M1 · 8 GB di RAM |

Nel film finale [Discesa 09, a 01:08](https://rocciamcp.com/demo/re01.mp4?v=09#t=68) la camera segue gli smeraldi mentre rientrano nelle loro sedi. Rispetto a Volo 08 sono cambiati **272 fotogrammi su 4.140**. Il 93,4% dei fotogrammi e la traccia audio sono rimasti identici.

Con modello e brano già pronti, sono passati **26 minuti** dalla richiesta in chat alla consegna del film Velo 06. La revisione intermedia Danza 07 ha richiesto **circa 12 minuti**.

L’autore ha diretto il lavoro in chat senza aprire un programma di modellazione o montaggio. Vision ha gestito il modello a particelle e la scena, con codice Metal sviluppato per l’ottica e il movimento di RE01. I tempi riguardano questa produzione ed escludono lo studio iniziale. Nella demo puoi ruotare il modello ridotto e confrontare le revisioni.

## Moduli

<p align="center">
  <a href="https://github.com/TheRealGalli/RocciaAudio"><img src="https://img.shields.io/badge/Audio-0.15.4-48ed80?style=for-the-badge" alt="Roccia Audio 0.15.4"></a>
  <a href="https://github.com/TheRealGalli/RocciaVision"><img src="https://img.shields.io/badge/Vision-1.1.0-ffda44?style=for-the-badge" alt="Roccia Vision"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-262626?style=for-the-badge" alt="Apache 2.0"></a>
</p>

| Modulo | Cosa puoi chiedere | Accesso |
|---|---|---|
| [Roccia Audio](https://github.com/TheRealGalli/RocciaAudio) | «Controlla se il basso copre la voce nelle battute da 9 a 16. Fammi sentire la differenza prima di modificare il mix.» | [Scarica solo Audio](https://github.com/TheRealGalli/RocciaAudio/releases/download/v0.15.4/RocciaAudio.zip) |
| [Roccia Vision](https://github.com/TheRealGalli/RocciaVision) | «Fai chiudere gli occhi alla maschera nella pausa. Quando riprende a parlare, solleva le sopracciglia.» | [Scarica solo Vision](https://github.com/TheRealGalli/RocciaVision/releases/download/v1.1.0/RocciaVision.zip) · [Installazione](https://github.com/TheRealGalli/RocciaVision/blob/main/docs/install.md) |
| Entrambi | «Usa la terza versione del brano. Fai aprire il meccanismo sul primo colpo di cassa del ritornello.» | Richiede tutti e due i moduli |

Su desktop, **I tuoi progetti** raccoglie Audio, video, modelli e immagini. Apri un brano e usa **+ Voce** per registrare. Apri Vision in sola lettura per seguire le modifiche, confrontare le revisioni e controllare la versione musicale associata. Se la cartella è separata scegli **Collega Vision**. Su telefono resta la vetrina.

**[Archiviazione e recupero](ARCHIVE.md)** · Con la cartella aperta, **Archivio** conserva automaticamente le revisioni locali dei dati di progetto, inclusi regia, parametri e partiture. Puoi consultarle anche se rimuovi il progetto. Conserva separatamente sorgenti e modelli.

**Primi passi con Vision** · Chiedi alla tua AI di leggere `Roccia Vision/AGENTS.md`. La [guida 1.0](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/vision-one.md) spiega come costruire un oggetto, verificare la camera, aggiungere particelle ed esportare il film. Servono Node.js 20 o successivo e `npm install` nella cartella Vision. Per i film installa anche FFmpeg. [Prova la scia 3D](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/pose-path.md).

## Dai gesti alla musica

Apri le [zone interattive](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/realtime.md) con il puntatore, la videocamera o un video locale. Muovi le mani per trasformare una proiezione di particelle. Assegna un campione a ogni forma, esporta i contatti e [trasformali in tracce modificabili](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/contacts.md). Il microfono resta spento.

## Ascolta e guarda

Apri **Roccia MCP.html** e scegli Audio. In Chrome o Edge usa **Apri cartella** per selezionare la cartella principale o Roccia Audio. Puoi provare i 46 suoni iniziali prima di collegare la tua AI. L’installazione completa richiede altri download.

Se hai già uno Studio con `motore/` nella cartella principale, lascialo dov’è. Selezionalo con **Apri cartella**. Prima di aggiornare un vecchio clone Git, controlla il suo remoto. Il codice musicale ora ha un repository separato. Non estrarre lo ZIP sopra i tuoi progetti.

[Guida Audio](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/primi-passi.md) · [Migrazione](MIGRATION.md) · [Strumenti per gli sviluppatori](README.md#developer-tools)
