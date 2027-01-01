import { language, t as ui } from './lingua.js';
import { binIcon, confirmTrash, trashable } from './progetti-ui.js';
// Roccia MCP: boot, frame loop, input routing, HUD, toasts and the actions (contract §6.4, §7.1, §7.2).
//
// The views (tela, scolpisci, costellazione), audio.js and midi.js are loaded lazily and guarded:
// a missing or broken one shows a quiet note and never stops the app. Until audio.js arrives a silent stub with the
// same interface sits in store.services.audio (audio.stub === true), so views can call it without checks.
//
// Extensions to the contract, all additive:
// - actions also has: cancelRequest, togglePlay, toggleLoop, toggleMute, toggleSolo, moveBar,
//   setMode, showProjects, changeFolder, setupFolder, refreshStatus, copyInterface,
//   context, palette, removeSelectedHits, toggleKeys.
// - shutdown() stops the loop and every timer (tests; leaving the page needs nothing).
//
// Views and transport sit along the bottom, live metering at the top right. The dock
// (dock.js) lives in #pannello while tela is active. Bars count from 0 on screen, as in the files.

import { draftWriter } from './bozza.js';
import { variantOf, groupsFor, showRevisions, nextAfterRemoval, revisionLabel } from './varianti.js';
import { assertLocks } from './protezioni.js';
import { store, TOKENS } from './store.js';
import { studioRows, copyRows } from './row-refs.js';
import { createGlyphs } from './glyph.js';
import { connect, emptyArrangement, isoNow, takeIdea } from './api.js';
import {
  buildModel, shareParts, diffModels, diffSummary, clone, edit, keyToItalian, keyToEnglish, versionLabel, fmtNum, barsLabel,
} from './model.js';
import { initPalette } from './palette.js';
import { initClaude } from './claude.js';
import { initFolder, isProject } from './folder.js?v=8cf9e9e43a0620';
import { voiceSlot, voiceGroups, voiceLabel, initVoiceRows, availableSlots, prepareVoice, voiceBar, setVoiceTake, voiceTakes } from './linee-voce.js';
import { editTake } from './take-edit.js';
import { bakedMix, mixChanges } from './mix-auto.js';
import { initKnobs } from './manopole.js';
import { initDock } from './dock.js';
import { createMini } from './mini-ruota.js';
import { isVoice, selRows } from './vista-geo.js';
import { createAscolta } from './ascolta.js';

const S = store;
const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';

export const VIEW_FILES = {
  tela: './tela.js', scolpisci: './scolpisci.js', costellazione: './costellazione.js',
};
/** Recording is a Tela action. */
export const VIEW_INFO = {
  tela: { nome: ui('TELA', 'CANVAS'), tasto: '1' },
  scolpisci: { nome: ui('SUONO', 'SOUND'), tasto: '2' },
  costellazione: { nome: ui('LIBRERIA', 'LIBRARY'), tasto: '3' },
};
/** The keys overlay (`?`): the global keys; the active view's store.state.hints are added under them. */
export const GLOBAL_KEYS = [
  [ui('CLIC DESTRO', 'RIGHT CLICK'), ui('sul numero di riga copia il riferimento per la chat AI', 'on a row number to copy a reference for AI chat')],
  [ui('SPAZIO', 'SPACE'), ui('suona · ferma', 'play · stop')],
  [ui('⇧ SPAZIO', '⇧ SPACE'), ui('solo tracce · torna al mix senza fermare', 'solo tracks · return to the mix without stopping')],
  ['1 2 3', ui('tela · suono · libreria', 'canvas · sound · library')],
  ['⌘K', ui('comandi e ricerca', 'commands and search')],
  ['⇧A', ui('Tela · azioni sulla selezione', 'Canvas · selection actions')],
  ['⇧M', ui('Tela · suona o registra in MIDI', 'Canvas · play or record MIDI')],
  ['E', ui('Suono · Modella o Esplora', 'Sound · Shape or Explore')],
  ['⌘S', ui('salva una nuova revisione', 'save a new revision')],
  ['⌘Z  ⇧⌘Z', ui('annulla · rifai', 'undo · redo')],
  [ui('CANC', 'DEL'), ui('togli i colpi selezionati', 'delete selected hits')],
  ['TAB', ui('apri la libreria · tieni la prova', 'open the library · keep the preview')],
  ['0', ui('libreria · torna alla nuvola intera', 'library · show the entire cloud')],
  ['/', ui('libreria · cerca per nome o effetto', 'library · search by name or effect')],
  ['M', ui('spegni i punti selezionati o silenzia le righe', 'mute selected points or rows')],
  ['L  S', ui('esci dal loop · solo', 'exit loop · solo')],
  [ui('Doppio clic', 'Double-click'), ui('Tela · esci da loop e solo e deseleziona', 'Canvas · exit loop and solo, clear selection')],
  ['←  →', ui('una battuta indietro · avanti', 'previous bar · next bar')],
  ['R', ui('aggiungi linea vocale · registra · ferma e tieni', 'add a vocal lane · record · stop and keep')],
  ['ESC', ui('chiudi · togli la selezione', 'close · clear selection')],
  ['?', ui('questi tasti', 'keyboard shortcuts')],
];
export const DEFAULT_HINTS = '';
const ACTIVE_JOB = new Set(['in coda', 'in corso']);

// ---------------------------------------------------------------- module state

let G = null;
let canvas = null;
let panelEl = null;
let current = null; // {id, mod, broken}
const views = {};
const viewErrors = {};
let palette = null;
let claudePanel = null;
let linkTimer, linkRun = 0;
async function refreshLibrary(paths) {
  const run = linkRun, service = api();
  try {
    if (await service.refreshLibrary?.(paths) && run===linkRun && service===api()) {
      S.set({ caps: { ...service.caps } });
      S.emit('soundPublished', {});
    }
  } catch { /* The next tick will retry when the folder is readable. */ }
}

function watchLinks() {
  clearTimeout(linkTimer);
  const run = ++linkRun;
  S.set({ liveClaude: false });
  async function check() {
    const service = api();
    let live = false;
    try {
      const status = await service.readJSON('.studio/claude-live.json');
      const age = Date.now() / 1000 - status.ts;
      live = status.attivo === true && age >= -2 && age < 25;
    } catch { /* No local monitor in this folder. */ }
    if (run !== linkRun) return;
    S.set({ liveClaude: live });
    await refreshLibrary();
    if (run === linkRun) linkTimer = setTimeout(check, 5000);
  }
  check();
}
let folder = null;
let dock = null;
let keysEl = null;
let running = true;
const toastTimers = new Set();
let audioNote = null;
let stopWatch = null;
let jobsTimer = null;
let persistTimer = null;
let emptyDirty = true;
let reloadBusy = null;
let reloadAgain = false, reloadRetry, reloadFailures=0;

const session = {
  ready: false, // stato.json read: from now on it may be written
  stato: {},
  tenute: {},
  rifiutate: {},
  lufs: new Map(), // "p|version|mtime" → LUFS or null
  jobVersion: new Map(), // job id → version name (the server's Job does not carry it)
  avviatoDa: null,
};
const hist = { undo: [], redo: [] };

// ---------------------------------------------------------------- small helpers

const api = () => S.services.api;

function au(method, ...args) {
  const a = S.services.audio;
  if (!a || typeof a[method] !== 'function') return undefined;
  try {
    return a[method](...args);
  } catch (err) {
    console.error(`[audio] ${method}`, err);
    return undefined;
  }
}

function position() {
  let s = null;
  try {
    s = S.clock();
  } catch { /* audio clock failed */ }
  if (s === null || s === undefined) s = au('position');
  return Number.isFinite(s) ? s : 0;
}

function toast(testo, tipo = 'info') {
  if (!testo) return;
  if (!HAS_DOM) return;
  const box = document.getElementById('avvisi');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `avviso ${tipo}`;
  el.textContent = String(testo);
  box.appendChild(el);
  while (box.children.length > 4) box.firstElementChild.remove();
  const life = tipo === 'errore' || tipo === 'claude' ? 7000 : 3500;
  const t1 = setTimeout(() => {
    toastTimers.delete(t1);
    el.classList.add('via');
    const t2 = setTimeout(() => {
      toastTimers.delete(t2);
      el.remove();
    }, 450);
    toastTimers.add(t2);
  }, life);
  toastTimers.add(t1);
}

function setStatus(patch) {
  const cur = S.state.status || {};
  const next = { ...cur, ...patch };
  if (Object.keys(next).some((k) => next[k] !== cur[k])) S.set({ status: next });
}

function markClaude() {
  setStatus({ claude: 'ok' });
}

function emptySelection() {
  return { tracks: [], bars: null, cell: null, hits: null, scope: null };
}

/** The selection of contract §10.4: {tracks, bars, cell, hits: [{track, bar, step}] | null, scope}. */
export function normalizeSelection(sel) {
  const s = sel || {};
  const hits = Array.isArray(s.hits) && s.hits.length
    ? s.hits.filter((h) => h && h.track != null).map((h) => ({ track: h.track, bar: h.bar, step: h.step }))
    : null;
  const tracks = [...(s.tracks || [])];
  for (const h of hits || []) if (!tracks.includes(h.track)) tracks.push(h.track);
  const scopes = new Set(['colpo', 'colpi', 'riga', 'zona']);
  return {
    tracks,
    bars: Array.isArray(s.bars) && s.bars.length === 2 ? [s.bars[0], s.bars[1]] : null,
    cell: s.cell ? { track: s.cell.track, bar: s.cell.bar, step: s.cell.step } : null,
    hits,
    scope: scopes.has(s.scope) ? s.scope : null,
  };
}

function selectionEmpty(sel) {
  return !sel || (!sel.scope && !(sel.tracks && sel.tracks.length) && !sel.bars && !sel.cell && !(sel.hits && sel.hits.length));
}

// Notes may arrive while another song or version is still being read.
function pendingMidi() {
  if (!S.services.midi?.pending?.length) return false;
  toast(ui('Presa MIDI in corso. Ferma e salva prima di cambiare brano o versione.', 'MIDI recording in progress. Stop and save before switching songs or versions.'));
  return true;
}

function confirmLose() {
  if (S.state.voiceRec || session.startingVoice) {
    toast(ui('Ferma la registrazione prima di uscire.', 'Stop recording before leaving.'));
    return false;
  }
  if (voiceWrite) {
    toast(ui('Attendi il salvataggio della voce.', 'Wait for the vocal take to finish saving.'));
    return false;
  }
  const midi = S.services.midi;
  const recording = !!midi?.pending?.length;
  if (recording && !midi.commit()) return false;
  const audioDraft = S.services.hasAudioDraft?.();
  if (!S.state.dirty && !audioDraft && !recording) return true;
  if (!HAS_DOM || typeof window.confirm !== 'function') return true;
  return window.confirm(audioDraft || recording ?
    ui('Uscire senza salvare? Perderai la presa e le altre modifiche non salvate.', 'Leave without saving? You will lose the take and any other unsaved changes.') :
    draft ? ui('Uscire senza creare una versione? Per conservare le modifiche con certezza, annulla e premi Salva.', 'Leave without creating a version? To keep your changes, cancel and press Save.') : ui('Hai modifiche non salvate. Le perdi?', 'Discard unsaved changes?'));
}

function stubAudio() {
  let warned = false;
  const say = () => {
    if (!warned) toast(audioNote || ui('audio non disponibile: lo studio disegna ma non suona', 'Audio unavailable · Studio can display the song but cannot play it'), 'info');
    warned = true;
  };
  const noop = () => {};
  return {
    stub: true, ctx: null, unlock: noop, load: async () => {}, update: noop, setMode: noop,
    play: say, stop: noop, toggle: say, seek: noop, seekBar: noop, position: () => 0,
    setLoop: noop, setMute: noop, setSolo: noop, preview: say, audition: noop, playHit: noop,
    envelope: () => null, sample: () => Promise.reject(new Error('audio non disponibile')),
    setLive: noop, outputs: () => [], setOutput: noop, meter: () => ({ l: 0, r: 0 }),
  };
}

// An explicit historical choice always wins. On reopening, follow new work
// on disk even when an older version was open when the tab closed.
export function versionToOpen(proj, requested, restore=false) {
  const versions=proj.versioni || [];
  const chosen=versions.find(v=>v.nome===requested);
  if (chosen && !restore) return chosen.nome;
  if (proj.live) return 'live';
  return versions.find(v=>v.nome===proj.ultima)?.nome || versions.at(-1)?.nome || null;
}

// ---------------------------------------------------------------- loading versions and projects

async function readArr(proj, name) {
  const v = name==='live' ? proj.live : proj.versioni.find((x) => x.nome === name);
  if (!v) throw new Error(ui(`versione ${name} non trovata`, `Version ${name} not found`));
  const {arr,pin}=api().readScore ? await api().readScore(proj.p,v) : {arr:await api().readJSON(v.file,proj.p)};
  if (name==='live' && (arr?.schema!=='roccia.arrangement/1' || !Array.isArray(arr.tracks)))
    throw new Error(ui('Bozza in scrittura', 'Writing draft'));
  // Legacy drafts tagged V5 predate the change to filter automation.
  // Never infer this for newer files or overwrite an explicit setting.
  if (v.modificato > 0 && v.modificato < Date.UTC(2026, 11, 21)/1000 && /\bV5\b/i.test(arr.title || '')) {
    for (const t of arr.tracks || []) for (const a of t.automation || []) {
      if (a.type === 'lp' || a.type === 'hp') a.v5_window ??= true;
    }
  }
  return { arr, v, pin };
}

// A master belongs only to its own saved arrangement, never to its descendants.
export function masterRecord(project,version) {
  if (version==='live') return null;
  const v=project?.versioni?.find(row=>row.nome===version);
  return v?.render?.mix && (v.render.report || v.nome===project.finale) ? v : null;
}

async function openReview(kind) {
  const {project,version,model}=S.state;
  if (!project || !model || livePreview() || S.state.demo || api()?.demo) return;
  const ready=()=>S.state.project?.p===project.p && S.state.version===version && S.state.model===model &&
    !updateBlocked() && !folder?.isShown();
  if (S.state.dirty || S.services.midi?.pending?.length || !/^v[1-9]\d*$/.test(version))
    return toast(ui('Salva la versione per analizzare il mix o confrontare i master.', 'Save this version to analyze the mix or compare masters.'));
  if (!ready()) return toast(ui('Completa prima la modifica in corso.', 'Finish your current edit first.'));
  try {
    const open=kind==='masters' ? (await import('./master-prove.js')).openMasters :
      (await import('./diagnosi.js')).openDiagnosis;
    if (ready()) return await open(S);
  } catch(e) { toast(e.message,'errore'); }
}

