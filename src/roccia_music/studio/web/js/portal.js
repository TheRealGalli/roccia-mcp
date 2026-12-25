// The desktop entrance and the mobile showcase share the public installation flow.
export const github='https://github.com/TheRealGalli/roccia-mcp/tree/main';
export const archive='https://github.com/TheRealGalli/roccia-mcp/archive/refs/heads/main.zip';
export const instagram='https://www.instagram.com/therealgallo.recs/';
export const installation='Per iniziare, prima di scaricare crea o riusa Roccia Studio sulla Scrivania con motore, progetti, suoni-miei e .studio. '+
  'Installa o aggiorna Roccia MCP in motore all’ultima versione pubblicata sul ramo main di '+github+
  ' seguendo AGENTS.md. Conserva progetti, registrazioni, suoni, configurazione e modifiche locali. '+
  'Configura il client AI che stiamo usando e verifica Node.js 22.12 o successivo, studio_constellation, studio_montage, studio_live e cinematic_sound. '+
  'Usa Roccia MCP e guide(topic="studio").';

export function showGuide(root,goInstall) {
  const panel=document.createElement('dialog');
  panel.className='king-guide';
  panel.setAttribute('aria-labelledby','guide-heading');
  panel.innerHTML=`<button aria-label="Chiudi">×</button>
    <span class="king-credit">RocciaMCP.com</span>
    <h2 id="guide-heading">DAL BEAT AL MASTER</h2>
    <p><b>01 · Collega la tua AI</b>Dal computer, passa <a href="${github}" target="_blank" rel="noopener noreferrer">il link GitHub</a> a un’AI compatibile con MCP e con accesso ai file. Chiedile di installare Roccia MCP in Roccia Studio sulla Scrivania.</p>
    <p><b>02 · Crea il primo giro</b>Descrivi il beat in chat o copia un’idea. Apri il progetto appena compare in Studio. Le note si accendono sulla Tela mentre l’AI compone in diretta.</p>
    <p><b>03 · Esplora la galassia</b>Su RocciaMCP.com apri la cartella Roccia Studio e scegli il progetto. In Libreria attiva Costellazione dalla nota. Prova un suono e ascolta come cambiano gli strumenti attivi.</p>
    <p><b>04 · Registra e scolpisci</b>In Tela registra voce e doppie. Attiva Auto per il primo mix. In Suono trascina l’onda per modellare base e voci.</p>
    <p><b>05 · Salva una versione</b>Assegna un titolo e premi il dischetto. Puoi provare un’altra strada e ritrovare entrambe le versioni nel progetto.</p>
    <p><b>06 · Ascolta il master</b>Chiedi all’AI il render finale indicando titolo e numero di versione. Quando il file è pronto, premi il vinile accanto al titolo per ascoltarlo.</p>
    ${goInstall?'':'<a class="king-listen" href="?demo=1#supercastle" target="_blank" rel="noopener">Ascolta le quattro costellazioni di Supercastle ↗</a>'}
    <button class="pieno">${goInstall?'Vai all’installazione ↓':'Ho capito'}</button>`;
  panel.querySelector('button').onclick=()=>panel.close();
  panel.querySelector('.pieno').onclick=()=>{panel.close();goInstall?.();};
  panel.onclose=()=>panel.remove();
  root.append(panel);
  panel.showModal();
}
