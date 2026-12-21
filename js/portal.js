// The desktop entrance and the mobile showcase share the public installation flow.
export const github='https://github.com/TheRealGalli/roccia-mcp/tree/main';
export const archive='https://github.com/TheRealGalli/roccia-mcp/archive/refs/heads/main.zip';
export const instagram='https://www.instagram.com/therealgallo.recs/';
export const installation='Per iniziare, prima di scaricare crea o riusa Roccia Studio sulla Scrivania con motore, progetti, suoni-miei e .studio. '+
  'Installa o aggiorna Roccia MCP in motore all’ultima versione pubblicata sul ramo main di '+github+
  ' seguendo AGENTS.md. Conserva progetti, registrazioni, suoni, configurazione e modifiche locali. '+
  'Configura il client AI che stiamo usando e verifica Node.js 22.12 o successivo, studio_constellation e studio_montage. '+
  'Usa Roccia MCP e guide(topic="studio").';

export function showGuide(root,goInstall) {
  const panel=document.createElement('dialog');
  panel.className='king-guide';
  panel.setAttribute('aria-labelledby','guide-heading');
  panel.innerHTML=`<button aria-label="Chiudi">×</button>
    <span class="king-credit">RocciaMCP.com</span>
    <h2 id="guide-heading">DAL BEAT ALLA VOCE</h2>
    <p><b>01 · Collega Roccia MCP</b>Dal computer, passa <a href="${github}" target="_blank" rel="noopener noreferrer">il link GitHub</a> alla tua AI compatibile con MCP. Chiedile di installare o aggiornare Roccia MCP nella cartella Roccia Studio, sulla Scrivania.</p>
    <p><b>02 · Chiedi il primo giro</b>Descrivi il beat in chat o copia un esempio. L’AI crea il progetto e salva le prime note.</p>
    <p><b>03 · Apri il brano</b>Apri RocciaMCP.com sul computer e seleziona la cartella Roccia Studio. Cambia gli strumenti in Libreria, scolpisci il suono e registra la voce.</p>
    ${goInstall?'':'<a class="king-listen" href="?demo=1#cenere" target="_blank" rel="noopener">Ascolta le sei versioni di Cenere ↗</a>'}
    <button class="pieno">${goInstall?'Vai all’installazione ↓':'Ho capito'}</button>`;
  panel.querySelector('button').onclick=()=>panel.close();
  panel.querySelector('.pieno').onclick=()=>{panel.close();goInstall?.();};
  panel.onclose=()=>panel.remove();
  root.append(panel);
  panel.showModal();
}