export function finalRequest({project,version,model},monitor) {
  const path=project.p+'/arrangements/'+version+'.json';
  if (language === 'en') return [
    'Use Roccia MCP and read guide(topic="studio"). Prepare the final audio from '+JSON.stringify(path)+
      ' in the Roccia MCP folder. Verify the project, version and takes before editing.',
    'Keep my selected meta.roccia_master_profile if present. Review meta.roccia_monitor and the attached levels.',
    'Before mastering run studio_inspect and studio_diagnose on the saved version. Check local sounds, synths and native plugins. '+
      'The browser approximates part of the chain. Respect Shape, locks and takes. Avoid reprocessing audio already baked into a WAV. '+
      'Use local processors only where needed. Keep the source unless I request a replacement. Compare changes with studio_compare.',
    'Check vocal space and volume curves before ducking. Avoid overlapping reductions. For a justified change, consult studio_processors '+
      'and compare options with studio_audition. Check differences between the excerpt and the full song.',
    'Preserve notes, Constellation sounds, cuts, positions, automation and manual Sound edits. Export the entire song without temporary Solo or Mute. '+
      'Respect Auto and attached monitoring levels. Where already baked in, apply only gain differences. With Auto off keep only manual processing.',
    'For vocals, use short fades to tame intrusive breaths selectively between phrases. Preserve syllables and expressive breaths. '+
      'Check sibilance, echo and reverb tails, balance, LUFS and true peak. Run measure_mix on the final WAV, verify stems and report differences from the preview.',
    'Validate with arrangement_validate. Save changes as a new editable version in the same project. Version title '+JSON.stringify(model?.title || project.progetto?.title || '')+'. '+
      'Use renders/'+version+'/ for '+version+' with mix.wav, mix.mp3 and report.json. For new versions use the matching renders/vN/ folder. '+
      'Preserve existing files. If the destination is occupied, create a new version. Return paths and measurements. Never delete versions or run project_finalize.',
    'Use the language of our conversation for replies and new titles. Preserve existing names.',
    'Monitoring settings '+JSON.stringify(monitor ?? null),
  ].join('\n');
  return [
    'Con Roccia MCP leggi guide(topic="studio") e prepara il file finale da '+JSON.stringify(path)+
      ' nella cartella Roccia MCP. Verifica progetto, versione e take prima di lavorare.',
    'Verifica se esiste un profilo scelto in meta.roccia_master_profile. Se esiste parti da quello. Controlla meta.roccia_monitor e i livelli allegati prima di preparare il file completo.',
    'Prima del master chiama studio_inspect e studio_diagnose sulla versione salvata. Verifica plugin nativi, sintetizzatori e suoni locali disponibili. '+
      'Il browser approssima parte della catena. Rispetta Forma, blocchi e take, evita di rielaborare ciò che è già nel WAV. '+
      'Usa i processori locali solo dove servono. Per modifiche crea una versione separata e verifica con studio_compare. '+
      'Non cambiare la sorgente senza richiesta. Verifica il WAV finale con measure_mix, controlla gli stem e indica le differenze rispetto all’anteprima.',
    'Controlla anche Spazio voce e le curve di volume. Se il passaggio è già alleggerito evita altro ducking. '+
      'Per una correzione motivata consulta studio_processors e confronta le opzioni con studio_audition. '+
      'Se ho scelto un profilo di master mantienilo. Verifica eventuali differenze tra estratto e brano intero.',
    'Mantieni note, suoni di Costellazione, tagli, posizioni, automazioni e modifiche manuali di Suono. '+
      'Esporta il brano intero, senza Solo o Muto temporanei. Rispetta Auto e i livelli di ascolto allegati. '+
      'Se incorporato, applica solo le differenze di gain. Con Auto spento escludi il trattamento automatico conservando gli interventi manuali.',
    'Se ci sono voci, controlla i respiri invadenti tra le frasi, attenuali selettivamente con brevi dissolvenze senza troncare sillabe o respiri espressivi. '+
      'Controlla sibilanti, code degli echi e del riverbero, bilanciamento, LUFS e true peak.',
    'Valida con arrangement_validate. Per modifiche usa una nuova versione editabile. '+
      'Titolo della versione '+JSON.stringify(model?.title || project.progetto?.title || '')+'. '+
      'Per '+version+' usa renders/'+version+'/ con mix.wav, mix.mp3 e report.json. Per una nuova versione usa il suo numero anche in renders/vN/. '+
      'Conserva i file esistenti, usa una nuova versione se la destinazione è occupata. '+
      'Dammi i percorsi e le misure. Non eliminare versioni e non eseguire project_finalize.',
    'Per risposte e nuovi titoli usa la lingua della nostra conversazione. Conserva i nomi esistenti.',
    'Ascolto salvato nella richiesta '+JSON.stringify(monitor ?? null),
  ].join('\n');
}

// The single mutable AI draft never becomes a source for Save, voice
// overdubs, renders or the bin. Editing resumes on the numbered snapshot.
function livePreview() {
  if (S.state.version!=='live') return false;
  toast(ui('Bozza AI in ascolto · potrai modificare la versione salvata.', 'Previewing the AI draft · you can edit the saved version.'));
  return true;
}

function resetHistory() {
  hist.undo = [];
  hist.redo = [];
}

let versionLoad = 0, projectLoad = 0;
let draft=null;

function closeDraft() {
  draft?.flush();
  draft=null;
}

// Only the numbered score is eligible. A live MCP revision, an A/B audition
// and the demo must never write an editable draft into a real project.
function watchDraft() {
  closeDraft();
  const backend=api(), {project,version}=S.state;
  if (!backend?.draftSlot || backend.demo || !project?.p || !/^v[1-9]\d*$/.test(version) ||
      !Number.isFinite(hist.modified)) return;
  const writer=draftWriter(backend.draftSlot(project.p,version),version,hist.modified,err=>{
    if(draft===writer) toast(ui('Bozza non aggiornata · usa Salva · ', 'Draft not updated · use Save · ')+err.message,'errore');
  });
  draft=writer;
}

function rememberEdit() {
  if(!draft) return;
  if(!S.state.dirty) return draft.clear();
  // Capture the immutable score and the current mixer, never read another
  // project's monitor levels from the delayed disk callback.
  const arr=S.state.model.arr, monitor=S.services.monitorState?.();
  draft.schedule(()=>{
    const copy=snapshot(arr);
    return monitor ? {...copy,meta:{...copy.meta,roccia_monitor:monitor}} : copy;
  });
}

async function offerDraft() {
  const writer=draft;
  if (!writer || writer.offered || !HAS_DOM) return;
  const record=await writer.ready;
  if(!record || draft!==writer || writer.offered || S.state.dirty || S.state.voiceRec || current?.mod.editing) return;
  writer.offered=true;
  const msg=ui('Riprendere le modifiche locali a ', 'Resume local edits to ')+S.state.version.toUpperCase()+ui('? Annulla per scartare la bozza e tenere la versione salvata.', '? Cancel to discard the draft and keep the saved version.');
  if(!window.confirm(msg)) return writer.clear();
  const arr=record.arrangement;
  try {
    const original=S.state.model;
    const model=buildModel(arr,{project:original.project,version:original.version,file:original.file});
    hist.undo.push({label:ui('Riprendi bozza', 'Resume draft'),arr:original.arr,selection:S.state.selection});
    S.set({model,dirty:true});
    S.services.restoreMonitor?.(arr.meta?.roccia_monitor);
    au('update',model);
    toast(ui('Bozza ripresa · Salva per creare una versione.', 'Draft restored · Save to create a version.'));
  } catch(err) { toast(ui('Bozza non leggibile · ', 'Cannot read draft · ')+err.message,'errore'); }
}

// Opening another song and returning Home both end the previous session.
// Unmount trials before clearing the model so they cannot restore old audio.
function resetProject(project) {
  clearTimeout(reloadRetry);
  reloadFailures=0;
  closeDraft();
  ++versionLoad;
  session.opening=null;
  waiting=null;
  clearTimeout(retryUpdate);
  api()?.watchProject?.(project?.p ?? null);
  if (current && current.id !== 'tela') mountView('tela');
  placement?.close();
  au('stop');
  S.services.ascolta?.stop();
  resetHistory();
  hist.saved=null;
  hist.monitorDirty=false;
  S.set({ project, followLive:true, version:null, model:null, base:null, diff:null, dirty:false,
    playing:false, loop:null, mute:[], solo:[], quickSolo:false, pinnedRows:null,
    voiceDrafts:[], selection:emptySelection(), hover:null });
  au('setLoop', null);
  au('setMute', []);
  au('setSolo', []);
}

async function showVersion(name, keepMonitor=false, automatic=false, restore=false) {
  const request = ++versionLoad;
  const before = S.state.model;
  const monitorRev=hist.monitorRev;
  const proj = S.state.project;
  if (!proj) return;
  const { arr, v, pin } = await readArr(proj, name);
  const spec=bakedMix(arr);
  if (spec && !spec.changes && spec.from && spec.from!==name) {
    try {
      const dry=await readArr(proj,spec.from);
      spec.changes=mixChanges(dry.arr,arr);
    } catch { /* Older exports can only reverse the documented trims. */ }
  }
  const model = buildModel(arr, { project: proj.p, version: name, file: v.file });
  if (request !== versionLoad || S.state.project?.p !== proj.p || before !== S.state.model || monitorRev!==hist.monitorRev) return;
  if (automatic && updateBlocked()) return;
  if (pendingMidi() || S.state.voiceRec || session.startingVoice) return;
  pin?.();
  resetHistory();
  hist.saved = arr;
  hist.monitorDirty = false;
  hist.modified = v.modificato;
  const mode = 'anteprima';
  if (!keepMonitor && before && S.state.version!==name) S.services.resetMonitorMix?.(true);
  const live=name==='live';
  if (!live) session.tenute[proj.p]=name;
  const followLive=live || (automatic ? S.state.followLive : !proj.live && name===proj.ultima);
  if (!followLive) {
    waiting=null;
    clearTimeout(retryUpdate);
  }
  const diff=live ? diffModels(before,model) : null;
  const patch={version:name, model, base:null, diff, dirty:false, mode, followLive};
  if (before && (live || before.version==='live')) {
    // Removed IDs must not leave the whole session in an inaudible Solo.
    for (const key of ['mute','solo']) {
      const ids=S.state[key];
      if (ids?.some(id=>!model.byId.has(id))) patch[key]=ids.filter(id=>model.byId.has(id));
    }
    if (S.state.selection?.tracks?.some(id=>!model.byId.has(id))) patch.selection=emptySelection();
    if (S.state.loop?.[1]>model.bars) patch.loop=null;
  }
  S.set(patch);
  if (!keepMonitor && !(live && before?.version==='live')) S.services.restoreMonitor?.(arr.meta?.roccia_monitor);
  if (model.legacy) toast(ui('questa versione è nel formato vecchio (chiavi italiane): chiedi all’AI di convertirla', 'This version uses the legacy format with Italian keys. Ask AI to convert it.'), 'errore');
  au('setMode', mode);
  const p = au('load', model);
  if (p && typeof p.catch === 'function') p.catch((err) => toast(`audio: ${err.message || err}`, 'errore'));

  emptyDirty = true;
  persistSoon();
  watchDraft();
  if (!restore && !automatic) await offerDraft();
  return true;
}

async function loadLufs(proj, v) {
  if (!v || !v.render || !v.render.report) return;
  const key = `${proj.p}|${v.nome}|${v.render.modificato}`;
  if (session.lufs.has(key)) return;
  session.lufs.set(key, null);
  try {
    const r = await api().readJSON(v.render.report, proj.p);
    const l = r && ((r.master && r.master.lufs) ?? (r.measurements && r.measurements.total && r.measurements.total.lufs));
    session.lufs.set(key, Number.isFinite(l) ? l : null);
    renderTop();
  } catch { /* no report */ }
}

function currentLufs() {
  const proj = S.state.project;
  const v = proj && proj.versioni.find((x) => x.nome === S.state.version);
  if (!v || !v.render) return null;
  return session.lufs.get(`${proj.p}|${v.nome}|${v.render.modificato}`) ?? null;
}

let projectsLoad=0, newSong=null;
async function refreshProjects(detect=false) {
  const request=++projectsLoad, service=api();
  try {
    const r = await service.listProjects();
    if (request!==projectsLoad || service!==api()) return;
    const projects=(r?.progetti || []).filter(isProject);
    const old=S.state.projects || [];
    const archivedProjects=r?.archiviati || [];
    if (JSON.stringify(projects)!==JSON.stringify(old) ||
        JSON.stringify(archivedProjects)!==JSON.stringify(S.state.archivedProjects || []))
      S.set({projects,archivedProjects});
    // Only a new project created after the initial snapshot can take over
    // an idle home page. Never reopen an old draft or interrupt an editor.
    if (!detect || !folder?.idleHome?.() || updateBlocked() || S.state.playing) {
      newSong=null;
      return;
    }
    const known=new Set(old.map(row=>row.p));
    const fresh=projects.filter(row=>!known.has(row.p) && !row.versioni && row.schema==='roccia.project/1');
    if (fresh.length) newSong=fresh.length===1 && !newSong ? fresh[0].p : null;
    const candidate=projects.find(row=>row.p===newSong);
    if (!candidate || candidate.versioni) newSong=null;
    else if (candidate.live) {
      newSong=null;
      if (projects.filter(row=>row.live).length===1) await actions.openProject(candidate.p,undefined,{fromHome:true});
    }
  } catch (err) {
    console.warn('[app] progetti', err);
  }
}

let requestsLoad=0;
async function refreshRequests() {
  const request=++requestsLoad, service=api();
  try {
    const result=await service.requests();
    if (request!==requestsLoad || service!==api()) return;
    S.set({requests:result?.richieste || []});
  } catch { /* Keep the queue available during a transient read failure. */ }
}

async function reloadProject(live=null) {
  clearTimeout(reloadRetry);
  if (reloadBusy) {
    reloadAgain = true;
    return reloadBusy;
  }
  reloadBusy = (async () => {
    do {
      reloadAgain = false;
      try {
        const stamp=live;
        live=null;
        await reloadOnce(stamp);
        reloadFailures=0;
      } catch (err) {
        // A notification may be the only one delivered during a file swap.
        if (!reloadAgain && ++reloadFailures<=3) {
          const project=S.state.project;
          reloadRetry=setTimeout(()=>{ if (project && S.state.project===project) reloadProject(); },200*reloadFailures);
        } else if (!reloadAgain) console.warn('[app] ricarica',err);
      }
    } while (reloadAgain);
  })();
  try {
    await reloadBusy;
  } finally {
    reloadBusy = null;
  }
}

let waiting, retryUpdate;
function updateBlocked() {
  return !!globalThis.document?.querySelector?.('dialog[open]') || !!S.services.midi?.pending?.length ||
    S.state.voiceRec || session.startingVoice || session.saving || session.opening || voiceWrite ||
    S.state.dirty || telaTrial() || current?.mod.editing || hud?.editingTitle;
}

// File notifications can arrive during an edit or before the writer finishes.
// Retain the newest target without replacing a live recording or a local draft.
async function reloadOnce(live) {
  const cur=S.state.project;
  if (!cur) return;
  // The folder watcher already read this exact stamp. Preserve the active
  // project's metadata without enumerating every render and old revision.
  const proj=live ? {...cur,live} : await api().getProject(cur.p);
  if (S.state.project!==cur) return;
  const known=new Map(cur.versioni.map(v=>[v.nome,v]));
  const shown=S.state.version;
  const row=proj.versioni.find(v=>v.nome===shown);
  const added=proj.versioni.filter(v=>!known.has(v.nome) && !v.studio);
  // Pin explicit history choices. A live file is mutable and never appears
  // in versioni, so compare its revision even if the filename is unchanged.
  let name;
  if (S.state.followLive && proj.live) {
    if (proj.live.rev!==cur.live?.rev || !cur.live) name='live';
  } else if (S.state.followLive && added.length) name=added.at(-1).nome;
  else if (shown==='live' && !proj.live) {
    // When the draft disappears, return to its source on discard. A commit
    // can also arrive a tick before the live file is removed.
    const {base,next}=S.state.model?.arr?.meta?.roccia_live || {};
    name=[next,base].find(n=>proj.versioni.some(v=>v.nome===n)) || proj.ultima || null;
  }
  else if (shown && !row && shown!=='live') name=versionToOpen(proj);
  else if (row && row.modificato!==known.get(shown)?.modificato) name=shown;
  if (name!==undefined) waiting={p:proj.p,name};
  if (JSON.stringify(proj)!==JSON.stringify(cur)) S.set({project:proj});
  if (!waiting || waiting.p!==proj.p) return;
  const target=waiting;
  clearTimeout(retryUpdate);
  if (target.name && !(target.name==='live' ? proj.live : proj.versioni.some(v=>v.nome===target.name))) {
    waiting=null;
    return;
  }
  if (!updateBlocked()) {
    try {
      if (!target.name) {
        // The AI discarded a first draft. Keep watching the empty project.
        ++versionLoad;
        au('stop');
        resetHistory();
        S.set({version:null,model:null,base:null,diff:null,loop:null,solo:[],mute:[],selection:emptySelection()});
        waiting=null;
        return;
      }
      if (await showVersion(target.name,false,true)) {
        waiting=null;
        markClaude();
        return;
      }
    } catch (e) {
      if ((target.retries=(target.retries||0)+1)>=4) {
        waiting=null;
        toast(ui('Non riesco ad aprire ', 'Cannot open ')+target.name+' · '+e.message,'errore');
        return;
      }
    }
  }
  if (waiting===target) retryUpdate=setTimeout(function resume() {
    if (waiting!==target || S.state.project?.p!==target.p) return;
    if (updateBlocked()) retryUpdate=setTimeout(resume,400);
    else reloadProject();
  },400);
}

