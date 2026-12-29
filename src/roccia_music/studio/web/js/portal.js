// The desktop entrance and the mobile showcase share the public installation flow.
import { language, t } from './lingua.js';
export const github='https://github.com/TheRealGalli/roccia-mcp/tree/main';
export const archive='https://rocciamcp.com/Roccia%20MCP.zip';
export const instagram='https://www.instagram.com/therealgallo.recs/';

export function setupInstructions(resume=false) {
  const folder=resume
    ? t('Usa la cartella Roccia MCP già aperta o configurata, anche se in un percorso personalizzato. Al primo accesso cerca Roccia MCP sulla Scrivania.',
        'Use the open or configured Roccia MCP folder, including any custom path. On first use, look for Roccia MCP on the Desktop.')
    : t('Usa la cartella Roccia MCP sulla Scrivania.', 'Use the Roccia MCP folder on the Desktop.');
  return folder+' '+t(
    'Verifica prima di scaricare se esiste già un’installazione o un pacchetto da estrarre. '+
    'Usa il motore già in motore/. Se manca, usa il ramo main di '+github+
    '. Segui AGENTS.md. Conserva progetti, registrazioni, suoni, configurazione e modifiche locali. '+
    'Completa solo ciò che manca, controlla Python 3.10–3.13, Node.js 22.12 o successivo e doctor. '+
    'Configura questo client MCP, verifica studio_constellation, studio_montage, studio_variations, studio_rows, studio_live e cinematic_sound. '+
    'Usa guide(topic="studio") per verificare la cartella, progetti per i brani e suoni-miei per i suoni personali. '+
    'Usa la lingua della conversazione anche per i nuovi titoli e le etichette. Mantieni i nomi scelti dall’utente.',
    'Check for an existing installation or ZIP before downloading anything. '+
    'Use the engine in motore/. If missing, use the main branch of '+github+
    '. Follow AGENTS.md. Keep all projects, recordings, sounds, settings and local edits. '+
    'Install only missing items. Check Python 3.10–3.13, Node.js 22.12 or later and run doctor. '+
    'Configure this MCP client and verify studio_constellation, studio_montage, studio_variations, studio_rows, studio_live and cinematic_sound. '+
    'Check the folder with guide(topic="studio"). Use progetti for songs and suoni-miei for personal sounds. '+
    'Use the conversation language for new titles and labels too. Preserve names chosen by the user.');
}
export const installation=setupInstructions(true);

// Keep the setup-only clipboard separate from instructions for making music.
// Both the desktop examples and the mobile player use this listening brief.
export const soundSelection=t(
  'Cerca in libreria con sounds_search più timbri per ogni ruolo, adatti allo stile e al registro. '+
  'Sviluppa una frase riconoscibile e lascia spazio tra gli ingressi. '+
  'Sulla versione salvata cerca alternative con studio_constellation in modalità search. '+
  'Confronta più costellazioni nel mix sulla stessa frase a volume pareggiato con studio_variations e audition_bars. '+
  'Se non puoi ascoltare i provini, indicami dove trovarli e cosa hai verificato.',
  'Use sounds_search to shortlist several library sounds for each role, style and register. '+
  'Develop a recognizable phrase and leave space between entrances. '+
  'On the saved version, look for alternatives with studio_constellation in search mode. '+
  'Use studio_variations with audition_bars to compare several constellations on the same phrase in the full mix at matched levels. '+
  'If you cannot listen to the previews, tell me where to find them and what you checked.');

export function showGuide(root,goInstall,copySetup) {
  const panel=document.createElement('dialog');
  panel.className='king-guide';
  panel.setAttribute('aria-labelledby','guide-heading');
  panel.innerHTML=`<button aria-label="${t('Chiudi','Close')}">×</button>
    <span class="king-credit">RocciaMCP.com</span>
    <h2 id="guide-heading">${t('DAL BEAT AL MASTER','FROM BEAT TO MASTER')}</h2>
    <p><b>01 · ${t('Scarica Roccia MCP','Download Roccia MCP')}</b>${t(
      'Su computer scegli Scarica MCP. Autorizza la Scrivania o estrai lì lo ZIP. La cartella Roccia MCP contiene il motore, i primi suoni e l’interfaccia. Se ce l’hai già, scegli Apri cartella.',
      'On your computer, choose Download MCP. Allow access to your Desktop or unzip the file there. The Roccia MCP folder includes the engine, starter sounds and interface. Already installed? Choose Open folder.')}</p>
    <p><b>02 · ${t('Collega la tua AI','Connect your AI')}</b>${t(
      'Copia le istruzioni e incollale nella chat di un’AI con accesso ai file, al terminale e a MCP. Completerà l’installazione (circa 8 GB) nella stessa cartella. Trovi il codice su',
      'Copy the instructions into a chat with an AI that can access your files, terminal and MCP. It will finish the installation (about 8 GB) in the same folder. See the code on')} <a href="${github}" target="_blank" rel="noopener noreferrer">GitHub</a>.
      ${copySetup?`<button class="king-install">${t('Copia istruzioni di installazione','Copy setup instructions')}</button>`:''}</p>
    <p><b>03 · ${t('Crea il primo giro','Make your first loop')}</b>${t(
      'Apri la cartella Roccia MCP in Chrome o Edge. Descrivi il ritmo e i timbri in chat, poi apri il progetto. In Libreria premi la nota fino a Costellazione. Passa su una stella e premi V per confrontare un’altra variante sullo stesso giro.',
      'Open the Roccia MCP folder in Chrome or Edge. Describe the rhythm and sounds in chat, then open the project. In Library, click the music note until you reach Constellation. Hover over a star and press V to compare another version on the same loop.')}</p>
    <p><b>04 · ${t('Registra e scolpisci','Record and shape your sound')}</b>${t(
      'In Tela registra voce e doppie. Attiva Auto per il primo mix. In Suono trascina l’onda per modellare base e voci.',
      'Record lead vocals and doubles on the Canvas. Turn on Auto for a first mix. In Sound, drag the wave to shape your backing track and vocals.')}</p>
    <p><b>05 · ${t('Salva una versione','Save a version')}</b>${t(
      'Assegna un titolo e premi il dischetto. Puoi provare un’altra strada e ritrovare entrambe le versioni nel progetto.',
      'Give your version a title and click the floppy disk. Try a different direction and find both versions in the same project.')}</p>
    <p><b>06 · ${t('Ascolta il master','Play your master')}</b>${t(
      'Chiedi all’AI il render finale indicando titolo e numero di versione. Quando il file è pronto, premi il vinile accanto al titolo per ascoltarlo.',
      'Ask your AI for a final render by title and version number. Once the file is ready, click the vinyl record beside the title to listen.')}</p>
    ${goInstall?'':`<a class="king-listen" href="?demo=1&amp;lang=${language}#supercastle" target="_blank" rel="noopener">${t('Ascolta le quattro costellazioni di Supercastle','Hear four versions of Supercastle')} ↗</a>`}
    <button class="pieno">${goInstall?t('Vai all’installazione ↓','Go to setup ↓'):t('Ho capito','Got it')}</button>`;
  panel.querySelector('button').onclick=()=>panel.close();
  panel.querySelector('.pieno').onclick=()=>{panel.close();goInstall?.();};
  if(copySetup) panel.querySelector('.king-install').onclick=()=>{panel.close();copySetup();};
  panel.onclose=()=>panel.remove();
  root.append(panel);
  panel.showModal();
}
