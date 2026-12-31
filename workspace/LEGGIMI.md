# Roccia MCP

Apri **Roccia MCP.html** e scegli Roccia Audio. Per ascoltare i suoni iniziali in Chrome o Edge, seleziona la cartella Roccia MCP o la sua sottocartella Roccia Audio. Puoi provare lo Studio prima di configurare l’AI.

Apri questa cartella principale in Claude Code o in un altro client MCP con accesso ai file locali. Prova a chiedere

> Leggi AGENTS.md, dimmi quali moduli trovi e verifica il collegamento. Prima di scaricare librerie grandi o cambiare il client, spiegami cosa manca.

- Per la musica leggi [i primi passi di Audio](Roccia%20Audio/LEGGIMI.md). Conserva i tuoi brani, le registrazioni e le impostazioni.
- Lo starter include Audio e prepara una cartella `Roccia Vision/` vuota. [Vision](https://rocciamcp.com/modules.html#vision) è facoltativo. La cartella vuota indica che il modulo è ancora da aggiungere.
- Hai una vecchia installazione? Tienila al suo posto. [Guida agli aggiornamenti](https://github.com/TheRealGalli/roccia-mcp/blob/main/MIGRATION.md).

### Aggiungere Vision su richiesta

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

This starter includes Audio and an empty `Roccia Vision/` directory reserved for the [optional Vision module](https://rocciamcp.com/modules.html#vision). Keep older installations in place and follow the [migration guide](https://github.com/TheRealGalli/roccia-mcp/blob/main/MIGRATION.md).

### Add Vision on request

Use Python 3.10+ and run the three commands above from the separate trusted portal toolkit containing `roccia.py`, `catalog.json` and `scripts/build.py`. Replace the paths with your workspace and the official ZIP already stored outside the empty directory. The installer checks size, SHA-256 and version locally. It stops if any file or directory is present, including hidden files. Preserve any existing data. For `setup-required`, follow Vision’s instructions for Node.js 20+ and dependencies. Verify the MCP connection separately.

Original portal code and documentation © 2026 Roccia Industries, Apache-2.0. [License](Roccia%20Audio/motore/LICENSE) · [Notices](Roccia%20Audio/motore/NOTICE) · [Sound credits](Roccia%20Audio/motore/CREDITS.md).
