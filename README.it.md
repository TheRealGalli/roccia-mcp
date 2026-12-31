<p align="center">
  <a href="https://rocciamcp.com/modules.html"><img src="site/roccia-mcp.jpg" width="100%" alt="Roccia MCP · Audio + Vision"></a>
</p>

<p align="center">
  <a href="https://rocciamcp.com/Roccia%20MCP.zip"><img src="https://img.shields.io/badge/Download-Roccia%20MCP-f5f5f5?style=for-the-badge" alt="Download Roccia MCP"></a>
  <a href="https://github.com/TheRealGalli/RocciaAudio"><img src="https://img.shields.io/badge/Audio-0.15.4-48ed80?style=for-the-badge" alt="Roccia Audio 0.15.4"></a>
  <a href="https://github.com/TheRealGalli/RocciaVision"><img src="https://img.shields.io/badge/Vision-0.10.0-ffda44?style=for-the-badge" alt="Roccia Vision"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-262626?style=for-the-badge" alt="Apache 2.0"></a>
</p>

# Roccia MCP · Lo studio per musica e immagini

[Prova lo Studio](https://rocciamcp.com/) · [Tutti i download](https://rocciamcp.com/modules.html) · [English](README.md) · [Scarica Roccia MCP con Audio](https://rocciamcp.com/Roccia%20MCP.zip)

Roccia MCP è il punto di partenza per lavorare con un’AI sulla musica e sulle immagini. Puoi usare un motore da solo oppure aprire la cartella comune e lasciare che la stessa chat coordini i due progetti.

| Modulo | Cosa puoi chiedere | Accesso |
|---|---|---|
| [Roccia Audio](https://github.com/TheRealGalli/RocciaAudio) | «Controlla se il basso copre la voce nelle battute da 9 a 16. Fammi sentire la differenza prima di modificare il mix.» | [Scarica solo Audio](https://github.com/TheRealGalli/RocciaAudio/releases/download/v0.15.4/RocciaAudio.zip) |
| [Roccia Vision](https://github.com/TheRealGalli/RocciaVision) | «Fai chiudere gli occhi alla maschera nella pausa. Quando riprende a parlare, solleva le sopracciglia.» | [Scarica solo Vision](https://github.com/TheRealGalli/RocciaVision/releases/download/v0.10.0/RocciaVision.zip) · [Installazione](https://github.com/TheRealGalli/RocciaVision/blob/main/docs/install.md) |
| Entrambi | «Usa la terza versione del brano. Fai aprire il meccanismo sul primo colpo di cassa del ritornello.» | Richiede tutti e due i moduli |

Su desktop, **I tuoi progetti** raccoglie Audio, video, modelli e immagini. Usa **Audio → Registra** per incidere una voce da far analizzare alla tua AI. Apri Vision in sola lettura per seguire le modifiche, confrontare le revisioni e controllare la versione musicale associata. Se la cartella è separata scegli **Collega Vision**. Su telefono resta la vetrina.

**[Archiviazione e recupero](ARCHIVE.md)** · Lo Studio nel browser conserva il brano sul posto. Gli strumenti del portale permettono di salvare regia, parametri e movimenti in revisioni riutilizzabili. La pulizia dei file pesanti è una scelta separata.

**Vuoi anche Vision?** Scarica il suo ZIP e affianca `Roccia Vision/` a `Roccia Audio/` dentro `Roccia MCP/`. Per usare Vision da solo basta il suo ZIP. Servono Node.js 20 o successivo e `npm install` nella cartella Vision. Per i film installa anche FFmpeg. [Prova la scia 3D](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/pose-path.md).

## Dai gesti alla musica

Apri le [zone interattive](https://github.com/TheRealGalli/RocciaVision/blob/main/guides/realtime.md) con il puntatore, la videocamera o un video locale. Muovi le mani per trasformare una proiezione di particelle. Assegna un campione a ogni forma, esporta i contatti e [trasformali in tracce modificabili](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/contacts.md). Il microfono resta spento.

## Primo avvio

1. Estrai lo ZIP del sito in una nuova posizione. Il pacchetto pubblico contiene la cartella Roccia MCP con Roccia Audio al suo interno. Il pulsante **Download ZIP** di GitHub scarica i sorgenti del portale.
2. Apri **Roccia MCP.html**, entra in Audio e scegli la cartella principale o la sottocartella Audio in Chrome o Edge. La libreria iniziale comprende 46 suoni. L’installazione completa richiede altri download.
3. Apri la cartella principale in Claude Code o in un altro client MCP con accesso ai file. Chiedi «Leggi AGENTS.md, dimmi quali moduli trovi e verifica il collegamento. Avvisami prima di installare le librerie o modificare le impostazioni».

Se hai già uno Studio con `motore/` nella cartella principale, lascialo dov’è. Selezionalo con **Apri cartella**. Prima di aggiornare un vecchio clone Git, controlla il suo remoto. Il codice musicale ora ha un repository separato. Non estrarre lo ZIP sopra i tuoi progetti.

[Guida Audio](https://github.com/TheRealGalli/RocciaAudio/blob/main/docs/primi-passi.md) · [Migrazione](MIGRATION.md) · [Strumenti per gli sviluppatori](README.md#developer-tools)