function onFiles(paths, info = {}) {
  S.emit('files', paths);
  if (info.reset || paths?.some(x=>x==='suoni-miei/loops/indice.json' || x==='motore/libreria.json'))
    refreshLibrary(info.reset ? ['motore/libreria.json','suoni-miei/loops/indice.json'] : paths);
  if (info.reset) {
    // the server lost track of what changed (e.g. it restarted): reload everything
    actions.refreshStatus();
    refreshRequests();
    refreshProjects();
    if (S.state.project) reloadProject();
    return;
  }
  const p = S.state.project && S.state.project.p;
  let proj = false;
  let reqs = false;
  let list = false;
  for (const x of paths || []) {
    if (session.trashing && (x===session.trashing || x.startsWith(session.trashing+'/'))) continue;
    if (x === '.studio/richieste.json') reqs = true;
    else if (x.startsWith('.studio/')) continue;
    else {
      if (p && (x === p || x.startsWith(`${p}/`))) proj = true;
      if (x.endsWith('project.json') || /\/arrangements\/[^/]+\.json$/.test(x)) list = true;
    }
  }
  if (reqs) refreshRequests();
  const draftOnly=proj && paths.length===1 && paths[0]===p+'/arrangements/live.json';
  const following=draftOnly && S.state.project.live && !folder?.isShown();
  if (proj) reloadProject(draftOnly ? info.live : null);
  // A changing LIVE counter does not invalidate every other song's metadata.
  // Refresh on entry/exit, on the projects page, or whenever history changes.
  if (list && !(following && info.live)) refreshProjects(true);
}

// ---------------------------------------------------------------- jobs

function startJobsPoll() {
  if (jobsTimer || !HAS_DOM) return;
  const tick = async () => {
    jobsTimer = null;
    let r;
    try {
      r = await api().jobs();
    } catch {
      r = null;
    }
    if (r) {
      const before = new Map((S.state.jobs || []).map((j) => [j.id, j.stato]));
      // An idea being heard has its own page. It is not a render of the open song.
      const lavori = (r.lavori || []).filter((j) => j.tipo !== 'idea').map((j) => ({ ...j, versione: session.jobVersion.get(j.id) || (j.risultato && j.risultato.versione) || null }));
      for (const j of lavori) {
        const was = before.get(j.id);
        if (was && ACTIVE_JOB.has(was) && j.stato === ui('fatto', 'Done')) {
          if (j.tipo === 'esporta') toast(ui(`Esportazione pronta · ${j.p}/${j.risultato.cartella}`, `Export ready · ${j.p}/${j.risultato.cartella}`), 'ok');
          else toast(j.tipo === 'render' ? `${ui('render pronto', 'Render ready')}${j.versione ? `: ${versionLabel(j.versione).toLowerCase()}` : ''}` : ui('fatto', 'Done'), 'ok');
          if (S.state.project && j.p === S.state.project.p) reloadProject();
        } else if (was && ACTIVE_JOB.has(was) && j.stato === 'errore') {
          toast(`${j.tipo}: ${j.errore || 'errore'}`, 'errore');
        }
      }
      const now = Date.now();
      const ended = (j) => {
        const t = typeof j.fine === 'number' ? j.fine * 1000 : Date.parse(j.fine || '');
        return Number.isFinite(t) ? now - t : Infinity;
      };
      S.set({ jobs: lavori.filter((j) => ACTIVE_JOB.has(j.stato) || ended(j) < 15000) });
      if (S.state.jobs.length) jobsTimer = setTimeout(tick, 2000);
    } else if (S.state.jobs.some(j => ACTIVE_JOB.has(j.stato))) {
      jobsTimer = setTimeout(tick, 2000);
    }
  };
  jobsTimer = setTimeout(tick, 300);
}

// ---------------------------------------------------------------- stato.json

function persistSoon() {
  if (!session.ready) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 1000);
}

let stateWrite = Promise.resolve();
async function persistNow(strict = false) {
  if (!session.ready || !api()) return;
  const before = S.services.ascolta?.previous;
  const sel = S.state.selection || emptySelection();
  const s = {
    ...session.stato,
    schema: 'roccia.studio.state/1',
    aggiornato: isoNow(),
    progetto: S.state.project ? S.state.project.p : null,
    versione: S.state.version,
    vista: S.state.view,
    selezione: selectionToFile(sel),
    tenute: session.tenute,
    rifiutate: session.rifiutate,
    in_ascolto: { ...S.services.monitorState?.(), modo: before?.mode ?? S.state.mode, suona: !!S.state.playing, secondi: Math.round((before?.position ?? position()) * 10) / 10 },
  };
  session.stato = s;
  const backend = api();
  const write = stateWrite.then(() => backend.putState(s));
  stateWrite = write.catch(err => console.warn('[app] stato.json', err));
  return strict === true ? write : stateWrite;
}

// ---------------------------------------------------------------- views

async function loadViews() {
  await Promise.all(Object.entries(VIEW_FILES).map(async ([id, file]) => {
    try {
      const m = await import(file);
      const mod = m && (m.default || m.view);
      if (!mod || typeof mod !== 'object') throw new Error(ui('il modulo non esporta la vista', 'The module does not export the view'));
      views[mod.id || id] = mod;
    } catch (err) {
      viewErrors[id] = (err && err.message) || String(err);
      console.info(`[app] vista ${id} non disponibile: ${viewErrors[id]}`);
    }
  }));
}

function viewName(id) {
  return (VIEW_INFO[id] && VIEW_INFO[id].nome) || (views[id] && views[id].nome) || String(id).toUpperCase();
}

function mountView(id, opts = {}) {
  const mod = views[id];
  if (current) {
    try {
      current.wheel?.destroy();
      if (current.mod.unmount) current.mod.unmount();
    } catch (err) {
      console.error(`[app] unmount ${current.id}`, err);
    }
  }
  if (panelEl) {
    panelEl.innerHTML = '';
    panelEl.className = '';
  }
  S.set({ view: id, hints: '' });
  current = mod ? { id, mod, broken: false } : null;
  emptyDirty = true;
  if (G) G.clear();
  if (!mod) return;
  try {
    if (mod.mount) mod.mount({ G, store: S, canvas, panel: panelEl, opts });
    if (mod.resize) mod.resize();
    if (id==='scolpisci' || id==='costellazione') current.wheel=createMini(S,mod);
  } catch (err) {
    current.broken = true;
    console.error(`[app] mount ${id}`, err);
    toast(ui(`la vista ${viewName(id).toLowerCase()} non parte: ${err.message || err}`, `Cannot open ${viewName(id).toLowerCase()} view · ${err.message || err}`), 'errore');
  }
  if (dock) dock.refresh();
  renderViews();
}

// ---------------------------------------------------------------- actions (contract §7.2)

/** The selection in the files' words (stato.json "selezione", the "contesto" of a request). */
function selectionToFile(sel) {
  const s = sel || emptySelection();
  return {
    tracce: s.tracks || [],
    battute: s.bars || null,
    cella: s.cell ? { traccia: s.cell.track, battuta: s.cell.bar, passo: s.cell.step } : null,
    colpi: s.hits && s.hits.length ? s.hits.map((h) => ({ traccia: h.track, battuta: h.bar, passo: h.step })) : null,
    ambito: s.scope || null,
  };
}

function selectionFromFile(f, model) {
  if (!f || !model) return emptySelection();
  // A range from an older session is not a current row or note gesture.
  if (f.ambito==='zona' || !f.ambito && f.battute) return emptySelection();
  const ok = (id) => model.byId.has(id);
  return normalizeSelection({
    tracks: (f.tracce || []).filter(ok),
    bars: f.battute || null,
    cell: f.cella && ok(f.cella.traccia) ? { track: f.cella.traccia, bar: f.cella.battuta, step: f.cella.passo } : null,
    hits: (f.colpi || []).filter((h) => h && ok(h.traccia)).map((h) => ({ track: h.traccia, bar: h.battuta, step: h.passo })),
    scope: f.ambito || null,
  });
}

function context() {
  const sel = S.state.selection || emptySelection();
  const m = S.state.model, secondi = Math.round(position() * 100) / 100;
  const suoni = (sel.tracks || []).map(id => {
    const t = m?.byId.get(id);
    return { id, ref: t?.ref, volume: t?.gain_db, pan: t?.pan };
  });
  const righe = studioRows(m).filter(r=>r.tracks.some(t=>sel.tracks?.includes(t.id)));
  return { ...selectionToFile(sel), righe, passo: sel.cell ? sel.cell.step : null, vista: S.state.view,
    secondi, battuta: m ? Math.floor(secondi / m.barS) : null, bpm: m?.bpm, suoni };
}

// A recorded file is immutable. The current version owns placement, including
// edits to an active take made after the last switch between alternatives.
function voiceLayout(arr) {
  return JSON.stringify((arr?.tracks || []).filter(t => t.stem && isVoice({kind:'stem', bus:t.bus}))
    .map(t => [t.id, t.stem, voiceTakes(arr, t.id), arr.bpm]));
}

function snapshot(arr) {
  const lanes = arr.meta?.voice_takes;
  if (!lanes) return arr;
  const voice_takes = { ...lanes };
  for (const id of Object.keys(lanes)) {
    const takes = voiceTakes(arr, id);
    if (takes.length) voice_takes[id] = takes;
    else delete voice_takes[id];
  }
  return { ...arr, meta: { ...arr.meta, voice_takes } };
}

// Immutable snapshots. Clicking Save from a historical version forks it.
function workingCopy(arr,modifiche) {
  const copy=snapshot(arr);
  const monitor=S.services.monitorState?.();
  const meta={...copy.meta,roccia_preview:{backend:S.state.backend || 'folder',
    native_note_available:!!S.state.caps?.timbro,monitor:'web-audio',version:11}};
  if (monitor) meta.roccia_monitor=monitor;
  const print=S.services.audio?.vocalPrint?.();
  const spec=bakedMix(arr);
  if (print && spec) {
    const key=spec===arr.meta.production ? 'production' : 'auto_master';
    meta[key]={...spec,print};
  }
  return {da:S.state.version,arrangement:{...copy,meta},modifiche,lavoro:false};
}

// Serialise writes, retaining the latest gesture during a slow disk write.
// Do not reload the transport or clear undo history after a take.
let voiceWrite = null, pendingVoice = null;
async function saveVoices() {
  // A manual save may have started immediately before the drag.
  if (session.saving) await session.saving;
  let res;
  while (pendingVoice) {
    const { source, backend, p, folder, label } = pendingVoice;
    pendingVoice = null;
    const here = () => api() === backend && S.state.project?.p === p && S.state.folder === folder;
    if (!here()) continue;
    try {
      const monitorRev=hist.monitorRev;
      res = await backend.saveVersion(p, workingCopy(source.arr,[label]));
      if (!here()) continue;
      const project = await backend.getProject(p);
      if (!here()) continue;
      session.tenute[p] = res.nome;
      draft?.clear();
      hist.saved = source.arr;
      hist.monitorDirty=monitorRev!==hist.monitorRev;
      hist.modified = res.modificato;
      // Preserve object identity used by live audio and in-progress gestures.
      const model = S.state.model;
      model.version = res.nome;
      model.file = res.file;
      S.set({ project, version: res.nome, base:null, diff:null, dirty: hist.monitorDirty || model.arr !== source.arr });
      watchDraft();
      if(S.state.dirty) rememberEdit();
      clearTimeout(persistTimer);
      await persistNow(true);
    } catch (err) {
      res = null;
      if (here()) {
        S.set({ dirty:true });
        toast(ui('Posizione voce non confermata · riprova con ⌘S · ', 'Vocal placement unconfirmed · try ⌘S again · ') + (err.errori?.[0] || err.message), 'errore');
      }
    }
  }
  voiceWrite = null;
  return res;
}

function setModel(arr, dirty, layers, label) {
  const old = S.state.model;
  const model = buildModel(arr, { previous:old, project: old ? old.project : null, version: old ? old.version : S.state.version, file: old ? old.file : null });
  const diff = S.state.base ? diffModels(S.state.base, model) : null;
  const changed = old && voiceLayout(old.arr) !== voiceLayout(arr);
  const patch = { model, dirty: dirty || !!changed || !!hist.monitorDirty, diff };
  // Manual mixer switches belong to this session. A new layer follows
  // its source until committed, then has independent switches. Undo drops
  // only the missing IDs, redo follows the parent's current switches.
  if (!S.services.ascolta?.active) {
    for (const key of ['solo', 'mute']) {
      const current = S.state[key];
      if (!current?.length) continue;
      const next = current.filter(id => model.byId.has(id));
      for (const [child, parent] of layers || []) {
        if (next.includes(parent) && !next.includes(child)) next.push(child);
      }
      if (next.length !== current.length || next.some((id,i) => id !== current[i])) patch[key] = next;
    }
  }
  if (dirty && S.state.mode === 'render') patch.mode = 'anteprima';
  S.set(patch);
  if (patch.mode) au('setMode', 'anteprima');
  au('update', model);
  if (changed && api()?.saveVersion && S.state.project?.p) {
    pendingVoice = { source:model, backend:api(), p:S.state.project.p, folder:S.state.folder, label };
    voiceWrite ??= Promise.resolve().then(saveVoices);
  } else rememberEdit();
}

function localTask(operation) {
  const { project, version, dirty, liveClaude } = S.state;
  if (!project || !version) return;
  if (dirty) return toast(ui('Salva prima di proseguire.', 'Save before continuing.'));
  const verb = operation === 'render' ? ui('Prepara il render', 'Render') : ui('Esporta il pacchetto con gli stem e il progetto REAPER', 'Export stems and the REAPER project');
  if (liveClaude && window.confirm(verb + ui(' con l’AI?', ' with AI?'))) {
    return actions.ask(verb + ui(' di questa versione con motore/scripts/loops.py.', ' for this version using motore/scripts/loops.py.'), { operazione: operation });
  }
  if (!/^progetti\/[a-zA-Z0-9_-]+$/.test(project.p) || !/^v[0-9]+$/.test(version))
    return toast(ui('Chiedi alla tua AI di verificare il percorso del progetto e la versione.', 'Ask your AI to check the project path and version.'));
  const win=/Win/.test(globalThis.navigator?.platform || '');
  const command=win
    ? '$py = if (Test-Path motore/.venv/Scripts/python.exe) { "motore/.venv/Scripts/python.exe" } else { "motore/venv/Scripts/python.exe" }; & $py'
    : 'py=./motore/.venv/bin/python; [ -x "$py" ] || py=./motore/venv/bin/python; "$py"';
  window.prompt(ui('Esegui dalla cartella Roccia MCP in ', 'Run from the Roccia MCP folder in ')+(win?'PowerShell':ui('Terminale', 'Terminal'))+'.',
    command+' motore/scripts/loops.py '+operation+' '+project.p+' '+version);
}

let placement;
function telaTrial() {
  return !!placement?.state || !!current?.mod.movingHit?.();
}

function explainTrial() {
  const trial = placement?.state;
  if (trial?.range) return toast(ui('Trascina sulle battute in alto o premi Esc.', 'Drag across the bars at the top or press Esc.'));
  if (trial?.comparing) return toast(ui('Torna su Con per tenere la prova o premi Esc per uscire.', 'Return to With to keep the preview or press Esc to exit.'));
  toast(trial && !trial.proposal
    ? ui('Scegli una riga per la prova o premi Esc per uscire.', 'Choose a row to preview or press Esc to exit.')
    : ui('Prima tieni la prova con Tab o scartala con Esc.', 'Press Tab to keep the preview or Esc to discard.'));
}

function changeTake(id, index, move) {
  const { model, voiceRec } = S.state;
  if (!model || voiceRec || session.startingVoice || session.saving || placement?.state) return false;
  const voices = model.tracks.filter(isVoice);
  if (!voices.some(t => t.id === id)) return false;
  const other = move ? voiceGroups(model)[2-voiceSlot(model.byId.get(id))]?.[0]?.id : null;
  const slot = move && !other ? availableSlots(model)[0] : null;
  if (move && !other && !slot) return false;
  const label = (move ? 'Sposta' : 'Rimuovi') + ' take ' + (index + 1) + ' · ' + id;
  let activeId;
  const next = actions.apply(label, arr => {
    const result = editTake(arr,id,index,other,slot);
    activeId = result.activeId;
    return result.arr;
  });
  if (!next) return false;
  const track = next.byId.get(activeId);
  actions.select(track ? selRows([activeId]) : null);
  toast((move ? ui('Take spostata su ', 'Take moved to ') + activeId : ui('Take rimossa · WAV conservato', 'Take removed · WAV retained')) + ui(' · ⌘Z annulla', ' · ⌘Z undo'));
  return true;
}

