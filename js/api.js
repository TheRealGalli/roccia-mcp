import {roots as reviewRoots} from './review-roots.js?v=6111b412263f8c';
import { language, t } from './lingua.js';
import { archiveIndex, markArchived } from './cestino-progetti.js';
// Roccia MCP: one interface, two backends (contract §7.4).
//
// connect() → api. api.mode is 'server' when the page was opened by the studio server with its key (?k=…), else
// 'cartella' (File System Access: local catalog, effects, and light validation in the browser).
// Production renders can be requested separately from the local CLI. Every method returns the JSON answer of the matching route of contract §5, unchanged
// (e.g. listProjects() → {progetti}, searchSounds() → {risultati, totale}); readFile/readSound → ArrayBuffer.
// Paths: the routes take paths relative to the studio FOLDER, while Version.file, render.mix/stems/report, parti and
// the `file` of recordings and sculpts are relative to the PROJECT. So readJSON/readText/readFile take (rel, p):
// with p given they join `${p}/${rel}` themselves, e.g. readJSON(v.file, project.p); without p, rel is from the folder.
// Errors are ApiError {message, status, body, codice, errori}. codice 'senza_mcp' = needs the MCP server.
//
// The registro: the server (and the folder backend) write the "versione" lines; this module also logs
// "nuovo_brano", "registrazione", "render" and "scolpisci" after newProject/saveRecording/render/sculpt succeed,
// so callers must NOT log those again. Ideas by voice are logged by each backend. "tieni" and "rifiuta" are logged by app.js.
//
// Ideas by voice (references/idea-N.wav, never part of the music): saveIdea(p, wav, click) → {n, file, durata_s},
// listIdeas(p) → {idee}, listenIdea(p, n, {bpm, tonalita, signal, onState}) → {n, analisi, stile} (null in folder mode until
// the AI has listened), draftIdea(p, n, {genere, bpm, tonalita, ruoli}) → {versione, bozza}, server only.
//
// watch(cb) calls cb(changedPaths, {reset}) — reset: true for a new baseline or after a restart.
//
// Extras besides the contract: api.health(fn) (fn(ok, err) after every call: is the backend answering?),
// api.first (the first /api/stato answer), api.note (why server mode was not used, if so), api.watchProject(p).

import { folderDraft } from './bozza.js';
import { importMethods } from './import-files.js';
import { bindReviews, bindWorkspace } from './studio-locale.js';
import { localLibrary, mergeLibrary, personalIndex, personalRef } from './libreria-locale.js';
import { nextVersionName, sortVersionNames, clone, VELOCITY } from './model.js';

const BUNDLED_INDEX = 'motore/libreria.json';
const LIVE_FILE = 'arrangements/live.json';
const WATCH_MS = 350;
const DRAFT_MS = 160;

// Serial polling. On returning from another window, catch up immediately,
// including when a slower read was still outstanding at the time.
function watchChanges(tick, period) {
  let stopped=false, busy=false, again=false, timer;
  const cancelled=()=>stopped;
  async function run() {
    if (stopped) return;
    if (busy) { again=true; return; }
    clearTimeout(timer);
    busy=true;
    try { await tick(cancelled); }
    finally {
      busy=false;
      if (!stopped) timer=setTimeout(run,again ? 0 : period());
      again=false;
    }
  }
  const visible=()=>{ if (!globalThis.document?.hidden) run(); };
  globalThis.document?.addEventListener?.('visibilitychange',visible);
  run();
  return ()=>{
    stopped=true;
    clearTimeout(timer);
    globalThis.document?.removeEventListener?.('visibilitychange',visible);
  };
}
const KEY_STORE = 'roccia.studio.key';
export const SENZA_MCP = t("collega l'MCP: apri lo studio con «roccia-mcp studio»", 'Connect MCP by starting Studio with “roccia-mcp studio”.');
const AUDIO_EXT = /\.(wav|flac|mp3|ogg|aif|aiff|m4a)$/i;
const IDEA_FILE = /^idea-([1-9]\d{0,5})\.(?:wav|json|click\.json)$/;
const SKIP_DIRS = new Set(['.studio', 'interfaccia', 'node_modules']);

export class ApiError extends Error {
  constructor(message, status = 0, body = null, codice = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.codice = codice || (body && body.codice) || null;
    this.errori = (body && body.errori) || null;
  }
}

/** Local time without milliseconds or zone, like the Python side: 2026-12-20T15:30:12. */
export function isoNow(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Same rule as engine.project.slugify. */
export function slugify(name) {
  const s = String(name || '')
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return s || 'project';
}

function cleanRel(rel) {
  const segs = String(rel || '').split('/').filter((s) => s && s !== '.');
  if (String(rel || '').startsWith('/') || segs.includes('..')) throw new ApiError(t('percorso non valido','Invalid path.'), 400);
  return segs;
}

const join = (rel, p) => (p ? `${String(p).replace(/\/+$/, '')}/${String(rel).replace(/^\/+/, '')}` : rel);

/** Log what the routes do not log themselves (see the header). Both backends get the same wrapper. */
function withLog(api) {
  const logged = (name, entry) => {
    const fn = api[name];
    api[name] = async (...args) => {
      const res = await fn(...args);
      try {
        await api.log(entry(res, ...args));
      } catch { /* the registro is best effort */ }
      return res;
    };
  };
  logged('newProject', (res, o = {}) => ({ azione: 'nuovo_brano', progetto: res && res.p, inizio: o.inizio || null, idea: o.idea || null }));
  logged('saveRecording', (res, p, nome, wav, capture) => ({
    azione: 'registrazione', progetto: p, nome: nome || null, file: res?.file, durata_s: res?.durata_s, capture,
  }));
  logged('render', (job, p, versione) => ({ azione: 'render', progetto: p, versione, lavoro: job && job.id }));
  logged('sculpt', (job, p, o = {}) => ({ azione: 'scolpisci', progetto: p, ref: o.ref, effetto: o.effetto, nome: o.nome, lavoro: job && job.id }));
  return api;
}

function query(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** The key from ?k= (kept in sessionStorage, removed from the address), else the one kept earlier. */
export function takeKey() {
  if (typeof window === 'undefined' || typeof location === 'undefined') return null;
  let key = null;
  try {
    const url = new URL(location.href);
    key = url.searchParams.get('k');
    if (key) {
      try {
        sessionStorage.setItem(KEY_STORE, key);
      } catch { /* private mode: keep it in memory only */ }
      url.searchParams.delete('k');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      return key;
    }
  } catch { /* odd URL */ }
  try {
    return sessionStorage.getItem(KEY_STORE);
  } catch {
    return null;
  }
}

const PROJECT_PATH = /^[^/\\]+(?:\/[^/\\]+){0,4}$/;

/** `?idea=progetti/<slug>`: the AI hands out a link that opens that project on the voice recorder. Read once and
 * removed from the address like the key, so a reload goes back to the usual entrance. */
export function takeIdea() {
  if (typeof window === 'undefined' || typeof location === 'undefined') return null;
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has('idea')) return null;
    const p = url.searchParams.get('idea');
    url.searchParams.delete('idea');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    return PROJECT_PATH.test(p) && !p.split('/').some((s) => s === '..' || s.startsWith('.')) ? p : null;
  } catch {
    return null;
  }
}

export async function connect() {
  // The public portal is never an HTTP client of the local Studio server.
  const portal = !!globalThis.document?.querySelector?.('meta[name="roccia-portal"]');
  const key = portal || globalThis.location?.protocol === 'file:' ? null : takeKey();
  let note = null;
  if (key) {
    const api = serverApi(key);
    try {
      const st = await api.status();
      api.first = st;
      api.caps = st.capacita || {};
      return withLog(api);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        try {
          sessionStorage.removeItem(KEY_STORE);
        } catch { /* ignore */ }
        note = t('la chiave dello studio è scaduta: riapri il link che stampa il terminale o che ti dà l’AI','Your Studio key expired. Reopen the link from your terminal or AI.');
      } else {
        note = t('il server dello studio non risponde: uso la cartella dal browser','The Studio server is unreachable. Using the folder through your browser.');
      }
    }
  } else if (!portal && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
    note = t('senza la chiave dello studio: apri il link che stampa «roccia-mcp studio» o che ti dà l’AI','Studio key missing. Open the link from “roccia-mcp studio” or your AI.');
  }
  const api = folderApi(null, null, portal);
  await api.init();
  api.note = api.note || note;
  return withLog(api);
}

// ================================================================ server backend (contract §5)

