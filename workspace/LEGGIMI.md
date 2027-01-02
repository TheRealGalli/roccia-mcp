# Roccia MCP

Apri **Roccia MCP.html** e scegli Roccia Audio. Per ascoltare i suoni iniziali in Chrome o Edge, seleziona la cartella Roccia MCP o la sua sottocartella Roccia Audio. Puoi provare lo Studio prima di configurare l’AI.

Apri questa cartella principale in Claude Code o in un altro client MCP con accesso ai file locali. Prova a chiedere

> Leggi AGENTS.md, dimmi quali moduli trovi e verifica il collegamento. Prima di scaricare librerie grandi o cambiare il client, spiegami cosa manca.

- Per la musica leggi [i primi passi di Audio](Roccia%20Audio/LEGGIMI.md). Conserva i tuoi brani, le registrazioni e le impostazioni.
- Trovi già Roccia Audio e Roccia Vision nella stessa cartella. Per Vision chiedi alla tua AI di seguire [la guida di installazione](Roccia%20Vision/docs/install.md) e di verificare il server. Servono Node.js 20 o successivo, le dipendenze e FFmpeg per i film.
- Hai una vecchia installazione? Tienila al suo posto. [Guida agli aggiornamenti](https://github.com/TheRealGalli/roccia-mcp/blob/main/MIGRATION.md).

### Solo per vecchie installazioni con la cartella Vision vuota

Con Python 3.10 o successivo, esegui questi comandi dalla cartella degli strumenti del portale che contiene `roccia.py`, `catalog.json` e `scripts/build.py`. Il toolkit è separato dallo starter. Sostituisci i percorsi con quelli della cartella principale e dello ZIP ufficiale già presente sul computer, fuori da `Roccia Vision/`.

```sh
python3 -B roccia.py doctor "/percorso/Roccia MCP"
python3 -B roccia.py install-vision "/percorso/Roccia MCP" --archive "/percorso/RocciaVision.zip"
python3 -B roccia.py doctor "/percorso/Roccia MCP"
```

L’installatore verifica dimensione, SHA-256 e versione in locale. Accetta solo una cartella predisposta completamente vuota. Se contiene anche un solo elemento, conserva tutto e controlla la configurazione. Il comando estrae solo il modulo. Per lo stato `setup-required`, leggi le istruzioni di Vision per Node.js 20 o successivo e le dipendenze. Il collegamento MCP richiede una verifica separata.

## English

Open **Roccia MCP.html**, choose Audio, then select this folder or its Roccia Audio subfolder in Chrome or Edge. You can try the starter library before connecting an AI client.

Open this workspace in Claude Code or another MCP client with local file access. Ask it to read AGENTS.md, identify your modules and verify the connection before downloading large libraries or changing settings. Read [Audio's first steps](Roccia%20Audio/LEGGIMI.md).

This download includes both Roccia Audio and Roccia Vision. Follow the [Vision setup guide](Roccia%20Vision/docs/install.md) for Node.js 20+, dependencies and FFmpeg for films. Keep older installations in place and follow the [migration guide](https://github.com/TheRealGalli/roccia-mcp/blob/main/MIGRATION.md).

### Older installations with an empty Vision folder only

Use Python 3.10+ and run the three commands above from the separate trusted portal toolkit containing `roccia.py`, `catalog.json` and `scripts/build.py`. Replace the paths with your workspace and the official ZIP already stored outside the empty directory. The installer checks size, SHA-256 and version locally. It stops if any file or directory is present, including hidden files. Preserve any existing data. For `setup-required`, follow Vision’s instructions for Node.js 20+ and dependencies. Verify the MCP connection separately.

Original portal code and documentation © 2026 Roccia Industries, Apache-2.0. [License](Roccia%20Audio/motore/LICENSE) · [Notices](Roccia%20Audio/motore/NOTICE) · [Sound credits](Roccia%20Audio/motore/CREDITS.md).