export const actions = {
  async placeSound(sound, view = 'tela', range = null) {
    if (livePreview() || !sound?.ref || !S.state.model || view !== 'tela') return false;
    const { model, view: origin } = S.state;
    try {
      const { beginPlacement, beginRange } = await import('./posa.js');
      if (model !== S.state.model || origin !== S.state.view || !await actions.openView(view)) return false;
      placement?.close();
      if (model!==S.state.model) return false;
      const done=()=>{ placement=null; dock?.refresh(); };
      placement=range ? beginRange(S,range,done) : beginPlacement(S,sound,done);
      dock?.refresh();
      return true;
    } catch (e) {
      toast(ui('Impossibile portare il suono · ', 'Cannot apply sound · ') + e.message, 'errore');
      return false;
    }
  },
  placingSound() { return placement?.state || null; },
  trySound(trackId, bar) { return placement?.trySound(trackId, bar); },

  apply(label, arrFn, { layers } = {}) {
    if (livePreview()) return null;
    const m = S.state.model;
    if (!m) {
      toast(ui('apri un brano prima', 'Open a song first'), 'info');
      return null;
    }
    let next;
    try {
      const c = clone(m.arr);
      next = arrFn(c);
      if (next === undefined) next = c;
      assertLocks(m.arr,next);
    } catch (err) {
      toast(err.message || String(err), 'errore');
      return null;
    }
    hist.undo.push({ label: label || 'modifica', arr: m.arr, selection: S.state.selection, layers });
    if (hist.undo.length > 200) hist.undo.shift();
    hist.redo = [];
    setModel(shareParts(next,m), true, layers, label);
    return S.state.model;
  },

  undo() {
    if (placement?.state) return placement.close();
    if (current?.mod?.movingHit?.()) return current.mod.key({key:'Escape'});
    if (current?.mod?.undoTrial?.()) return;
    const e = hist.undo.pop();
    if (!e || !S.state.model) return;
    hist.redo.push({ label: e.label, arr: S.state.model.arr, selection: S.state.selection, layers: e.layers });
    setModel(e.arr, hist.saved ? hist.saved !== e.arr : hist.undo.length > 0, null, 'Annulla · ' + e.label);
    if (e.selection !== S.state.selection) actions.select(e.selection);
    toast(ui(`annullato: ${e.label}`, `Undone · ${e.label}`));
  },

  redo() {
    const e = hist.redo.pop();
    if (!e || !S.state.model) return;
    hist.undo.push({ label: e.label, arr: S.state.model.arr, selection: S.state.selection, layers: e.layers });
    setModel(e.arr, true, e.layers, 'Ripeti · ' + e.label);
    if (e.selection !== S.state.selection) actions.select(e.selection);
    toast(ui(`rifatto: ${e.label}`, `Redone · ${e.label}`));
  },

  voiceSaved() { return voiceWrite; },

  async save() {
    if (livePreview()) return null;
    if (current?.mod.editing) {
      await current.mod.commitForSave?.();
      if (current?.mod.editing) return toast(ui('Completa la prova prima di salvare.', 'Finish the preview before saving.'));
    }
    if (telaTrial()) return explainTrial();
    if (voiceWrite) {
      const current = S.state.project?.p;
      const saved = await voiceWrite;
      if (current !== S.state.project?.p || !S.state.dirty) return saved;
    }
    const proj = S.state.project;
    if (!proj || !S.state.model) return null;
    if (session.saving || S.state.voiceRec) return null;
    if (S.services.midi?.pending?.length && !S.services.midi.commit()) return null;
    if (!S.state.dirty) {
      toast(ui('niente da salvare', 'Nothing to save'));
      return null;
    }
    const source = S.state.model;
    let finished;
    session.saving = new Promise(resolve => { finished = resolve; });
    const monitorRev=hist.monitorRev;
    const modifiche = hist.undo.map((e) => e.label);
    if (hist.monitorDirty) modifiche.push("Livelli e Auto");
    let res;
    try {
      res = await api().saveVersion(proj.p, workingCopy(source.arr,modifiche));
      if (S.state.project?.p===proj.p) hist.modified=res.modificato;
    } catch (err) {
      const first = err.errori && err.errori[0];
      toast(ui(`non salvata: ${first || err.message}`, `Could not save · ${first || err.message}`), 'errore');
      return null;
    } finally {
      session.saving = null;
      finished();
    }
    session.tenute[proj.p] = res.nome;
    persistSoon();
    toast(res.variant ? revisionLabel(res)+ui(' salvata', ' saved') : ui(`salvata: ${versionLabel(res.nome).toLowerCase()}`, `Saved · ${versionLabel(res.nome).toLowerCase()}`), 'ok');
    if (res.avvisi && res.avvisi.length && S.state.backend === 'server') toast(res.avvisi[0], 'info');
    const p = await api().getProject(proj.p);
    if (S.state.project?.p !== proj.p) return res;
    S.set({ project: p });
    if (S.state.model !== source || hist.monitorRev!==monitorRev) {
      toast(ui('Salvata la versione precedente. Restano modifiche da salvare.', 'Previous version saved. You still have unsaved changes.'));
      return res;
    }
    draft?.clear();
    await showVersion(res.nome,true);
    refreshProjects();
    return res;
  },

  offerDraft,

  async openProject(p, version, { restore = false, confirmed = false, fromHome = false } = {}) {
    if (S.state.voiceRec || session.startingVoice) return toast(ui('Ferma la registrazione prima di cambiare brano.', 'Stop recording before switching songs.'));
    if (!confirmed && S.state.project && !confirmLose()) return;
    const request=++projectLoad, service=api(), before=S.state.model, monitorRev=hist.monitorRev;
    let proj;
    try {
      proj = await service.getProject(p);
      if (fromHome && (!folder?.idleHome?.() || updateBlocked() || S.state.playing)) return;
      if (request!==projectLoad || service!==api() || before!==S.state.model || monitorRev!==hist.monitorRev ||
          session.startingVoice || S.state.voiceRec || voiceWrite || session.saving) return;
    } catch (err) {
      toast(ui(`non riesco ad aprire il brano: ${err.message}`, `Cannot open song · ${err.message}`), 'errore');
      return;
    }
    if (pendingMidi()) return;
    newSong=null;
    resetProject(proj);
    if (folder) {
      if (!api()?.demo && folder.isShown() && window.history?.pushState && !restore)
        window.history.pushState({studioView:S.state.view},'');
      folder.hide();
    }
    const name=versionToOpen(proj,version,restore);
    if (!name) {
      emptyDirty = true;
      persistSoon();
      // Close the race between the click's directory read and watchProject.
      await reloadProject();
      return;
    }
    session.opening=request;
    try {
      await showVersion(name,false,false,restore);
    } catch (err) {
      if (request!==projectLoad) return;
      if (name==='live') {
        waiting={p,name};
        return reloadProject();
      }
      toast(ui(`non riesco a leggere la ${versionLabel(name).toLowerCase()}: ${err.message}`, `Cannot read ${versionLabel(name).toLowerCase()} · ${err.message}`), 'errore');
    } finally {
      if (session.opening===request) session.opening=null;
      emptyDirty = true;
    }
  },

  async restoreProject(path) {
    const backend=api(), row=S.state.archivedProjects?.find(r=>r.p===path);
    if (!backend?.restoreProject || !row || session.removing || backend.demo) return;
    session.removing=true;
    try {
      await backend.restoreProject(row);
      if (backend!==api()) return;
      await refreshProjects();
      toast(ui('Progetto ripristinato · ', 'Project restored · ')+row.titolo,'ok');
    } catch (e) { toast(e.message,'errore'); }
    finally { session.removing=false; }
  },

  async trashProject(path=S.state.project?.p) {
    const backend=api();
    if (!path || !backend?.trashProject || backend.demo || session.removing) return;
    const active=()=>S.state.project?.p===path;
    const blocked=()=>S.state.voiceRec || session.startingVoice || session.saving || voiceWrite || session.opening ||
      S.state.jobs?.some(j=>j.p===path && ACTIVE_JOB.has(j.stato)) ||
      (active() && (S.state.dirty || session.autoRender || telaTrial() || current?.mod.editing ||
        hud?.editingTitle || S.services.hasAudioDraft?.() || S.services.midi?.pending?.length));
    if (blocked()) return toast(ui('Termina le operazioni in corso e salva le modifiche prima di archiviare il progetto.', 'Finish current operations and save changes before archiving the project.'));
    session.removing=true;
    try {
      const summary=()=>S.state.projects?.find(row=>row.p===path);
      if (!summary()) await refreshProjects();
      const project=summary();
      if (backend!==api() || !trashable(backend,project)) return toast(ui('Progetto non disponibile. Riapri la cartella.', 'Project unavailable. Reopen the folder.'));
      const result=await confirmTrash(project,async()=>{
        if (backend!==api() || !summary() || blocked()) throw new Error(ui('Il progetto è in uso o la cartella è cambiata.', 'The project is in use or the folder has changed.'));
        session.trashing=path;
        if (active()) {
          au('stop');
          S.services.ascolta?.stop();
          await draft?.flush();
        }
        return backend.trashProject(project);
      },!!backend.restoreProject);
      if (!result) return;
      ++projectsLoad;
      if (active()) {
        ++projectLoad;
        resetProject(null);
        if (window.history?.state?.studioView) window.history.replaceState(null,'');
      }
      if (!result.archived) {
        delete session.tenute[path];
        delete session.rifiutate[path];
      }
      folder?.showProjects(S.state.project?.p ?? null);
      S.set({projects:S.state.projects.filter(row=>row.p!==path),
        ...(result.archived ? {archivedProjects:[...(S.state.archivedProjects||[]).filter(r=>r.p!==path),project]} : {})});
      clearTimeout(persistTimer);
      persistNow();
      toast(result.archived ? ui('Progetto conservato in Audio archiviati.', 'Saved in Archived audio.') :
        ui('Progetto spostato in ', 'Project moved to ')+result.cestino,'ok');
    } finally {
      if (session.trashing) refreshProjects();
      session.removing=false;
      session.trashing=null;
    }
  },

  async moveVersion(path,row,restore) {
    const backend=api(), active=S.state.project?.p===path;
    if (active && (updateBlocked() || session.autoRender))
      throw new Error(ui('Termina la registrazione o il salvataggio prima di spostare una versione.', 'Finish recording or saving before moving a version.'));
    if (active && !restore && S.state.version===row.nome) {
      const other=nextAfterRemoval(S.state.project.versioni,row);
      if (!other || !await showVersion(other.nome)) throw new Error(ui('Apri prima un’altra versione.', 'Open another version first.'));
    }
    if (backend!==api()) return;
    await backend.moveVersion(path,row.nome,row.modificato,restore);
    const project=await backend.getProject(path);
    if (backend!==api()) return;
    if (S.state.project?.p===path) S.set({project});
    await refreshProjects();
    toast(revisionLabel(row)+(restore?ui(' ripristinata', ' restored'):ui(' spostata nel cestino', ' moved to trash')));
  },

  async openVersion(name) {
    if (!S.state.project || name === S.state.version || session.startingVoice || S.state.voiceRec) return;
    if (!confirmLose()) return;
    const request=session.opening=++projectLoad;
    waiting=null;
    clearTimeout(retryUpdate);
    try {
      await showVersion(name);
    } catch (err) {
      toast(err.message, 'errore');
    } finally {
      if (session.opening===request) session.opening=null;
    }
  },

  select(selection) {
    S.set({ quickSolo: false, selection: normalizeSelection(selection) });
  },

  quickSolo(selection, pin = false) {
    const solo = S.services.ascolta;
    const ids = selection?.tracks || [];
    const prev = S.state.pinnedRows || S.state.selection?.tracks || [];
    if (!ids.length || (S.state.quickSolo && solo?.active && ids.length === prev.length && ids.every(id => prev.includes(id)))) {
      solo?.stop();
      return actions.select(emptySelection());
    }
    unlockAudio();
    S.set({ quickSolo: true, pinnedRows: pin ? [...ids] : null, selection: normalizeSelection(selection) });
    if (!solo?.active && !solo?.start(false)) {
      S.set({ pinnedRows: null });
      actions.select(selection);
      toast(ui('Nessuna traccia attiva da ascoltare.', 'No active tracks to play.'));
    }
  },

  pauseSelectedHits() {
    const {selection:sel,view}=S.state;
    if (view!=='tela' || !sel?.hits?.length || !['colpo','colpi'].includes(sel.scope)) return false;
    const groups=new Map();
    for (const h of sel.hits) {
      if (!groups.has(h.track)) groups.set(h.track,[]);
      groups.get(h.track).push(h.bar*16+h.step);
    }
    const next=actions.apply('Spegni colpi',arr=>{
      for (const [id,cells] of groups) arr=edit.pauseHits(arr,id,cells);
      return arr;
    });
    if (next) {
      actions.select(emptySelection());
      toast(ui('Clic sul cerchio vuoto per riaccendere · ⌘Z annulla', 'Click the empty circle to unmute · ⌘Z undo'));
    }
    return true;
  },

  /** Delete/Backspace and the dock's TOGLI: the selected hits (or every hit of the selected lines) go, in one step. */
  removeSelectedHits() {
    const m = S.state.model;
    const sel = S.state.selection || emptySelection();
    if (!m || S.state.quickSolo || telaTrial()) return false;
    const voice = sel.scope === 'riga' && sel.tracks?.length === 1 && m.byId.get(sel.tracks[0]);
    if (voice?.kind === 'stem' && ['voce', 'vocals'].includes(voice.bus)) {
      const index = voiceTakes(m.arr,voice.id).findIndex(t => t.stem === voice.ref);
      return actions.deleteVoiceTake(voice.id,index);
    }
    const groups = new Map();
    if (sel.hits && sel.hits.length) {
      for (const h of sel.hits) {
        if (!groups.has(h.track)) groups.set(h.track, []);
        groups.get(h.track).push(h);
      }
    } else if (sel.scope === 'riga') {
      for (const id of sel.tracks || []) {
        const t = m.byId.get(id);
        if (!t) continue;
        const ev = t.events.filter((e) => !sel.bars || (e.bar >= sel.bars[0] && e.bar < sel.bars[1]));
        groups.set(id, ev.map((e) => ({ track: id, bar: e.bar, step: e.step })));
      }
    }
    let stems = 0;
    for (const id of [...groups.keys()]) {
      const t = m.byId.get(id);
      if (t && t.kind === 'stem') stems++;
      if (!t || t.kind !== 'sound' || !groups.get(id).length) groups.delete(id);
    }
    if (!groups.size) {
      toast(stems ? ui('le tracce audio non hanno colpi: per tagliarle usa SUONO', 'Audio tracks have no hits. Use SOUND to trim them.') : ui('nessun colpo selezionato', 'No hits selected'), 'info');
      return false;
    }
    let n = 0;
    for (const l of groups.values()) n += l.length;
    const ids = [...groups.keys()];
    const what = n === 1 ? 'tolto un colpo' : `tolti ${n} colpi`;
    const label = ids.length === 1 ? `${ids[0]}: ${what}` : `${what} (${ids.join(', ')})`;
    const done = actions.apply(label, (arr) => {
      let a = arr;
      for (const [id, hs] of groups) a = edit.removeHits(a, id, hs);
      return a;
    });
    if (done) {
      actions.select({ ...sel, hits: null, cell: null, scope: sel.scope === 'riga' ? 'riga' : null });
      toast(ui(`${label} · ⌘Z annulla`, `${label} · ⌘Z undo`));
    }
    return !!done;
  },

  toggleKeys(force) {
    if (!keysEl) return;
    const open = force === undefined ? keysEl.hidden : !!force;
    if (open) renderKeys();
    keysEl.hidden = !open;
  },

  async openView(id, opts = {}) {
    if (S.state.voiceRec) return false;
    if (!views[id]) {
      toast(ui(`la vista ${viewName(id).toLowerCase()} non è disponibile`, `${viewName(id)} view unavailable`), 'info');
      return false;
    }
    if (current && current.id === id && (!opts || !Object.keys(opts).length)) return true;
    if (id !== 'tela' && noNotes()) {
      toast(ui('Qui non c’è ancora nessuna nota. Registra la voce o inizia vuoto.', 'No notes here yet. Record vocals or start from scratch.'));
      return false;
    }
    if (current?.id==='scolpisci' && current.id!==id && current.mod.editing) {
      await current.mod.commitForSave?.();
      if (current?.mod.editing) {
        toast(ui('Completa la prova o premi Esc prima di cambiare vista.', 'Finish the preview or press Esc before switching views.'));
        return false;
      }
    }
    if (!api()?.demo && current && current.id !== id && window.history?.pushState) {
      // Navigation never serializes a project, its audio, or the connection key.
      const h = window.history;
      h.replaceState({ studioView: current.id }, '');
      h.pushState({ studioView: id }, '');
    }
    mountView(id, opts);
    if(id==='tela') draft?.flush();
    persistSoon();
    return true;
  },

  async ask(testo, contesto) {
    if (!S.state.liveClaude) { toast(ui('Monitor spento. Chiedi alla tua AI di attivare il monitor di Roccia MCP.', 'Monitor off. Ask your AI to enable the Roccia MCP monitor.')); return null; }
    const t = String(testo || '').trim();
    if (!t) return null;
    const proj = S.state.project;
    try {
      if (S.state.dirty) {
        if (!window.confirm(ui('Salvare le modifiche prima di inviare la richiesta?', 'Save changes before sending your request?'))) return null;
        if (!await actions.save() || S.state.dirty || S.state.project?.p !== proj?.p) return null;
      }
      const r = await api().addRequest({ progetto: proj ? proj.p : null, versione: S.state.version, testo: t,
        contesto: { ...context(), ...contesto } });
      toast(ui(`richiesta in attesa: «${t}»`, `Request queued · “${t}”`), 'claude');
      await refreshRequests();
      return r;
    } catch (err) {
      toast(ui(`richiesta non partita: ${err.message}`, `Request not sent · ${err.message}`), 'errore');
      return null;
    }
  },

  async refreshAI() {
    await refreshRequests();
    await reloadProject();
    await refreshProjects();
  },

  async cancelRequest(id) {
    try {
      await api().updateRequest(id, { stato: 'annullata' });
      await refreshRequests();
    } catch (err) {
      toast(err.message, 'errore');
    }
  },

  toast(testo, tipo = 'info') {
    toast(testo, tipo);
  },

  /** Starts the render job of the shown version. The UI asks for confirmation first (it is heavy). */
  async finalize() {
    if (livePreview()) return null;
    const {project,version,model}=S.state;
    const backend=api();
    const ready=()=>S.state.model===model && S.state.project?.p===project.p && S.state.version===version &&
      backend===api() && !S.state.dirty && !S.state.voiceRec && !voiceWrite && !session.saving && !session.autoRender;
    if (!project || !version || !backend?.finalize || session.finalizing) return;
    if (!ready()) return toast(ui('Completa le modifiche e salva prima di confermare la finale.', 'Finish editing and save before confirming the final version.'));
    session.finalizing=true;
    try {
      const plan=await backend.finalize(project.p,version);
      if (!ready()) return;
      const mb=(plan.bytes/1048576).toLocaleString(ui('it-IT', 'en-US'),{maximumFractionDigits:2});
      const message=[
        ui('Confermi ', 'Confirm ')+version+ui(' come finale di «', ' as the final version of «')+project.progetto.title+'»?',
        ui('Base conservata · ', 'Backing retained · ')+plan.base,
        ui('Versioni conservate · ', 'Versions retained · ')+plan.keep.join(', '),
        plan.remove.length ? ui('Eliminazione definitiva delle versioni e dei render indicati (', 'Permanently delete these versions and their renders (')+mb+' MB) · '+plan.remove.join(', ') : ui('Nessuna versione da eliminare.', 'No versions to delete.'),
        ui('Registrazioni, parti, MIDI ed esportazioni restano al loro posto.', 'Recordings, parts, MIDI and exports stay in place.'),
      ];
      if (!window.confirm(message.join('\n\n')) || !ready()) return;
      const result=await backend.finalize(project.p,version,plan);
      if (!result.applied) return;
      session.tenute[project.p]=version;
      if (S.state.project?.p===project.p && S.state.version===version) {
        S.set({base:null,diff:null});
        persistSoon();
        await reloadProject();
        toast(ui('Finale confermata · ', 'Final version confirmed · ')+version,'ok');
      }
    } catch (e) { toast(e.message,'errore'); }
    finally { session.finalizing=false; }
  },

  async renderAuto(plugins=true) {
    if (livePreview()) return null;
    const {project,version,model}=S.state;
    const backend=api(), monitor=S.services.monitorState?.();
    if (!project || !version || !model || !monitor?.auto || !S.state.caps.render || session.autoRender) return;
    const busy=()=>S.state.voiceRec || session.startingVoice || session.saving || voiceWrite || placement?.state ||
      S.state.jobs?.some(j=>ACTIVE_JOB.has(j.stato));
    if (busy()) return toast(ui('Attendi la fine della registrazione, della prova o del lavoro in corso.', 'Wait for the recording, preview or current job to finish.'));
    const ready=()=>!S.state.dirty && !S.state.solo?.length && !S.state.mute?.length;
    if (!ready()) return toast(ui('Salva le modifiche e disattiva Solo e Muto prima del render Auto.', 'Save changes and turn off Solo and Mute before starting an Auto render.'));
    session.autoRender=true;
    let copy;
    try {
      const {buildAutoMaster}=await import('./auto-render.js');
      const arrangement=buildAutoMaster(snapshot(model.arr),monitor,plugins,version);
      const check=await backend.validate(project.p,arrangement);
      if (check.errori?.length) throw new Error(check.errori[0]);
      if (busy() || !ready() || api()!==backend || S.state.model!==model || S.state.version!==version ||
          project.p!==S.state.project?.p || JSON.stringify(monitor)!==JSON.stringify(S.services.monitorState?.())) {
        return toast(ui('Ascolto cambiato · riprova il render Auto.', 'Playback settings changed · retry the Auto render.'));
      }
      copy=await backend.saveVersion(project.p,{da:version,arrangement,modifiche:['Mix e master Auto']});
      const job=await backend.render(project.p,copy.nome);
      session.jobVersion.set(job.id,copy.nome);
      S.set({jobs:[...(S.state.jobs || []).filter(j=>j.id!==job.id),{...job,versione:copy.nome}]});
      startJobsPoll();
      toast(ui('Render Auto avviato sulla copia ', 'Auto render started on copy ')+copy.nome,'info');
      return job;
    } catch (err) {
      toast((copy ? ui('Copia ', 'Copy ')+copy.nome+ui(' salvata · render non avviato · ', ' saved · render failed to start · ') : 'Auto · ')+(err.errori?.[0] || err.message),'errore');
    } finally { session.autoRender=false; }
  },

  async render() {
    if (livePreview()) return null;
    const proj = S.state.project;
    if (!proj || !S.state.version) return null;
    if (!S.state.caps.render) return localTask('render');
    if (S.state.dirty && (!await actions.save() || S.state.dirty || S.state.project?.p !== proj.p)) return null;
    try {
      const job = await api().render(proj.p, S.state.version);
      session.jobVersion.set(job.id, S.state.version);
      S.set({ jobs: [...(S.state.jobs || []).filter((j) => j.id !== job.id), { ...job, versione: S.state.version }] });
      toast(ui(`render della ${versionLabel(S.state.version).toLowerCase()} partito`, `Rendering ${versionLabel(S.state.version).toLowerCase()}`), 'info');
      startJobsPoll();
      return job;
    } catch (err) {
      toast(`render: ${err.message}`, 'errore');
      return null;
    }
  },

  async exportMix() {
    if (livePreview()) return null;
    const { project, version, dirty } = S.state;
    if (!project) return;
    if (dirty || !project.versioni.find(v => v.nome === version)?.render) {
      return toast(ui('Prima salva e prepara il render di questa versione.', 'Save and render this version first.'));
    }
    try {
      if (!api()?.exportMix) return localTask('export');
      const job = await api().exportMix(project.p, version);
      session.jobVersion.set(job.id, version);
      S.set({ jobs: [...S.state.jobs, { ...job, versione: version }] });
      startJobsPoll();
    } catch (err) { toast(err.message, 'errore'); }
  },

  togglePlay() {
    if (S.state.voiceRec) return actions.voice();
    unlockAudio();
    if (!S.state.model) return;
    if (S.services.ascolta?.active) {
      if (S.state.pinnedRows && !S.state.playing) {
        return au('play')?.catch(err=>toast(ui('Impossibile riprendere · ', 'Cannot resume · ')+err.message,'errore'));
      }
      return au('stop');
    }
    au('toggle');
  },

  /** "Idea a voce": in the open project, or in a new one created when the first recording is kept. */
  async recordIdea({ fresh = false } = {}) {
    if (S.state.voiceRec || session.startingVoice || voiceWrite) return toast(ui('È già in corso una registrazione.', 'A recording is already in progress.'));
    const proj = fresh ? null : S.state.project;
    try {
      const { openIdea } = await import('./idea-voce.js');
      openIdea(S, proj ? { p: proj.p, title: proj.progetto?.title || proj.p.split('/').pop() } : {});
    } catch (err) { toast(ui(`Registrazione non disponibile · ${err.message}`, `Recording unavailable · ${err.message}`), 'errore'); }
  },

  /** A project created only in the folder has no version to edit. Write the empty first one and open it. */
  async startEmpty() {
    const proj = S.state.project;
    if (!proj || S.state.model || session.saving) return;
    session.saving = true;
    let made;
    try {
      const { title, bpm, key, genre } = proj.progetto || {};
      made = await api().saveVersion(proj.p, { da: null, arrangement: emptyArrangement({ title, bpm, key, genre }), modifiche: ['brano vuoto'] });
    } catch (err) {
      toast(ui(`non riesco a iniziare: ${err.message}`, `Cannot start · ${err.message}`), 'errore');
    } finally { session.saving = false; }
    if (made && S.state.project?.p === proj.p) await actions.openProject(proj.p, made.nome);
  },

  async addVoice() {
    if (livePreview()) return null;
    if (session.startingVoice || S.state.voiceRec) return;
    if (!S.state.model && S.state.project && !api()?.demo) return actions.recordIdea();
    if (!S.state.model || !S.state.project) return toast(ui('Apri un brano per registrare la voce.', 'Open a song to record vocals.'));
    if (S.state.view !== 'tela' && !await actions.openView('tela')) return;
    const draft = prepareVoice(S.state, S.services.audio?.position?.() ?? S.clock() ?? 0);
    if (!draft) return toast(ui('Due linee vocali già in uso.', 'Both vocal lanes are in use.'));
    S.set({ voiceDrafts: [...S.state.voiceDrafts, draft] });
  },

  positionVoice(slot, bar) {
    if (!S.state.model || S.state.voiceRec || session.startingVoice) return;
    const from = voiceBar(S.state.model, bar);
    S.set({ voiceDrafts: S.state.voiceDrafts.map(d => d.slot === slot ? { slot, from } : d) });
  },

  removeVoiceDraft(slot) {
    if (S.state.voiceRec || session.startingVoice) return;
    S.set({ voiceDrafts: S.state.voiceDrafts.filter(d => d.slot !== slot) });
  },

  deleteVoiceTake(id,index) { return changeTake(id,index,false); },
  moveVoiceTake(id,index) { return changeTake(id,index,true); },

  chooseVoiceTake(trackId, index) {
    if (session.startingVoice || session.saving || S.state.voiceRec || placement?.state) return false;
    const label = trackId + ' · take ' + (index + 1);
    const next = actions.apply(label, arr => setVoiceTake(arr, trackId, index));
    if (!next) return false;
    actions.select(selRows([trackId]));
    toast(label + ui(' · ⌘Z annulla', ' · ⌘Z undo'));
    return true;
  },

  async voice(slot, trackId = null) {
    const rec = S.state.voiceRec;
    if (!rec && livePreview()) return;
    if (rec) {
      if (rec.phase !== 'saving' || rec.error) await S.services.voiceRecorder?.stop();
      return;
    }
    if (!S.state.model || !S.state.project) return actions.addVoice();
    if (session.saving || session.startingVoice) return;
    if (voiceWrite) {
      await voiceWrite;
      if (session.startingVoice || S.state.voiceRec || session.saving) return;
    }
    if (placement?.state) return toast(ui('Conferma o annulla prima la prova del suono.', 'Keep or discard the sound preview first.'));
    const drafts = S.state.voiceDrafts;
    const target = trackId && S.state.model.byId.get(trackId);
    if (trackId && !target) return toast(ui('Linea vocale non disponibile.', 'Vocal lane unavailable.'));
    const draft = target ? { slot, trackId, from: target.parts[0]?.from ?? 0 }
      : slot == null ? drafts.at(-1) : drafts.find(d => d.slot === slot);
    if (!draft) return slot == null ? actions.addVoice() : undefined;
    if (api()?.demo) return toast(ui('Nella demo il microfono resta spento.', 'The microphone is disabled in the demo.'));
    session.startingVoice = true;
    unlockAudio();
    const model = S.state.model;
    try {
      if (S.state.view !== 'tela') await actions.openView('tela');
      S.services.ascolta?.stop();
      if (!S.services.voiceRecorder) {
        const { createVoiceRecorder } = await import('./voce-rec.js');
        S.services.voiceRecorder = createVoiceRecorder(S);
      }
      if (S.state.view === 'tela' && model === S.state.model && (target || S.state.voiceDrafts.includes(draft))) {
        await S.services.voiceRecorder.start(draft);
      }
    } catch (e) {
      S.services.voiceRecorder?.cancel();
      toast(ui('Registrazione non disponibile · ', 'Recording unavailable · ') + e.message, 'errore');
    } finally { session.startingVoice = false; }
  },

  listenSelection(passage = false) {
    unlockAudio();
    const solo = S.services.ascolta;
    if (!solo?.active && !solo?.available(passage)) return toast(ui('Seleziona un punto o una riga sulla Tela.', 'Select a point or row on the Canvas.'));
    return solo.toggle(passage);
  },

  setMode() {
    S.set({mode:'anteprima'});
    au('setMode','anteprima');
  },

  async mixFinale() {
    const {model,version}=S.state;
    const {openMix}=await import('./mix-finale.js');
    if (!model || S.state.model!==model || version!==S.state.version || folder?.isShown()) return;
    if (telaTrial() || current?.mod.editing || voiceWrite || session.startingVoice || session.saving)
      return toast(ui('Completa prima la modifica in corso.', 'Finish your current edit first.'));
    openMix(S);
  },
  async renderSelected() {
    const {project,version,model}=S.state;
    const {mixOptions}=await import('./mix-finale.js');
    if(!project || !model || model!==S.state.model || version!==S.state.version || updateBlocked() ||
       !mixOptions(S).ready || !api()?.renderSelected) return toast(ui('Ricontrolla la versione e le impostazioni del mix.', 'Check the version and mix settings again.'));
    try {
      const job=await api().renderSelected(project.p,version);
      session.jobVersion.set(job.id,version);
      S.set({jobs:[...(S.state.jobs || []).filter(j=>j.id!==job.id),{...job,versione:version}]});
      startJobsPoll();
      toast(ui('Elaborazione del brano intero · ', 'Processing entire song · ')+version);
    } catch (e) { toast(e.message,'errore'); }
  },
  diagnose() { return openReview('diagnosis'); },
  masterTrials() { return openReview('masters'); },
  async masterSaved(p,base,name) {
    toast(ui('Master salvato in ', 'Master saved to ')+name+ui(' · originale conservato.', ' · original retained.'),'ok');
    refreshProjects();
    if (S.state.project?.p!==p) return;
    await reloadProject();
    if (S.state.project?.p!==p || S.state.version!==base || updateBlocked() || folder?.isShown()) return;
    if (S.state.project.versioni.some(v=>v.nome===name)) await actions.openVersion(name);
  },

  async finalRender() {
    if (livePreview()) return null;
    const {project,version,model,voiceRec}=S.state;
    if (!project || !version || !model) return;
    if (voiceRec || voiceWrite || session.saving) return toast(ui('Attendi la fine della registrazione e del salvataggio.', 'Wait for recording and saving to finish.'));
    if (telaTrial() || current?.mod.editing) return toast(ui('Prima conferma o scarta la prova aperta.', 'Confirm or discard your preview first.'));
    try {
      if (S.state.dirty || S.services.midi?.pending?.length) {
        if (!window.confirm(ui('Salvo le modifiche prima di copiare la richiesta per l’AI?', 'Save changes before copying the AI request?'))) return;
        const saved=await actions.save();
        if (!saved || S.state.dirty || S.state.project?.p!==project.p || S.state.version!==saved.nome) return;
      }
      const text=finalRequest(S.state,S.services.monitorState?.());
      try {
        await navigator.clipboard.writeText(text);
        toast(ui('Richiesta copiata · incollala nella chat con l’AI per creare il master finale.', 'Request copied · paste it into AI chat to create your final master.'),'ok');
      } catch {
        window.prompt(ui('Copia la richiesta e incollala nella chat con l’AI.', 'Copy the request and paste it into AI chat.'),text);
      }
      return text;
    } catch (e) { toast(e.message,'errore'); }
  },

  async playMaster(project,version,title) {
    const record=masterRecord(project,version);
    const service=api();
    if (!record || S.state.voiceRec || session.startingVoice) return;
    unlockAudio();
    try {
      const {playRecord}=await import('./vinile.js');
      if (service===api() && folder?.isShown() && !S.state.voiceRec && !session.startingVoice)
        await playRecord(S,record,title,project.p);
    } catch (e) { toast(e.message,'errore'); }
  },

  async vinyl() {
    const {project,version,voiceRec}=S.state;
    const record=masterRecord(project,version);
    if (!record || voiceRec || document.querySelector('dialog[open]')) return;
    unlockAudio();
    try {
      const {playRecord}=await import('./vinile.js');
      if (S.state.project?.p===project.p && S.state.version===version && !S.state.voiceRec)
        await playRecord(S,record,hud.titolo.textContent);
    } catch (e) { toast(e.message,'errore'); }
  },

  toggleLoop() {
    if (S.state.passaggio) return S.services.ascolta?.stop();
    const bars = S.state.selection && S.state.selection.bars;
    let loop = null;
    if (bars && !(S.state.loop && S.state.loop[0] === bars[0] && S.state.loop[1] === bars[1])) loop = [bars[0], bars[1]];
    if (!bars && !S.state.loop) {
      toast(ui('Nessun loop attivo · usa ← e → per spostarti di una battuta.', 'No active loop · use ← and → to move one bar.'), 'info');
      return;
    }
    S.set({ loop });
    au('setLoop', loop);
  },

  toggleMute(ids) {
    if (!S.state.pinnedRows) S.services.ascolta?.stop();
    const list = ids || (S.state.selection && S.state.selection.tracks) || [];
    if (!list.length) {
      toast(ui('seleziona una traccia', 'Select a track'), 'info');
      return;
    }
    const cur = new Set(S.state.mute || []);
    const all = list.every((id) => cur.has(id));
    list.forEach((id) => (all ? cur.delete(id) : cur.add(id)));
    S.set({ mute: [...cur] });
    au('setMute', [...cur]);
  },

  toggleSolo(ids) {
    if (!ids && S.services.ascolta) return actions.listenSelection();
    S.services.ascolta?.stop();
    const list = ids || (S.state.selection && S.state.selection.tracks) || [];
    if (!list.length) {
      toast(ui('seleziona una traccia', 'Select a track'), 'info');
      return;
    }
    const cur = new Set(S.state.solo || []);
    const all = list.every((id) => cur.has(id));
    list.forEach((id) => (all ? cur.delete(id) : cur.add(id)));
    S.set({ solo: [...cur] });
    au('setSolo', [...cur]);
  },

  moveBar(d) {
    const m = S.state.model;
    if (!m) return;
    const bar = Math.floor(position() / m.barS + 1e-6);
    const to = Math.max(0, Math.min(m.bars - 1, bar + d));
    au('seekBar', to);
  },

  showProjects() {
    if (S.state.voiceRec || session.startingVoice) return toast(ui('Ferma la registrazione prima di uscire.', 'Stop recording before leaving.'));
    if (session.saving) return toast(ui('Attendi il salvataggio del brano.', 'Wait for your song to finish saving.'));
    if (!api()?.demo && !confirmLose()) return;
    const last=S.state.project?.p;
    ++projectLoad;
    resetProject(null);
    if (!api()?.demo && HAS_DOM && window.history?.state?.studioView)
      window.history.replaceState(null,'');
    folder?.showProjects(last);
    clearTimeout(persistTimer);
    persistNow();
    refreshProjects();
  },

  changeFolder() {
    if (!confirmLose()) return;
    if (folder) folder.showFolder();
  },

  async setupFolder(o) {
    const st = await api().setupFolder(o);
    applyStatus(st);
    return st;
  },

  async refreshStatus() {
    try {
      const st = await api().status();
      applyStatus(st);
      return st;
    } catch {
      return null;
    }
  },

  async compareVersion(name) {
    try {
      const { compare } = await import('./confronto.js');
      await compare(S, name);
    } catch (e) { toast(e.message, 'errore'); }
  },

  async copyInterface() {
    try {
      const r = await api().copyInterface();
      toast(r && r.copiati ? ui(`copiati ${r.copiati} file in interfaccia/`, `Copied ${r.copiati} files to interfaccia/`) : ui('la cartella interfaccia/ c’era già', 'The interfaccia/ folder already exists'), 'ok');
    } catch (err) {
      toast(err.message, err.codice === 'senza_mcp' ? 'info' : 'errore');
    }
  },

  context,
  copyStudioRows(number) { return copyRows(S,number); },

  palette(text) {
    if (telaTrial()) return explainTrial();
    if (palette) palette.open(text);
  },

  afterFolder,
};