export function serverApi(key, base = '') {
  const healthFns = new Set();
  const health = (ok, err) => {
    for (const fn of healthFns) {
      try {
        fn(ok, err);
      } catch { /* listener */ }
    }
  };

  async function req(method, path, { q, body, as = 'json', type } = {}) {
    const headers = { 'X-Roccia-Key': key };
    let payload;
    if (body !== undefined) {
      const binary = body instanceof ArrayBuffer || ArrayBuffer.isView(body) || (typeof Blob !== 'undefined' && body instanceof Blob);
      if (binary) {
        headers['Content-Type'] = type || 'application/octet-stream';
        payload = body;
      } else {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
    }
    let res;
    try {
      res = await fetch(base + path + query(q), { method, headers, body: payload, cache: 'no-store' });
    } catch (err) {
      health(false, err);
      throw new ApiError(t('lo studio non risponde (il server è chiuso?)','Studio is not responding. Is the server running?'), 0, null, 'rete');
    }
    health(true);
    if (!res.ok) {
      let j = null;
      try {
        j = await res.json();
      } catch { /* not JSON */ }
      throw new ApiError((j && j.errore) || t('errore ','error ')+res.status, res.status, j);
    }
    if (as === 'buffer') return res.arrayBuffer();
    if (as === 'text') return res.text();
    if (res.status === 204) return null;
    return res.json();
  }

  let watching=false;
  const api = {
    mode: 'server',
    caps: {},
    first: null,
    note: null,
    health(fn) {
      healthFns.add(fn);
      return () => healthFns.delete(fn);
    },
    status: () => req('GET', '/api/stato'),
    setupFolder: (o) => req('POST', '/api/cartella', { body: o }),
    trashProject: ({p,titolo,creato,modificato,versioni}) =>
      req('POST','/api/cestino-progetti',{body:{p,titolo,creato,modificato,versioni}}),
    listProjects: () => req('GET', '/api/progetti'),
    getProject: (p) => req('GET', '/api/progetto', { q: { p } }),
    masterAuditions: (p,version) => req('GET','/api/prove-master',{q:{p,version}}).then(r=>r.manifest),
    masterAudio: (p,version,preview,key) => req('GET','/api/prove-master',{q:{p,version,preview,key},as:'buffer'}),
    readJSON: (rel, p) => req('GET', '/api/file', { q: { p: join(rel, p) } }),
    readText: (rel, p) => req('GET', '/api/file', { q: { p: join(rel, p) }, as: 'text' }),
    readFile: (rel, p) => req('GET', '/api/file', { q: { p: join(rel, p) }, as: 'buffer' }),
    readSound: (ref, p) => req('GET', '/api/suono', { q: { ref, p }, as: 'buffer' }),
    wave: (ref, p, hop_ms = 10) => req('GET', '/api/onda', { q: { ref, p, hop_ms } }),
    propose: (p, o) => req('POST', '/api/proposta', { body: { ...o, p } }),
    saveVersion: (p, { da, arrangement, modifiche, lavoro, modificato, new_variant }) =>
      req('POST', '/api/versione', { body: { p, da, arrangement, modifiche, lavoro, modificato, new_variant } }),
    finalize: (p, final, plan) => req('POST', '/api/finale', {body: {p,final,base:plan?.base,
      apply:!!plan,preview_id:plan?.preview_id}}),
    validate: (p, arrangement) => req('POST', '/api/valida', { body: { p, arrangement } }),
    newProject: (o) => req('POST', '/api/progetti', { body: { ...o, language } }),
    requests: () => req('GET', '/api/richieste'),
    addRequest: (o) => req('POST', '/api/richieste', { body: o }),
    updateRequest: (id, patch) => req('PATCH', '/api/richieste', { body: { ...patch, id } }),
    draftSlot(p,versione) {
      return {
        read:()=>req('GET','/api/bozza',{q:{p,versione}}).then(r=>r.bozza),
        write:(precedente,bozza)=>req('PUT','/api/bozza',{body:{p,versione,precedente,bozza}}),
      };
    },
    getState: () => req('GET', '/api/stato-studio'),
    putState: (s) => req('PUT', '/api/stato-studio', { body: s }),
    log: (entry) => req('POST', '/api/registro', { body: entry }),
    saveRecording: (p, nome, wav, capture) => req('POST', '/api/registrazione', { q: { p, nome, capture: JSON.stringify(capture) }, body: wav, type: 'audio/wav' }),
    saveIdea: (p, wav, click) => req('POST', '/api/idea', { q: { p, click: click ? JSON.stringify(click) : null }, body: wav, type: 'audio/wav' }),
    listIdeas: (p) => req('GET', '/api/idee', { q: { p } }),
    draftIdea: (p, n, { genere, bpm, tonalita, ruoli } = {}) => req('POST', '/api/idea/bozza', { body: { p, n, genere, bpm, tonalita, ruoli } }),
    async listenIdea(p, n, { bpm, tonalita, signal, onState, pause = 450 } = {}) {
      let job = await req('POST', '/api/idea/ascolta', { body: { p, n, bpm, tonalita } });
      const { id } = job;
      for (let k = 0, missed = 0; ; k++) {
        if (signal?.aborted) return null;
        if (job?.stato === 'fatto') return job.risultato;
        onState?.(job?.stato);
        if (!id || !job || job.stato === 'errore') {
          throw new ApiError(job?.errore || t('L’ascolto si è interrotto. La registrazione è salva.','Playback stopped. Your recording is safe.'), 422, null, 'ascolto');
        }
        await new Promise((resolve) => setTimeout(resolve, k < 6 ? pause : pause * 3));
        try {
          const { lavori } = await req('GET', '/api/lavori');
          job = lavori?.find((j) => j.id === id);
          missed = 0;
        } catch (err) {
          if (++missed > 3) throw err;       // one lost poll does not lose the listening
        }
      }
    },
    searchSounds: (q) => req('GET', '/api/suoni', { q: typeof q === 'string' ? { q } : q }),
    soundMap: (q) => req('GET', '/api/suoni/mappa', { q: typeof q === 'string' ? { q } : q }),
    similar: (ref, n = 12) => req('GET', '/api/suoni/simili', { q: { ref, limite: n } }),
    categories: () => req('GET', '/api/suoni/categorie'),
    timbre: body => req('POST', '/api/timbro', { body }),
    sculpt: (p, o) => req('POST', '/api/scolpisci', { body: { ...o, p } }),
    render: (p, versione) => req('POST', '/api/render', { body: { p, versione } }),
    exportMix: (p, versione) => req('POST', '/api/esporta', { body: { p, versione } }),
    jobs: () => req('GET', '/api/lavori',{q:{senza_idee:1}}),
    copyInterface: () => req('POST', '/api/interfaccia/copia'),
    watchProject(p) { watching=!!p; },

    /** Use one outstanding request at a time, including on a slow filesystem. */
    watch(cb, every = WATCH_MS) {
      let token = null;
      const tick = async stopped => {
        try {
          const r = await req('GET', '/api/cambiamenti', { q: token ? { dopo: token } : {} });
          if (stopped()) return;
          const first = token === null;
          token = r.token ?? token;
          if (r.reset || first) cb(r.cambiati || [], { reset: true });
          else if (r.cambiati && r.cambiati.length) cb(r.cambiati, { reset: false });
        } catch { /* health() reports it; keep polling */ }
      };
      return watchChanges(tick,()=>watching && every===WATCH_MS && !globalThis.document?.hidden ? 220 : every);
    },
  };
  // A development tab can be open before new packs were installed. Read the
  // same catalog as the standalone app, leaving the server routes as fallback.
  let bundled, bank, lastPersonal, picked, libraryRun = 0, baseChanged = true;
  const server = { ...api };
  const optionalIndex = path => api.readJSON(path).catch(err => {
    if (err.status === 404) return null;
    throw err; // keep the last consistent bank while offline or during a rewrite
  });
  api.refreshLibrary = async (changed = []) => {
    const run = ++libraryRun;
    if (changed.includes(BUNDLED_INDEX)) baseChanged = true;
    const reloadBase = baseChanged || bundled === undefined;
    const [base, extra] = await Promise.all([
      reloadBase ? optionalIndex(BUNDLED_INDEX) : bundled, optionalIndex(personalIndex),
    ]);
    if (run !== libraryRun) return false;
    const signature = JSON.stringify(extra);
    if (!reloadBase && lastPersonal === signature) return false;
    const next = mergeLibrary(base, extra);
    bundled = base;
    baseChanged = false;
    bank = next;
    lastPersonal = signature;
    if (bank.size) api.caps = { ...api.caps, libreria: true };
    return true;
  };
  api.soundInfo = ref => ref && bank?.lookup(ref);
  api.readSound = (ref, p) => {
    const file = bank?.lookup(ref)?.file;
    return file && AUDIO_EXT.test(file) ? api.readFile(file) : server.readSound(ref, p);
  };
  // A checkout without libreria.json still has the server's SQLite packs.
  // Show personal metadata first and collapse any matching registered alias.
  async function results(q, method, field, fallback, limit) {
    if (bundled || q?.personali) return bank?.[method](q) || { [field]: [], totale: 0 };
    const remote = await fallback(q);
    if (!bank?.size) return remote;
    const local = bank[method](q);
    const shown = new Set(local[field].map(s => s.ref));
    const rest = remote[field].filter(s => !shown.has(bank.lookup(s.ref)?.ref));
    return { ...remote, [field]: [...local[field], ...rest].slice(0, q?.limite || limit),
      totale: remote.totale + local.totale - (remote[field].length - rest.length) };
  }
  api.searchSounds = q => results(q,'search','risultati',server.searchSounds,60);
  api.soundMap = q => results(q,'map','punti',server.soundMap,400);
  api.categories = async () => bundled ? bank.categories() : server.categories();
  api.similar = async (ref,n) => bundled || bank?.lookup(ref) ? bank.similar(ref,n) : server.similar(ref,n);
  async function writableStudio() {
    if (!window.showDirectoryPicker) throw new Error(t('Apri in Chrome per salvare nella cartella.','Open in Chrome to save to the folder.'));
    const chosen = picked || await audioDirectory(await window.showDirectoryPicker({mode:'readwrite', id:'roccia-studio'}));
    const status = await api.status();
    const folder = status.cartella;
    if (chosen.name !== (folder.nome || folder.path?.split('/').pop())) throw new Error(t('Scegli la cartella di Roccia MCP aperta.','Choose the current Roccia MCP folder.'));
    await chosen.getDirectoryHandle('progetti');
    await chosen.getDirectoryHandle('.studio');
    picked = chosen;
    return chosen;
  }
  Object.assign(api, importMethods(() => !!picked, writableStudio, () => api.refreshLibrary(), slugify));
  api.moveVersion = async (p,nome,modificato,ripristina=false) => {
    try { return await req('POST','/api/cestino',{body:{p,nome,modificato,ripristina}}); }
    catch (err) {
      if (err.status !== 404 || !window.showDirectoryPicker) throw err;
      return folderApi(await writableStudio(),bank).moveVersion(p,nome,modificato,ripristina);
    }
  };
  api.renameProject = async (p, title, previous) => {
    try { return await req('POST', '/api/titolo', {body:{p,title,previous}}); }
    catch (err) {
      // A server already running before this update can still serve the new UI.
      if (err.status !== 404 || !window.showDirectoryPicker) throw err;
      return folderApi(await writableStudio(), bank).renameProject(p,title,previous);
    }
  };
  api.saveProcessed = async (...args) => {
    const dir = await writableStudio();
    const local = folderApi(dir, bank);
    return local.saveProcessed(...args);
  };
  bindReviews(api,ApiError,{post:(path,body)=>req('POST',path,{body})});
  const identify=bindWorkspace(api);
  api.status=async()=>{
    const result=await server.status();
    await identify(result.cartella?.path || null);
    return result;
  };
  const setup = api.setupFolder;
  api.setupFolder = async options => {
    const result = await setup(options);
    await identify(result.cartella?.path || null);
    ++libraryRun;
    bundled = bank = lastPersonal = picked = undefined;
    return result;
  };
  return api;
}

// ================================================================ folder backend (File System Access)

const DB = 'roccia-studio';
const STORE = 'handles';

function idbOpen() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idb(mode, fn) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const r = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    tx.onerror = () => reject(tx.error);
  });
}

