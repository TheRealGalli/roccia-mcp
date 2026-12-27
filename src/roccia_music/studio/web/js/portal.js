// The desktop entrance and the mobile showcase share the public installation flow.
export const github='https://github.com/TheRealGalli/roccia-mcp/tree/main';
export const archive='https://rocciamcp.com/Roccia%20MCP.zip';
export const instagram='https://www.instagram.com/therealgallo.recs/';
export const installation='Usa la cartella Roccia MCP sulla Scrivania. Verifica prima di scaricare se esiste già un’installazione o un pacchetto da estrarre. '+
  'Usa il motore già in motore/. Se manca, usa il ramo main di '+github+
  '. Segui AGENTS.md. Conserva progetti, registrazioni, suoni, configurazione e modifiche locali. '+
  'Completa solo ciò che manca, controlla Python 3.10–3.13, Node.js 22.12 o successivo e doctor. '+
  'Configura questo client MCP, verifica studio_constellation, studio_montage, studio_rows, studio_live e cinematic_sound. '+
  'Usa guide(topic="studio") per verificare la cartella, progetti per i brani e suoni-miei per i suoni personali.';

export function showGuide(root,goInstall,copySetup) {
  const panel=document.createElement('dialog');
  panel.className='king-guide';
  panel.setAttribute('aria-labelledby','guide-heading');
  panel.innerHTML=`<button aria-label="Chiudi">×</button>
    <span class="king-credit">RocciaMCP.com</span>
    <h2 id="guide-heading">DAL BEAT AL MASTER</h2>
    <p><b>01 · Scarica Roccia MCP</b>Su computer scegli Scarica MCP. Autorizza la Scrivania o estrai lì lo ZIP. La cartella Roccia MCP contiene il motore, i primi suoni e l’interfaccia. Se ce l’hai già, scegli Apri cartella.</p>
    <p><b>02 · Collega la tua AI</b>Copia le istruzioni e incollale nella chat di un’AI con accesso ai file, al terminale e a MCP. Completerà l’installazione (circa 8 GB) nella stessa cartella. Trovi il codice su <a href="${github}" target="_blank" rel="noopener noreferrer">GitHub</a>.
      ${copySetup?'<button class="king-install">Copia istruzioni di installazione</button>':''}</p>
    <p><b>03 · Crea il primo giro</b>Apri la cartella Roccia MCP in Chrome o Edge. Chiedi un beat in chat e apri il progetto appena compare. Segui le note sulla Tela. In Libreria attiva Costellazione per cambiare gli strumenti.</p>
    <p><b>04 · Registra e scolpisci</b>In Tela registra voce e doppie. Attiva Auto per il primo mix. In Suono trascina l’onda per modellare base e voci.</p>
    <p><b>05 · Salva una versione</b>Assegna un titolo e premi il dischetto. Puoi provare un’altra strada e ritrovare entrambe le versioni nel progetto.</p>
    <p><b>06 · Ascolta il master</b>Chiedi all’AI il render finale indicando titolo e numero di versione. Quando il file è pronto, premi il vinile accanto al titolo per ascoltarlo.</p>
    ${goInstall?'':'<a class="king-listen" href="?demo=1#supercastle" target="_blank" rel="noopener">Ascolta le quattro costellazioni di Supercastle ↗</a>'}
    <button class="pieno">${goInstall?'Vai all’installazione ↓':'Ho capito'}</button>`;
  panel.querySelector('button').onclick=()=>panel.close();
  panel.querySelector('.pieno').onclick=()=>{panel.close();goInstall?.();};
  if(copySetup) panel.querySelector('.king-install').onclick=()=>{panel.close();copySetup();};
  panel.onclose=()=>panel.remove();
  root.append(panel);
  panel.showModal();
}