// ---------------------------------------------------------------- HUD (#alto, #basso)

let hud = null;

// The silhouette is fixed. Sample the curve once for the individual beads.
const LOGO_PATH = 'M23 13C28 6 31 4 35 4A9 9 0 0 1 35 22C26 22 20 4 11 4A9 9 0 0 0 11 22C15 22 18 20 23 13Z';
const levels = [-60,-54,-48,-42,-37,-33,-29,-26,-23,-20,-18,-16,-14,-12,-10,-8,-6,-4,-3,-2,-1,0];
function meterDots(c) {
  return `<span>${c}</span><svg class="barra-${c}" viewBox="0 0 132 8" aria-hidden="true">${levels.map((db,i) =>
    `<circle cx="${4 + i * 5.9}" cy="4" r="2.15" class="${db >= -1 ? 'hot' : db >= -6 ? 'warm' : 'safe'}"/>`
  ).join('')}</svg><b class="db-${c}">−∞</b>`;
}

function makeLogo(svg) {
  const path = svg?.querySelector?.('path');
  if (!path?.getTotalLength) return () => {};
  const count = 28, length = path.getTotalLength();
  const dots = Array.from({length: count}, (_, i) => {
    const dot = document.createElementNS(svg.namespaceURI, 'circle');
    const point = path.getPointAtLength(length * i / count);
    dot.setAttribute('cx', point.x);
    dot.setAttribute('cy', point.y);
    dot.setAttribute('r', '1.42');
    svg.appendChild(dot);
    return dot;
  });
  path.remove();
  const quiet = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  let energy = 0, idle = false;
  function paint(bars, peak, elapsed, playing) {
    const resting = !playing || quiet?.matches;
    if (resting && idle) return;
    idle = resting;
    energy = resting ? 0 : Math.max(Math.min(1,peak), energy * Math.exp(-elapsed / 145));
    const head = (bars % 1) * count;
    const heat = Math.max(0, Math.min(1, (energy - .66) / .24));
    for (let i = 0; i < count; i++) {
      const dot = dots[i];
      const lag = (head - i + count * 1.5) % count - count / 2;
      const distance = Math.abs(lag) / (lag < 0 ? 2 : 4.5);
      const wave = resting || distance >= 1 ? 0 : .5 + .5 * Math.cos(distance * Math.PI);
      if (!wave) {
        if (dot.hasAttribute('fill')) dot.removeAttribute('fill');
        continue;
      }
      const k = Math.min(1, wave * (1 + energy * .5));
      const red = heat * Math.min(1, wave * 1.5);
      const r = Math.round(255 + k * (red - 1) * 196);
      const g = Math.round(243 - k * (65 + red * 100));
      const b = Math.round(196 + k * (59 - red * 180));
      dot.setAttribute('fill', `rgb(${r},${g},${b})`);
    }

  }
  paint(0, 0, 0, false);
  return paint;
}