const LEGGIMI = t(`# Roccia MCP

Questa è la cartella della tua musica: la vedono il browser (lo studio) e l’AI con accesso alla cartella.

- progetti/    un brano per cartella: versioni (arrangements/vN.json), parti, render, note
- suoni-miei/  i tuoi suoni: l’AI li registra nella libreria dopo averti chiesto la licenza
- motore/      codice, ambiente Python e indice della libreria
- Roccia MCP.html    interfaccia locale
- .studio/     i file dello studio: cosa stai guardando, le richieste all’AI, il registro

Puoi spostare e rinominare i brani. Lo Studio li ritrova da solo.
`, `# Roccia MCP

Studio in your browser and your AI can use this music folder when you grant access.

- progetti/    one folder per song, with versions (arrangements/vN.json), parts, renders and notes
- suoni-miei/  your sounds, added to the library after your AI checks the license with you
- motore/      code, Python environment and library index
- Roccia MCP.html    local interface
- .studio/     your current Studio selection, AI requests and activity log

Studio can find songs you move or rename within the projects folder.
`);

const NOTES_TEMPLATE = (title, genre, bpm, key) => {
  const details = [genre, bpm ? bpm + ' BPM' : '', key].filter(Boolean).join(' · ');
  return '# ' + title + '\n' + (details ? '\n' + details + '\n' : '');
};

const STARTER_KIT = {
  kick: { file: 'starter:drums/kick/roccia-hardtekk-kick-hard-g1', root_midi: 31.0, role: 'kick' },
  snare: { file: 'starter:drums/snare/karoryfer-frankensnare-sn-vl6-rr1', root_midi: null, role: 'snare' },
  hat: { file: 'starter:drums/hat-closed/renoise-forum-cc0-sample17-clsdhat1', root_midi: null, role: 'hat_closed' },
  clap: { file: 'starter:drums/clap/renoise-forum-cc0-sample13-clap1', root_midi: null, role: 'clap' },
};

/** The empty piece of "Inizia da vuoto": 8 bars, four drum tracks with no hits yet. */
export function emptyArrangement({ title, bpm, key, genre }) {
  const arr = {
    schema: 'roccia.arrangement/1', title: title || t('senza titolo', 'untitled'), bpm: Number(bpm) > 0 ? Number(bpm) : 120, bars: 8,
    sounds: clone(STARTER_KIT),
    tracks: Object.keys(STARTER_KIT).map((id) => ({ id, bus: 'drums', sound: id, parts: [] })),
    master: { lufs: -9.0, ceiling_db: -1.0 },
    end: { bar: 8, tail_s: 1.5 },
  };
  if (key) arr.key = key;
  if (genre) arr.genre = genre;
  return arr;
}

/** The checks the browser can do alone (the full validation needs the MCP). */
export function lightValidate(arr) {
  const errori = [];
  if (!arr || typeof arr !== 'object') return { errori: ['non è un arrangiamento'], avvisi: [] };
  if (!(Number(arr.bpm) > 0)) errori.push('bpm: manca o non è positivo');
  const sounds = arr.sounds || {};
  const ids = new Set();
  (arr.tracks || []).forEach((t, i) => {
    const w = `tracce[${i}]${t && t.id ? ` (${t.id})` : ''}`;
    if (!t || !t.id) errori.push(`${w}: manca l'id`);
    else if (ids.has(t.id)) errori.push(`${w}: id ripetuto`);
    else ids.add(t.id);
    if (!t || !t.bus) errori.push(`${w}: manca il bus`);
    if (t && ('sound' in t) === ('stem' in t)) errori.push(`${w}: serve uno tra sound e stem`);
    if (t && 'sound' in t && !(t.sound in sounds)) errori.push(`${w}: il suono ${t.sound} non è definito`);
    for (const p of (t && t.parts) || []) {
      const pats = p.pattern16 === undefined ? [] : Array.isArray(p.pattern16) ? p.pattern16 : [p.pattern16];
      if (p.last) pats.push(p.last);
      for (const s of pats) if ([...String(s)].some((c) => !(c in VELOCITY) && c !== '.')) errori.push(`${w}: pattern ${s} con caratteri sbagliati`);
    }
  });
  return { errori, avvisi: ['controllo leggero: la validazione completa richiede l’MCP'] };
}

/** `total` = size of the whole file when buf holds only its header. */
function wavSeconds(buf, total = null) {
  try {
    const v = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer);
    const end = total ?? v.byteLength;
    let off = 12;
    let rate = 0;
    let block = 0;
    while (off + 8 <= v.byteLength) {
      const id = String.fromCharCode(v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3));
      const size = v.getUint32(off + 4, true);
      if (id === 'fmt ') {
        rate = v.getUint32(off + 12, true);
        block = v.getUint16(off + 20, true);
      } else if (id === 'data' && rate && block) {
        return Math.round((Math.min(size, end - off - 8) / block / rate) * 10000) / 10000;
      }
      off += 8 + size + (size % 2);
    }
  } catch { /* not a WAV */ }
  return null;
}

