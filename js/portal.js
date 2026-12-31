import {overview} from './planet-story.js?v=6111b412263f8c';
// The desktop entrance and the mobile showcase share the public installation flow.
import { language, t } from './lingua.js';
export const github='https://github.com/TheRealGalli/roccia-mcp';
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
    ${overview}
    <button class="pieno">${goInstall?t('Vai all’installazione ↓','Go to setup ↓'):t('Ho capito','Got it')}</button>`;
  panel.querySelector('button').onclick=()=>panel.close();
  panel.querySelector('.pieno').onclick=()=>{panel.close();goInstall?.();};

  panel.onclose=()=>panel.remove();
  root.append(panel);
  panel.showModal();
}