function editTitle() {
  if (livePreview()) return;
  const model=S.state.model;
  if (!model || S.state.voiceRec || hud.editingTitle) return;
  const button=hud.titolo;
  const currentTitle=String(model.title || button.textContent);
  const field=document.createElement('input');
  field.className='hud-titolo';
  field.maxLength=120;
  field.setAttribute('aria-label',ui('Titolo della versione', 'Version title'));
  field.value=currentTitle;
  field.title=ui('Invio per confermare · Esc per annullare', 'Enter to confirm · Esc to cancel');
  hud.editingTitle=true;
  button.replaceWith(field);
  function close(accept) {
    if (!hud.editingTitle) return;
    hud.editingTitle=false;
    field.replaceWith(button);
    const title=field.value.trim();
    if (accept && title && title!==currentTitle && model===S.state.model)
      actions.apply(ui('Titolo · ', 'Title · ')+title,arr=>{arr.title=title;});
  }
  field.addEventListener('blur',()=>close(true));
  field.addEventListener('keydown',e=>{
    e.stopPropagation();
    if (e.isComposing) return;
    const save=(e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='s';
    if (!save && !['Enter','Escape'].includes(e.key)) return;
    e.preventDefault();
    close(e.key!=='Escape');
    if (save) actions.save();
  });
  field.focus();
  field.select();
}

function buildHud() {
  const alto = document.getElementById('alto');
  const basso = document.getElementById('basso');
  if (!alto || !basso) return;
  alto.innerHTML = `
    <button type="button" class="hud-brand" aria-label="${ui('I tuoi progetti', 'Your projects')}" title="${ui('I tuoi progetti', 'Your projects')}">
      <svg viewBox="-1 -1 48 28" role="img" aria-label="Roccia MCP">
        <path class="hud-luce" d="${LOGO_PATH}" pathLength="28" stroke-width="3" stroke-linecap="round" stroke-dasharray=".01 .99"/>
      </svg>
      <span aria-hidden="true">–</span>
      <span class="hud-vnome">Roccia MCP</span>
    </button>
    <div class="hud-versione">
      <button type="button" class="hud-trash-project" aria-label="${ui('Archivia progetto', 'Archive project')}" title="${ui('Archivia progetto', 'Archive project')}" data-trash-project hidden>${binIcon}</button>
      <button type="button" class="hud-salva" aria-label="${ui('Salva nuova revisione', 'Save a new revision')}" title="${ui('Salva nuova revisione', 'Save a new revision')} · ⌘S"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 2h12l4 4v12H2zM6 2v6h7V2M6 18v-6h8v6"/></svg></button>
      <button type="button" class="hud-titolo"></button><button type="button" class="hud-numero" title="${ui('Varianti del progetto', 'Project variants')}"></button>
      <button type="button" class="hud-revision" aria-haspopup="dialog" aria-expanded="false" hidden></button>
    </div>
    <div class="hud-metriche" hidden>
      <span class="hud-info"></span>
      <span class="hud-pos"></span>
      <span class="hud-tempo"></span>
      <span class="hud-lufs" title="${ui('Loudness integrata del render completo', 'Integrated loudness of the full render')}"></span>
      <div class="hud-livelli" title="${ui('Picchi stereo in uscita · dBFS', 'Stereo output peaks · dBFS')}">
        ${['L','R'].map(meterDots).join('')}
      </div>
    </div>`;
  basso.innerHTML = `
    <button class="hud-voce" type="button" aria-label="${ui('Aggiungi linea vocale', 'Add vocal lane')}" hidden></button>
    <nav class="hud-viste" aria-label="${ui('viste', 'views')}">${Object.entries(VIEW_INFO).map(([id, v], i) => `${i ? '<i>·</i>' : ''}<button type="button" data-v="${id}" title="${v.nome} · ${ui('tasto', 'key')} ${v.tasto}">${v.nome}</button>`).join('')}</nav>
    <div class="hud-stato">
      <button type="button" class="hud-comandi" title="${ui('Comandi, salva, render ed esporta', 'Commands, save, render and export')}">MENU ⌘K</button>
      <button type="button" class="hud-dot" data-k="claude" hidden><i>●</i> AI</button>
    </div>
    <div class="hud-spazio"></div>
    <div class="hud-manopole" hidden></div>
    <div class="hud-trasporto">
      <button class="hud-undo" type="button" aria-label="${ui('Annulla ultima azione', 'Undo last action')}" title="${ui('Annulla ultima azione', 'Undo last action')} · ⌘Z / Ctrl+Z">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3"/>
        </svg>
      </button>
      <button class="hud-play" type="button" aria-label="${ui('suona o ferma', 'Play or stop')}">▶</button>
      <button type="button" class="hud-loop"></button>
    </div>
    <button class="hud-tasti" type="button" title="${ui('i tasti', 'Keyboard shortcuts')}" aria-label="${ui('i tasti', 'Keyboard shortcuts')}">?</button>
    <div class="presa-voce" hidden>
      <span role="status"></span>
      <button type="button" class="presa-tieni">${ui('■ Ferma e tieni', '■ Stop and keep')}</button>
      <button type="button" class="presa-annulla">${ui('Annulla', 'Cancel')}</button>
    </div>`;
  hud = {
    paintLogo: makeLogo(alto.querySelector('.hud-brand svg')),
    titolo: alto.querySelector('.hud-titolo'),
    versione: alto.querySelector('.hud-versione'),
    numero: alto.querySelector('.hud-numero'),
    revision: alto.querySelector('.hud-revision'),
    info: alto.querySelector('.hud-info'),
    metrics: alto.querySelector('.hud-metriche'),
    lufs: alto.querySelector('.hud-lufs'),
    time: alto.querySelector('.hud-tempo'),
    channels: ['L', 'R'].map(c => ({
      lamps: [...alto.querySelectorAll('.barra-' + c + ' circle')], value: alto.querySelector('.db-' + c), db: -60, hold: 0,
    })),
    tick: -Infinity,
    dots: [...basso.querySelectorAll('.hud-dot')],
    viste: basso.querySelector('.hud-viste'),
    undo: basso.querySelector('.hud-undo'),
    play: basso.querySelector('.hud-play'),
    pos: alto.querySelector('.hud-pos'),
    loop: basso.querySelector('.hud-loop'),
    voice: basso.querySelector('.hud-voce'),
    rec: basso.querySelector('.presa-voce'),
    recStatus: basso.querySelector('.presa-voce span'),
    recStop: basso.querySelector('.presa-tieni'),
    recCancel: basso.querySelector('.presa-annulla'),
    lastPos: '',
  };
  basso.querySelector('.hud-comandi')?.addEventListener('click', () => actions.palette());
  for (const dot of hud.dots) {
    if (dot.dataset.k === 'claude') dot.addEventListener('click', () => palette?.ask());
  }
  hud.undo.addEventListener('click', () => actions.undo());
  hud.play.addEventListener('click', () => actions.togglePlay());
  hud.loop.addEventListener('click', () => {
    if (S.state.ascolta) S.services.ascolta.stop();
    else au('setLoop', null);
  });
  initVoiceRows(S, actions);
  S.services.stopKnobs = initKnobs(S);
  hud.voice.addEventListener('click', () => actions.addVoice());
  hud.recStop.addEventListener('click', () => actions.voice());
  hud.recCancel.addEventListener('click', cancelVoice);
  alto.querySelector('.hud-brand')?.addEventListener('click',()=>actions.showProjects());
  hud.trashProject=alto.querySelector('.hud-trash-project');
  hud.trashProject.addEventListener('click',()=>actions.trashProject());
  hud.salva=alto.querySelector('.hud-salva');
  hud.salva.addEventListener('click',()=>actions.save());
  hud.titolo.addEventListener('click', editTitle);
  hud.numero.addEventListener('click',()=>folder?.showVersions(S.state.project?.p));
  hud.revision.addEventListener('click',()=>{
    const {project,version}=S.state;
    if (!project || S.state.voiceRec) return;
    const service=api();
    const group=groupsFor(project.versioni,version).find(g=>g.row.nome===version);
    const valid=()=>api()===service && S.state.project?.p===project.p;
    showRevisions(hud.revision,project,group,{
      current:version,
      select:row=>valid() && actions.openVersion(row.nome),
      move:service?.moveVersion && !service.demo ? async (row,restore)=>{
        if (!valid()) return;
        try { await actions.moveVersion(project.p,row,restore); }
        catch (error) { toast(error.message,'errore'); }
      } : null,
    });
  });
  if (hud.viste) {
    S.on('change', (keys) => { if (keys.includes('project') || keys.includes('model')) hud.viste.hidden = noNotes(); });
    hud.viste.addEventListener('click', (e) => {
      const b = e.target.closest ? e.target.closest('[data-v]') : null;
      if (b) actions.openView(b.dataset.v);
    });
  }
  const q = basso.querySelector('.hud-tasti');
  if (q) q.addEventListener('click', () => actions.toggleKeys());
}

function cancelVoice() {
  const rec = S.state.voiceRec;
  if (!rec || (rec.phase === 'saving' && !rec.error)) return;
  if ((rec.phase === 'recording' || rec.error) && !window.confirm(ui('Scartare questa registrazione?', 'Discard this recording?'))) return;
  S.services.voiceRecorder?.cancel();
}

function renderVoice() {
  if (!hud) return;
  const rec = S.state.voiceRec;
  hud.rec.hidden = !rec;
  const full = availableSlots(S.state.model).length <= S.state.voiceDrafts.length;
  hud.voice.hidden = S.state.view !== 'tela' || !S.state.model;
  const hasVoice = !hud.voice.hidden && S.state.model.tracks.some(isVoice);
  document.getElementById('avvisi')?.classList.toggle('con-voci', hasVoice || !!rec || S.state.voiceDrafts.length > 0);
  hud.voice.disabled = !!rec || full || S.state.version==='live';
  hud.voice.title = full ? ui('Voce e Doppie in uso · + Take per reincidere sulla stessa linea', 'Vocals and doubles in use · + Take to record again on the same lane') : ui('Aggiungi una linea · Voce o Doppie', 'Add a lane · Vocals or doubles');
  document.body?.classList.toggle('incisione', !!rec);
  for (const id of ['alto','pannello','claude']) {
    const el = document.getElementById(id);
    if (el) el.inert = !!rec;
  }
  for (const el of document.getElementById('basso')?.children || []) {
    if (el !== hud.rec) el.inert = !!rec;
  }
  if (!rec) return;
  hud.recStatus.textContent = rec.error ? ui('Presa in memoria · salvataggio non riuscito', 'Take in memory · could not save') :
    ({ waiting:ui('Consenti il microfono · usa le cuffie', 'Allow microphone access · wear headphones'), count:ui('Preparati · ', 'Get ready · ') + (rec.count || ''), recording:'● ' + voiceLabel(rec.slot) + (rec.trackId ? ui(' · nuova take', ' · new take') : '') + ui(' · da battuta ', ' · from bar ') + rec.from,
      saving:ui('Salvo la voce…', 'Saving vocals…') })[rec.phase];
  hud.recStop.hidden = !rec.error && rec.phase !== 'recording';
  hud.recStop.textContent = rec.error ? ui('Riprova', 'Retry') : ui('■ Ferma e tieni', '■ Stop and keep');
  hud.recCancel.hidden = rec.phase === 'saving' && !rec.error;
}

/** The view menu at bottom left. */
function renderViews() {
  if (!hud || !hud.viste || !hud.viste.querySelectorAll) return;
  for (const b of hud.viste.querySelectorAll('[data-v]')) {
    const id = b.dataset.v;
    b.classList.toggle('attiva', id === S.state.view && !!current);
    b.classList.toggle('spenta', !views[id]);
  }
  hud.viste.hidden = noNotes();
}

/** The `?` overlay: the global keys, then the active view's hints (store.state.hints). */
function renderKeys() {
  if (!keysEl) return;
  const row = (k, v) => `<div class="tasti-riga"><b>${esc(k)}</b><span>${esc(v)}</span></div>`;
  const hints = String(S.state.hints || '').split(' · ').map((c) => c.trim()).filter(Boolean).map((c) => {
    const sp = c.indexOf(' ');
    return sp > 0 ? row(c.slice(0, sp), c.slice(sp + 1)) : row(c, '');
  });
  keysEl.innerHTML = `<div class="tasti-box">
    <div class="tasti-titolo">${ui('TASTI', 'SHORTCUTS')}<button class="pal-close" type="button" aria-label="${ui('Chiudi', 'Close')}">×</button></div>
    ${GLOBAL_KEYS.map(([k, v]) => row(k, v)).join('')}
    ${hints.length ? `<div class="tasti-titolo">IN ${esc(viewName(S.state.view))}</div>${hints.join('')}` : ''}
    <div class="tasti-piede">${ui('ESC o ? per chiudere', 'ESC or ? to close')}</div>
  </div>`;
}

function renderTop() {
  if (!hud) return;
  const m = S.state.model;
  const proj = S.state.project;
  const title=String(m?.title || proj?.progetto?.title || '').trim();
  const live=S.state.version==='live';
  const step=m?.arr?.meta?.roccia_live;
  const changes=live ? diffSummary(S.state.diff) : [];
  const activity=live && (step?.message || changes[0] || ui('Bozza in ascolto', 'Previewing draft'));
  const row=proj?.versioni?.find(v=>v.nome===S.state.version);
  const variant=variantOf(row);
  const name=variant?.title && !S.state.dirty ? variant.title : title;
  hud.titolo.textContent=proj ? (name || ui('Senza titolo', 'Untitled'))+(activity?' · '+activity:'') : '';
  hud.titolo.title=live ? [title,activity,...changes].join('\n') : ui('Modifica il titolo della revisione · ', 'Edit revision title · ')+title;
  hud.numero.hidden=!m;
  hud.numero.textContent=live ? '● LIVE'+(step?.revision?' '+step.revision:'') :
    (variant?'V'+variant.id+' · '+S.state.version+'.json':(S.state.version || '').toUpperCase())+(proj?.live?' · LIVE ↗':'');
  hud.numero.title=live ? ui('Bozza AI in ascolto · versioni salvate', 'Previewing AI draft · saved versions') : ui('Varianti del progetto', 'Project variants');
  hud.numero.setAttribute?.('aria-label',variant?ui('Variante V', 'Variant V')+variant.id+' · '+variant.title+ui(' · Tutte le varianti', ' · All variants'):hud.numero.title);
  hud.revision.hidden=!m || !variant;
  hud.revision.disabled=!!S.state.voiceRec;
  hud.revision.textContent=variant?'V'+variant.revision:'';
  hud.revision.title=variant?ui('Revisione V', 'Revision V')+variant.revision+' · '+title+ui(' · Tutte le revisioni', ' · All revisions'):'';
  hud.revision.setAttribute?.('aria-label',hud.revision.title);
  hud.versione.classList.toggle('sporco', !!S.state.dirty);
  hud.trashProject.hidden=!!m || !trashable(api(),proj);
  hud.salva.hidden=!m || live;
  hud.salva.disabled=!!S.state.voiceRec;
  hud.salva.title=ui('Salva nuova revisione · ⌘S', 'Save a new revision · ⌘S');
  const bits = [];
  const bpm = (m && m.bpm) || (proj && proj.progetto && proj.progetto.bpm);
  if (bpm) bits.push(`${fmtNum(bpm, 1)} BPM`);
  const key = (m && m.key) || (proj && proj.progetto && proj.progetto.key);
  if (key) bits.push(ui(keyToItalian(key), keyToEnglish(key)));
  hud.metrics.hidden = !m;
  if (!m) hud.paintLogo(0, 0, 0, false);
  const lufs = S.state.mode === 'render' && !S.state.dirty ? currentLufs() : null;
  hud.lufs.textContent = lufs === null ? '' : `RENDER ${fmtNum(lufs, 1)} LUFS`;
  hud.info.textContent = bits.join(' · ');
  const st = S.state.status || {};
  for (const d of hud.dots) {
    const k = d.dataset.k;
    if (k === 'claude') d.hidden = !S.state.liveClaude;
    d.className = `hud-dot ${k} ${k === 'claude' && S.state.liveClaude ? 'ok' : st[k] || 'attesa'}`;
    d.title = k === 'browser'
      ? st.browser === 'ok' ? ui('il browser vede la cartella', 'The browser can access the folder') : st.browser === 'errore' ? ui('lo studio non risponde', 'Studio is not responding') : ui('il browser non vede ancora la cartella', 'The browser cannot access the folder yet')
      : ui('Monitor attivo · Scrivi all’AI', 'Monitor active · Message the AI');
  }
}

function renderBottom() {
  if (!hud) return;
  if (keysEl && !keysEl.hidden) renderKeys();
  hud.play.textContent = S.state.playing ? '■' : '▶';
  hud.play.classList.toggle('suona', !!S.state.playing);
  showLoop();
  hud.loop.title = S.state.ascolta ? ui('Torna al mix', 'Return to the mix') : ui('Disattiva il loop', 'Exit loop');
  const show = !!S.state.model;
  hud.undo.hidden = !show;
  hud.play.hidden = !show;
  hud.pos.hidden = !show;
}

function showLoop() {
  const pass=S.state.loop && S.services.audio?.loopPass?.();
  const loop=S.state.loop ? `LOOP ${barsLabel(S.state.loop)}`+(pass ? ' ×'+pass : '') : '';
  const label=[S.state.ascolta ? 'SOLO' : '',loop].filter(Boolean).join(' · ');
  if (hud.loop.textContent!==label) hud.loop.textContent=label;
  const short=pass ? '×'+pass : S.state.ascolta ? 'Solo' : 'Loop';
  if (hud.loop.dataset.short!==short) hud.loop.dataset.short=short;
}

function updatePosition(now, ts) {
  if (!hud || !S.state.model) return;
  const m = S.state.model;
  const s = Number.isFinite(now) ? now : position();
  const bars = Math.max(0, s / m.barS);
  const bar = Math.floor(bars + 1e-9);
  const beat = Math.max(1, Math.min(4, Math.floor((bars - bar) * 4 + 1e-9) + 1));
  const txt = `${ui('BATTUTA', 'BAR')} ${bar}.${beat}`; // bars from 0 as in the arrangement; the beat inside the bar is 1–4
  if (txt !== hud.lastPos) {
    hud.pos.textContent = txt;
    hud.lastPos = txt;
  }
  const tenths = Math.floor(Math.max(0, s) * 10);
  if (tenths !== hud.lastTime) {
    hud.time.textContent = `${String(Math.floor(tenths / 600)).padStart(2, '0')}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
    hud.lastTime = tenths;
  }
  if (ts - hud.tick < 32) return;
  if (S.state.loop) showLoop();
  const elapsed = ts - hud.tick;
  hud.tick = ts;
  const peaks = S.services.audio?.meter?.();
  for (let i = 0; i < 2; i++) {
    const channel = hud.channels[i];
    const peak = i ? peaks?.r : peaks?.l;
    const db = peak > 0 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
    // Let brief transients stay readable, then release at 36 dB per second.
    if (db > channel.db) channel.hold = ts + 140;
    const level = Math.max(db, channel.db - 0.036 * Math.min(elapsed, Math.max(0, ts - channel.hold)));
    if (level === channel.db && channel.initialized) continue;
    channel.initialized = true;
    channel.db = level;
    const count = level <= -60 ? 0 : levels.filter(d => level >= d).length;
    if (channel.count !== count) {
      channel.lamps.forEach((lamp, j) => lamp.classList.toggle('on', j < count));
      channel.count = count;
    }
    channel.value.textContent = level <= -60 ? '−∞' : level.toFixed(1);
    channel.value.classList.toggle('picco', level >= -1);
    channel.value.classList.toggle('clip', level >= 0);
  }
  hud.paintLogo(bars, Math.max(peaks?.l || 0, peaks?.r || 0), elapsed, S.state.playing);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------------------------------------------------------------- the empty canvas (no project, no model, no view)

/** An open project in which nobody has written a version yet. */
function noNotes() {
  const { project, model } = S.state;
  return !!project && !model && !project.live && !project.versioni?.length && !api()?.demo;
}

let startPage = null;
/** The way in for a project without notes, above the outlined title. */
function showStart(on) {
  if (!on) return startPage?.hide();
  if (startPage) return startPage.show();
  if (!HAS_DOM || !document.body?.append) return;
  import('./idea-inizio.js').then(({ createStart }) => {
    startPage ||= createStart(S);
    emptyDirty = true;
  }).catch((err) => console.error('[app] inizio', err));
}

function drawEmpty() {
  if (!G || !emptyDirty) return;
  emptyDirty = false;
  G.clear();
  const proj = S.state.project;
  if (!proj) return;
  const cx = G.w / 2;
  const cy = G.h / 2;
  const start = noNotes();
  showStart(start);
  const title = String((proj.progetto && proj.progetto.title) || proj.p.split('/').pop()).toUpperCase();
  const size = Math.min(220, Math.max(64, G.w / Math.max(6, title.length * 0.62)));
  // The outline never runs past the edges, whatever the title.
  const fits = Math.max(8, Math.floor(G.w / (size * 0.47)));
  const drawn = title.length > fits ? `${title.slice(0, fits - 1).trimEnd()}…` : title;
  G.text(cx, start ? cy - 64 - size * 0.55 : cy - 10, drawn, { font: 'title', size, align: 'center', outline: 1, color: TOKENS.testo, alpha: 0.12 });
  let line;
  let color = TOKENS.grigio2;
  if (start) return;
  if (!S.state.model) {
    const open = (S.state.requests || []).some((r) => r.stato === 'aperta' && r.progetto === proj.p);
    if (proj.versioni?.length) line = session.opening ? '' : ui('NON RIESCO A LEGGERE QUESTA VERSIONE · ⌘K MENU', 'CANNOT READ THIS VERSION · ⌘K MENU');
    else if (open || proj.progetto?.schema==='roccia.project/1') {
      line = ui('IN ATTESA DELL’AI · LE PRIME NOTE APPARIRANNO QUI', 'WAITING FOR AI · THE FIRST NOTES WILL APPEAR HERE');
      color = TOKENS.blu;
    } else line = ui('NESSUNA VERSIONE · ⌘K MENU', 'NO VERSIONS · ⌘K MENU');
  } else if (!current) {
    const id = S.state.view;
    line = ui(`LA VISTA ${viewName(id)} NON C’È ANCORA · 1–3 PER LE ALTRE`, `${viewName(id)} VIEW NOT AVAILABLE · 1–3 TO SWITCH`);
  } else if (current.broken) {
    line = ui(`LA VISTA ${viewName(current.id)} SI È FERMATA · 1–3 PER LE ALTRE`, `${viewName(current.id)} VIEW STOPPED · 1–3 TO SWITCH`);
  }
  if (line) G.text(cx, cy + size * 0.42, line, { font: 'mono', size: 12, align: 'center', color, spacing: 2.4 });
}

// ---------------------------------------------------------------- frame loop and input

let lastTs = 0;

function frame(ts) {
  if (!running) return;
  const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
  lastTs = ts;
  let now = null;
  try {
    now = S.clock();
  } catch {
    now = null;
  }
  if (startPage?.visible && (S.state.model || !S.state.project || folder?.isShown())) {
    startPage.hide();
    emptyDirty = true;
  }
  if (folder?.isShown() || S.services.ideaOpen) {
    requestAnimationFrame(frame);
    return;
  }
  if (current && !current.broken && current.mod.frame && S.state.model) {
    try {
      current.mod.frame(now, dt);
      current.wheel?.frame();
    } catch (err) {
      current.broken = true;
      emptyDirty = true;
      console.error(`[app] frame ${current.id}`, err);
      toast(ui(`la vista ${viewName(current.id).toLowerCase()} si è fermata: ${err.message || err}`, `${viewName(current.id)} view stopped · ${err.message || err}`), 'errore');
    }
  } else {
    drawEmpty();
  }
  updatePosition(now, ts);
  requestAnimationFrame(frame);
}

function unlockAudio() {
  const a = S.services.audio;
  if (!a || a.stub) return;
  if (a.ctx && a.ctx.state === 'running') return;
  au('unlock');
}

function routePointer(ev) {
  if (S.state.voiceRec) return;
  if (!current || current.broken || !current.mod.pointer) return;
  try {
    current.mod.pointer(ev);
  } catch (err) {
    console.error(`[app] pointer ${current.id}`, err);
  }
}

function wireInput() {
  let lastX = 0;
  let lastY = 0;
  const send = (type, e, extra = {}) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const ev = {
      type, x, y, button: e.button ?? 0, buttons: e.buttons ?? 0,
      shift: !!e.shiftKey, alt: !!e.altKey, meta: !!(e.metaKey || e.ctrlKey), ctrl: !!e.ctrlKey,
      dx: x - lastX, dy: y - lastY, deltaX: 0, deltaY: 0, raw: e, ...extra,
    };
    lastX = x;
    lastY = y;
    routePointer(ev);
  };
  canvas.addEventListener('pointerdown', (e) => {
    unlockAudio();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch { /* synthetic event */ }
    send('down', e);
  });
  canvas.addEventListener('pointermove', (e) => send('move', e));
  canvas.addEventListener('pointerup', (e) => {
    send('up', e);
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch { /* not captured */ }
  });
  canvas.addEventListener('pointercancel', (e) => send('up', e));
  canvas.addEventListener('pointerleave', (e) => {
    send('leave', e);
    if (S.state.hover) S.set({ hover: null });
  });
  canvas.addEventListener('dblclick', (e) => {
    if (current?.id!=='tela' || e.button || S.state.voiceRec || placement?.state || telaTrial()) {
      return send('dblclick',e);
    }
    // Stop isolation first. It can restore a loop that predates the solo.
    S.services.ascolta?.stop();
    au('setLoop',null);
    au('setSolo',[]);
    S.set({loop:null,solo:[],selection:emptySelection(),quickSolo:false,pinnedRows:null,hover:null});
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    send('wheel', e, { dx: e.deltaX, dy: e.deltaY, deltaX: e.deltaX, deltaY: e.deltaY }); // pinch = ctrl + wheel
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if(current?.id==='tela') send('contextmenu',e);
  });

  window.addEventListener('keydown', onKey);
  window.addEventListener('pointerdown', unlockAudio, { capture: true });
  window.addEventListener('resize', () => {
    if (G) G.resize();
    emptyDirty = true;
    if (current && !current.broken && current.mod.resize) {
      try {
        current.mod.resize();
      } catch (err) {
        console.error(`[app] resize ${current.id}`, err);
      }
    }
  });
}

function isTyping(t) {
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
}

export function hasOpenSong() { return !!(S.state.project || S.state.model || S.state.voiceRec || S.services.ideaOpen || session.removing); }

function onKey(e) {
  if (document.body.classList.contains("showcase")) return;
  unlockAudio();
  if (S.state.voiceRec) {
    if ([' ', 'r', 'R', 'Escape'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) e.key === 'Escape' ? cancelVoice() : actions.voice();
    }
    return;
  }
  if (document.querySelector?.('dialog[open]')) return;
  if (palette && palette.isOpen()) return; // the palette handles its own keys
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key || '';
  if (keysEl && !keysEl.hidden && (k === 'Escape' || k === '?')) {
    e.preventDefault();
    actions.toggleKeys(false);
    return;
  }
  if (mod && k.toLowerCase() === 'k') {
    e.preventDefault();
    actions.palette();
    return;
  }
  if (isTyping(e.target) && e.target.type !== 'range') return;
  if (e.target?.type === 'range' && k.startsWith('Arrow')) return;
  if (placement?.state && e.target?.tagName === 'BUTTON' && e.target.closest('.posa') && ['Enter',' '].includes(k)) return;
  if (e.target?.tagName === 'BUTTON' && k === 'Enter' && e.target.closest('#pannello, #claude, .vocal-actions, #alto, #basso')) return;
  if (folder && folder.isShown()) {
    if (k === 'Escape' && S.state.project) {
      e.preventDefault();
      folder.hide();
    }
    return;
  }
  if (placement?.key(e)) {
    e.preventDefault();
    return;
  }
  // Without notes there is no grid to walk: Tab, Space and Enter belong to the buttons.
  if (startPage?.visible && (k === 'Tab' || (e.target?.tagName === 'BUTTON' && [' ', 'Enter'].includes(k)))) return;
  // An unready draft or a comparison leaves Tab to native focus traversal.
  // Never send it to the global Library shortcut, which discards the trial.
  if (placement?.state && k === 'Tab') return;
  if (current?.wheel?.key(e)) { e.preventDefault(); return; }
  if (current && !current.broken && current.mod.key) {
    try {
      if (current.mod.key(e) === true) {
        e.preventDefault();
        return;
      }
    } catch (err) {
      console.error(`[app] key ${current.id}`, err);
    }
  }
  // A phrase or a moved onset temporarily owns the canvas. The previous
  // selection may still contain every line, even though its controls are gone.
  if (telaTrial()) {
    const edits = mod ? ['y', 's'].includes(k.toLowerCase()) :
      !e.altKey && (['m','s','l','r'].includes(k.toLowerCase()) || (e.shiftKey && k === ' '));
    if (edits) {
      e.preventDefault();
      if (!e.repeat) explainTrial();
      return;
    }
  }
  if (mod && k.toLowerCase() === 's') {
    e.preventDefault();
    actions.save();
    return;
  }
  if (mod && k.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) actions.redo();
    else actions.undo();
    return;
  }
  if (mod && k.toLowerCase() === 'y') {
    e.preventDefault();
    actions.redo();
    return;
  }
  if (mod || (e.altKey && k !== '?')) return; // leave the browser's own shortcuts alone
  if (e.repeat && k !== 'ArrowLeft' && k !== 'ArrowRight') return;
  const sel = S.state.selection || emptySelection();
  switch (k) {
    case '?':
      e.preventDefault();
      actions.toggleKeys();
      break;
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      // A row isolated for listening must never be erased by Backspace.
      if (S.state.view==='tela' && !S.state.quickSolo) {
        const single=sel.tracks?.length===1 && S.state.model?.byId.get(sel.tracks[0]);
        if (sel.hits?.length || single?.kind==='stem' && ['voce','vocals'].includes(single.bus)) actions.removeSelectedHits();
      }
      break;
    case ' ':
      e.preventDefault();
      if (e.shiftKey && S.state.view === 'tela') actions.listenSelection();
      else actions.togglePlay();
      break;
    case '1': case '2': case '3':
      actions.openView(Object.keys(VIEW_INFO).find((v) => VIEW_INFO[v].tasto === k));
      break;
    case 'r': case 'R':
      if (!e.repeat) actions.voice();
      break;
    case 'Tab':
      e.preventDefault();
      actions.openView('costellazione', { track: sel.tracks[0] || (sel.cell && sel.cell.track) || null });
      break;
    case 'Escape':
      if (!selectionEmpty(sel)) actions.select(emptySelection());
      else if (S.state.view !== 'tela') actions.openView('tela');
      break;
    case 'l': case 'L':
      actions.toggleLoop();
      break;
    case 'm': case 'M':
      if (!actions.pauseSelectedHits()) actions.toggleMute();
      break;
    case 's': case 'S':
      actions.toggleSolo();
      break;
    case 'ArrowLeft':
      e.preventDefault();
      actions.moveBar(-1);
      break;
    case 'ArrowRight':
      e.preventDefault();
      actions.moveBar(1);
      break;
    default:
  }
}

// ---------------------------------------------------------------- audio and midi (lazy, guarded)

function loadAudio() {
  return import('./audio.js')
    .then((m) => {
      if (!m || typeof m.createAudio !== 'function') throw new Error(ui('audio.js non esporta createAudio', 'audio.js does not export createAudio'));
      return m.createAudio(S);
    })
    .then((a) => {
      if (!a) return;
      S.services.audio = a;
      S.services.ascolta = createAscolta(S);
      dock?.refresh();
      if (S.state.model) {
        try {
          if (a.setMode) a.setMode(S.state.mode);
          const p = a.load && a.load(S.state.model);
          S.services.syncMonitorMix?.();
          if (p && typeof p.catch === 'function') p.catch((err) => toast(`audio: ${err.message || err}`, 'errore'));
        } catch (err) {
          console.error('[app] audio.load', err);
        }
      }
    })
    .catch((err) => {
      audioNote = ui('audio non disponibile: lo studio disegna ma non suona', 'Audio unavailable · Studio can display the song but cannot play it');
      console.info('[app] audio.js:', (err && err.message) || err);
    });
}

function loadMidi() {
  import('./midi.js')
    .then((m) => {
      const make = m && (m.createMidi || (m.default && m.default.createMidi));
      return typeof make === 'function' ? make(S) : null;
    })
    .then((x) => {
      if (x) S.services.midi = x;
    })
    .catch(() => { /* no MIDI: fine */ });
}

// ---------------------------------------------------------------- boot

function applyStatus(st) {
  if (!st) return;
  if (st.avviato_da !== undefined) session.avviatoDa = st.avviato_da;
  const patch = { folder: st.cartella || null };
  if (st.mcp !== undefined) patch.library = st.mcp;
  if (st.capacita) patch.caps = st.capacita;
  S.set(patch);
  const c = st.cartella || {};
  setStatus({ browser: c.configurata && c.esiste ? 'ok' : 'attesa' });
  if (st.avviato_da === 'mcp') markClaude();
}

export function folderReady() {
  const c = S.state.folder;
  return !!(c && c.configurata && c.esiste);
}

async function afterFolder() {
  const {attach}=await import('./archive-store.js?v=8cf9e9e43a0620');
  const backend=api(), workspace=backend?.reviewDirectory;
  if(!workspace||backend.demo)attach(null);
  else {
    const {roots}=await import('./review-roots.js?v=8cf9e9e43a0620');
    const nested=await roots(workspace).catch(()=>null);
    const paired=nested?.vision?null:await backend.pairedVision?.(workspace).catch(()=>null);
    if(api()===backend&&backend.reviewDirectory===workspace)attach(workspace,paired);
  }
  try {
    applyStatus(await api().status());
  } catch { /* keep the last one */ }
  if (session.ready) {
    // entering again (e.g. after CAMBIA CARTELLA): forget the piece of the previous folder
    ++projectLoad;
    resetProject(null);
    S.set({ requests: [], jobs: [] });
  }
  if (!folderReady()) {
    if (folder) folder.showFolder();
    return;
  }
  if (api().visionOnly) {
    stopWatch?.();stopWatch=null;session.ready=true;session.idea=null;
    S.set({projects:[],archivedProjects:[]});folder?.showProjects(null);return;
  }
  let st = {};
  try {
    st = (await api().getState()) || {};
  } catch { /* first run */ }
  session.stato = st && typeof st === 'object' ? st : {};
  session.tenute = { ...(session.stato.tenute || {}) };
  session.rifiutate = { ...(session.stato.rifiutate || {}) };
  session.ready = true;
  watchLinks();
  if (stopWatch) stopWatch();
  await refreshRequests();
  await refreshProjects();
  stopWatch = api().watch(onFiles);
  if (S.state.caps.render) startJobsPoll();
  const idea = session.idea;
  session.idea = null;
  if (idea) {
    await actions.openProject(idea);
    if (S.state.project?.p === idea) return actions.recordIdea();
  }
  const last = session.stato.progetto;
  if (last && (S.state.projects || []).some((p) => p.p === last)) {
    await actions.openProject(last, session.stato.versione, { restore: true });
    const v = session.stato.vista;
    const sel = session.stato.selezione;
    if (sel && S.state.model) actions.select(selectionFromFile(sel, S.state.model));
    if (v && v !== S.state.view && views[v]) await actions.openView(v);
    folder?.showProjects();
  } else if (folder) {
    folder.showProjects();
  }
}

export async function boot(temporaryApi = null) {
  canvas = document.getElementById('tela');
  panelEl = document.getElementById('pannello');
  G = createGlyphs(canvas);
  G.resize();
  S.services.actions = actions;
  S.services.views = views;
  S.services.audio = stubAudio();
  keysEl = document.getElementById('tasti');
  if (!keysEl && document.body && document.createElement) {
    keysEl = document.createElement('div');
    keysEl.id = 'tasti';
    document.body.appendChild(keysEl);
  }
  if (keysEl) {
    keysEl.hidden = true;
    if (keysEl.addEventListener) keysEl.addEventListener('click', e => {
      if (e.target === keysEl || e.target.closest?.('.pal-close')) actions.toggleKeys(false);
    });
  }
  // Backdrop clicks target the dialog itself. Dragging from an editor
  // out to the backdrop must never discard the work in progress.
  let outside = null;
  const onGlass = e => {
    if (!e.target.matches?.('dialog[open]')) return false;
    const r = e.target.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.addEventListener('pointerdown', e => { outside = onGlass(e) ? e.target : null; }, true);
  document.addEventListener('click', e => {
    if (outside === e.target && onGlass(e) && !e.target.matches('[aria-busy=true]')) {
      if (e.target.classList.contains('idea-voce')) e.target.querySelector('.iv-chiudi')?.click();
      else e.target.close();
    }
    outside = null;
  }, true);
  buildHud();
  S.on('toast', (t) => t && toast(t.testo, t.tipo));
  S.on('change', (keys) => {
    if (keys.some((k) => ['model', 'project', 'version', 'dirty', 'base', 'status', 'diff', 'mode', 'liveClaude', 'voiceRec'].includes(k))) renderTop();
    if (keys.some((k) => ['hints', 'playing', 'mode', 'loop', 'model', 'ascolta'].includes(k))) renderBottom();
    if (keys.includes('view')) renderViews();
    if (keys.some(k => ['voiceRec', 'voiceDrafts', 'model', 'view'].includes(k))) renderVoice();
    if (keys.some((k) => ['project', 'version', 'view', 'selection', 'playing', 'mode', 'loop'].includes(k))) persistSoon();
    if (keys.some((k) => ['project', 'model', 'requests', 'view'].includes(k))) emptyDirty = true;
  });
  S.on('transport', () => persistSoon());
  S.on('monitorChanged', persistSoon);
  S.on('monitorEdited',()=>{
    hist.monitorDirty=true;
    hist.monitorRev=(hist.monitorRev||0)+1;
    queueMicrotask(rememberEdit);
  });
  renderTop();
  renderBottom();
  renderVoice();
  wireInput();
  window.addEventListener('popstate', (event) => {
    if (session.removing || S.services.ideaOpen || S.state.voiceRec) return;
    if (!S.state.project) return;
    if (!event.state?.studioView) return actions.showProjects();
    if (event.state?.studioView && folder?.isShown()) folder.hide();
    if (current?.id==='scolpisci' && current.mod.editing) {
      current.mod.commitForSave?.();
      if (current?.mod.editing) return;
    }
    const id = event.state?.studioView;
    if (!views[id] || current?.id === id || S.state.voiceRec) return;
    mountView(id);
    persistSoon();
  });
  if (!temporaryApi) document.addEventListener('visibilitychange',()=>{
    if(document.hidden) draft?.flush();
  });
  if (!temporaryApi) window.addEventListener('beforeunload', (event) => {
    draft?.flush();
    if (session.trashing || S.state.dirty || S.state.voiceRec || voiceWrite || S.services.midi?.pending?.length || S.services.hasAudioDraft?.() || S.services.ideaUnsaved?.()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  requestAnimationFrame(frame);
  const audioReady = loadAudio();
  if (!temporaryApi) loadMidi();
  const viewsReady = loadViews();

  if (!temporaryApi) session.idea = takeIdea();
  let a;
  try {
    a = temporaryApi || await connect();
  } catch (err) {
    toast(ui(`lo studio non parte: ${err.message || err}`, `Cannot start Studio · ${err.message || err}`), 'errore');
    return;
  }
  S.services.api = a;
  S.set({ backend: a.mode, caps: a.caps || {} });
  if (a.health) a.health((ok) => setStatus({ browser: ok ? (folderReady() ? 'ok' : 'attesa') : 'errore' }));
  if (a.note) toast(a.note, 'info');
  applyStatus(a.first || (await a.status().catch(() => null)));

  const els = {
    claude: document.getElementById('claude'),
    palette: document.getElementById('palette'),
    avvio: document.getElementById('avvio'),
  };
  try {
    claudePanel = initClaude({ store: S, actions, el: els.claude });
  } catch (err) {
    console.error('[app] pannello AI', err);
  }
  try {
    palette = initPalette({ store: S, actions, el: els.palette, views, viewInfo: VIEW_INFO });
  } catch (err) {
    console.error('[app] palette', err);
  }
  try {
    folder = initFolder({ store: S, actions, el: els.avvio });
  } catch (err) {
    console.error('[app] schermata cartella', err);
  }
  try {
    dock = initDock({ store: S, actions, panel: panelEl });
  } catch (err) {
    console.error('[app] dock', err);
  }

  await viewsReady;
  if (temporaryApi) await audioReady;
  mountView(views.tela ? 'tela' : Object.keys(views)[0] || 'tela');
  if (!folderReady()) {
    if (folder) folder.showFolder();
    return;
  }
  await afterFolder();
}

/** Stop the frame loop and every timer (tests). */
export function shutdown() {
  clearTimeout(reloadRetry);
  closeDraft();
  waiting=null; clearTimeout(retryUpdate);
  current?.wheel?.destroy();
  placement?.close();
  running = false;
  ++linkRun; clearTimeout(linkTimer);
  S.services.voiceRecorder?.destroy();
  S.services.ascolta?.stop();
  if (stopWatch) stopWatch();
  stopWatch = null;
  clearTimeout(jobsTimer);
  jobsTimer = null;
  clearTimeout(persistTimer);
  for (const t of toastTimers) clearTimeout(t);
  toastTimers.clear();
  if (folder) folder.hide();
  if (claudePanel && claudePanel.stop) claudePanel.stop();
  if (dock) dock.stop();
  startPage?.remove();
  startPage = null;
  S.services.stopKnobs?.();
}

if (HAS_DOM && !globalThis.__ROCCIA_NO_BOOT__) {
  boot().catch((err) => {
    console.error('[app] boot', err);
    toast(ui(`errore all’avvio: ${err.message || err}`, `Startup error · ${err.message || err}`), 'errore');
  });
}

export default { boot, actions, shutdown };