// Resolve before creating a layout, listing songs or remembering access. Keep the
// handle for Audio alone. Both its library paths and its permissions stay local.
async function audioDirectory(dir, portal = false) {
  const audio = 'Roccia Audio';
  const probe = async (name, file = false) => {
    try { return await (file ? dir.getFileHandle(name) : dir.getDirectoryHandle(name)); }
    catch (error) {
      if (error.name === 'NotFoundError') return null;
      if (error.name !== 'TypeMismatchError') throw error;
      throw new ApiError(t('Controlla il percorso di Roccia Audio.', 'Check the Roccia Audio path.'), 409, null, 'installazione');
    }
  };
  const child = await probe(audio);
  const legacy = await probe('motore');
  if (child && legacy)
    throw new ApiError(t('Due copie di Audio in motore/ e Roccia Audio/. Apri direttamente Roccia Audio oppure chiedi alla tua AI di separare le copie.',
      'Two Audio copies found in motore/ and Roccia Audio/. Open Roccia Audio directly or ask your AI to separate the copies.'), 409, null, 'installazione');
  const selected = child || dir;
  // Only legacy local sessions can use an empty custom music directory.
  if (portal || child || [audio,'Roccia Vision','motore'].includes(dir.name) ||
      await probe('roccia.json', true) || await probe('Roccia Vision')) await requireStudio(selected);
  return selected;
}

// Validate the selected directory before creating files, listing songs or remembering access.
// Both the original Studio distribution and a fresh editable installation are supported.
async function requireStudio(dir) {
  try {
    const engine = await dir.getDirectoryHandle('motore');
    const src = await engine.getDirectoryHandle('src');
    const pkg = await src.getDirectoryHandle('roccia_music');
    await pkg.getFileHandle('server.py');
    // The distributed starter opens before Python setup. It carries a
    // separate marker and a playable relative index, never a fake venv.
    await Promise.any([
      ...['.venv','venv'].map(async name=>(await engine.getDirectoryHandle(name)).getFileHandle('pyvenv.cfg')),
      (async()=> {
        await engine.getFileHandle('pyproject.toml');
        await dir.getFileHandle('Roccia MCP.html');
        await (await dir.getDirectoryHandle('.studio')).getFileHandle('locale');
      })(),
    ]);
  } catch {
    throw new ApiError(t('Roccia Audio manca o è incompleto. Apri Roccia MCP o Roccia Audio, oppure chiedi alla tua AI di completare il modulo.','Roccia Audio is missing or incomplete. Open Roccia MCP or Roccia Audio, or ask your AI to finish setup.'), 409, null, 'installazione');
  }
  try {
    const file = await (await (await dir.getDirectoryHandle('motore')).getFileHandle('libreria.json')).getFile();
    const data = JSON.parse(await file.text());
    if (data.schema === 'roccia.library/1' && Array.isArray(data.suoni) && data.suoni.length &&
        data.suoni.every(s => typeof s?.ref === 'string' && s.ref && typeof s.file === 'string' && s.file)) return;
  } catch { /* missing, unreadable or malformed index */ }
  throw new ApiError(t('Libreria mancante o incompleta. Chiedi alla tua AI di rigenerare motore/libreria.json con scripts/loops_html.py.','Library missing or incomplete. Ask your AI to rebuild motore/libreria.json with scripts/loops_html.py.'), 409, null, 'installazione');
}

