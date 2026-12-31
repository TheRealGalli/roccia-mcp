// The desktop entrance and the mobile showcase share the public installation flow.
import { language, t } from './lingua.js';
export const github='https://github.com/TheRealGalli/roccia-mcp/tree/main';
export const modules='https://rocciamcp.com/modules.html';
export const audioSource='https://github.com/TheRealGalli/RocciaAudio';
export const archive='https://rocciamcp.com/Roccia%20MCP.zip';
export const instagram='https://www.instagram.com/therealgallo.recs/';

export function setupInstructions(resume=false) {
  const folder=resume
    ? t('Usa la cartella Roccia MCP già aperta o configurata, anche se in un percorso personalizzato. Al primo accesso cerca Roccia MCP sulla Scrivania.',
        'Use the open or configured Roccia MCP folder, including any custom path. On first use, look for Roccia MCP on the Desktop.')
    : t('Usa la cartella Roccia MCP sulla Scrivania.', 'Use the Roccia MCP folder on the Desktop.');
  return folder+' '+t(
    'Verifica prima di scaricare se esiste già un’installazione o un pacchetto da estrarre. '+
    'Usa Roccia Audio/motore/ oppure il precedente motore/ alla radice. Se trovi entrambi, chiedimi quale usare. '+
    'Per una nuova installazione clona il ramo main di '+audioSource+' nella cartella vuota Roccia MCP/Roccia Audio/motore/. '+
    'Segui AGENTS.md del modulo Audio. Conserva progetti, registrazioni, suoni, configurazione e modifiche locali. '+
    'Completa solo ciò che manca, controlla Python 3.10–3.13, Node.js 22.12 o successivo e doctor. '+
    'Configura questo client MCP, verifica studio_constellation, studio_montage, studio_variations, studio_rows, studio_live e cinematic_sound. '+
    'Usa guide(topic="studio") per verificare la cartella, progetti per i brani e suoni-miei per i suoni personali. '+
    'Usa la lingua della conversazione anche per i nuovi titoli e le etichette. Mantieni i nomi scelti dall’utente.',
    'Check for an existing installation or ZIP before downloading anything. '+
    'Use Roccia Audio/motore/ or the legacy motore/ at the root. If both exist, ask me which one to use. '+
    'For a new installation clone the main branch of '+audioSource+' into the empty Roccia MCP/Roccia Audio/motore/ folder. '+
    'Follow AGENTS.md in the Audio module. Keep all projects, recordings, sounds, settings and local edits. '+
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
    <h2 id="guide-heading">${t('AUDIO + VISION','AUDIO + VISION')}</h2>
    <p><b>01 · ${t('Scarica Roccia MCP','Download Roccia MCP')}</b>${t(
      'Su computer scegli Scarica MCP ed estrai lo ZIP o autorizza la Scrivania. In Roccia MCP trovi Roccia Audio con Studio e i primi suoni. Con Apri cartella puoi scegliere Roccia MCP, Roccia Audio o la tua installazione precedente.',
      'On your computer, choose Download MCP. Unzip the file or grant access to your Desktop. Roccia MCP includes Roccia Audio with Studio and starter sounds. Choose Open folder for Roccia MCP, Roccia Audio or an older installation.')}</p>
    <p><b>Roccia Vision · ${t('Download separato','Separate download')}</b>${t(
      'Per creare video, modelli 3D ed effetti particellari scarica Vision e affiancalo a Roccia Audio nella cartella Roccia MCP.',
      'To create videos, 3D models and particle effects, download Vision and place it next to Roccia Audio inside Roccia MCP.')} <a href="${modules}" target="_blank" rel="noopener noreferrer">${t('Vedi i moduli','View modules')} ↗</a></p>
    <p><b>02 · ${t('Collega la tua AI','Connect your AI')}</b>${t(
      'Copia le istruzioni e incollale nella chat di un’AI con accesso ai file, al terminale e a MCP. Completerà l’installazione (circa 8 GB) nella stessa cartella. Trovi il codice di Audio su',
      'Copy the instructions into a chat with an AI that can access your files, terminal and MCP. It will finish the installation (about 8 GB) in the same folder. See the Audio code on')} <a href="${audioSource}" target="_blank" rel="noopener noreferrer">GitHub</a>.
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