export function folderApi(attached = null, catalog = null, portal = false) {
  const supported = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  let root = attached, workspace = attached, visionOnly = false;
  async function resolveSelection(dir) {
    const found = await reviewRoots(dir);
    if (!found.audio && found.vision && !found.placeholder) {
      // A dual installation has no unambiguous Audio root. Let the normal validator explain it.
      try { await dir.getDirectoryHandle('Roccia Audio'); }
      catch (err) {
        if (err.name==='NotFoundError') return null;
        throw err;
      }
    }
    return audioDirectory(dir, portal);
  }
  function select(dir,audio) {
    workspace = dir;
    root = audio;
    visionOnly = !audio;
    watched=null;
    openedMixes.clear();
  }
  let permission = root ? 'granted' : 'none';
  let watched = null;
  let openedMixes = new Map();
  let bank = catalog || localLibrary(null);
  const recent = [];
  let stamps, libraryRun = 0;
  async function loadLibrary(force = true, reset = force) {
    const current = root, run = ++libraryRun;
    await identify(current);
    if (current!==root || run!==libraryRun) return false;
    const files = await Promise.all([BUNDLED_INDEX,personalIndex].map(async path => {
      try { return await getFile(path); } catch { return null; }
    }));
    const key = files.map(f => f && f.lastModified + ':' + f.size).join('|');
    if (!force && key === stamps) return false;
    const [base,extra] = await Promise.all(files.map(async f => f ? JSON.parse(await f.text()) : null));
    if (current !== root || run !== libraryRun) return false;
    bank = mergeLibrary(base, extra);
    stamps = key;
    api.caps = { ...api.caps, libreria: bank.size > 0, scolpisci: true };
    if (reset) { studioCache.clear(); recent.length = 0; }
    return true;
  }
  const studioCache = new Map(); // file + stamp → immutable version metadata
  const healthFns = new Set();
  const health = (ok, err) => healthFns.forEach((fn) => {
    try {
      fn(ok, err);
    } catch { /* listener */ }
  });
  const senzaMcp = () => Promise.reject(new ApiError(SENZA_MCP, 501, null, 'senza_mcp'));

  function need() {
    if (!root) throw new ApiError(t('nessuna cartella scelta','No folder selected.'), 409, null, 'cartella');
    if (permission !== 'granted') throw new ApiError(t('il browser ha perso l’accesso alla cartella: ridallo','Allow your browser to access the folder again.'), 403, null, 'permesso');
    return root;
  }

  async function dirAt(rel, create = false) {
    let d = need();
    for (const seg of cleanRel(rel)) d = await d.getDirectoryHandle(seg, { create });
    return d;
  }

  async function fileAt(rel, create = false) {
    const segs = cleanRel(rel);
    const name = segs.pop();
    if (!name) throw new ApiError(t('percorso non valido','Invalid path.'), 400);
    const d = await dirAt(segs.join('/'), create);
    return d.getFileHandle(name, { create });
  }

  async function wrap(fn) {
    try {
      const r = await fn();
      health(true);
      return r;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError')) throw new ApiError(t('file non trovato','File not found.'), 404);
      if (err && err.name === 'NotAllowedError') {
        permission = 'prompt';
        health(false, err);
        throw new ApiError(t('il browser non ha il permesso sulla cartella','Your browser needs permission to access the folder.'), 403, null, 'permesso');
      }
      health(false, err);
      throw new ApiError(err && err.message ? err.message : String(err), 500);
    }
  }

  async function exists(rel) {
    try {
      await fileAt(rel);
      return true;
    } catch {
      return false;
    }
  }

  async function getFile(rel) {
    return (await fileAt(rel)).getFile();
  }

  async function writeFile(rel, data, { overwrite = true } = {}) {
    if (!overwrite && (await exists(rel))) throw new ApiError(t('esiste già: ','Already exists · ')+rel, 409);
    const fh = await fileAt(rel, true);
    const w = await fh.createWritable(overwrite ? {} : {mode:'exclusive'});
    try {
      if (!overwrite && (await fh.getFile()).size) throw new ApiError(t('esiste già: ','Already exists · ')+rel,409);
      await w.write(data);
      await w.close();
    } catch (err) {
      try { await w.abort(); } catch { /* already closed */ }
      throw err;
    }
  }

  async function readJSONMaybe(rel, dflt) {
    try {
      return JSON.parse(await (await getFile(rel)).text());
    } catch {
      return dflt;
    }
  }

  async function list(rel, strict = false) {
    const out = [];
    try {
      const d = await dirAt(rel);
      for await (const [name, h] of d.entries()) out.push({ name, kind: h.kind, h });
    } catch (error) {
      // A partial history must never be treated as free version numbers.
      if (strict && error?.name !== 'NotFoundError') throw error;
    }
    return out;
  }

  async function makeLayout(dir) {
    for (const n of ['progetti', 'suoni-miei', '.studio']) await dir.getDirectoryHandle(n, { create: true });
    try {
      await dir.getFileHandle('LEGGIMI.md');
    } catch {
      const fh = await dir.getFileHandle('LEGGIMI.md', { create: true });
      const w = await fh.createWritable();
      await w.write(LEGGIMI);
      await w.close();
    }
  }

  async function scan(dir, rel, depth, out) {
    if (depth > 4) return;
    let isProject = false;
    const subs = [];
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'file' && name === 'project.json') isProject = true;
      else if (h.kind === 'directory' && !name.startsWith('.') && !SKIP_DIRS.has(name)) subs.push([name, h]);
    }
    if (isProject && rel) {
      out.push(rel);
      return;
    }
    for (const [name, h] of subs) {
      if (!depth && (name === 'Roccia Vision' || name === 'Roccia Audio')) continue;
      if (!depth && name === 'motore' && await h.getDirectoryHandle('src').catch(() => null)) continue;
      await scan(h, rel ? `${rel}/${name}` : name, depth + 1, out);
    }
  }

  // One writer across tabs for revision allocation and bin moves. The local
  // queue covers environments without Web Locks and survives failed writes.
  let pendingHistory = Promise.resolve();
  function editHistory(p, edit) {
    const folder = need();
    const run = () => wrap(async () => {
      if (folder !== need()) throw new ApiError(t('Cartella cambiata. Riapri il progetto.','Folder changed. Reopen the project.'),409);
      return edit();
    });
    const locks = globalThis.navigator?.locks;
    if (locks?.request) return locks.request('roccia-versions:' + cleanRel(p).join('/'), run);
    const op = pendingHistory.then(run, run);
    pendingHistory = op.then(() => {}, () => {});
    return op;
  }

  const numbered = /^v[1-9]\d*$/;
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const label = text => typeof text === 'string' ? text.trim() : '';

  function variantOf(nome, titolo, stored) {
    if (!numbered.test(nome)) return null;
    if (positive(stored?.id) && positive(stored?.revision))
      return {id:stored.id, revision:stored.revision, title:label(stored.title) || titolo || 'V' + stored.id};
    return {id:Number(nome.slice(1)),revision:1,title:titolo || nome.toUpperCase()};
  }

  async function metadata(p, version) {
    const {nome, file, modificato, f} = version;
    const key = p + '/' + file + '|' + modificato + ':' + f.size;
    if (!studioCache.has(key)) {
      let doc;
      try { doc = JSON.parse(await f.text()); }
      catch (err) { if (!(err instanceof SyntaxError)) throw err; }
      const titolo = label(doc?.title) || label(doc?.titolo) || undefined;
      const variant = variantOf(nome, titolo, doc?.meta?.roccia_variant);
      const studio = doc?.meta?.studio;
      studioCache.set(key, {studio:!!studio, titolo, da:studio?.da ?? null, variant});
    }
    const {studio, titolo, da, variant} = studioCache.get(key);
    return {nome, file, modificato, studio, titolo, da, ...(variant && {variant:{...variant}})};
  }

  async function history(p) {
    const [active, bin] = await Promise.all([versionFiles(p), versionFiles(p, true)]);
    const versioni = [], trashed_versions = [];
    for (const item of active) versioni.push(await metadata(p, item));
    for (const item of bin) trashed_versions.push(await metadata(p, item));
    trashed_versions.sort((a,b) => Number(b.nome.slice(1)) - Number(a.nome.slice(1)));
    return {versioni, trashed_versions};
  }

  function nextVariant(rows, base, title) {
    let highId = 0, highRevision = 0;
    for (const {variant} of rows) {
      if (!variant) continue;
      highId = Math.max(highId, variant.id);
      if (base?.id === variant.id) highRevision = Math.max(highRevision, variant.revision);
    }
    const id = base?.id ?? highId + 1;
    const revision = highRevision + 1;
    if (!positive(id) || !positive(revision)) throw new ApiError(t('Numero di variante o revisione non valido.','Invalid variant or revision number.'),409);
    return {id, revision, title:base?.title || title || 'V' + id};
  }

  // File System Access exposes only a coarse lastModified. Include content
  // for the mutable score and personal index to catch same-size replacements.
  async function documentRev(f) {
    const text = await f.text();
    let word = 2166136261;
    for (let i=0; i<text.length; i++) word = Math.imul(word ^ text.charCodeAt(i), 16777619);
    return f.lastModified + ':' + text.length + ':' + (word >>> 0);
  }

  async function liveInfo(p) {
    let f;
    try { f = await getFile(p + '/' + LIVE_FILE); }
    catch (e) {
      // A Windows sharing violation during replacement is not a discard.
      if (e?.name==='NotAllowedError' || (p===watched && e?.name!=='NotFoundError')) throw e;
      return null;
    }
    return { nome:'live', file:LIVE_FILE, modificato:f.lastModified/1000,
      rev:await documentRev(f), studio:null, render:null };
  }

  const isVersion = e => e.kind === 'file' && !e.name.startsWith('.') &&
    e.name.toLowerCase() !== 'live.json' && /\.json$/i.test(e.name);

  async function versionFiles(p, bin = false) {
    const folder = bin ? 'arrangements/.cestino' : 'arrangements';
    const files = (await list(p + '/' + folder, true)).filter(e => isVersion(e) && (!bin || numbered.test(e.name.slice(0,-5))));
    const out = [];
    for (const e of files) {
      const f = await e.h.getFile();
      out.push({ nome: e.name.replace(/\.json$/i, ''), file: folder + '/' + e.name, modificato: f.lastModified / 1000, f });
    }
    return out;
  }

  async function renderOf(p) {
    const map = new Map();
    for (const d of (await list(`${p}/renders`)).filter((e) => e.kind === 'directory')) {
      const files = await list(`${p}/renders/${d.name}`);
      const names = new Set(files.map((x) => x.name));
      const mix = names.has('mix.mp3') ? 'mix.mp3' : names.has('mix.wav') ? 'mix.wav' : null;
      if (!mix || names.has('.studio-render') || d.name.startsWith('.')) continue;
      const dir = `renders/${d.name}`;
      const stems = {};
      for (const s of await list(`${p}/${dir}/stems`)) {
        if (s.kind === 'file' && /\.wav$/i.test(s.name) && !/-slowed\.wav$/i.test(s.name)) stems[s.name.replace(/\.wav$/i, '')] = `${dir}/stems/${s.name}`;
      }
      const mf = await files.find((x) => x.name === mix).h.getFile();
      const info = {
        dir, mix: `${dir}/${mix}`, stems, report: names.has('report.json') ? `${dir}/report.json` : null, modificato: mf.lastModified / 1000,
      };
      let owner = d.name;
      if (names.has('mix.roccia.json')) {
        const man = await readJSONMaybe(`${p}/${dir}/mix.roccia.json`, null);
        const a = man?.arrangement ?? man?.params?.arrangement;
        const m = typeof a === 'string' && /arrangements[\\/]([^\\/]+)\.json$/.exec(a);
        if (m && !/^v\d+$/.test(d.name)) owner = m[1];
      }
      if (!map.has(owner) || owner === d.name) map.set(owner, info);
    }
    return map;
  }

  async function appendLine(rel, line) {
    const fh = await fileAt(rel, true);
    const size = (await fh.getFile()).size;
    const w = await fh.createWritable({ keepExistingData: true });
    await w.seek(size);
    await w.write(line);
    await w.close();
  }

  async function readRequests() {
    const j = await readJSONMaybe('.studio/richieste.json', null);
    return j && Array.isArray(j.richieste) ? j : { schema: 'roccia.studio.requests/1', richieste: [] };
  }

  const api = {
    mode: 'cartella',
    portal,
    get reviewDirectory() { return permission==='granted' ? workspace : null; },
    async pairedVision(dir,handle) {
      if(dir!==workspace||permission!=='granted'||visionOnly)return null;
      if(handle!==undefined){
        await idb('readwrite',s=>handle?s.put({dir,handle},'pairedVision'):s.delete('pairedVision'));
        return handle;
      }
      const pair=await idb('readonly',s=>s.get('pairedVision'));
      if(pair&&await dir.isSameEntry?.(pair.dir)&&await pair.handle.queryPermission({mode:'read'})==='granted')return pair.handle;
      return null;
    },
    get visionOnly() { return visionOnly; },
    supported,
    caps: { libreria: false, render: false, valida: false, scolpisci: false, registra: true, interfaccia: false },
    first: null,
    note: null,

    async init() {
      if (typeof indexedDB === 'undefined') return;
      try {
        root = (await idb('readonly', (s) => s.get('cartella'))) || null;
        workspace = root;
        if (root && root.queryPermission) permission = await root.queryPermission({ mode: 'readwrite' });
      } catch {
        root = null;
      }
      if (root && permission === 'granted') {
        try {
          select(root,await resolveSelection(root));
          if(root) await loadLibrary();
        } catch (err) {
          root = workspace = null;
          permission = 'none';
          api.note = err.message;
        }
      }
      api.first = await api.status();
    },

    health(fn) {
      healthFns.add(fn);
      return () => healthFns.delete(fn);
    },

    async status() {
      return {
        cartella: { path: null, nome: root?.name ?? workspace?.name ?? null, workspaceName: workspace?.name ?? null, esiste: !!workspace && permission === 'granted', configurata: !!workspace, permesso: permission },
        mcp: null,
        capacita: api.caps,
        interfaccia: { personalizzata: false },
        avviato_da: null,
        supportato: supported,
      };
    },

    /** {azione: 'crea'} picks the parent (Desktop) and makes "Roccia MCP" in it; 'usa' picks the folder itself;
     *  'permesso' asks the browser again for the folder remembered last time. Needs a user gesture. */
    async setupFolder(o = {}) {
      if (o.azione === 'permesso' && workspace) {
        const granted = await workspace.requestPermission({ mode: 'readwrite' });
        if (granted === 'granted') select(workspace,await resolveSelection(workspace));
        permission = granted;
        if (root && permission === 'granted') { await makeLayout(root); await loadLibrary(); }
        return api.status();
      }
      if (!supported) throw new ApiError(t('questo browser non apre cartelle: usa Chrome o Edge','Use Chrome or Edge to open folders.'), 501, null, 'browser');
      let picked;
      try {
        picked = o.azione==='pacchetto' && portal ? o.directory : await window.showDirectoryPicker({ id: 'roccia-studio', mode: 'readwrite', startIn: 'desktop' });
      } catch (err) {
        if (err && err.name === 'AbortError') throw new ApiError(t('nessuna cartella scelta','No folder selected.'), 400, null, 'annullato');
        throw err;
      }
      if (!portal && o.azione === 'crea' && !['Roccia MCP','Roccia Audio','Roccia Vision','motore'].includes(picked.name))
        picked = await picked.getDirectoryHandle('Roccia MCP', { create: true });
      const dir = await resolveSelection(picked);
      if(dir) await makeLayout(dir);
      select(picked,dir);
      permission = 'granted';
      if (dir) await loadLibrary();
      try {
        await idb('readwrite', (s) => s.put(picked, 'cartella'));
      } catch { /* not remembered: asked again next time */ }
      return api.status();
    },

    get canTrashProject() { return !!root && permission === 'granted' && typeof root.resolve === 'function'; },
    trashProject: summary => editHistory(summary.p, async () => {
      const folder=need();
      const versions=await versionFiles(summary.p);
      if (await liveInfo(summary.p) || folder!==need() || versions.length!==summary.versioni ||
          (versions.length && Math.max(...versions.map(v=>v.modificato))!==summary.modificato))
        throw new ApiError(t('Il progetto è cambiato. Aggiorna la pagina.', 'Project changed. Refresh the page.'),409);
      return markArchived(folder,summary,true);
    }),
    restoreProject: summary => editHistory(summary.p, () => markArchived(need(),summary,false)),
    listProjects: () => wrap(async () => {
      if(visionOnly) return {progetti:[]};
      const paths = [];
      await scan(need(), '', 0, paths);
      const progetti = [], archiviati = [], archived = await archiveIndex(need());
      for (const p of paths) {
        const pj = await readJSONMaybe(`${p}/project.json`, {});
        const [live, vs] = await Promise.all([liveInfo(p), versionFiles(p)]);
        const names = sortVersionNames(vs.map((v) => v.nome), (n) => vs.find((v) => v.nome === n).modificato);
        let modificato = live?.modificato || 0;
        for (const v of vs) modificato = Math.max(modificato, v.modificato);
        if (!modificato) modificato = (await getFile(`${p}/project.json`)).lastModified / 1000;
        const row = {
          p, live, schema:pj.schema ?? null, titolo: pj.title || p.split('/').pop(), bpm: pj.bpm ?? null, tonalita: pj.key ?? null, genere: pj.genre ?? null,
          creato: pj.created ?? null, versioni: vs.length, ultima: names[names.length - 1] || null, modificato,
        };
        (archived(row) ? archiviati : progetti).push(row);
      }
      progetti.sort((a, b) => b.modificato - a.modificato);
      return { progetti, archiviati };
    }),

    getProject: (p) => wrap(async () => {
      cleanRel(p);
      watched = p;
      const progetto = await readJSONMaybe(`${p}/project.json`, null);
      if (!progetto) throw new ApiError(t('progetto non trovato','Project not found'), 404);
      const [live, {versioni, trashed_versions}, renders] = await Promise.all([liveInfo(p), history(p), renderOf(p)]);
      if (watched === p) {
        openedMixes = new Map([...renders.values()].map(r => [p + '/' + r.mix, Math.round(r.modificato * 1000)]));
      }
      for (const version of versioni) version.render = renders.get(version.nome) || null;
      const order = sortVersionNames(versioni.map((v) => v.nome), (n) => versioni.find((v) => v.nome === n).modificato);
      versioni.sort((a, b) => order.indexOf(a.nome) - order.indexOf(b.nome));
      const parti = (await list(`${p}/parts`)).filter((e) => e.kind === 'file' && AUDIO_EXT.test(e.name)).map((e) => `parts/${e.name}`).sort();
      let note = null;
      try {
        note = await (await getFile(`${p}/NOTES.md`)).text();
      } catch { /* no notes */ }
      const confirmed=await readJSONMaybe(p+'/.studio-final.json',null);
      return { p, progetto, live, versioni, ultima: order[order.length - 1] || null, parti, note, trashed_versions, cestino:trashed_versions.map(v => v.nome), base:confirmed?.base || null, finale:confirmed?.final || null };
    }),

    masterAuditions: (p,version) => wrap(async () => {
      const {folderMasters}=await import('./master-files.js');
      return folderMasters({getFile,list},p,version);
    }),
    masterAudio: (p,version,preview,key) => wrap(async () => {
      const {folderMasters}=await import('./master-files.js');
      return folderMasters({getFile,list},p,version,preview,key);
    }),
    readJSON: (rel, p) => wrap(async () => JSON.parse(await (await getFile(join(rel, p))).text())),
    readText: (rel, p) => wrap(async () => (await getFile(join(rel, p))).text()),
    readFile: (rel, p) => wrap(async () => (await getFile(join(rel, p))).arrayBuffer()),

    readSound(ref, p) {
      if (typeof ref !== 'string' || ref.startsWith('/')) return senzaMcp();
      if (personalRef.test(ref)) return api.readFile(ref.slice(6));
      if (/^(pack|starter|user):/.test(ref)) {
        const path = bank.lookup(ref)?.file;
        if (!path || !AUDIO_EXT.test(path)) return Promise.reject(new ApiError(t('Campione non presente nella cartella · ','Sample missing from folder · ') + ref, 404));
        return api.readFile(path);
      }
      return api.readFile(ref, p);
    },

    saveVersion: (p, { da, arrangement, modifiche, lavoro, modificato, new_variant = false }) => editHistory(p, async () => {
      if (da === 'live') throw new ApiError(t('Attendi la pubblicazione della versione in lavorazione.','Wait until the current version is saved.'),409);
      const check = lightValidate(arrangement);
      if (check.errori.length) throw new ApiError(t('la versione non è valida','Invalid version'), 422, { errore: t('la versione non è valida','Invalid version'), errori: check.errori });
      if (typeof new_variant !== 'boolean') throw new ApiError(t('Scelta variante non valida.','Invalid variant selection.'),400);
      const {versioni, trashed_versions} = await history(p);
      const rows = versioni.concat(trashed_versions);
      const origin = versioni.find(v => v.nome === da);
      if (((da != null || lavoro) && !origin) || ((lavoro || modificato != null) && origin?.modificato !== modificato))
        throw new ApiError(t('La versione è cambiata su disco. Riaprila prima di salvare.','The version changed on disk. Reopen it before saving.'),409);
      const nome = nextVersionName(rows.map(v => v.nome));
      if (!positive(Number(nome.slice(1)))) throw new ApiError(t('Numero di versione non valido.','Invalid version number.'),409);
      const arr = clone(arrangement);
      const meta = arr.meta && typeof arr.meta === 'object' && !Array.isArray(arr.meta) ? arr.meta : {};
      // The selected on-disk base owns the lineage, even after undo or a
      // save from an old revision. A stale editor copy cannot rename a variant.
      const variant = nextVariant(rows, new_variant ? null : origin?.variant, label(arr.title) || label(arr.titolo));
      arr.meta = { ...meta, roccia_variant:variant, studio: { da: da ?? null, modifiche: modifiche || [], quando: isoNow() } };
      const path=`${p}/arrangements/${nome}.json`;
      if (origin && (await getFile(p + '/' + origin.file)).lastModified / 1000 !== origin.modificato)
        throw new ApiError(t('Versione modificata su disco','Version changed on disk'),409);
      await writeFile(path, JSON.stringify(arr, null, 1), { overwrite:false });
      await appendLine('.studio/registro.jsonl', `${JSON.stringify({ quando: isoNow(), azione: 'versione', progetto: p, da: da ?? null, a: nome, modifiche: modifiche || [] })}\n`);
      return { nome, variant, file: `arrangements/${nome}.json`, avvisi: check.avvisi, modificato:(await getFile(path)).lastModified/1000 };
    }),

    validate: async (_p, arr) => lightValidate(arr),

    moveVersion: (p,nome,modificato,ripristina=false) => editHistory(p, async () => {
      if (!numbered.test(nome)) throw new ApiError(t('Versione non valida','Invalid version'),400);
      const active=p+'/arrangements', bin=active+'/.cestino';
      const from=ripristina?bin:active, to=ripristina?active:bin;
      const file=nome+'.json', source=from+'/'+file, dest=to+'/'+file;
      if (!await exists(p+'/project.json')) throw new ApiError(t('Progetto non trovato','Project not found'),404);
      const original=await getFile(source);
      if (!ripristina) {
        const keep=p+'/.studio-final.json';
        const marker=await exists(keep)?JSON.parse(await (await getFile(keep)).text()):{};
        if (!marker || typeof marker !== 'object' || Array.isArray(marker) || [marker.base,marker.final].includes(nome)) throw new ApiError(t('Versione protetta','Protected version'),409);
        if (!(await versionFiles(p)).some(v=>numbered.test(v.nome) && v.nome!==nome)) throw new ApiError(t('Conserva almeno una versione','Keep at least one version'),409);
        if (original.lastModified/1000!==modificato) throw new ApiError(t('Versione modificata altrove','Version changed elsewhere'),409);
      }
      // Directory handles do not universally support move. Verify both copies before removing one.
      const raw=await original.text();
      await writeFile(dest,raw,{overwrite:false});
      if (await (await getFile(dest)).text()!==raw || await (await getFile(source)).text()!==raw)
        throw new ApiError(t('File modificato durante lo spostamento. Ho conservato entrambe le copie.','File changed during the move. Both copies were kept.'),409);
      await (await dirAt(from)).removeEntry(file);
      return {nome,ripristinata:ripristina};
    }),

    renameProject: (p, title, previous) => wrap(async () => {
      title = title.trim();
      if (!title || title.length > 120 || /[\x00-\x1f\x7f]/.test(title)) throw new ApiError(t('Titolo non valido','Invalid title'),400);
      const handle = await fileAt(`${p}/project.json`);
      const stream = await handle.createWritable({mode:'exclusive'});
      try {
        const raw = await (await handle.getFile()).text();
        const doc = JSON.parse(raw);
        if (doc?.schema !== 'roccia.project/1') throw new ApiError(t('Controlla il file del progetto','Check the project file'),409);
        if (doc.title !== previous) throw new ApiError(t('Titolo cambiato altrove. Riapri il progetto.','Title changed elsewhere. Reopen the project.'),409);
        doc.title = title;
        if (await (await handle.getFile()).text() !== raw) throw new ApiError(t('Progetto modificato altrove','Project changed elsewhere'),409);
        await stream.write(JSON.stringify(doc,null,1));
        await stream.close();
        return doc;
      } catch (error) {
        try { await stream.abort(); } catch { /* already closed */ }
        throw error;
      }
    }),

    newProject: (o = {}) => wrap(async () => {
      const nome = String(o.nome || '').trim();
      if (!nome) throw new ApiError(t('dai un nome al brano','Name the song'), 400);
      const base = `progetti/${slugify(nome)}`;
      let p=base;
      const used=new Set();
      for await (const name of (await dirAt('progetti',true)).keys()) used.add('progetti/'+name.toLowerCase());
      for (let k=2;used.has(p.toLowerCase());k++) p=base+'-'+k;
      {
        for (const d of ['arrangements', 'parts', 'compose', 'renders', 'references', 'export']) await dirAt(`${p}/${d}`, true);
        const bpm = Number(o.bpm) > 0 ? Number(o.bpm) : null;
        const pj = {
          schema: 'roccia.project/1', title: nome, bpm, key: o.tonalita || null, genre: o.genere || null,
          created: isoNow(), language,
        };
        await writeFile(`${p}/project.json`, JSON.stringify(pj, null, 1), { overwrite: false });
        if (!(await exists(`${p}/NOTES.md`))) await writeFile(`${p}/NOTES.md`, NOTES_TEMPLATE(nome, pj.genre, pj.bpm, pj.key));
        if (o.inizio === 'vuoto') {
          const arr = emptyArrangement({ title: nome, bpm: bpm || 120, key: pj.key, genre: pj.genre });
          arr.meta = { roccia_variant: {id:1, revision:1, title:nome}, studio: { da: null, modifiche: [t('nuovo brano vuoto', 'new empty song')], quando: isoNow() } };
          await writeFile(`${p}/arrangements/v1.json`, JSON.stringify(arr, null, 1), { overwrite: false });
        }
        if (o.idea && String(o.idea).trim()) {
          await api.addRequest({ progetto: p, versione: null, testo: `${t('prima bozza', 'first draft')}: ${String(o.idea).trim()}`, contesto: { tracce: [], battute: null, passo: null } });
        }
      }
      return api.getProject(p);
    }),

    requests: () => wrap(async () => ({ richieste: (await readRequests()).richieste })),

    addRequest: (o = {}) => wrap(async () => {
      const doc = await readRequests();
      const d = new Date();
      const stamp = isoNow(d).replace(/[-:]/g, '').replace('T', '-');
      const r = {
        id: `r-${stamp}-${Math.random().toString(36).slice(2, 4)}`, creata: isoNow(d),
        progetto: o.progetto ?? null, versione: o.versione ?? null, testo: String(o.testo || ''),
        contesto: o.contesto || {}, stato: 'aperta', risposta: null, versione_risposta: null,
      };
      doc.richieste.push(r);
      await writeFile('.studio/richieste.json', JSON.stringify(doc, null, 1));
      return r;
    }),

    updateRequest: (id, patch = {}) => wrap(async () => {
      const doc = await readRequests();
      const r = doc.richieste.find((x) => x.id === id);
      if (!r) throw new ApiError(t('richiesta non trovata','Request not found'), 404);
      Object.assign(r, patch, { id });
      await writeFile('.studio/richieste.json', JSON.stringify(doc, null, 1));
      return r;
    }),

    draftSlot(p,versione) {
      if(!/^v[1-9]\d*$/.test(versione)) throw new ApiError(t('Versione non valida','Invalid version'),400);
      return folderDraft(dirAt(p),p,versione);
    },
    getState: () => wrap(async () => readJSONMaybe('.studio/stato.json', {})),
    putState: (s) => wrap(async () => {
      await writeFile('.studio/stato.json', JSON.stringify(s, null, 1));
      return s;
    }),
    log: (entry) => wrap(async () => {
      await appendLine('.studio/registro.jsonl', `${JSON.stringify({ quando: isoNow(), ...entry })}\n`);
      return { ok: true };
    }),

    saveRecording: (p, nome, wav, capture) => wrap(async () => {
      const base = slugify(nome || 'registrazione');
      let name = base;
      for (let n = 2; await exists(`${p}/parts/${name}.wav`); n++) name = `${base}-${n}`;
      const buf = wav instanceof ArrayBuffer ? wav : wav && wav.arrayBuffer ? await wav.arrayBuffer() : wav.buffer;
      await writeFile(`${p}/parts/${name}.wav`, buf, { overwrite: false });
      const man = {
        schema: 'roccia.part/1', generator: 'studio-record', params: { nome: name, capture },
        sources: [{ file: `parts/${name}.wav`, licence: 'user-declared:own-recording', credit: '', redistributable: false }],
      };
      await writeFile(`${p}/parts/${name}.roccia.json`, JSON.stringify(man, null, 1));
      return { file: `parts/${name}.wav`, durata_s: wavSeconds(buf) };
    }),

    saveIdea: (p, wav, click) => wrap(async () => {
      if (!(await exists(`${p}/project.json`))) throw new ApiError(t('progetto non trovato','Project not found'), 404);
      const taken = (await list(`${p}/references`)).map((e) => IDEA_FILE.exec(e.name)).filter(Boolean).map((m) => Number(m[1]));
      const n = Math.max(0, ...taken) + 1;
      const file = `references/idea-${n}.wav`;
      await writeFile(`${p}/${file}`, wav, { overwrite: false });
      const size = (await getFile(`${p}/${file}`)).size;
      if (size !== wav.byteLength) throw new ApiError(t('la registrazione non è stata scritta per intero','The recording was only partially saved'), 500);
      // Only a take recorded over the click carries this file: the AI reads tempo and first beat from it.
      if (click) await writeFile(`${p}/references/idea-${n}.click.json`, JSON.stringify(click, null, 1));
      const res = { n, file, durata_s: wavSeconds(wav) };
      try {
        await appendLine('.studio/registro.jsonl', `${JSON.stringify({ quando: isoNow(), azione: 'idea', progetto: p, ...res })}\n`);
      } catch { /* the registro is best effort */ }
      return res;
    }),

    listIdeas: (p) => wrap(async () => {
      const files = await list(`${p}/references`);
      const idee = [];
      for (const e of files) {
        const m = /^idea-([1-9]\d{0,5})\.wav$/.exec(e.name);
        if (!m || e.kind !== 'file') continue;
        const f = await e.h.getFile();
        const saved = await readJSONMaybe(`${p}/references/idea-${m[1]}.json`, null);
        // A report written for a recording that was replaced afterwards describes something else.
        const fresh = saved?.analisi && saved.bytes === f.size && Math.abs(saved.mtime_ns / 1e6 - f.lastModified) < 2;
        idee.push({
          n: Number(m[1]), file: `references/${e.name}`, durata_s: wavSeconds(await f.slice(0, 256).arrayBuffer(), f.size),
          quando: isoNow(new Date(f.lastModified)), click: await readJSONMaybe(`${p}/references/idea-${m[1]}.click.json`, null),
          analisi: fresh ? saved.analisi : null, stile: fresh ? saved.stile ?? null : null,
        });
      }
      return { idee: idee.sort((a, b) => a.n - b.n) };
    }),

    /** The browser has no ears of its own: it shows what the AI has already understood, or null. */
    async listenIdea(p, n) {
      const row = (await api.listIdeas(p)).idee.find((i) => i.n === n);
      return row?.analisi ? { n, analisi: row.analisi, stile: row.stile } : null;
    },
    draftIdea: senzaMcp,

    ...importMethods(() => !!root && permission === 'granted', need, () => loadLibrary(true, false), slugify),
    refreshLibrary: (changed = []) => loadLibrary(changed.includes(personalIndex) || changed.includes(BUNDLED_INDEX), false),
    soundInfo: ref => ref && bank.lookup(ref),
    searchSounds: async q => bank.search(q),
    soundMap: async q => bank.map(q),
    similar: async (ref, n = 12) => bank.similar(ref, n),
    categories: async () => bank.categories(),
    saveProcessed: (p, nome, wav, ref, params) => wrap(async () => {
      const sample = personalRef.test(ref) ? null : bank.lookup(ref);
      const path = (personalRef.test(ref) ? ref.slice(6) : join(ref, p)).replace(/\.[^.]+$/, '.roccia.json');
      const origin = sample ? null : await readJSONMaybe(path, null);
      const sources = sample ? [{ id: ref, licence: sample.licence, credit: sample.credit,
        music_use: sample.music_use, redistributable: false }] : origin?.sources?.length ? origin.sources : [{ file: ref, licence: 'unknown' }];
      const used=new Set([ref]);
      for (const step of params?.montaggio?.steps || []) {
        const stem=step.source?.stem;
        if (!stem || used.has(stem)) continue;
        used.add(stem);
        const info=await readJSONMaybe(join(stem,p).replace(/\.[^.]+$/,'.roccia.json'),null);
        sources.push(...(info?.sources?.length ? info.sources : [{file:stem,licence:'unknown'}]));
      }
      const base = slugify(nome || 'effetto');
      let name = base;
      for (let n = 2; await exists(p + '/parts/' + name + '.wav') || await exists(p + '/parts/' + name + '.roccia.json'); ++n) name = base + '-' + n;
      const file = 'parts/' + name + '.wav';
      await writeFile(join(file, p), wav, { overwrite: false });
      const man = { schema: 'roccia.part/1', generator: 'loops-browser', params: { ref, ...params }, sources };
      await writeFile(p + '/parts/' + name + '.roccia.json', JSON.stringify(man, null, 1), { overwrite: false });
      return { file, durata_s: wavSeconds(wav) };
    }),
    async sculpt(p, o) {
      const current = root;
      const { processEffect } = await import('./effetti-locali.js');
      const check = () => { if (!current || current !== root) throw new Error(t('Cartella cambiata durante l’effetto','Folder changed while applying the effect')); };
      const risultato = await processEffect({
        readSound(...args) { check(); return api.readSound(...args); },
        saveProcessed(...args) { check(); return api.saveProcessed(...args); },
      }, p, o);
      check();
      const job = { id: crypto.randomUUID(), tipo: 'scolpisci', stato: 'fatto', p, risultato, fine: isoNow() };
      recent.push(job);
      if (recent.length > 8) recent.shift();
      return job;
    },
    render: senzaMcp,
    copyInterface: senzaMcp,
    jobs: async () => ({ lavori: recent.slice() }),

    watchProject(p) {
      watched = p;
    },

    /** Independently sample the selected mutable draft between catalogue scans. */
    watch(cb, every = WATCH_MS) {
      let prev = null, previousProject = null;
      let n = 0;
      let legacy = [], scannedAt=0, activeLive=null;
      const snap = async (project) => {
        const m = new Map();
        const stat = async (rel, index = false) => {
          try {
            const f = await getFile(rel);
            m.set(rel, rel === personalIndex ? await documentRev(f) :
              index ? f.lastModified + ':' + f.size : f.lastModified);
          } catch (e) {
            if (e?.name === 'NotAllowedError') throw e;
          }
        };
        await Promise.all([stat('.studio/richieste.json'),stat(personalIndex,true),stat(BUNDLED_INDEX,true)]);
        if (n % 20 === 0) {
          const paths = [];
          await scan(need(), '', 0, paths);
          legacy = paths.filter(p => !/^progetti\/[^/]+$/.test(p));
        }
        const paths = new Set(legacy);
        for (const e of await list('progetti')) {
          if (e.kind === 'directory' && !e.name.startsWith('.')) paths.add('progetti/' + e.name);
        }
        if (project) paths.add(project);
        await Promise.all([...paths].map(async p => {
          const path = p + '/project.json';
          await stat(path);
          if (!m.has(path)) return;
          const [live, files] = await Promise.all([liveInfo(p), list(p+'/arrangements')]);
          if (p===project) activeLive=live;
          if (live) m.set(p+'/'+LIVE_FILE,live.rev);
          const versions = files.filter(isVersion);
          if (p === project) {
            await Promise.all(versions.map(e => stat(p+'/arrangements/'+e.name)));
          } else {
            m.set(path,String(m.get(path))+'|'+versions.map(e=>e.name).sort().join('/'));
          }
        }));
        if (project) {
          const prefix = project + '/renders/', ideas = project + '/references/idea-';
          if (project !== previousProject || every !== WATCH_MS || n % 4 === 0) {
            await Promise.all((await list(project+'/references')).filter(e => IDEA_FILE.test(e.name))
              .map(e => stat(project+'/references/'+e.name)));
            for (const d of await list(project+'/renders')) {
              if (d.kind !== 'directory') continue;
              await Promise.all(['mix.mp3','mix.wav','report.json','mix.roccia.json','.studio-render']
                .map(f => stat(prefix+d.name+'/'+f)));
            }
          } else if (prev) {
            for (const [k,v] of prev) if (k.startsWith(prefix) || k.startsWith(ideas)) m.set(k,v);
          }
        }
        n++;
        return m;
      };
      const tick = async stopped => {
        try {
          if (root && permission === 'granted') {
            const project = watched;
            const key=project+'/'+LIVE_FILE;
            const fullDelay=prev?.has(key) ? WATCH_MS*3 : WATCH_MS;
            // Do not wait for a catalogue scan to show the next stroke.
            // A disappearance always needs the history, even on a fast tick.
            if (every===WATCH_MS && project && project===previousProject && prev &&
                Date.now()-scannedAt<fullDelay && !globalThis.document?.hidden) {
              const draft=await liveInfo(project);
              if (stopped() || project!==watched) return;
              if (draft || !prev.has(key)) {
                if (draft && draft.rev!==prev.get(key)) {
                  cb([key],{reset:false,live:draft});
                  prev.set(key,draft.rev);
                }
                health(true);
                return;
              }
            }
            activeLive=null;
            const cur = await snap(project);
            if (stopped() || project!==watched) return;
            scannedAt=Date.now();
            if (!prev) cb([], { reset:true });
            else {
              const changed = [];
              for (const [k, v] of cur) {
                // Starting to watch an opened song discovers its existing mix.
                // Re-decoding it here would stall the first return from Suono.
                if (previousProject !== project && !prev.has(k) && openedMixes.get(k) === v) continue;
                if (!prev.has(k) || prev.get(k) !== v) changed.push(k);
              }
              for (const k of prev.keys()) if (!cur.has(k)) changed.push(k);
              if (changed.length) cb(changed, {reset:false,live:activeLive});
            }
            prev = cur;
            previousProject = project;
            health(true);
          }
        } catch (err) {
          health(false, err);
        }
      };
      return watchChanges(tick,()=>watched && every===WATCH_MS && !globalThis.document?.hidden ? DRAFT_MS : every);
    },
  };
  bindReviews(api,ApiError,{
    readLimited:(path,p,max)=>wrap(async()=>{
      const file=await getFile(join(path,p));
      if(file.size>max) throw new ApiError(t('File di confronto troppo grande.','Comparison file too large.'),422);
      return file.arrayBuffer();
    }),
    report:(p,v)=>wrap(async()=>{
      let file;
      try { file=await getFile(p+'/.studio/diagnosi/'+v+'.json'); }
      catch(e) { if(e.name==='NotFoundError') return null; throw e; }
      if(file.size>2*1024*1024) throw new ApiError(t('Rapporto di diagnosi troppo grande.','Diagnostic report too large.'),422);
      return JSON.parse(await file.text());
    })
  });
  const identify=bindWorkspace(api);
  return api;
}

export default { connect, serverApi, folderApi, ApiError, takeKey, takeIdea, slugify, lightValidate, emptyArrangement, isoNow, SENZA_MCP };
