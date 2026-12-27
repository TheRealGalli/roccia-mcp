// Roccia MCP, view 3: COSTELLAZIONE (change a sound). The library opens as a constellation where similar sounds
// sit close; the beat keeps turning and passing over a sound you hear it in its place. Tab keeps it, + tries a layer.
// Contract: docs/studio-contract.md §5 (/api/suoni*), §7.1 (view), §7.2 (actions), §7.3 (edit), §7.5 (audio).

import { orchestra, orchestraScope, palette, balanceOrchestra } from './orchestra.js';
import { projectScore } from './spartito.js';
import { startingRange } from './alternative-plan.js';
import { affinityModes, chooseTarget, matchRows, adaptReplacement, melodicParts, contextualSwap, bestExcerpt, scopedSound } from './affinita.js';
import { soundPreferences } from './preferenze-suoni.js';
import { makeSearch, hasFamily } from './cerca-stelle.js';
import { skyMap, paintSky, waveY, home, navigate, project, unproject, inside } from './cielo.js';
import { buildModel, edit as editModel } from './model.js';
import { projectLayers } from './strato.js';
import { busAudibility, trackAudible } from './audio.js';
import { selRows } from './vista-geo.js';
import { selectionLabel } from './dock.js';
import { soundPlan, previewTargets, restorePreview, applySound } from './selezione-suono.js';
import { store, TOKENS, onProjectChange } from './store.js';
import * as geo from './costellazione-geo.js';
import { mountImport, MINT } from './import-panel.js';
import { CATEGORIES } from './import-audio.js';
import { noteName, trackValues } from './scolpisci-geo.js';

const HINTS = 'NOTA musica, solo suono, costellazione · SORVOLA per ascoltare · CLIC scegli dove · DOPPIO CLIC tutta la riga · SCORRI zoom · TRASCINA sposta · 0 panoramica · ← → battuta · ↑ ↓ cambia riga · MAIUSC ↑ ↓ suono vicino · TAB tieni · + prova sopra · ⌘K «più dura», «più corta», «anni 80» · ESC annulla';
const ORCHESTRA_HINTS = 'COSTELLAZIONE · Sorvola per provare la base · Clic scegli cosa portare · Tab conferma · V altra variante · Esc annulla';
const HOVER_MS = 120;
const DWELL_MS = 175;
const ORCHESTRA_DWELL_MS = 100;

const mapCache = new Map(); // metadata only, shared by every track during this visit
// A folder bank reuses its read-only metadata objects until a revision
// (including personal uploads). Reuse derived data only for that exact bank.
// The weak key lets a replaced bank go, even with no later visit to Libreria.
const derived = new WeakMap();
function indexCatalog(custom) {
  const rows = [...S.catalog.values()];
  const first = rows[0];
  const saved = first && derived.get(first);
  const sameBank = saved && saved.rows.length === rows.length &&
    rows.every((p,i) => p === saved.rows[i]);
  if (sameBank && custom.size === saved.custom.size &&
      [...custom].every(([ref,label]) => saved.custom.get(ref) === label)) return saved;
  const names = geo.catalogNames(rows,custom);
  const index = {
    rows, custom, names, find:makeSearch(rows,names),
    own:rows.filter(p => geo.personal(p.ref)),
    others:rows.filter(p => !geo.personal(p.ref)),
    layout:sameBank ? saved.layout : null,
  };
  if (first) derived.set(first,index);
  return index;
}

// ------------------------------------------------------------------ shared plumbing

let EDIT = null;
let editLoading = null;
function loadEdit() {
  if (EDIT) return Promise.resolve(EDIT);
  if (!editLoading) {
    editLoading = import('./model.js')
      .then((m) => (EDIT = m.edit || (m.default && m.default.edit) || null))
      .catch((err) => {
        editLoading = null;
        console.warn('[costellazione] model.js', err);
        return null;
      });
  }
  return editLoading;
}

/** Tests only: use this `edit` (model.js §7.3) instead of loading model.js. */
export function _useEdit(edit) {
  EDIT = edit;
}

const svc = () => store.services || {};
function toast(testo, tipo = 'info') {
  const a = svc().actions;
  if (a && a.toast) a.toast(testo, tipo);
  else store.emit('toast', { testo, tipo });
}

function edgeInsets(G, withPanel) {
  const ins = { left: 28, right: 28, top: 64, bottom: 56 };
  if (typeof document === 'undefined') return ins;
  const c = document.getElementById('claude');
  if (c && c.childElementCount && c.offsetWidth) ins.left = Math.round(c.getBoundingClientRect().right) + 16;
  const p = document.getElementById('pannello');
  if (withPanel && p && p.offsetWidth) ins.right = Math.round(G.w - p.getBoundingClientRect().left) + 16;
  return ins;
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

// ------------------------------------------------------------------ state

const S = {
  ctx: null, G: null, panel: null, offs: [], panelOff: null, uploads: null,
  trackId: null, track: null, entry: null, role: { categoria: null, ruolo: null }, noteNum: null,
  mode: 'traccia',             // 'traccia' | 'libreria' (no track, or a stem track)
  filtro: null, preset: '', mine: false, all: false, search: '', lens: false,
  catalog: new Map(), pool: [], pinned: false, layer: null,
  status: 'carico',            // 'carico' | 'ok' | 'vuoto' | 'nolib' | 'errore'
  by: 'role', sounds: [], bozze: [], byRef: new Map(), scr: [], cam:home, pointers:new Map(), area: null, insetsAt: 0, ins: null,
  overTrack: null, pressed: null, candidate: null, destination: null,
  cur: -1, curPos: null, curEstimated: false,
  routing:null, excerpt:null, recent: [], probe: null, reading: false, hover: -1, focus: -1, reduce:null,
  similars: [], available:null, library:null, failed:new Set(), found: null,
  monitor:'music', orch:null, planner:null, discovery:null, ranked:[],
  prefs:null, shelf:null,
  get ensemble() { return this.monitor === 'constellation'; },
  get only() { return this.monitor === 'solo'; },
  timer: null, loadToken: 0, catalogToken: 0, previewing: false, auditioned: false,
};

// Per-origin labels follow the library across projects. The sample file and
// the arrangement keep their original, stable refs even after renaming.
const nameKey = 'roccia.loops.sound-names.v1';
function readNames() {
  if (svc().api?.demo) return new Map(svc().api.demo.names);
  try {
    const data = JSON.parse(globalThis.window?.localStorage?.getItem(nameKey) || '{}');
    return new Map(Object.entries(data).filter(([,v]) => typeof v === 'string'));
  } catch { return new Map(); }
}

function nameOf(sound) {
  return geo.displayName(sound, S.names);
}

function saveName() {
  if (!S.renaming) return;
  const { ref, value } = S.renaming;
  const names = readNames();
  const next = value.trim().slice(0, 60);
  if (next && next !== geo.displayName(S.catalog.get(ref))) names.set(ref, next);
  else names.delete(ref);
  if (svc().api?.demo) svc().api.demo.names = names;
  else try { globalThis.window.localStorage.setItem(nameKey, JSON.stringify(Object.fromEntries(names))); }
  catch { toast('Il browser non può salvare il nome locale.', 'errore'); return; }
  S.index = indexCatalog(names);
  S.names = S.index.names;
  layout(true);
  S.renaming = null;
  if (S.search.trim()) {
    // Preserve the pinned trial when the new name no longer matches the query.
    const sound = S.catalog.get(ref);
    if (sound && !geo.matchName(S.search, S.names)(sound)) S.search = nameOf(sound);
    const candidate = S.candidate;
    filterMap(!!candidate);
    if (candidate) S.focus = S.byRef.get(candidate.ref) ?? -1;
  }
  renderPanel();
}

function resetData(keepName = false) {
  if (!keepName) S.renaming = null;
  S.keptRef = null;
  S.sounds = [];
  S.byRef = new Map();
  S.scr = [];
  S.pointers.clear();
  S.cur = -1;
  S.curPos = null;
  S.hover = -1;
  S.focus = -1;
  S.similars = [];
  S.ranked = [];
  S.found = null;
}

function pickTrackId(opts) {
  const st = store.state;
  const tracks = st.selection?.tracks || [];
  const first = opts?.track || opts?.traccia || tracks[0];
  if (tracks.length < 2 || !tracks.includes(first)) return first || null;
  // A rendered stem first in the selection must not hide the sample rows.
  return tracks.find(id => st.model?.arr?.tracks.find(t => t.id === id)?.sound != null) || first;
}

/** Reads the track from the arrangement shown. */
function readTrack() {
  const { arr, ids, selection: remap } = soundPlan(store.state.model?.arr, S.trackId, store.state.selection);
  const tv = ids.length ? trackValues(arr, ids[0]) : null;
  S.track = tv;
  const selected = store.state.selection?.tracks || [];
  S.many = selected.includes(S.trackId) && selected.length > 1;
  S.targets = new Set(ids);
  // Map temporary split tracks back to their visible rows.
  if (arr !== store.state.model?.arr && S.many) {
    S.targets = new Set(selected.filter((id,i) => ids.includes(remap?.tracks[i] ?? id)));
  }
  S.mixed = ids.length > 1 && ids.some(id => {
    const row = trackValues(arr, id);
    return row.ref !== tv.ref || row.root !== tv.root;
  });
  if (S.many && store.state.selection?.scope==='riga') {
    for (const id of selected) if (S.notes?.has(id)) S.targets.add(id);
    if (S.targets.size>1 && S.targets.size>ids.length) S.mixed=true;
  }
  S.entry = tv && tv.soundKey != null ? (arr.sounds || {})[tv.soundKey] || null : null;
  S.mode = tv && tv.kind === 'sound' ? 'traccia' : 'libreria';
  S.role = tv && tv.kind === 'sound' ? geo.guessRole(tv.ref, S.entry, svc().api?.soundInfo?.(tv.ref)) : { categoria: null, ruolo: null };
  S.noteNum = null;
  if (tv && tv.kind === 'sound') {
    const t = arr.tracks.find((x) => x.id === ids[0]);
    if (typeof tv.note === 'number') S.noteNum = tv.note;
    else if (t && t.note != null) S.noteNum = Number(t.note);
  }
}

// ------------------------------------------------------------------ data

// Read the metadata once. Filtering and paging never load samples or redraw thousands of glyphs.
async function bank(api, mine, token) {
  if (mapCache.has(mine)) return mapCache.get(mine);
  const query = mine ? { personali: true, limite: 400 } : { limite: 10000 };
  let result = await api.soundMap(query);
  if (result?.totale > query.limite && token === S.catalogToken) {
    result = await api.soundMap({ ...query, limite: result.totale });
  }
  const points = (result?.punti || result?.risultati || (Array.isArray(result) ? result : []))
    .filter(p => p?.ref && (!mine || geo.personal(p.ref)));
  if (token === S.catalogToken) {
    mapCache.set(mine, points);
    if (!mine) S.total = result?.totale || points.length;
  }
  return points;
}

function scoreKey() {
  const {project, model} = store.state;
  return JSON.stringify([project?.p, model?.arr?.meta?.roccia_score?.file]);
}

async function loadMap(refresh = false) {
  const token = ++S.catalogToken;
  S.scoreKey = scoreKey();
  if (!refresh) {
    ++S.loadToken;
    restoreAudition();
    resetData();
    S.catalog = new Map();
    S.sky = S.index = S.score = null;
    S.planner=S.routing=S.available=null;
    S.pool = [];
  }
  const api = svc().api;
  if (store.state.caps?.libreria === false || !api?.soundMap) {
    S.status = 'nolib';
    renderPanel();
    return;
  }
  if (!refresh) {
    S.status = 'carico';
    renderPanel();
  }
  let keepTrial = false;
  try {
    const [normal, mine, score] = await Promise.all([bank(api, false, token), bank(api, true, token).catch(() => []),
      refresh ? S.score : projectScore(api,store.state.project?.p,store.state.model)]);
    if (token !== S.catalogToken) return;
    const catalog = new Map([...normal, ...mine].map(p => [p.ref,p]));
    // An external publication may arrive during a pinned audition. Keep the
    // exact heard arrangement unless a participating sound actually changed.
    const unchanged = ref => {
      const before = S.catalog.get(ref), after = catalog.get(ref);
      return before && after && ['root_midi','role','category','licence','music_use','duration_s']
        .every(k => before[k] === after[k]);
    };
    keepTrial = refresh && S.pinned && S.candidate && unchanged(S.candidate.ref) &&
      (!S.orch || [...S.orch.choices.values()].every(choice => unchanged(choice.ref)));
    S.catalog = catalog;
    S.failed.clear();
    S.sky=S.planner=S.routing=null;
    S.score=score;
    S.notes=melodicParts(score,store.state.model);
    readTrack();
    if (token !== S.catalogToken) return;
    S.recent = !refresh && S.prefs ? S.prefs.refs('recent',catalog.keys()).slice(0,8).reverse() :
      S.recent.filter(ref=>S.catalog.has(ref));
    S.index = indexCatalog(readNames());
    S.names = S.index.names;
  } catch (err) {
    if (token !== S.catalogToken) return;
    console.warn('[costellazione] mappa', err);
    if (refresh) return;
    S.status = 'errore';
    renderPanel();
    return;
  }
  S.library = availability();
  filterMap(keepTrial,refresh);
}

// Map, hit testing, search and facet counts share the same playable references.
// Only inspect metadata here. Decoding the whole bank would block each visit.
function availability(accepts) {
  const refs=new Set(),counts=new Map(),engines=new Map();
  for (const item of S.catalog.values()) {
    if (S.failed.has(item.ref) || accepts && !accepts(item)) continue;
    const {ref,category}=item;
    refs.add(ref);
    if (category) counts.set(category,(counts.get(category)||0)+1);
    if (ref.startsWith('pack:presets/')) {
      const key=ref.split('/')[1];
      engines.set(key,(engines.get(key)||0)+1);
    }
  }
  const categories=[...counts].map(([categoria,n])=>({categoria,n})).sort((a,b)=>b.n-a.n);
  return {refs,categories,engines};
}

// Drop only files that failed a real request, never a seed whose companion
// failed. A fresh visit or a library refresh retries the original catalog.
function hideFailed(refs) {
  for (const ref of refs) S.failed.add(ref);
  S.planner=S.routing=null;
  S.library=availability();
  filterMap(false,true);
  toast('Campione non disponibile. Riapri la Libreria per riprovare.','errore');
}

// An orange row selection is a set of possible destinations. Audition and
// commit use the same one. Partial-note edits keep their existing split plan.
function routes() {
  const {model,selection,solo,mute,loop}=store.state;
  if (!model?.tracks || selection?.hits?.length || selection?.bars ||
      !(solo?.length || selection?.scope==='riga' || S.notes?.has(S.trackId) || S.mixed && S.targets.size>2)) return null;
  const ids=S.trackId ? S.targets : null;
  const prev=S.routing;
  if (prev && prev.model===model && prev.ids===ids && prev.solo===solo &&
      prev.mute===mute && prev.loop===loop && prev.catalog===S.catalog) return prev;
  const allowed=model.tracks.filter(t=>(t.kind==='sound' || S.notes?.has(t.id)) && t.ref);
  const restrict=allowed.some(t=>ids && !ids.has(t.id) || solo?.length && !solo.includes(t.id));
  const matcher=matchRows(model,{ids,solo,mute,loop,restrict,inContext:true,notes:S.notes,
    catalog:S.catalog,soundInfo:ref=>svc().api?.soundInfo?.(ref)});
  return {model,ids,solo,mute,loop,catalog:S.catalog,...availability(matcher.accepts),choose:matcher.choose};
}

// Build the catalog index once per visit. Only score the active rows and
// reuse their shortlists across pointer moves, searches and variations.
function planScope() {
  const {model,loop}=store.state;
  if (!model || !svc().audio?.update) return null;
  const source=model.tracks ? model : buildModel(model.arr);
  // Whole-base trials have their own pins. One-sound suggestions must
  // follow the actual destination, even when only a few hits are selected.
  const {mute,solo}=store.state;
  const ids=S.ensemble ? orchestraScope(store.state,source) :
    new Set(source.tracks.filter(t=>trackAudible(t,mute,solo) &&
      (!S.trackId || (S.routing && S.many ? S.targets.has(t.id) : t.id===S.trackId))).map(t=>t.id));
  const span=S.ensemble ? loop : startingRange(store.state.selection,source.bars,loop);
  const key=JSON.stringify([S.ensemble,ids && [...ids],loop,mute,solo,span]);
  const old=S.planner;
  if (old?.model===model && old.catalog===S.catalog && old.notes===S.notes && old.key===key) {
    old.engine.setMode(S.discovery);
    return old;
  }
  const bank=old?.catalog===S.catalog ? old.bank : palette(S.index.rows.filter(p=>!S.failed.has(p.ref)),ref=>svc().api?.soundInfo?.(ref));
  // Only audible rows contribute to spectral overlap. In whole-base
  // listening libraryGroup isolates its own selection.
  const listening={...source, tracks:source.tracks.filter(t=>S.ensemble && ids ?
    ids.has(t.id) : trackAudible(t,mute,solo))};
  const engine=orchestra(listening,bank,S.notes,ids,loop,S.discovery,span);
  return S.planner={model,catalog:S.catalog,notes:S.notes,key,ids,...availability(engine.accepts),bank,engine,barS:source.barS};
}

// A catalogue query only changes the map. A clicked audition belongs to
// the user until they replace, keep or cancel it, even outside the results.
function filterCatalog() {
  filterMap(!!(S.pinned && S.candidate));
}

function filterMap(keepTrial = false, preserveZoom = false) {
  if (S.status === 'nolib' || S.status === 'errore') return;
  if (!S.index) return;
  const { rows, own, others, find } = S.index;
  S.routing=S.ensemble ? null : routes();
  const planner=S.ensemble || S.discovery ? planScope() : null;
  const group=S.ensemble ? planner : null;
  S.available=S.ensemble ? group ?? availability(()=>false) : S.routing ?? S.library;
  const {refs,categories,engines}=S.available;
  if (S.filtro && !categories.some(c=>c.categoria===S.filtro)) S.filtro=null;
  if (!engines.size || (S.preset!=='*' && !engines.has(S.preset))) S.preset='';
  if (S.mode === 'traccia') S.role = geo.guessRole(S.track.ref, S.entry,
    S.catalog.get(S.track.ref) || svc().api?.soundInfo?.(S.track.ref));
  const { categoria, ruolo } = S.role;
  const byTrack = !S.all && !S.mixed && S.mode === 'traccia' && !S.search.trim();
  let selected = others;
  if (byTrack) {
    const cat = categoria ? others.filter(p => p.category === categoria) : others;
    const role = ruolo ? cat.filter(p => p.role === ruolo || p.subcategory === ruolo) : cat;
    selected = role.length >= 12 ? role : cat.length >= 12 ? cat : others;
  }
  S.by = byTrack || S.filtro || S.preset ? 'role' : 'category';
  S.pool = S.mine ? own : S.preset
    ? others.filter(p => p.ref.startsWith('pack:presets/' + (S.preset === '*' ? '' : S.preset+'/')))
    : S.filtro
    ? rows.filter(p => p.category === S.filtro) : [...own, ...selected];
  if (S.search.trim()) {
    const allowed = new Set(S.pool);
    S.pool = find(S.search).filter(s=>allowed.has(s));
  }
  if (!keepTrial) restoreAudition();
  svc().audio?.libraryGroup?.(group?.ids ?? null);
  if (S.available!==S.library || S.failed.size) S.pool=S.pool.filter(s=>refs.has(s.ref));
  const token = ++S.loadToken;
  resetData(keepTrial);
  if (S.discovery) {
    // Rank after search, never by slicing the previous search results.
    // Keep catalog objects for coordinates, aliases and local naming.
    const full=S.pool.length===rows.length || (S.ensemble && S.pool.length===refs.size);
    const allowed=full ? null : new Set(S.pool.map(p=>p.ref));
    S.ranked=planner?.engine.ranked(null,allowed,24) ?? [];
    S.sounds=S.ranked.map(({d})=>S.catalog.get(d.item.ref));
  } else S.sounds = S.pool;
  S.active = new Set(S.sounds.map(p=>p.ref));
  if (!keepTrial && !preserveZoom) changeCamera(home);
  S.byRef = new Map(S.sounds.map((p, i) => [p.ref, i]));
  if (keepTrial && S.candidate) S.focus=S.byRef.get(S.candidate.ref) ?? -1;
  S.status = S.sounds.length ? 'ok' : 'vuoto';
  layout(true);
  renderPanel();
  placeCurrent(token).then(() => { if (token === S.loadToken) renderPanel(); });
}

/** The current sound on the map, and its most similar sounds for the list. */
async function placeCurrent(token) {
  S.cur = -1;
  S.curPos = null;
  S.curEstimated = false;
  if (S.mode !== 'traccia' || !S.track || !S.track.ref || S.mixed) return;
  const ref = S.track.ref;
  const current = S.byRef.has(ref) ? ref : svc().api?.soundInfo?.(ref)?.ref;
  if (S.byRef.has(current)) {
    S.cur = S.byRef.get(current);
    S.curPos = { x: S.sounds[S.cur].x, y: S.sounds[S.cur].y };
  }
  const api = svc().api;
  if (!S.discovery && !S.ensemble && !S.routing && !S.mine && !S.filtro && !S.search.trim() && api?.similar && (/^(pack|starter|user):/.test(ref) || geo.personal(ref))) {
    try {
      const ans = await api.similar(ref, 12);
      if (token !== S.loadToken) return;
      S.similars = ((ans && (ans.simili || ans.risultati)) || [])
        .filter(s => s?.ref && s.ref !== ref && !S.failed.has(s.ref)).map(catalogSound);
    } catch (err) {
      if (token === S.loadToken) S.similars = [];
    }
  }
  if (token !== S.loadToken) return;
  if (!S.curPos) {
    const est = geo.estimatePosition(S.similars.map((s) => s.ref), new Map(S.sounds.map((p) => [p.ref, p])));
    if (est) {
      S.curPos = est;
      S.curEstimated = true;
    }
  }
}

// ------------------------------------------------------------------ geometry

function layout(force = false) {
  const G = S.G;
  if (!G) return;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!force && now - S.insetsAt < 500) return;
  S.insetsAt = now;
  const ins = edgeInsets(G, false);
  ins.top += 40;
  if (S.discovery) {
    if (G.w>=1000) ins.right+=348;
    else ins.top+=Math.min(132,Math.max(0,G.h-350));
  }
  ins.bottom += store.state.model?.tracks?.length ? 72 : 34;
  const area = geo.mapArea(G.w, G.h, ins);
  const matches = box => box && ['x0', 'x1', 'y0', 'y1'].every(k => box[k] === area[k]);
  const same = matches(S.area);
  if (same && !force) return;
  S.area = area;
  S.ins = ins;
  if (!same || !S.sky || S.sky.points.size !== S.catalog.size) {
    const saved = S.index?.layout;
    S.sky = matches(saved?.area) ? {area,points:saved.points} : skyMap(S.index?.rows || [], area);
    // Keep coordinates, never the canvas bitmap or the current selection.
    if (S.index) S.index.layout = {area,points:S.sky.points};
  }
  S.scr = S.sounds.map(p => S.sky.points.get(p.ref));
  if (!same || S.cam!==home && S.scr.length && !S.scr.some(p=>inside(project(p,S.cam),area))) changeCamera(home);
  const limit=S.discovery ? (G.w>=700 ? 3 : 2) : (S.scr.length<=8 ? S.scr.length : 0);
  const labels=S.sounds.slice(0,limit).map((s,i)=>S.discovery ?
    '0'+(i+1)+' · '+geo.trunc(nameOf(s),G.w>=700 ? 24 : 14) : nameOf(s));
  S.results=labels.length ? geo.resultLabels(S.scr,labels,area,text=>G.measure(text,12,'mono',.45)) : null;

}

function screenPoint(i) {
  const p = S.scr[i];
  if (!p) return null;
  const pos = project(p,S.cam);
  if (S.sky?.cam===S.cam) {
    const moved=S.sky.shifted?.get(p);
    if (moved) return moved;
    pos.y+=waveY(S.sky,pos.x);
  }
  return inside(pos,S.area) ? pos : null;
}

function middle() {
  const {x0,x1,y0,y1}=S.area;
  return {x:(x0+x1)/2,y:(y0+y1)/2};
}

function changeCamera(cam) {
  leaveStar();
  if (cam===S.cam) return;
  S.cam=cam;
  S.hover=-1;
  for (const p of S.pointers.values()) p.moved=true;
  const reset=S.panel?.querySelector?.('[data-act="home"]');
  if (reset) {
    reset.hidden=cam.z===1;
    const label=cam.z.toFixed(1)+'× ↺';
    if (reset.textContent!==label) reset.textContent=label;
  }
}

function pick(e) {
  if (!inside(e,S.area)) return -1;
  const pinned=S.pinned && screenPoint(S.focus);
  if (pinned && Math.hypot(pinned.x-e.x,pinned.y-e.y)<=8) return S.focus;
  const offset=S.sky?.cam===S.cam ? waveY(S.sky,e.x) : 0;
  const at=unproject({x:e.x,y:e.y-offset},S.cam);
  const radius=Math.max(S.scr.length>300?(S.pinned && e.raw?.pointerType!=='touch'?3.5:7):14,4*Math.sqrt(S.cam.z));
  const shifted=S.sky?.cam===S.cam && S.sky.shifted;
  let i=-1;
  if (shifted?.size) {
    let best=radius**2;
    for (let j=0;j<S.scr.length;j++) {
      const p=S.scr[j];
      const q=shifted.get(p);
      const dx=(q?.x ?? p.x*S.cam.z+S.cam.x)-e.x;
      const dy=(q?.y ?? p.y*S.cam.z+S.cam.y+offset)-e.y;
      const d=dx*dx+dy*dy;
      if (d<=best) { best=d; i=j; }
    }
  } else i=geo.pickPoint(S.scr,at.x,at.y,radius/S.cam.z);
  if (i>=0 && screenPoint(i)) return i;
  if (S.cam===home && S.results) {
    return S.results.find(l=>Math.abs(l.y-e.y)<=9 && e.x>=l.left-5 && e.x<=l.right+5)?.index ?? -1;
  }
  return -1;
}

function moveSky(from,to,factor=1) {
  changeCamera(navigate(S.area,S.cam,from,to,factor,S.scr));
}

function overTracks(e) {
  const strip=trackStrip();
  return strip && e.y>=strip.y-14 && e.y<=strip.y+28;
}

function mapGesture(e) {
  const id=e.raw?.pointerId ?? 0;
  const down=S.pointers.get(id);
  if (e.type==='wheel' && inside(e,S.area)) {
    const unit=e.raw?.deltaMode===1?16:e.raw?.deltaMode===2?S.G.h:1;
    const factor=Math.exp(-e.deltaY*unit*(e.ctrl ? .012 : .0025));
    moveSky(e,e,factor);
    return true;
  }
  if (e.type==='down' && !e.button && !e.meta && !e.ctrl && (inside(e,S.area) || S.pinned && !overTracks(e))) {
    if (S.probe && !S.probe.live && !S.orch) leaveStar();
    if (S.pointers.size>=2) return true;
    const multi=S.pointers.size>0;
    for (const p of S.pointers.values()) p.moved=true;
    // The points move with the audio. A click at the listening position
    // must keep the arrangement being heard even if a neighbour drifts closer.
    const probe=S.ensemble && S.orch && S.probe;
    const i=probe && Math.hypot(probe.x-e.x,probe.y-e.y)<5 ? probe.i : pick(e);
    S.pointers.set(id,{x:e.x,y:e.y,i,moved:multi});
    return true;
  }
  if (!down) return false;
  const travel=Math.hypot(e.x-down.x,e.y-down.y);
  if (e.type==='move') {
    if (!down.moved && travel<5) return true;
    leaveStar();
    down.moved=true;
    const other=S.pointers.size>1 && [...S.pointers.values()].find(p=>p!==down);
    if (other) {
      const centre=p=>({x:(p.x+other.x)/2,y:(p.y+other.y)/2});
      const dist=p=>Math.max(4,Math.hypot(p.x-other.x,p.y-other.y));
      moveSky(centre(down),centre(e),dist(e)/dist(down));
    } else moveSky(down,e);
    down.x=e.x;
    down.y=e.y;
    S.hover=-1;
    if (S.G.canvas?.style) S.G.canvas.style.cursor='grabbing';
  } else if (e.type==='up' || e.type==='leave') {
    S.pointers.delete(id);
    if (S.G.canvas?.style) S.G.canvas.style.cursor=S.cam.z>1?'grab':'';
    const click=e.type==='up' && e.raw?.type!=='pointercancel' && !down.moved && travel<5;
    if (click && S.ensemble && S.orch && down.i>=0 && down.i===S.focus) {
      confirmOrPin();
    } else if (click && S.pinned && down.i>=0 && down.i===S.focus) {
      // Keep the pinned destination stable for the browser's dblclick.
      return true;
    } else if (click && S.pinned && down.i<0) {
      cancelTrial();
    } else if (click && down.i>=0) {
      S.hover=down.i;
      S.shelf=null;
      S.lens=S.more=S.importing=false;
      if (S.probe?.live && S.focus===down.i) {
        // Pin the exact running audition without restarting the sample.
        S.probe=null;
        S.pinned=true;
        renderPanel();
      } else setFocus(down.i,{now:true,pin:true});
    } else leaveStar();
  }
  return true;
}


// ------------------------------------------------------------------ listening

// Similarity and text search can return a sparse row from another page.
// Use the same tuning and family as the map and the Suono view.
function catalogSound(sound) {
  const full = S.catalog.get(sound.ref) || svc().api?.soundInfo?.(sound.ref);
  return full ? { ...sound, ...full } : sound;
}

function soundAt(i) {
  return i >= 0 ? S.sounds[i] : null;
}

function recommendation(sound) {
  return S.ranked[S.byRef.get(sound.ref)];
}

// Respect a deliberate selection first. An automatic assignment is private
// to this trial and only changes the selected row when the user keeps it.
function destination(sound) {
  const suggested=recommendation(sound);
  if (suggested && (S.routing || !S.trackId)) return trackValues(store.state.model.arr,suggested.id);
  if (S.routing) {
    const row=S.routing.choose(sound,store.state.playing ? store.clock() : null);
    return row ? trackValues(store.state.model.arr,row.id) : null;
  }
  if (S.trackId) return S.mode === 'traccia' ? { ...S.track, id:S.trackId } : null;
  const {model, mute, solo, loop, playing} = store.state;
  if (!model?.arr) return null;
  const row = chooseTarget(model.tracks ? model : buildModel(model.arr), sound,
    { mute, solo, loop, notes:S.notes, time:playing ? store.clock() : null, inContext:!!S.probe, catalog:S.catalog, soundInfo:ref=>svc().api?.soundInfo?.(ref) });
  return row ? trackValues(model.arr,row.id) : null;
}

function replacement(arr,id,sound,edit=editModel) {
  const next=edit.setSound(arr,id,sound.ref,soundOptions(sound));
  return S.trackId && !S.routing ? next : adaptReplacement(next,id,sound);
}

function prepare(sound) {
  if (!S.layer && S.candidate?.ref === sound.ref) return;
  restoreAudition();
  S.candidate = sound;
  S.destination = destination(sound);
  const st=store.state;
  if (S.destination && (S.routing || !S.trackId || sound.category==='ir' || sound.kind==='loop')) {
    S.swap=contextualSwap(st.model,S.destination.id,sound,soundOptions(sound),S.notes,
      st.playing ? store.clock() : svc().audio?.position?.(),st.loop);
  }
}

function moveDestination(direction) {
  const {model,selection,voiceRec,solo,mute,loop,playing}=store.state;
  const sound=S.candidate;
  if (!sound || S.layer || S.confirmAll || voiceRec || !model?.tracks ||
      selection?.hits?.length || selection?.bars) return false;
  const at=playing && !S.excerpt ? store.clock() : null;
  const current=S.destination?.id ?? S.trackId;
  const rows=matchRows(model,{ids:S.many ? S.targets : null,solo,mute,loop,notes:S.notes,
    catalog:S.catalog,soundInfo:ref=>svc().api?.soundInfo?.(ref)}).alternatives(sound,at);
  const start=model.tracks.findIndex(t=>t.id===current);
  const byId=new Map(rows.map(r=>[r.id,r]));
  const n=model.tracks.length;
  // Follow the order on the canvas in either direction. When the transport
  // is moving, prefer lines with another attack within the next two bars.
  let target=null;
  for (let step=1;step<=n;step++) {
    const index=start<0 ? (direction>0 ? step-1 : n-step) : (start+direction*step+n)%n;
    const row=byId.get(model.tracks[index].id);
    if (!row || row.id===current) continue;
    if (row.wait<=2) { target=row; break; }
    if (!target || row.wait<target.wait) target=row;
  }
  if (!target) {
    toast('Nessun’altra riga compatibile nella selezione.');
    return true;
  }
  const id=target.id;
  const opts=soundOptions(sound);
  const swap=contextualSwap(model,id,sound,opts,S.notes,at ?? S.excerpt?.at,loop) ||
    {id,arr:adaptReplacement(editModel.setSound(model.arr,id,sound.ref,opts),id,sound)};
  restoreAudition();
  S.candidate=sound;
  S.pinned=true;
  S.destination=trackValues(model.arr,id);
  S.swap={...swap,manual:true};
  listen(sound);
  renderPanel();
  return true;
}

function targetLabel() {
  const ids = [...S.targets];
  return ids.length > 3 ? ids.length + ' TRACCE · ' + ids.slice(0,2).join(', ').toUpperCase() + '…' :
    ids.join(' + ').toUpperCase();
}

// Sweeping over the bank with the entire song selected must never turn
// dozens of unrelated instruments into simultaneous copies of one sample.
function previewAlone() {
  return !S.swap?.manual && !S.routing && S.mixed && S.targets.size > 2 && !S.confirmAll;
}

function destinationLabel(now) {
  const t = S.destination;
  if (previewAlone()) return 'SOLO CAMPIONE · ' + S.targets.size + ' TRACCE SELEZIONATE';
  if (!t) return 'SOLO CAMPIONE · SCEGLI UNA TRACCIA IN BASSO';
  if (S.swap?.manual) return t.id.toUpperCase()+' · ↑↓ RIGA';
  if (S.many && !S.routing) return targetLabel();
  if (S.swap?.ir) return t.id.toUpperCase()+' · RIVERBERO';
  if (S.swap) return t.id.toUpperCase()+' · '+S.swap.events.length+(S.swap.parents ? ' ACCENTI' : ' NOTE MIDI');
  let note = noteName(t.note ?? S.layer?.note ?? S.candidate.root_midi);
  if (t.note === 'varie') {
    const { model, loop } = store.state;
    const track = model.byId?.get(t.id);
    const hit = track && Number.isFinite(now) && !preview.split ? lastHit(track.events, now, model, loop) : null;
    note = hit ? noteName(hit.note ?? S.candidate.root_midi) : 'NOTE DEL BRANO';
  }
  return t.id.toUpperCase() + (note === '—' ? '' : ' · ' + note);
}

// Only a settled pointer is a request. During a slow read the pointer can
// change any number of times. No queue, no speculative neighbours, and no
// change to the transport or project while the sample is loading.
function forgetProbe() {
  clearTimeout(S.probe?.timer);
  S.probe=null;
}

function leaveStar() {
  if (S.probe && S.orch && !S.pinned) return cancelTrial();
  const live=S.probe?.live;
  forgetProbe();
  if (live && !S.pinned) {
    S.focus=-1;
    restoreAudition();
  }
}

async function hearStar() {
  const probe=S.probe;
  if (S.reading || !probe?.ready || probe.live) return;
  S.reading=true;
  const audio=svc().audio;
  try {
    if (S.ensemble) {
      if (!S.pinned && !S.pointers.size && S.hover===probe.i && !store.state.voiceRec)
        await tryOrchestra(probe.sound,false,probe);
      return;
    }
    if (audio?.prepareHover && !await audio.prepareHover(probe.sound.ref,store.state.project?.p)) {
      if (S.probe===probe && !S.pinned && !store.state.voiceRec) hideFailed([probe.sound.ref]);
      return;
    }
    if (S.probe!==probe || S.pinned || S.pointers.size || S.hover!==probe.i || store.state.voiceRec) return;
    prepare(probe.sound);
    S.focus=probe.i;
    S.probe=probe;
    probe.live=true;
    listen(probe.sound);
  } catch (error) {
    if (S.probe===probe) console.warn('[libreria] anteprima',error);
  } finally {
    S.reading=false;
    if (S.probe!==probe && S.probe?.ready) hearStar();
  }
}

function hoverStar(i,e) {
  if (S.hover===i && (i<0 || S.pinned || S.probe)) {
    if (S.probe) { S.probe.x=e.x; S.probe.y=e.y; }
    return;
  }
  leaveStar();
  S.hover=i;
  if (S.keptRef && S.sounds[i]?.ref===S.keptRef) return;
  S.keptRef=null;
  if (i<0 || store.state.voiceRec || S.pinned || S.layer || S.more || S.importing || S.shelf || S.pointers.size ||
      e.raw?.pointerType==='touch' || e.raw?.buttons || e.ctrl || e.meta) return;
  scheduleProbe(i,S.sounds[i],e);
}

function scheduleProbe(i,sound,e,panel=false) {
  const delay=S.ensemble ? ORCHESTRA_DWELL_MS : DWELL_MS;
  const probe=S.probe={i,x:e.x,y:e.y,sound,panel,delay,start:performance.now()};
  probe.timer=setTimeout(()=>{
    if (S.probe!==probe || store.state.voiceRec) return;
    probe.ready=true;
    hearStar();
  },delay);
}

function listenSoon(sound) {
  clearTimeout(S.timer);
  if (!sound) return;
  // Begin reading only after the pointer has settled, before making the
  // swap audible. Short flyovers do not queue a library of unneeded decodes.
  const warm = 45;
  S.timer = setTimeout(() => {
    svc().audio?.warmSample?.(sound.ref, store.state.project?.p);
    S.timer = setTimeout(() => listen(sound), HOVER_MS - warm);
  }, warm);
}

const preview = {};

// Keep the last eight distinct auditions across rooms without retaining
// the underlying samples. Replaying a neighbour never shuffles the buttons.
function recentStars() {
  return S.recent.filter(ref=>S.byRef.has(ref)).map(ref=>{
    const title=esc(nameOf(S.catalog.get(ref)));
    const color=S.sky?.points.get(ref)?.color || TOKENS.crema;
    return `<button data-act="recent" data-ref="${esc(ref)}" aria-label="Riprova ${title}" title="${title}" style="--star:${color}"></button>`;
  }).join('');
}
function remember(sound) {
  if (!S.catalog.has(sound.ref) || S.recent.includes(sound.ref)) return;
  S.recent.push(sound.ref);
  if (S.recent.length>8) S.recent.shift();
  const bar=S.panel?.querySelector?.('.cs-recent');
  if (bar) bar.innerHTML=recentStars();
}

const onsets=new WeakMap();
function audibleOnset(buf) {
  if (!buf?.numberOfChannels || !buf.sampleRate) return 0;
  if (onsets.has(buf)) return onsets.get(buf);
  let first=buf.length;
  for (let c=0;c<buf.numberOfChannels;c++) {
    const pcm=buf.getChannelData(c);
    for (let i=0;i<first;i++) if (Math.abs(pcm[i])>.0005) { first=i; break; }
  }
  const time=first===buf.length ? Infinity : first/buf.sampleRate;
  onsets.set(buf,time);
  return time;
}
function listen(sound) {
  const audio = svc().audio;
  if (!audio || !sound) return;
  const st = store.state;
  prepare(sound);
  const id = S.destination?.id;
  remember(sound);
  try {
    if (S.excerpt) return;
    if (!st.playing && id && !previewAlone() && audio.play && audio.stop && audio.seek && audio.update &&
        !st.voiceRec && !st.ascolta && !S.layer) {
      const at=audio.position?.() ?? 0;
      const target=S.swap?.id || id;
      const draft=buildModel(S.swap?.arr || replacement(st.model.arr,id,sound),st.model);
      const row=draft.byId.get(target);
      const buffer=audio.sampleCached?.(row.ref,st.project?.p);
      const passage=bestExcerpt(row,draft,S.swap?.ir ? {ref:row.ref,category:'drums'} : sound,
        st.loop,at,buffer?.duration,audibleOnset(buffer));
      if (passage) {
        // Install the trial before the scheduler sees the first attack.
        const clip=S.excerpt={at};
        const stop=()=>{ if (S.excerpt===clip) endExcerpt(); };
        S.draftModel=st.model;
        audio.update(draft,S.swap?.parents ?? null,true);
        audio.librarySolo?.(S.only ? target : null);
        Promise.resolve(audio.play(passage.start,{excerpt:sound.ref})).then(()=>{
          if (S.excerpt===clip) clip.timer=setTimeout(stop,30+1000*(passage.end-passage.start));
        }).catch(stop);
        return;
      }
    }
    if (st.playing && id && !previewAlone() && audio.audition) {
      audio.librarySolo?.(S.only ? S.swap?.id || id : null);
      if (S.swap && audio.update) {
        S.draftModel=st.model;
        audio.update(buildModel(S.swap.arr,st.model),S.swap.parents ?? null,true);
        return;
      }
      if ((!S.trackId || S.routing) && audio.update) {
        // Most swaps only change the buffer. Allocate an arrangement and
        // rebuild events only for an accent that actually needs a pitch/gate.
        const adapted=adaptReplacement(st.model.arr,id,sound);
        if (adapted!==st.model.arr) {
          const draft=editModel.setSound(adapted,id,sound.ref,soundOptions(sound));
          S.draftModel = st.model;
          S.destination = trackValues(draft,id);
          audio.update(buildModel(draft,st.model), null, true);
          return;
        }
      }
      const ids = S.routing ? (preview.ids=[id]) : previewTargets(st, audio, id, preview);
      S.auditioned = !!ids.length;
      for (const target of ids) audio.audition(target, sound.ref, { root_midi: sound.root_midi ?? null });
    } else if (audio.preview) {
      S.previewing = true;
      // There is no single reference pitch across different instruments.
      // An isolated sample must not inherit the first selected drum's key.
      const note = S.mixed ? null : S.noteNum;
      audio.preview(sound.ref, { p: st.project && st.project.p, note, root_midi: sound.root_midi ?? null });
    }
  } catch (err) {
    endExcerpt();
    console.warn('[costellazione] ascolto', err);
  }
}

function endExcerpt() {
  const clip=S.excerpt;
  if (!clip) return;
  S.excerpt=null;
  clearTimeout(clip.timer);
  const audio=svc().audio;
  audio.stop();
  if (S.draftModel && !S.orch) stopAudition();
  audio.seek(clip.at);
}

function restoreAudition() {
  const trial=S.orch;
  S.orch=null;
  endExcerpt();
  S.pinned = false;
  S.confirmAll = S.renaming = null;
  S.swap = S.destination = S.candidate = null;
  stopAudition();
  trial?.unpin?.();
}

function stopAudition() {
  forgetProbe();
  clearTimeout(S.timer);
  const audio = svc().audio;
  audio?.librarySolo?.(null);
  const trial = S.layer;
  if (S.draftModel && S.draftModel === store.state.model) audio.update(S.draftModel);
  S.draftModel = null;
  S.layer = null;
  if (trial?.draft && trial.model === store.state.model) audio.update(trial.model);
  if (S.previewing) audio?.preview?.(null);
  S.previewing = false;
  if (S.auditioned && audio && audio.audition) {
    try {
      restorePreview(store.state, audio, preview, id => audio.audition(id, null));
    } catch (err) {
      console.warn('[costellazione] audition', err);
    }
  }
  S.auditioned = false;
}

function setFocus(i, { now = false, pin = false } = {}) {
  leaveStar();
  if (i < 0 || i >= S.sounds.length) return;
  if (S.cam!==home && !screenPoint(i)) changeCamera(navigate(S.area,S.cam,project(S.scr[i],S.cam),middle()));
  if (pin) S.more = S.importing = false;
  if (S.ensemble) {
    if (pin) tryOrchestra(S.sounds[i]);
    return;
  }
  S.focus = i;
  prepare(S.sounds[i]);
  S.pinned = pin;
  renderPanel();
  if (now) {
    clearTimeout(S.timer);
    listen(S.sounds[i]);
  } else listenSoon(S.sounds[i]);
}

// A settled hover and an explicit choice share the same bounded loading path.
// Swap the scheduler model once, after the complete palette is available.
function currentOrchestra(trial) {
  const st=store.state;
  return S.orch===trial && trial.base===st.model && trial.project===st.project?.p && !st.voiceRec;
}

async function tryOrchestra(sound, again=false, probe=null, fromShelf=false) {
  const {model,project,voiceRec,playing,loop}=store.state;
  const {audio}=svc();
  if (!model || !sound || !S.ensemble || !audio?.update || (!again && !fromShelf && !S.byRef.has(sound.ref))) return;
  if (voiceRec) return toast('Termina prima la registrazione.');
  const previous=S.orch;
  if (again && !previous?.ready) return;
  const borrowed=S.excerpt;
  const at=borrowed ? borrowed.at : playing ? store.clock() : audio.position?.() ?? 0;
  let trial=previous;
  try {
    const planner=planScope();
    if (!planner?.refs.has(sound.ref)) return;
    const bar=again ? previous.bar : at/planner.barS;
    let variation=again ? previous.variation+1 : 0;
    let plan;
    for (let k=0;k<12;k++,variation++) {
      // orchestraScope has already reconciled pinned rows, solos and mutes.
      plan=planner.engine.plan(sound,{selected:recommendation(sound)?.id ?? S.trackId,variation,bar});
      if (!plan || !again || plan.choices.size!==previous.choices.size ||
          [...plan.choices].some(([id,c])=>previous.choices.get(id)?.ref!==c.ref)) break;
      plan=null;
    }
    if (!plan && probe) { probe.unavailable=true; return; }
    if (!plan) return toast(again ? 'Nessun’altra combinazione compatibile.' : 'Scegli un altro suono per le parti strumentali attive.');
    // A second choice made during a borrowed excerpt owns a new timer.
    // Keep continuous playback untouched when the user started it.
    if (borrowed) endExcerpt();
    const refs=[...new Set([...plan.choices.values()].map(c=>c.ref))];
    const originals=(model.tracks || []).filter(t=>!planner.ids || planner.ids.has(t.id)).map(t=>t.ref || t.stem);
    const unpin=audio.pinAudition?.([...refs,...originals],project?.p);
    trial=S.orch={...plan,base:model,project:project?.p,bar,sound,unpin};
    previous?.unpin?.();
    if (!probe) forgetProbe();
    S.pinned=!probe;
    S.focus=S.byRef.get(sound.ref) ?? -1;
    S.candidate=sound;
    if (!probe?.panel) S.more=S.importing=false;
    renderPanel();
    const failed=[];
    let next=0;
    const load=async()=>{
      while (currentOrchestra(trial) && next<refs.length) {
        const ref=refs[next++];
        if (!audio.sampleCached?.(ref,trial.project) && !await audio.prepareHover(ref,trial.project)) failed.push(ref);
      }
    };
    if (audio.prepareHover) await Promise.all(Array.from({length:Math.min(4,refs.length)},load));
    if (!currentOrchestra(trial)) return;
    if (failed.length) return hideFailed(failed);
    if (svc().monitorState?.().auto && audio.sampleCached) {
      balanceOrchestra(plan,ref=>audio.sampleCached(ref,trial.project));
      trial.auto=true;
    }
    const draft=buildModel(plan.arr,model);
    const target=draft.byId.get(plan.id);
    const excerpt=(!playing || borrowed) && !store.state.playing && (!store.state.ascolta || store.state.pinnedRows?.length) && audio.play && audio.stop && audio.seek;
    let passage;
    if (excerpt) {
      const buffer=audio.sampleCached?.(target.ref,trial.project);
      const onset=audibleOnset(buffer);
      if (!Number.isFinite(onset)) return hideFailed([target.ref]);
      passage=bestExcerpt(target,draft,sound,loop,at,buffer?.duration,onset);
      // A late attack can land after the gate. This is specific to these
      // rows and this loop, so don't blacklist the file in other modes.
      if (!passage) {
        planner.refs.delete(sound.ref);
        Object.assign(planner,availability(item=>planner.refs.has(item.ref)));
        filterMap(false,true);
        return toast('Il suono non entra nella parte selezionata.');
      }
    }
    S.draftModel=model;
    audio.update(draft,null,true);
    if (passage) {
      const clip=S.excerpt={at};
      await audio.play(passage.start,{excerpt:target.ref});
      if (!currentOrchestra(trial)) return;
      if (S.excerpt===clip) clip.timer=setTimeout(()=>{ if (S.excerpt===clip) endExcerpt(); },30+1000*(passage.end-passage.start));
    }
    trial.ready=true;
    if (probe && S.probe===probe) probe.live=true;
    remember(sound);
    renderPanel();
  } catch (error) {
    if (S.orch!==trial || !S.ensemble) return;
    cancelTrial();
    toast('Costellazione · '+error.message,'errore');
  }
}

function confirmOrPin() {
  if (S.orch.ready && (S.pinned || S.orch.choices.size===1)) return keepOrchestra();
  // A click during loading pins the preview. Never commit unheard audio.
  forgetProbe();
  S.pinned=true;
  renderPanel();
}

// Rebuild from the original rows, including their MIDI parts, so a subset
// never imports unrelated changes or an Auto correction for a discarded row.
export function selectedOrchestra(trial,ids) {
  const choices=[...trial.choices.values()].filter(c=>ids.has(c.id));
  if (!choices.length) return trial.base.arr;
  if (choices.length===trial.choices.size) return trial.arr;
  const arr=editModel.setSounds(trial.base.arr,choices);
  if (trial.auto) {
    const trims={...arr.meta?.constellation_mix};
    for (const {id} of choices) {
      const row=arr.tracks.find(t=>t.id===id);
      const full=trial.arr.tracks.find(t=>t.id===id);
      arr.sounds[row.sound].gain_db=trial.arr.sounds[full.sound].gain_db;
      const trim=trial.arr.meta?.constellation_mix?.[id];
      if (trim) trims[id]=trim;
      else delete trims[id];
    }
    arr.meta={...arr.meta,constellation_mix:trims};
  }
  return arr;
}

function chooseRows(act,id) {
  const t=S.orch;
  if (!t?.ready || !currentOrchestra(t)) return;
  if (act==='pick') t.pick=new Set();
  else if (act==='all-rows') t.pick=null;
  else if (t.pick && t.choices.has(id)) {
    if (!t.pick.delete(id)) t.pick.add(id);
  } else return;
  t.partial=t.pick ? selectedOrchestra(t,t.pick) : t.arr;
  svc().audio.update(t.partial===t.base.arr ? t.base : buildModel(t.partial,t.base),null,t.partial!==t.base.arr);
  renderPanel();
}

function keepOrchestra() {
  const trial=S.orch;
  if (!trial?.ready || !currentOrchestra(trial) || trial.pick?.size===0) return;
  S.draftModel=null;
  cancelTrial();
  if (svc().actions.apply('Costellazione · '+nameOf(trial.sound),()=>trial.partial ?? trial.arr)===null)
    svc().audio.update(trial.base);
  else {
    const kept=[...trial.choices.values()].filter(c=>!trial.pick || trial.pick.has(c.id));
    S.prefs?.remember(kept.map(c=>c.ref));
    S.keptRef=trial.sound.ref;
    toast('Costellazione tenuta · '+(trial.pick?.size ?? trial.choices.size)+' tracce');
  }
}

// ------------------------------------------------------------------ keep, layer

// Retuning in the library leaves earlier songs intact. Trying the same
// file again must still allow the new reference note to be kept on this row.
function matchesTrack(track, sound) {
  return sound.ref === track.ref && (!sound.upload || (sound.root_midi ?? null) === track.root);
}

function soundOptions(sound) {
  return {
    root_midi: sound.root_midi ?? null,
    role: sound.role || sound.category || geo.guessRole(sound.ref).ruolo || null,
    licence: sound.licence, description: sound.description,
    category: geo.guessRole(sound.ref, null, sound).categoria,
  };
}

async function tryLayer(sound) {
  const { audio, api } = svc();
  const { model, selection, project } = store.state;
  if (!model || !sound) return;
  if (S.layer && S.candidate?.ref === sound.ref) return;
  prepare(sound);
  if (!S.destination) {
    toast('Scegli una traccia di note in basso.');
    return;
  }
  const id = S.destination.id;
  if (S.swap) return toast('Tieni prima la sostituzione per aggiungere uno strato.');
  const plan = soundPlan(model.arr, id, S.routing ? null : selection);
  if (!plan.ids.length) return toast('Nessun colpo nella selezione.');
  stopAudition();
  S.pinned = true;
  S.more = S.importing = false;
  S.focus = S.byRef.get(sound.ref) ?? -1;
  const trial = S.layer = { model, selection, id };
  S.confirmAll = S.mixed && plan.ids.length > 1 ? { ref: sound.ref, layer: true } : null;
  renderPanel();
  try {
    const clip = audio.sampleCached?.(sound.ref, project?.p) ?? await audio.sample(sound.ref, project?.p);
    if (S.layer !== trial || store.state.model !== model || store.state.selection !== selection) return;
    if (!(clip?.duration > 0)) throw new Error('Campione non disponibile.');
    const durationOf = ref => audio.sampleCached?.(ref, project?.p)?.duration ??
      S.catalog.get(ref)?.duration_s ?? api?.soundInfo?.(ref)?.duration_s;
    // Older projects can use a local one-shot outside the indexed bank.
    // Ask only about source rows being doubled, never stems or neighbours.
    const missing = new Set();
    for (const target of plan.ids) {
      const row = plan.arr.tracks.find(t => t.id === target);
      const ref = plan.arr.sounds?.[row?.sound]?.file;
      if (ref?.startsWith('parts/') && !durationOf(ref)) missing.add(ref);
    }
    if (missing.size) {
      await Promise.all([...missing].map(ref => audio.sample(ref, project?.p)));
      if (S.layer !== trial) return;
    }
    const draft = projectLayers(model, plan, selection, sound.ref, soundOptions(sound), clip, durationOf);
    trial.note = draft.arr.tracks.find(row => draft.parents.get(row.id) === id)?.note;
    trial.draft = draft;
    audio.update(buildModel(draft.arr, model), draft.parents, true);
    renderPanel();
  } catch (err) {
    if (S.layer !== trial) return;
    cancelTrial();
    toast('Strato non disponibile · ' + err.message, 'errore');
  }
}

function keepLayer(sound, confirmed) {
  const trial = S.layer;
  if (!trial.draft || (S.confirmAll && !confirmed)) return;
  const { model, selection, draft, id } = trial;
  if (model !== store.state.model || selection !== store.state.selection) return cancelTrial();
  const { actions, ascolta, audio } = svc();
  // Hand the exact draft to history. Returning to the original audio here
  // would drop and restart the second voice on the very beat we keep it.
  S.layer = null;
  cancelTrial();
  const name = nameOf(sound);
  if (actions.apply(id + ': strato → ' + name, () => draft.arr, { layers: draft.parents }) === null) {
    audio.update(model);
    return;
  }
  if (ascolta?.active) {
    const children = [...draft.parents.keys()];
    const hits = selection.hits?.flatMap(h => [h, ...children.filter(c => draft.parents.get(c) === h.track)
      .map(track => ({ ...h, track }))]);
    actions.select({ ...selection, tracks: [...selection.tracks, ...children], hits });
  }
  finishChoice(sound, name);
}

function finishChoice(sound, name) {
  // Only an applied instrument belongs to the saved history. Hover and
  // pinned previews remain in the temporary strip above the map.
  if (S.catalog.has(sound.ref)) S.prefs?.remember(sound.ref);
  const lic = geo.licenceInfo(sound);
  if (lic.bozze) toast(`${name}: licenza ${lic.short}, solo bozze. Prima di pubblicare va sostituito.`, 'errore');
}

function chooseScope(partial) {
  const sound=S.candidate, id=S.destination?.id;
  if (!sound || !id || S.layer || S.confirmAll || S.renaming || previewAlone() || store.state.voiceRec) return;
  const trial={id,sound,options:soundOptions(sound),swap:S.swap,draftOnly:geo.licenceInfo(sound).bozze,
    adapt:!!(S.routing || !S.trackId || S.swap?.manual),name:nameOf(sound)};
  const {actions}=svc();
  if (partial) return actions.placeSound(sound,'tela',trial);
  const result=scopedSound(store.state.model,trial);
  if (!result) return toast('Nessuna nota disponibile su questa riga.');
  cancelTrial();
  if (actions.apply(id+' · '+trial.name,()=>result.arr)===null) return;
  actions.select?.(selRows([id]));
  finishChoice(sound,trial.name);
  actions.openView?.('tela');
}

async function keep(sound, confirmed = false) {
  if (S.ensemble) return keepOrchestra();
  if (!sound) return;
  if (S.layer) return keepLayer(sound, confirmed);
  const target = S.candidate?.ref === sound.ref ? S.destination : destination(sound);
  if (!target) {
    toast(S.track && S.track.kind === 'stem'
      ? 'È una parte suonata: lo strumento si cambia rifacendo la parte. Chiedilo all’AI.'
      : 'Scegli una traccia in basso.');
    return;
  }
  const { model, selection } = store.state;
  const id = target.id;
  if (S.swap && S.candidate?.ref===sound.ref) {
    const swap=S.swap;
    restoreAudition();
    const {actions}=svc();
    if (actions.apply(id+' · '+nameOf(sound),()=>swap.arr,{layers:swap.parents})!==null) {
      if (!selection?.tracks?.includes(id)) actions.select?.(selRows([swap.id]));
      else if (swap.parents) actions.select?.(selRows([...selection.tracks,swap.id]));
      finishChoice(sound,nameOf(sound));
    }
    return;
  }
  if (target.kind==='stem') return toast('Riprova il suono sulla melodia prima di tenerlo.');
  const plan = soundPlan(model.arr, id, S.routing ? null : selection);
  if (plan.ids.length && plan.ids.every(id => matchesTrack(trackValues(plan.arr, id),sound))) {
    cancelTrial();
    toast('È già il suono di questa traccia.');
    return;
  }
  if (S.mixed && plan.ids.length > 1 && !confirmed) {
    // A group of distinct instruments needs explicit confirmation. No repeat
    // of Enter, Tab or + should turn every instrument into a single sound.
    if (S.candidate?.ref !== sound.ref) { prepare(sound); listen(sound); }
    S.pinned = true;
    const groupTrial = previewAlone() && store.state.playing;
    S.confirmAll = { ref: sound.ref };
    if (groupTrial) {
      stopAudition();
      listen(sound);
    }
    renderPanel();
    return;
  }
  const actions = svc().actions;
  const token = S.loadToken;
  const edit = await loadEdit();
  if (token !== S.loadToken || S.layer || S.candidate !== sound) return;
  if (model !== store.state.model || selection !== store.state.selection) return;
  if (!actions || !edit) {
    toast('Lo studio non è pronto per le modifiche.', 'errore');
    return;
  }
  const name = nameOf(sound);
  restoreAudition();
  S.focus = S.hover = -1;
  try {
    const label = `${id}: suono → ${name}`;
    if (S.routing) {
      if (actions.apply(label,arr=>replacement(arr,id,sound,edit))===null) return;
    } else if (!applySound(store, id, label, (arr, target) => replacement(arr,target,sound,edit))) return;
  } catch (err) {
    console.warn('[costellazione] apply', err);
    toast('Non sono riuscito a cambiare il suono.', 'errore');
    return;
  }
  // Only a confirmed automatic match becomes the focus. Explicit selections
  // (including the remapped split rows) already point at the right notes.
  if (!selection?.tracks?.includes(id)) actions.select?.(selRows([id]));
  finishChoice(sound, name);
}

function removeLayer(lid) {
  const actions = svc().actions;
  const { model } = store.state;
  loadEdit().then((edit) => {
    if (!actions || !edit || store.state.model !== model) return;
    try {
      actions.apply(`${lid}: tolto lo strato`, (arr) => edit.removeTrack(arr, lid));
    } catch (err) {
      toast('Non sono riuscito a togliere lo strato.', 'errore');
    }
  });
}

function layers() {
  const arr = store.state.model && store.state.model.arr;
  if (!arr || !S.trackId) return [];
  const out = [];
  for (const t of arr.tracks || []) {
    if (t.id !== S.trackId && !t.id.startsWith(`${S.trackId}+`)) continue;
    const e = t.sound != null ? (arr.sounds || {})[t.sound] : null;
    out.push({ id: t.id, ref: e ? e.file : t.stem, base: t.id === S.trackId });
  }
  return out;
}

// ------------------------------------------------------------------ ⌘K

async function runQuery(text, parsed) {
  S.shelf=null;
  // A named family is an absolute request. Keep relative moves such
  // as “più scura” for the current sound when no family is specified.
  if (S.discovery && hasFamily(text) && S.index?.find(text).length) {
    S.search=text;
    return filterCatalog();
  }
  if (S.discovery && parsed.terms.length) {
    S.search=parsed.terms.join(' ');
    filterCatalog();
    if (!S.sounds.length || !(parsed.dx || parsed.dy)) return;
  } else if (S.ensemble && !S.discovery) { S.search=text; S.lens=true; return filterCatalog(); }
  const token = S.loadToken;
  const api = svc().api;
  const from = S.focus >= 0 ? S.sounds[S.focus] : S.curPos;
  let allowed = null;
  if (!S.discovery && parsed.terms.length && api && api.searchSounds) {
    const q = parsed.terms.join(' ');
    const { categoria, ruolo } = S.mode === 'traccia' ? S.role : { categoria: S.filtro, ruolo: null };
    const tries = [
      { q, ...(categoria ? { categoria } : {}), ...(ruolo ? { ruolo } : {}) },
      ...(ruolo ? [{ q, ...(categoria ? { categoria } : {}) }] : []),
      ...(categoria ? [{ q }] : []),
    ];
    let res = [];
    try {
      for (const t of tries) {
        const ans = await api.searchSounds({ ...t, limite: 60 });
        res = (ans && (ans.risultati || ans.simili)) || (Array.isArray(ans) ? ans : []);
        if (res.length) break;
      }
    } catch (err) {
      console.warn('[costellazione] cerca', err);
    }
    if (token !== S.loadToken) return;
    const local = (S.index?.find(q) ?? []).filter(s=>!S.failed.has(s.ref));
    if (S.failed.size) res=res.filter(s=>!S.failed.has(s.ref));
    if (S.routing) {
      res=res.filter(s=>S.routing.refs.has(s.ref));
    }
    const own = local.filter(p => geo.personal(p.ref) && (!S.routing || S.routing.refs.has(p.ref)));
    res = S.mine ? own : [...own, ...res.filter(p => !geo.personal(p.ref))];
    if (!S.mine && !res.length) res = local.filter(s=>!S.routing || S.routing.refs.has(s.ref)).slice(0,60);
    if (!res.length) {
      const actions = svc().actions;
      if (actions && actions.ask) {
        actions.ask(text, { tracce: S.trackId ? [S.trackId] : [], vista: 'costellazione' });
        toast(`Nessun suono per «${text}» qui: l'ho chiesto all’AI.`, 'claude');
      } else toast(`Nessun suono per «${text}».`);
      return;
    }
    allowed = new Map(res.map((s, i) => [s.ref, i]));
    S.found = { text, list: res.slice(0, 12).map(catalogSound) };
  }
  const skip = S.track ? S.track.ref : null;
  let i = geo.targetForMove(S.sounds, from, parsed, { allowed, skip });
  if (i < 0 && allowed) i = geo.targetForMove(S.sounds, from, { dx: 0, dy: 0 }, { allowed, skip });
  if (i < 0 && (parsed.dx || parsed.dy)) i = geo.targetForMove(S.sounds, from, parsed, { skip });
  if (i >= 0) setFocus(i, { now: true, pin: true });
  else if (S.found && S.found.list.length) {
    S.focus = -1;
    listen(S.found.list[0]);
    S.pinned = true;
    renderPanel();
  } else toast(`Niente più in là per «${text}».`);
}

// ------------------------------------------------------------------ the side panel (DOM)

const PANEL_CSS = `
.cs{font:11px/1.95 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--testo2);padding:4px 0 24px}
.cs-h{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--grigio2);margin-top:20px;font-size:10px}
.cs-h:first-child{margin-top:0}
.cs-r{display:flex;gap:7px;align-items:baseline;white-space:nowrap;overflow:hidden}
.cs-r:hover .cs-n{color:var(--testo)}
.cs button{border:0;padding:0 2px;color:var(--grigio2);font:inherit;letter-spacing:inherit;background:none;text-transform:inherit}
.cs button:hover{color:var(--crema)}
.cs-n{overflow:hidden;text-overflow:ellipsis;text-transform:none;letter-spacing:.03em;cursor:pointer}
.cs-c{color:var(--crema)}
.cs-f .cs-n{color:var(--testo)}
.cs-w{color:var(--arancio)}
.cs-s{color:#BDB5A9}
.cs-d{color:var(--grigio2);font-size:10px;line-height:1.6}
.cs-meta{display:flex;gap:7px;white-space:nowrap;letter-spacing:.05em}
.cs-meta span:last-child{overflow:hidden;text-overflow:ellipsis}
.cs-x{margin-top:24px;color:var(--grigio2);font-size:10px}
.cs-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 7px}
.cs-tools button,.cs .cs-keep{padding:3px 6px;border:1px solid var(--grigio3);cursor:pointer}
.cs-tools button[aria-pressed=true],.cs .cs-keep{color:var(--crema);border-color:var(--crema)}
.cs-tools input{width:100%;min-width:0;padding:6px;border:0;border-bottom:1px solid var(--grigio3);background:var(--nero,#000);color:var(--testo);font:inherit}
.cs-tools button:disabled{opacity:.4;cursor:default}
.cs-cats{display:grid;grid-template-columns:repeat(auto-fit,minmax(124px,1fr));gap:4px 10px}
.cs-cats button{display:flex;align-items:center;justify-content:space-between;text-align:left;gap:4px;cursor:pointer}
.cs-cats button[aria-pressed=true]{color:var(--crema)}
.cs-actions{display:flex;gap:8px;align-items:center;min-height:32px}
.cs button.cs-n{text-transform:none;color:var(--testo2);letter-spacing:.03em}
`;

function rowHtml(s, cls = '') {
  const lic = geo.licenceInfo(s);
  return `<div class="cs-r ${cls}" data-ref="${esc(s.ref)}">` +
    `<button data-act="play" title="ascolta">▶</button>` +
    `<span class="cs-s" style="color:${s.upload ? MINT : 'inherit'}">${s.star ? '★' : s.upload ? '●' : '&nbsp;'}</span>` +
    (S.ensemble ? '' : `<button data-act="layer" title="Prova sopra le stesse note" aria-label="Prova come strato">+</button>`) +
    `<button class="cs-n" data-act="focus" title="${esc(nameOf(s))} · ${esc(s.ref)}">${esc(geo.trunc(nameOf(s), 30))}</button>` +
    (s.upload ? `<button class="cs-upload" data-act="details" title="Categoria, nota di base e adattamento">${esc(CATEGORIES[s.category] || s.category)} ⌄</button>` : '') +
    (lic.bozze ? `<span class="cs-w">solo bozze</span>` : '') +
    `</div>`;
}

function soundLine(s) {
  const lic = geo.licenceInfo(s);
  const note = Number.isFinite(s.root_midi) ? `<span>Base ${noteName(s.root_midi)}</span>` : '';
  const rights = lic.bozze ? '<span class="cs-w">solo bozze</span>' : lic.credito ? '<span>serve il credito</span>' : '';
  const origin = geo.packName(s.ref) + ' · ' + lic.short;
  const title = [origin, s.preset, s.credit].filter(Boolean).join(' · ');
  return `<div class="cs-d cs-meta" title="${esc(title)}">${note}${rights}<span>${esc(origin)}</span></div>`;
}

function chosenSound() {
  if (S.uploads?.busy) return null;
  if (S.candidate) return catalogSound(S.candidate);
  // Import refresh clears the hover. A placement must still use the visible
  // upload, never silently fall back to the original instrument on the track.
  if (S.uploads?.current && !S.search.trim()) return S.uploads.current;
  if (S.mixed || S.mode !== 'traccia') return null;
  return S.catalog.get(S.track.ref) || svc().api?.soundInfo?.(S.track.ref);
}

function placementTools() {
  const sound = chosenSound();
  if (S.renaming) return `<div class="cs-tools">
    <input maxlength="60" data-act="alias" aria-label="Nome locale del suono" value="${esc(S.renaming.value)}">
    <button class="cs-keep" data-act="save-name">Salva</button>
    <button data-act="reset-name">Originale</button><button data-act="cancel-name">Annulla</button>
    <span class="cs-d">Per i progetti di questo browser</span></div>`;
  const disabled = sound ? '' : 'disabled';
  const label = sound && !S.candidate && S.uploads?.current ? `<div class="cs-d">Porta · ${esc(geo.trunc(nameOf(sound), 30))}</div>` : '';
  return label + `<div class="cs-actions">
    ${svc().actions?.placeSound ? `<button class="cs-keep" data-act="place" data-view="tela" ${disabled}>Porta in Tela</button>` : ''}
    <button data-act="rename" ${disabled}>Rinomina</button></div>`;
}

const monitors = {
  music: { label:'Musica', next:'solo', icon:'<path d="M2 12V9m3 2V5m3 6V7"/>' },
  solo: { label:'Solo suono', next:'constellation', icon:'' },
  constellation: { label:'Costellazione', next:'music', icon:
    '<path d="M2 10l5-6 2 6" stroke-width="1"/><g fill="currentColor" stroke="none"><circle cx="2" cy="10" r="1.6"/><circle cx="7" cy="4" r="1.7"/><circle cx="9" cy="10" r="1.5"/><circle cx="20" cy="16" r="1.7"/></g>' },
};

function monitorButton() {
  const {label,next,icon} = monitors[S.monitor];
  const hint = label+' · Passa a '+monitors[next].label;
  return `<button type="button" data-act="monitor" data-mode="${S.monitor}" aria-label="${hint}" title="${hint}">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M13 16V4l8 2v3l-8-2"/><ellipse cx="9.5" cy="17" rx="3.5" ry="2.6" fill="currentColor"/>${icon}
    </svg></button>`;
}

function cycleMonitor() {
  if (store.state.voiceRec) return toast('Termina prima la registrazione.');
  S.monitor = monitors[S.monitor].next;
  if (!svc().api?.demo) toast(monitors[S.monitor].label);
  if (S.only) {
    // Keep the phrase playing in place when isolating the current instrument.
    if (S.draftModel || S.auditioned) svc().audio.librarySolo?.(S.swap?.id || S.destination?.id);
    return renderPanel();
  }
  // Entering or leaving a whole-arrangement trial restores the previous audio.
  if (S.ensemble) S.all = true;
  store.set({hints:S.ensemble ? ORCHESTRA_HINTS : HINTS});
  if (!S.index) {
    const {model}=store.state;
    svc().audio?.libraryGroup?.(S.ensemble && model?.tracks ? orchestraScope(store.state,model) : null);
    return renderPanel();
  }
  filterMap(false,true);
  if (S.ensemble && !S.planner?.ids) svc().audio?.warmOrchestra?.(S.notes);
}

// The menu is independent of the map and its filters. A saved sound
// must still be playable on the active rows before it can be recalled.
function shelfButton() {
  if (!S.prefs || !S.index) return '';
  return `<button type="button" class="cs-bookmarks" data-act="shelf" aria-label="Preferiti e recenti" aria-expanded="${!!S.shelf}"
    aria-keyshortcuts="Shift+F" title="Preferiti e recenti · Maiusc F">
    <svg aria-hidden="true" width="18" height="22" viewBox="0 0 18 22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 2h12v18l-6-4-6 4Z"/></svg></button>`;
}

function favoriteButton(sound) {
  if (!S.prefs || !sound || !S.catalog.has(sound.ref)) return '';
  const on=S.prefs.favorite(sound.ref);
  const title=on ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti';
  return `<button type="button" class="cs-favorite" data-act="favorite" data-ref="${esc(sound.ref)}"
    title="${title} · F" aria-label="${title} · ${esc(nameOf(sound))}" aria-pressed="${on}">
    <span aria-hidden="true">${on?'★':'☆'}</span></button>`;
}

function shelfPanel() {
  if (!S.shelf || !S.prefs) return '';
  const favorites=S.shelf==='favorites';
  const refs=S.prefs.refs(S.shelf,S.available?.refs);
  const otherRows=!refs.length && S.prefs.refs(S.shelf,S.catalog.keys()).length;
  const empty=otherRows ? 'Nessun suono disponibile per queste tracce. Cambia selezione o modalità di ascolto.' :
    favorites ? 'Fissa un ascolto e tocca ☆ o premi F per ritrovarlo qui.' :
    'Qui ritrovi gli ultimi suoni applicati al brano.';
  const rows=refs.map(ref=>{
    const sound=S.catalog.get(ref);
    const name=esc(nameOf(sound));
    const label=esc(geo.roleWord(sound.role || sound.category) || geo.packName(ref));
    return `<div class="cs-saved-row">
      <button data-act="recall" data-ref="${esc(ref)}" aria-label="Prova ${name}" title="${name}" aria-current="${S.pinned && S.candidate?.ref===ref}">
        <span aria-hidden="true">▶</span><strong>${name}</strong><small>${label}</small>
      </button>${favoriteButton(sound)}</div>`;
  }).join('');
  return `<section class="cs-shelf" aria-label="Suoni salvati">
    <div role="group" aria-label="Elenco">
      <button data-act="shelf-tab" data-list="favorites" aria-pressed="${favorites}">Preferiti</button>
      <button data-act="shelf-tab" data-list="recent" aria-pressed="${!favorites}">Recenti</button>
      <button data-act="shelf" aria-label="Chiudi elenco" title="Chiudi · Esc">×</button>
    </div>
    <div class="cs-saved-list">${rows || `<p>${empty}</p>`}</div>
    <footer>${S.prefs.persistent?'Su questo dispositivo':'Solo per questa sessione'}${!favorites && refs.length ?
      '<button data-act="clear-recent" title="Cancella la cronologia dei suoni applicati">Svuota recenti</button>' : ''}</footer>
  </section>`;
}

function showShelf(kind) {
  if (!S.prefs || !S.index) return;
  leaveStar();
  S.shelf=kind;
  S.lens=S.importing=S.more=false;
  renderPanel();
  const selector=kind ? '.cs-shelf [aria-pressed=true]' : '.cs-bookmarks';
  S.panel?.querySelector?.(selector)?.focus({preventScroll:true});
}

function toggleFavorite(ref) {
  if (!S.prefs || !S.catalog.has(ref)) return;
  const on=S.prefs.toggle(ref);
  const scope=S.prefs.persistent ? '' : ' · Solo per questa sessione';
  toast((on ? 'Aggiunto ai preferiti' : 'Rimosso dai preferiti')+scope);
  renderPanel();
}

function recall(ref) {
  if (!S.shelf || !S.available?.refs.has(ref) || !S.prefs?.refs(S.shelf,[ref]).length) return;
  if (store.state.voiceRec) return toast('Termina prima la registrazione.');
  S.shelf=null;
  const sound=S.catalog.get(ref);
  const i=S.byRef.get(ref);
  if (i!=null) return setFocus(i,{now:true,pin:true});
  // A filtered-out choice is still available for an explicit audition.
  // Leave the active search, ranked map and zoom exactly as they were.
  if (S.ensemble) return tryOrchestra(sound,false,null,true);
  S.focus=-1;
  prepare(sound);
  S.pinned=true;
  clearTimeout(S.timer);
  listen(sound);
  renderPanel();
}

const discoveryHints={
  simili:'Vicini al timbro di partenza',
  compatibili:'Adatti alle note e al ritmo della parte',
  inaspettati:'Un timbro diverso per la stessa parte',
};

function discover(mode) {
  if (mode && !Object.hasOwn(affinityModes,mode)) return;
  leaveStar();
  S.lens=S.importing=S.more=false;
  S.shelf=null;
  S.discovery=mode;
  filterCatalog();
}

function discoveryButton() {
  if (!S.discovery && (!S.index || !store.state.model?.arr?.tracks?.length || !svc().audio?.update)) return '';
  const label=S.discovery && (S.lens || S.shelf) ? affinityModes[S.discovery] : 'Scopri';
  const hint=S.discovery ? S.lens || S.shelf ? 'Mostra le proposte' : 'Chiudi le proposte' : 'Trova suoni da provare nel brano';
  return `<button type="button" class="cs-discover" data-act="discover" aria-expanded="${!!S.discovery && !S.lens && !S.shelf}" title="${hint}">
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="currentColor"><path d="M9 2Q10 10 17 11Q10 12 9 20Q8 12 1 11Q8 10 9 2M16 0Q16 4 20 4Q16 4 16 8Q16 4 12 4Q16 4 16 0"/></svg>
    ${label}${S.discovery && !S.lens && !S.shelf?' ×':''}</button>`;
}

function discoveryPanel(filtered) {
  if (!S.discovery || S.lens || S.shelf) return '';
  const modes=Object.entries(affinityModes).map(([id,label])=>
    `<button data-act="affinity" data-affinity="${id}" title="${discoveryHints[id]}" aria-pressed="${id===S.discovery}">${label}</button>`).join('');
  const n=S.ranked.length;
  const i=Math.max(0,S.focus);
  const rec=S.ranked[i];
  const empty=filtered ? 'Togli i filtri per cercare in tutta la libreria.' :
    store.state.loop ? 'Prova un altro loop o una traccia con note attive.' :
    'Scegli una traccia strumentale con note attive e sorgente sbloccata.';
  let body=`<p role="status">${empty}</p>`;
  if (rec) {
    const name=esc(nameOf(S.sounds[i]));
    const prevNext=n<2 ? '' : `<button data-act="suggest" data-step="-1" aria-label="Prova il suono precedente">←</button>
      <button data-act="suggest" data-step="1" aria-label="Prova il suono successivo">→</button>`;
    body=`<div class="cs-audition">
      <button data-act="suggest" data-step="0" aria-label="Prova ${name}" title="Prova ${name}"><span aria-hidden="true">▶</span><strong>${name}</strong></button>
      <span>${i+1} / ${n}</span>${prevNext}</div>
      <p role="status"><b title="${esc(rec.id)}">${esc(geo.trunc(rec.id,22))}</b> · ${esc(rec.reason)}</p>`;
  }
  return `<section class="cs-discovery" aria-label="Scopri suoni">
    <div role="group" aria-label="Tipo di proposta">${modes}</div>
    <div class="cs-intent">${discoveryHints[S.discovery]}</div>
    ${body}</section>`;
}

function renderPanel() {
  // Keep the hovered button alive through loading and transport updates.
  if (S.probe?.panel) return;
  const panel = S.uploads?.list || S.panel;
  if (!panel) return;
  const st = store.state;
  const h = [];
  if (S.status === 'nolib') {
    panel.innerHTML = '';
    return;
  }
  const badge = S.discovery ? geo.fmtCount(S.sounds.length)+(S.sounds.length===1?' proposta su ':' proposte su ')+geo.fmtCount(S.pool.length) :
    geo.fmtCount(S.pool.length) + (S.pool.length===1 ? ' suono' : ' suoni');
  S.panel.classList?.toggle('importing',!!S.importing);
  const lens = `<button data-act="lens" class="cs-lens" aria-label="Cerca suoni" aria-expanded="${S.lens}" title="Cerca per genere, nome o effetto · /"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10" cy="10" r="6.8"/><path d="M15 15l6 6"/></svg></button>`;
  const isFiltered = S.search || S.mine || S.filtro || S.preset || !S.all;
  h.push('<div class="cs-bar">' +
    (S.discovery || S.shelf || S.lens || S.search.trim() ? '' : '<div class="cs-recent" role="group" aria-label="Ultimi ascolti">'+recentStars()+'</div>')+
    `<button data-act="home" ${S.cam===home?'hidden':''} title="Torna alla vista completa · 0">${S.cam.z.toFixed(1)}× ↺</button>`+
    discoveryButton() + monitorButton() + shelfButton() +
    (isFiltered ? '<button data-act="scope" data-filter="all" title="Rimuovi i filtri di ricerca">Tutti ×</button>' : '')+
    (S.lens ? `<input type="search" data-act="name" aria-label="Cerca per genere, nome o effetto" placeholder="Cerca cassa corta, basso scuro…" autocomplete="off" value="${esc(S.search)}">` : '')+
    lens+'</div>');
  h.push(S.shelf ? shelfPanel() : discoveryPanel(isFiltered));
  h.push(`<div class="cs-search" ${S.lens?'':'hidden'}>`);
  const byTrack = S.mode === 'traccia' && !S.mixed && !S.mine && !S.all && !S.search.trim();
  const available=S.available?.engines;
  const engines = S.preset && available ? [...available].map(([key, count]) =>
    `<button data-act="engine" data-engine="${esc(key)}" aria-pressed="${S.preset === key}">${esc(geo.packName('pack:presets/'+key+'/'))} · ${geo.fmtCount(count)}</button>`
  ).join('') : '';
  h.push(`<div class="cs-tools">` +
    (S.mode === 'traccia' && !S.mixed ? `<button data-act="scope" data-filter="track" aria-pressed="${byTrack}">Affini</button>` : '') +
    `<button data-act="scope" data-filter="all" aria-pressed="${!S.mine && !byTrack && !S.filtro && !S.preset}">Tutti</button>` +
    `<button data-act="scope" data-filter="mine" aria-pressed="${S.mine}">I miei</button>` +
    (available?.size ? `<button data-act="scope" data-filter="preset" aria-pressed="${!!S.preset}" title="Anteprime locali dei sintetizzatori">Preset</button>` : '') +
    engines +
    (S.filtro ? `<button data-act="cat" data-cat="" aria-pressed="true" title="Togli il filtro">${esc(geo.roleWord(S.filtro))} ×</button>` : '') +
    (S.uploads ? `<button data-act="import" style="color:${MINT}" aria-expanded="${S.importing}">↑ Carica</button>` : '') +
    `<button data-act="more" aria-expanded="${S.more}">Dettagli ${S.more?'−':'+'}</button></div></div>`);
  const details = [];
  details.push(`<div class="cs-d">${badge}</div>`);
  h.push(`<div class="cs-trial" ${(S.candidate && (!S.ensemble || S.pinned)) || S.renaming ? '' : 'hidden'}>`);
  if (S.pinned && !S.renaming && (!S.ensemble || S.orch?.ready)) h.push(favoriteButton(S.candidate));
  const scoped=S.candidate && S.destination && !S.layer && !S.renaming && !S.confirmAll && !previewAlone();
  if (S.ensemble) {
    const t=S.orch;
    if (t && S.pinned) {
      const rows=[...t.choices].map(([id,c])=>[id,nameOf(S.catalog.get(c.ref) || c)]);
      const buttons=t.pick ? rows.map(([id,name])=>{
        const on=t.pick.has(id);
        return `<button data-act="choose-row" data-id="${esc(id)}" aria-pressed="${on}">
          <span>${on?'✓':'○'} ${esc(id)}</span><small>${esc(name)}</small></button>`;
      }).join('') : '';
      const pick=t.choices.size>1 ? '<button data-act="pick" title="Scegli le singole tracce">Porta solo…</button>' : '';
      h.push(`<div class="cs-plan" role="status">${esc(geo.trunc(nameOf(t.sound),20))} ·
        ${t.pick ? t.pick.size+' / '+rows.length : rows.length+(rows.length===1?' traccia':' tracce')} · ${t.ready?'Variante '+(t.variation+1):'Carico…'}</div>
        <div class="cs-actions">${!t.ready?'':t.pick ?
          '<button data-act="all-rows">Tutte</button><button class="cs-keep" data-act="keep" '+(t.pick.size?'':'disabled')+'>Porta selezionate</button>' :
          '<button data-act="variant" title="Altra variante · V">↻ Variante</button><button class="cs-keep" data-act="keep" title="Conferma · Tab">Porta</button>'+pick}
        <button data-act="cancel" aria-label="Annulla" title="Annulla · Esc">×</button></div>
        ${buttons?'<div class="cs-picks">'+buttons+'</div>':''}`);
    }
  } else {
    if (S.many && S.mode === 'traccia' && !S.routing) {
      h.push(`<div class="cs-h" title="${esc([...S.targets].join(', '))}">${S.targets.size} ${S.targets.size === 1 ? 'traccia' : 'tracce'} · ${esc(selectionLabel(st.selection))}</div>`);
      const ignored = st.selection.tracks.length - S.targets.size;
      if (ignored) h.push(`<div class="cs-d">${ignored} ${ignored === 1 ? 'riga esclusa' : 'righe escluse'} · audio o senza note</div>`);
    }
    if (!S.mixed && S.mode === 'traccia' && S.track) {
      const cur = S.catalog.get(S.track.ref) || { ref: S.track.ref };
      details.push(`<div class="cs-h">ATTUALE · <button data-act="shape" title="Apri il timbro attuale in Suono">Suono ↗</button></div>`);
      details.push(`<div class="cs-r cs-c"><span>●</span><span class="cs-n">${esc(geo.trunc(nameOf(cur), 30))}</span>` +
        `<button data-act="now">▶ suona ora</button>${favoriteButton(cur)}</div>`);
      if (S.catalog.has(cur.ref)) details.push(soundLine({ ...cur, root_midi:S.track.root }));
      else details.push(`<div class="cs-d">${esc(geo.packName(cur.ref))}${S.curEstimated ? ' · posto vicino ai suoi simili' : ' · fuori dalla mappa'}</div>`);
    }
    // always the same height: the lists below must not move under the pointer while you hover them
    const f = S.candidate;
    const showF = f && (S.swap?.manual || S.layer || !S.track || S.mixed || !matchesTrack(S.track,f));
    const waiting = S.layer && !S.layer.draft;
    const monitor = waiting ? 'PREPARO LO STRATO…' : S.layer ?
      (st.playing ? 'STRATO · ' + esc(destinationLabel()) : 'STRATO · SPAZIO PER ASCOLTARE') :
      showF ? esc(destinationLabel()) : 'IN ASCOLTO';
    h.push(`<div class="cs-h cs-monitor">${monitor}</div>`);

    if (scoped) {
      h.push(`<span class="cs-name">${esc(geo.trunc(nameOf(f),30))}</span>`);
      if (S.pinned) h.push(`<div class="cs-actions">
        <button class="cs-keep" data-act="whole">Tutta la traccia</button>
        <button data-act="section">Solo una sezione</button></div>`);
    } else {
      h.push(showF ? rowHtml(f, 'cs-f') : `<div class="cs-r"><span class="cs-d">passa su un suono</span></div>`);
      h.push(showF ? soundLine(f) : `<div class="cs-d">&nbsp;</div>`);
      if (waiting) {
        h.push('<div class="cs-actions"><button data-act="cancel">Annulla · Esc</button></div>');
      } else if (S.confirmAll && showF) {
        const verb = S.confirmAll.layer ? 'Tieni su' : 'Sostituisci su';
        h.push(`<div class="cs-actions"><button class="cs-keep" data-act="confirm-all">${verb} ${S.targets.size} tracce</button><button data-act="cancel">Annulla</button></div>`);
      } else h.push('<div class="cs-actions">' + (showF && S.destination
        ? '<button class="cs-keep" data-act="keep" title="Tieni · Tab">' + (S.layer ? 'Tieni · Tab' : previewAlone() ? 'Prova su ' + S.targets.size + ' tracce' : 'OK · Tab') + '</button><button data-act="cancel">Annulla · Esc</button>'
        : '<button data-act="cancel">Chiudi · Esc</button>') + '</div>');
      if (S.candidate || S.renaming) h.push(placementTools());
    }
  }
  if (S.pinned && S.candidate?.generated && S.uploads && (scoped || S.ensemble)) {
    h.push(`<button data-ref="${esc(S.candidate.ref)}" data-act="details" class="cs-upload">Parametri</button>`);
  }
  h.push('</div>');
  h.push(`<div class="cs-details" ${S.lens && S.more ? '' : 'hidden'}>`,...details);
  if (!S.ensemble && !S.renaming && (!S.candidate || scoped)) h.push(placementTools());
  if (S.mine || S.search.trim()) {
    if (S.sounds.length) {
      h.push(`<div class="cs-h">${S.mine ? 'I miei' : 'Risultati'}</div>`);
      for (const sound of S.sounds.slice(0,12)) h.push(rowHtml(sound));
    } else if (S.status === 'vuoto') {
      h.push(`<div class="cs-d">${S.search.trim() ? 'Nessun risultato. Prova con meno parole o un’altra ottava.' : 'Carica un suono per usarlo in tutti i tuoi progetti.'}</div>`);
    }
  }
  if (S.found && S.found.list.length) {
    h.push(`<div class="cs-h">«${esc(S.found.text)}»</div>`);
    for (const s of S.found.list.slice(0, 8)) h.push(rowHtml(s));
  }
  const categories=S.available?.categories;
  if (!S.preset && !S.mine && !byTrack && !S.search.trim() && categories?.length) {
    h.push('<div class="cs-h">Categorie</div><div class="cs-cats">');
    for (const c of categories) {
      const on = S.filtro === c.categoria;
      h.push(`<button data-act="cat" aria-pressed="${on}" data-cat="${on ? '' : esc(c.categoria)}">` +
        `${esc(geo.roleWord(c.categoria))} <span class="cs-d">${esc(geo.fmtCount(c.n))}</span></button>`);
    }
    h.push('</div>');
  }
  if (S.mode === 'traccia' && !S.routing && S.similars.length) {
    h.push(`<div class="cs-h">I PIÙ SIMILI</div>`);
    for (const s of S.similars.slice(0, 12)) h.push(rowHtml(s));
  }
  if (!S.ensemble && !S.mixed && S.mode === 'traccia') {
    const ls = layers();
    h.push(`<div class="cs-h">STRATI ${esc(trackWordDi())}</div>`);
    for (const l of ls) {
      const name = esc(geo.trunc(nameOf(S.catalog.get(l.ref) || l), 24));
      h.push(`<div class="cs-r${l.base ? ' cs-c' : ''}"><span>${l.base ? '●' : '+'}</span>` +
        (l.base ? `<span class="cs-n">${name}</span>` :
          `<button class="cs-n" data-act="layer-shape" data-id="${esc(l.id)}" title="Apri lo strato in Suono">${name} ↗</button>`) +
        (l.base ? '' : `<button data-act="unlayer" data-id="${esc(l.id)}" title="togli lo strato">×</button>`) + `</div>`);
    }
    if (ls.length < 2) h.push(`<div class="cs-d">+ prova un altro suono sulle stesse note</div>`);
  }
  if (S.notes?.has(S.trackId)) {
    h.push('<div class="cs-d">Melodia MIDI · prova uno strumento sulle note della riga</div>');
  } else if (S.track?.kind === 'stem') {
    h.push(`<div class="cs-h">${esc(S.trackId)}</div><div class="cs-d">Questa riga è una registrazione. Scegli una riga di note per cambiare strumento.</div>`);
  }
  const lib = st.library;
  if (lib) h.push(`<div class="cs-x">CAMPIONI ${esc(geo.fmtCount(lib.suoni))} · SYNTH ${esc(geo.fmtCount(lib.synth))}</div>`);
  const field = S.renaming ? '[data-act="alias"]' : '[data-act="name"]';
  const active=globalThis.document?.activeElement;
  const focusNote=active?.matches?.('[data-act=monitor]');
  const focusSuggestion=active?.matches?.('.cs-discovery button:focus-visible, .cs-discover:focus-visible') &&
    (active.dataset.affinity ? '[data-affinity="'+active.dataset.affinity+'"]' :
      active.dataset.step ? '[data-step="'+active.dataset.step+'"]' : '.cs-discover');
  const input = panel.querySelector?.(field);
  const editing = input && globalThis.document?.activeElement === input;
  const caret = editing ? input.selectionStart : null;
  const scroll = S.panel.scrollTop;
  const shelfScroll=panel.querySelector?.('.cs-saved-list')?.scrollTop;
  const shelfFocus=active?.matches?.('.cs-shelf button:focus-visible, .cs-trial .cs-favorite:focus-visible') && active.dataset;
  const offset=panel.querySelector?.('.cs-picks')?.scrollTop;
  panel.innerHTML = `<style>${PANEL_CSS}</style><div class="cs">${h.join('')}</div></div>`;
  const list=panel.querySelector?.('.cs-picks');
  if (list && offset) list.scrollTop=offset;
  if (S.shelf && shelfScroll) panel.querySelector('.cs-saved-list').scrollTop=shelfScroll;
  if (shelfFocus) {
    const buttons=panel.querySelectorAll('.cs-shelf button, .cs-trial .cs-favorite');
    const chosen=[...buttons].find(b=>['act','ref','list'].every(k=>b.dataset[k]===shelfFocus[k]));
    (chosen || panel.querySelector('.cs-shelf [aria-pressed=true]'))?.focus({preventScroll:true});
  }
  if (focusNote) panel.querySelector?.('[data-act=monitor]')?.focus({preventScroll:true});
  if (focusSuggestion) panel.querySelector?.(focusSuggestion)?.focus({preventScroll:true});
  if (editing) {
    const next = panel.querySelector(field);
    next.focus({ preventScroll: true });
    next.setSelectionRange?.(caret, caret);
  }
  if (scroll != null) S.panel.scrollTop = scroll;
}

const DI = {
  CASSA: 'DELLA ', VOCE: 'DELLA ', BATTERIA: 'DELLA ', PERCUSSIONI: 'DELLE ', PIATTI: 'DEI ', '808': "DELL'",
  'HI-HAT': "DELL'", 'HI-HAT APERTO': "DELL'", IMPATTO: "DELL'",
};

function trackWordDi() {
  const w = trackWord();
  if (!w) return '';
  return (DI[w] || (/^[A-Z]/.test(w) ? 'DEL ' : '· ')) + w;
}

function trackWord() {
  const r = S.role.ruolo || S.role.categoria;
  return r ? geo.roleWord(r) : String(S.trackId || '').toUpperCase();
}

function soundFromPanel(ref) {
  if (S.byRef.has(ref)) return S.sounds[S.byRef.get(ref)];
  if (S.catalog.has(ref)) return S.catalog.get(ref);
  return S.similars.find((s) => s.ref === ref) || (S.found && S.found.list.find((s) => s.ref === ref)) || { ref };
}

function cancelTrial() {
  restoreAudition();
  S.focus = S.hover = -1;
  renderPanel();
}

function toggleLens(open) {
  leaveStar();
  S.shelf=null;
  S.lens=open;
  S.importing=S.more=false;
  renderPanel();
  if (open) S.panel?.querySelector?.('[data-act="name"]')?.focus();
}
function onPanel(ev) {
  const el = ev.target?.closest?.('[data-act]');
  if (!el) return;
  const act = el.getAttribute('data-act');
  if (['shelf','shelf-tab','favorite','recall','clear-recent'].includes(act)) {
    if (!S.prefs) return;
    if (ev.type==='keydown' && ['Enter',' ','Tab'].includes(ev.key)) ev.stopPropagation();
    if (ev.type!=='click') return;
    if (act==='favorite') return toggleFavorite(el.getAttribute('data-ref'));
    if (act==='shelf') return showShelf(S.shelf ? null : 'favorites');
    if (act==='shelf-tab') return showShelf(el.getAttribute('data-list'));
    if (act==='recall') return recall(el.getAttribute('data-ref'));
    if (act==='clear-recent' && S.shelf==='recent') {
      S.prefs.clearRecent();
      S.recent=[];
      return renderPanel();
    }
    return;
  }
  if (['discover','affinity','suggest'].includes(act)) {
    if (ev.type==='keydown' && (['Enter',' '].includes(ev.key) ||
        ev.key==='Tab' && el.matches?.(':focus-visible'))) ev.stopPropagation();
    if (ev.type!=='click') return;
    if (act==='discover') return discover(!S.discovery ? 'compatibili' : S.lens || S.shelf ? S.discovery : null);
    if (act==='affinity') return discover(el.getAttribute('data-affinity'));
    if (!S.discovery || !S.ranked.length) return;
    if (store.state.voiceRec) return toast('Termina prima la registrazione.');
    const step=Number(el.getAttribute('data-step'));
    const i=(Math.max(0,S.focus)+step+S.ranked.length)%S.ranked.length;
    // A previous manual destination belongs to its own pinned trial.
    if (!S.ensemble && S.destination && S.destination.id!==S.ranked[i].id) restoreAudition();
    return setFocus(i,{now:true,pin:true});
  }
  if (S.ensemble && ['recent','focus','play'].includes(act)) {
    const ref=el.closest('[data-ref]')?.getAttribute('data-ref');
    if (!ref || !S.byRef.has(ref)) return;
    if (ev.type==='mouseover' && !S.pinned && !store.state.voiceRec && !ev.buttons &&
        !ev.sourceCapabilities?.firesTouchEvents && S.probe?.sound.ref!==ref && S.keptRef!==ref) {
      leaveStar();
      S.keptRef=null;
      S.hover=S.byRef.get(ref) ?? -1;
      scheduleProbe(S.hover,soundFromPanel(ref),ev,true);
      return;
    }
    if (ev.type==='mouseout' && !el.contains?.(ev.relatedTarget)) {
      if (S.probe?.panel && S.probe.sound.ref===ref) leaveStar();
      if (S.keptRef===ref) S.keptRef=null;
      return;
    }
    if (ev.type==='click' && !el.disabled) {
      if (S.orch?.sound.ref===ref) return confirmOrPin();
      leaveStar();
      return tryOrchestra(soundFromPanel(ref));
    }
    return;
  }
  if (ev.type==='click' && ['pick','all-rows','choose-row'].includes(act)) return chooseRows(act,el.getAttribute('data-id'));
  if (ev.type==='click' && act==='variant') return tryOrchestra(S.orch?.sound,true);
  if (ev.type==='click' && act==='recent') {
    const ref=el.getAttribute('data-ref');
    if (!S.available?.refs.has(ref)) return;
    if (!S.byRef.has(ref)) {
      S.discovery=null;
      S.search=S.preset='';
      S.filtro=null;
      S.mine=false;
      S.all=true;
      filterMap();
    }
    const i=S.byRef.get(ref);
    if (i!=null) setFocus(i,{now:true,pin:true});
    return;
  }
  if (ev.type==='click' && act==='home') return changeCamera(home);
  if (ev.type==='click' && act==='lens') return toggleLens(!S.lens);
  if (ev.type==='click' && act==='more') { S.more=!S.more; S.importing=false; return renderPanel(); }
  if (ev.type==='click' && act==='import') { S.importing=!S.importing; S.more=false; return renderPanel(); }
  if (ev.type==='click' && act==='monitor') return cycleMonitor();
  if (act === 'alias' && S.renaming) {
    if (ev.type === 'input') S.renaming.value = el.value;
    if (ev.type === 'keydown' && !ev.isComposing && (ev.key === 'Enter' || ev.key === 'Escape')) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Enter') saveName();
      else { S.renaming = null; renderPanel(); }
    }
    return;
  }
  if (act === 'name') {
    if (ev.type === 'input') {
      S.search = el.value;
      if (S.status !== 'carico') filterCatalog();
    } else if (ev.type === 'keydown' && !ev.isComposing && !ev.shiftKey && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (ev.key === 'Escape' || ev.key === 'Enter' || (ev.key === 'Tab' && S.candidate)) {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.repeat) return;
        el.blur();
        if (ev.key === 'Escape') {
          if (S.candidate) cancelTrial();
          else if (S.search) { S.search = ''; filterMap(); } else toggleLens(false);
        } else if (ev.key === 'Enter' && S.candidate && !S.byRef.has(S.candidate.ref)) {
          // A new query must never commit a previous, now hidden trial.
          if (S.sounds.length) setFocus(0, { now: true, pin: true });
        } else if (S.candidate) {
          if (!S.layer || ev.key === 'Tab') keep(S.candidate);
        }
        else if (S.sounds.length) setFocus(0, { now: true, pin: true });
      }
    }
    return;
  }
  const ref = el.closest('[data-ref]')?.getAttribute('data-ref');
  if (ref && (S.failed.has(ref) || S.routing && !S.routing.refs.has(ref))) return;
  if (ev.type === 'mouseout') {
    if (!S.pinned && ref && S.candidate?.ref === ref && !el.contains?.(ev.relatedTarget)) cancelTrial();
    return;
  }
  const audition = pin => {
    const sound = soundFromPanel(ref);
    const i = S.byRef.get(ref);
    if (i != null) setFocus(i, { now: pin, pin });
    else {
      S.focus = -1;
      prepare(sound);
      S.pinned = pin;
      if (pin) S.more = S.importing = false;
      if (pin) { clearTimeout(S.timer); listen(sound); }
      else listenSoon(sound);
      renderPanel();
    }
  };
  if (ev.type === 'mouseover') {
    if (!S.renaming && !S.pinned && act === 'focus' && ref && S.candidate?.ref !== ref) audition(false);
    return;
  }
  if (ev.type !== 'click' || el.disabled) return;
  if (S.ensemble && ['layer','section','whole','confirm-all'].includes(act)) return;
  if (act==='section') return chooseScope(true);
  if (act==='whole' || (!S.ensemble && act==='focus' && ev.detail>=2 && ref===S.candidate?.ref)) return chooseScope(false);
  if ((act === 'play' || act === 'focus') && ref) {
    audition(true);
  }
  else if (act === 'details' && ref) {
    if (S.candidate?.ref !== ref) restoreAudition();
    S.lens = S.importing = true; S.more = false;
    S.uploads?.show(soundFromPanel(ref));
    renderPanel();
  }
  else if (act === 'shape' && S.mode === 'traccia') svc().actions?.openView?.('scolpisci', { track: S.trackId });
  else if (act === 'layer-shape') {
    const id = el.getAttribute('data-id');
    if (!layers().some(l => !l.base && l.id === id)) return;
    svc().actions?.select?.(selRows([id]));
    svc().actions?.openView?.('scolpisci', { track: id });
  }
  else if (act === 'place') {
    const sound = chosenSound();
    if (sound) svc().actions?.placeSound?.({ ...sound, displayName: nameOf(sound) }, 'tela');
  } else if (act === 'rename') {
    const sound = chosenSound();
    if (!sound) return;
    if (S.candidate) S.pinned = true;
    S.importing = S.more = S.lens = false;
    S.renaming = { ref: sound.ref, value: geo.displayName(sound, readNames()) };
    renderPanel();
    const input = (S.uploads?.list || S.panel)?.querySelector?.('[data-act="alias"]');
    input?.focus();
    input?.select();
  } else if (act === 'save-name') saveName();
  else if (act === 'reset-name' && S.renaming) { S.renaming.value = ''; saveName(); }
  else if (act === 'cancel-name') { S.renaming = null; renderPanel(); }
  else if (act === 'confirm-all' && S.confirmAll && S.candidate?.ref === S.confirmAll.ref) keep(S.candidate, true);
  else if (act === 'keep') keep(S.candidate);
  else if (act === 'cancel') cancelTrial();
  else if (act === 'layer' && ref) tryLayer(soundFromPanel(ref));
  else if (act === 'now') {
    cancelTrial();
    if (!store.state.playing && S.track) {
      S.previewing = true;
      svc().audio?.preview?.(S.track.ref, {
        p: store.state.project?.p, note: S.noteNum, root_midi: S.track.root,
      });
    }
  } else if (act === 'unlayer') removeLayer(el.getAttribute('data-id'));
  else if (act === 'engine') {
    const key = el.getAttribute('data-engine');
    if (!S.available?.engines.has(key)) return;
    S.preset = S.preset === key ? '*' : key;
    filterCatalog();
  } else if (act === 'cat' || act === 'scope') {
    const filter = el.getAttribute('data-filter');
    S.mine = filter === 'mine';
    S.preset = filter === 'preset' ? '*' : '';
    S.all = act === 'cat' || filter === 'all' || !!S.preset;
    if (act !== 'cat') S.search = '';
    S.filtro = act === 'cat' ? el.getAttribute('data-cat') || null : null;
    if (S.status !== 'carico') filterCatalog();
  }
}

// ------------------------------------------------------------------ drawing

function drawCalm(G) {
  const cx = G.w / 2;
  const cy = G.h / 2;
  G.text(cx, cy - 14, 'LIBRERIA VUOTA', { color: TOKENS.testo, size: 13, spacing: 3, align: 'center' });
  G.text(cx, cy + 14, 'Apri la cartella Roccia MCP che contiene motore e suoni-miei.', {
    color: TOKENS.grigio2, size: 14, font: 'sans', align: 'center',
  });
}

function labelAt(G, p, str, color, alpha = 1, warn = '') {
  const right = p.x < S.area.x1 - 220;
  const size=10;
  const maxChars=Math.max(16,Math.floor((S.G.w-54)/7.6));
  str=geo.trunc(warn ? str+' · '+warn : str,maxChars);
  const width=G.measure(str,size,'mono',1.5);
  const x=Math.min(S.G.w-width-12,Math.max(12,right?p.x+13:p.x-width-13));
  const y=p.y>S.area.y0+20?p.y-19:p.y+19;
  G.rect(x-7,y-11,width+14,22,'#050505',.94);
  G.text(x,y,str,{color,size,spacing:1.5,alpha});
}

function soundLabel(s) {
  const lic = geo.licenceInfo(s);
  return { text: `${geo.trunc(nameOf(s), 28)} · ${geo.roleWord(s.category)} · ${geo.packName(s.ref)} · ${lic.short}`.toUpperCase(), warn: lic.bozze ? 'SOLO BOZZE' : '' };
}

// The clock already wraps at the loop boundary. Look up only the last attack,
// including fractional steps, even on a seek or the first frame after mounting.
function pulse(track, now, model, loop) {
  if (track.kind === 'stem') {
    const bar = now / model.barS;
    return track.loops.some(l => bar >= l.bar && bar < l.toBar) ? 1 - (bar % 0.25) * 2 : 0;
  }
  const hit = lastHit(track.events, now, model, loop);
  if (!hit) return 0;
  const decay = Math.min(0.35, 2 * model.stepS, hit.max_s || Infinity);
  return Math.max(0, 1 - (now - hit.t) / decay) * Math.min(1, hit.vel);
}

function lastHit(events, now, model, loop) {
  let lo = 0, hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid].t <= now) lo = mid + 1;
    else hi = mid;
  }
  const hit = events[lo - 1];
  if (loop && now >= loop[0] * model.barS && hit?.t < loop[0] * model.barS) return null;
  return hit;
}

function trackStrip() {
  const tracks = store.state.model?.tracks;
  if (!tracks?.length || S.area.y1 + 44 > S.G.h - 90) return null;
  S.wheel ??= globalThis.document?.querySelector?.('.mini-ruota');
  const reserved = S.wheel?.clientWidth || 0;
  const width = Math.min(S.area.x1 - S.area.x0 - reserved, tracks.length * 100);
  return { tracks, left: S.area.x0, y: S.G.h - 90, pitch: width / tracks.length };
}

function drawTracks(G, now) {
  const strip = trackStrip();
  if (!strip) return;
  const { tracks, left, y, pitch } = strip;
  const { model, playing, mode, mute, solo, loop } = store.state;
  const buses = mode === 'render' && (mute.length || solo.length) ? busAudibility(model, mute, solo) : null;
  const chars = Math.floor((pitch - 8) / 7);
  tracks.forEach((track, i) => {
    const x = left + (i + 0.5) * pitch;
    const audible = S.ensemble && S.planner?.ids ? S.planner.ids.has(track.id) : buses && track.bus in buses ? !track.mute && buses[track.bus] : trackAudible(track, mute, solo);
    const level = audible && playing && Number.isFinite(now) ? pulse(track, now, model, loop) : 0;
    const selected = S.many ? S.targets.has(track.id) : track.id === (S.destination?.id ?? S.trackId);
    const target = S.ensemble ? (S.orch?.pick || S.orch?.choices)?.has(track.id) : S.routing || S.swap?.manual ? track.id===S.destination?.id : selected;
    const color = selected ? TOKENS.crema : S.overTrack === track.id ? TOKENS.testo : TOKENS.hitG;
    G.glyph(x, y, '●', level ? TOKENS.arancio : color, Math.min(pitch, 9 + 9 * level), audible ? 1 : 0.4);
    if (selected) G.ring(x, y, Math.min(11, pitch / 2), color);
    if (target && S.candidate) G.ring(x,y,Math.min(14,pitch/2),TOKENS.arancio);
    if (chars >= 4) G.text(x, y + 19, geo.trunc(track.id.toUpperCase(), chars), { color, size: 10, align: 'center' });
    if (level > 0) {
      G.ring(x, y, Math.min(pitch / 2, 14 - 5 * level), TOKENS.arancio, level);
      const ref = S.ensemble ? (target && S.orch?.ready && S.orch.choices.get(track.id)?.ref || track.ref) : (S.auditioned || S.draftModel) && target && S.candidate ? S.candidate.ref : track.ref;
      const point = screenPoint(S.byRef.get(ref));
      if (point) G.ring(point.x, point.y, 22 - 12 * level, TOKENS.arancio, level);
    }
  });
}

function trackPointer(e) {
  const strip = trackStrip();
  const down = S.pressed;
  if (e.type === 'up' || e.type === 'down' || e.type === 'leave') S.pressed = null;
  if (e.type === 'leave') S.overTrack = null;
  if (!strip || e.type === 'leave') return false;
  const { tracks, left, y, pitch } = strip;
  const index = Math.floor((e.x - left) / pitch);
  const inside = e.y >= y - 14 && e.y <= y + 28 && Math.abs(e.x - left - (index + 0.5) * pitch) <= Math.min(38, pitch / 2);
  const id = inside ? tracks[index]?.id : null;
  S.overTrack = id;
  if (e.type === 'move' && down) {
    if (Math.hypot(e.x - down.x, e.y - down.y) > 5) down.dragged = true;
    return true;
  }
  if (!id) return false;
  S.hover = -1;
  clearTimeout(S.timer);
  if (e.type === 'down' && !e.button && !e.ctrl && !e.alt && !e.shift && !e.meta) S.pressed = { id, x: e.x, y: e.y };
  if (e.type === 'up' && down?.id === id && !down.dragged && e.raw?.type !== 'pointercancel' &&
      Math.hypot(e.x - down.x, e.y - down.y) <= 5) svc().actions?.select?.(selRows([id]));
  return true;
}

function draw(G, now) {
  const st = store.state;
  const A = S.area;
  const x0 = S.ins?.left || 28;
  const titleY = 86;
  const word = S.mixed ? 'LIBRERIA' : S.mode === 'traccia' ? trackWord() : S.filtro ? geo.roleWord(S.filtro) : 'LIBRERIA';

  // title
  const scope = st.selection?.scope ? ' · ' + selectionLabel(st.selection) : '';
  const title = S.layer ? 'PROVA SOPRA · ' + (S.many && !S.routing ? targetLabel() : S.layer.id.toUpperCase()) + scope :
    S.many && S.mode === 'traccia' ? 'CAMBIA SUONO · ' + targetLabel() : S.mode === 'traccia' ? `CAMBIA SUONO · ${word}${scope}` : S.track && S.track.kind === 'stem' ? `LIBRERIA · ${String(S.trackId).toUpperCase()}` : 'LIBRERIA';
  const compact = G.w<800 || ((S.lens || S.discovery) && G.w<1240);
  const titleFits = G.w>=800 || (!S.lens && G.w>=570) || (!S.lens && !S.trackId && !S.recent.length && !S.mine && !S.search);
  const count = geo.fmtCount(S.sounds.length);
  const subtitle = S.search.trim() || (S.filtro && geo.roleWord(S.filtro));
  const heading = S.ensemble ? 'COSTELLAZIONE' : !compact ? geo.trunc(title,46) : S.layer ? 'PROVA SOPRA' :
    S.many ? S.targets.size+' TRACCE' : S.trackId ? geo.trunc(word.toUpperCase(),19) : 'LIBRERIA';
  if (titleFits) G.text(x0,titleY,heading,{color:TOKENS.testo,size:11,spacing:compact?1:3});
  const total = subtitle ? count+' · '+subtitle : count+(S.sounds.length===1?' SUONO':' SUONI');
  if (!compact) G.text(x0+G.measure(heading,11,'mono',3)+22,titleY,geo.trunc(total,30),
    {color:TOKENS.testo2,size:10,spacing:1.4});
  if (S.ensemble) {
    if (titleFits && G.w>=700) G.text(x0,titleY+20,S.orch ?
      (S.orch.ready ? 'CLIC PER SCEGLIERE' : 'PREPARO LA BASE…')+' · '+S.orch.choices.size+(S.orch.choices.size===1?' TRACCIA':' TRACCE')+(S.orch.auto?' · AUTO':'') :
      S.probe?.unavailable ? 'SUONO NON COMPATIBILE CON LA BASE' :
      S.planner?.ids ? (S.planner.engine.rows.length ?
        'SOLO · '+geo.trunc([...S.planner.ids].join(' · ').toUpperCase(),38)+' · CLIC PER SCEGLIERE' :
        'NESSUNO STRUMENTO ATTIVO DA CAMBIARE') :
      'SORVOLA PER PROVARE LA BASE · CLIC PER SCEGLIERE', {color:TOKENS.crema,size:10,spacing:1});
  } else if (S.layer) {
    const draft = S.layer.draft;
    const hint = !draft ? 'PREPARO LO STRATO…' : (st.playing ? '' : 'SPAZIO ASCOLTA · ') +
      (S.confirmAll ? 'CONFERMA NEL PANNELLO' : 'TAB TIENI') + ' · ESC ANNULLA';
    if (titleFits && G.w>=800) G.text(x0, titleY + 20, hint, { color: TOKENS.crema, size: 10, spacing: 1 });
    const point = screenPoint(S.focus);
    if (point && draft && st.playing) {
      let pulse = 0;
      for (const id of draft.parents.keys()) pulse = Math.max(pulse, svc().audio?.activity?.(id) || 0);
      if (pulse > 0) G.ring(point.x, point.y, 14 + 12 * pulse, TOKENS.arancio, .4 + .6 * pulse);
    }
  } else if (S.candidate) {
    if (titleFits && G.w>=800) G.text(x0, titleY + 20, (compact ? geo.trunc(destinationLabel(now),24) : destinationLabel(now)) + (S.probe?.live && !compact ? '   ·   ↑↓ RIGA   ·   DOPPIO CLIC TUTTA LA RIGA' : ''), { color: TOKENS.crema, size: 10, spacing: 2 });
  } else if (titleFits && S.overTrack) G.text(x0, titleY + 20, S.overTrack.toUpperCase(), { color: TOKENS.crema, size: 10, spacing: 2 });
  else if (titleFits) G.text(x0,titleY+20,compact ? geo.trunc(total,28) : S.trackId ?
    'PASSA PER ASCOLTARE · CLIC FISSA' : G.w>910?'PASSA PER ASCOLTARE · CLIC FISSA · SCORRI ZOOM · TRASCINA SPOSTA':'PASSA PER ASCOLTARE · CLIC FISSA',
    {color:TOKENS.grigio2,size:9,spacing:1.5});

  if (S.status === 'carico') {
    G.text((A.x0 + A.x1) / 2, (A.y0 + A.y1) / 2, 'APRO LA LIBRERIA…', { color: TOKENS.grigio2, size: 11, spacing: 3, align: 'center' });
    return;
  }
  if (S.status === 'errore' || S.status === 'vuoto') {
    const msg = S.status === 'errore' ? 'LA MAPPA NON RISPONDE · RIPROVA TRA POCO' :
      S.search.trim() ? S.routing || S.ensemble ? 'NESSUN RISULTATO PER QUESTE TRACCE' : 'NESSUN RISULTATO' :
      S.mine && !S.index?.own.length ? 'CARICA IL PRIMO SUONO' :
      S.ensemble && st.loop ? 'NESSUN SUONO COMPATIBILE NEL LOOP' :
      S.ensemble || S.routing ? 'NESSUN SUONO COMPATIBILE CON QUESTE TRACCE' : 'NESSUN SUONO DA MOSTRARE';
    G.text((A.x0 + A.x1) / 2, (A.y0 + A.y1) / 2, msg, { color: TOKENS.grigio2, size: 11, spacing: 3, align: 'center' });
    return;
  }

  const focus=(!S.results || S.cam!==home) && (S.pinned || S.probe?.live) && screenPoint(S.focus)
    ? S.scr[S.focus] : null;
  const cached=paintSky(G,S.sky,S.active,S.cam,focus,S.reduce?.matches,S.pointerX);
  if (S.discovery) {
    const p=screenPoint(Math.max(0,S.focus));
    if (p) G.ring(p.x,p.y,13,TOKENS.arancio,.92);
  }
  if (S.probe && !S.probe.live && !S.probe.unavailable) {
    const p=screenPoint(S.probe.i);
    const progress=Math.min(1,(performance.now()-S.probe.start)/S.probe.delay);
    if (p) G.ring(p.x,p.y,15-6*progress,S.scr[S.probe.i].color,.35+.55*progress);
  }

  if (S.results && S.cam===home) {
    // The label itself is also a target. Keep a single stable caption when
    // hovering, with the original name and licence available in the panel.
    for (const l of S.results) {
      const p = S.scr[l.index];
      const hot = l.index === S.hover || l.index === S.focus;
      const color = hot ? TOKENS.crema : S.discovery && !l.index ? TOKENS.arancio : TOKENS.testo2;
      if (Math.abs(l.y - p.y) > 16 || l.left>p.x+20 || l.right<p.x-20) {
        const end = Math.max(l.left, Math.min(l.right, p.x));
        G.line(p.x, p.y, end, l.y, color, .38);
      }
      G.text(l.left, l.y, l.text, { color, size:12, spacing:.45 });
    }
    S.scr.forEach((p,i) => {
      const hot = i === S.hover || i === S.focus;
      const color = p.color;
      if (S.discovery && !hot && !S.results.some(l=>l.index===i)) {
        if (!cached) G.glyph(p.x,p.y,'●',color,9,1);
        return;
      }
      G.ring(p.x, p.y, hot ? 13 : 10, color, hot || i === S.cur ? .97 : .55);
      G.glyph(p.x, p.y, S.sounds[i].generated ? '★' : '●', color, hot ? 20 : 16, 1);
    });
    if (S.discovery && S.hover>=0 && !S.results.some(l=>l.index===S.hover)) {
      labelAt(G,S.scr[S.hover],nameOf(S.sounds[S.hover]),TOKENS.crema);
    }
    return;
  }

  if (!cached) S.scr.forEach((p,i)=>{
    const at=screenPoint(i);
    if (at) G.glyph(at.x,at.y,'●',p.color,Math.max(4,p.r*3),p.alpha);
  });

  // focus, hover, current: on top, with words
  const f = soundAt(S.focus);
  if (f && S.focus !== S.cur && screenPoint(S.focus)) {
    const p = screenPoint(S.focus);
    G.glyph(p.x, p.y, f.generated ? '★' : '●', f.upload ? MINT : TOKENS.testo, 13, 0.95);
    G.ring(p.x, p.y, 10, TOKENS.testo, 0.3);
    if (S.hover<0 && !S.pinned) {
      const lb = soundLabel(f);
      labelAt(G, p, (st.playing && S.destination && !previewAlone() ? 'NEL BEAT · ' : 'IN ASCOLTO · ') + lb.text, TOKENS.testo2, 0.85, lb.warn);
    }
  }
  const hv = soundAt(S.hover);
  if (hv && S.hover !== S.cur && screenPoint(S.hover)) {
    const p = screenPoint(S.hover);
    G.glyph(p.x, p.y, hv.generated ? '★' : '•', hv.upload ? MINT : TOKENS.testo, 15, 1);
    const lb = soundLabel(hv);
    const status=S.probe?.live ? (st.playing && S.destination && !previewAlone() ? 'NEL BEAT · ' : 'IN ASCOLTO · ') : '';
    labelAt(G, p, status + lb.text, TOKENS.testo, 1, lb.warn);
  }
  const cp = screenPoint(S.cur);
  if (cp && S.mode === 'traccia') {
    const current = S.sounds[S.cur] || S.catalog.get(S.track.ref);
    G.glyph(cp.x, cp.y, current?.generated ? '★' : '●', current?.upload ? MINT : TOKENS.crema, 17, 1);
    const name = geo.trunc(nameOf(current || { ref: S.track.ref }), 28).toUpperCase();
    if (S.hover<0 || S.hover===S.cur) labelAt(G, cp, `ATTUALE · ${name}${S.curEstimated ? ' · POSIZIONE STIMATA' : ''}`, TOKENS.crema, 1);
  }
}

// ------------------------------------------------------------------ the view

function start(opts) {
  S.routing=null;
  S.trackId = pickTrackId(opts);
  S.filtro = null;
  S.preset = '';
  readTrack();
  S.all = true;
  if (S.sky && S.catalog.size && S.status!=='carico') filterMap(false,true);
  else loadMap();
}

const view = {
  pauseForHome() {
    clearTimeout(S.timer);
    forgetProbe();
    // A loading trial could otherwise start a fresh excerpt behind the home screen.
    if (!S.pinned || (S.orch && !S.orch.ready)) cancelTrial();
    else endExcerpt();
  },

  id: 'costellazione',
  get editing() { return !!(S.orch || S.pinned || S.layer); },
  commitForSave() {
    if (S.pinned && S.orch?.ready) return keepOrchestra();
    if (S.pinned && !S.orch && S.candidate) return keep(S.candidate);
    if (!S.pinned && S.orch && !S.layer) cancelTrial();
  },
  takeTransport() {
    if (!S.excerpt) return;
    clearTimeout(S.excerpt.timer);
    S.excerpt=null;
  },
  nome: 'LIBRERIA',
  tasto: '3',

  mount(ctx) {
    S.wheel=null;
    S.monitor='music';
    S.planner=S.orch=S.discovery=null;
    S.ranked=[];
    S.reduce=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    S.cam=home;
    S.sky=S.index=null;
    S.catalog=new Map();
    S.sounds=[];
    S.pointers.clear();
    S.pointerX=null;
    S.overTrack = S.pressed = null;
    S.ctx = ctx;
    S.G = ctx.G;
    S.panel = ctx.panel || null;
    S.prefs=svc().api?.demo ? null : soundPreferences(store);
    S.shelf=null;
    S.recent=[];
    S.notes=new Map();
    S.score=S.swap=null;
    S.offs = [];
    S.auditioned = false;
    S.available = S.library = null;
    mapCache.clear();
    S.mine = S.all = S.lens = S.more = S.importing = false;
    S.panel?.classList?.add('cielo');
    S.total = 0;
    S.names = null;
    S.search = '';
    store.set({ hints: HINTS });
    if (S.panel) {
      const api = svc().api;
      if (api?.importSound && S.panel.replaceChildren) {
        S.uploads = mountImport(S.panel, api, {
          redraw: renderPanel,
          updated(row) {
            S.discovery=null;
            S.mine = true;
            S.preset = '';
            S.filtro = null;
            S.search = '';
            store.set({ caps: { ...api.caps } });
            store.emit('soundPublished', { ref: row.ref });
          },
          listen(row) {
            if (S.ensemble) return tryOrchestra(row);
            // Collapse the editor, keeping its controls and current file
            // intact. The category on the trial opens it again.
            S.importing = S.more = S.lens = false;
            const i = S.byRef.get(row.ref);
            if (i != null) setFocus(i, { now: true, pin: true });
            else {
              prepare(row);
              S.focus = -1;
              S.pinned = true;
              listen(row);
              renderPanel();
            }
          },
        });
      }
      const h = (ev) => onPanel(ev);
      for (const t of ['click', 'mouseover', 'mouseout', 'input', 'keydown']) S.panel.addEventListener(t, h);
      S.panelOff = () => {
        for (const t of ['click', 'mouseover', 'mouseout', 'input', 'keydown']) S.panel.removeEventListener(t, h);
      };
    }
    S.offs.push(
      store.on('selection', (sel) => {
        const id = sel && sel.tracks && sel.tracks[0];
        restoreAudition();
        start({ track: id || null });
      }),
      store.on('model', () => {
        if (S.scoreKey !== scoreKey()) return loadMap();
        restoreAudition();
        S.notes=melodicParts(S.score,store.state.model);
        const before = S.track ? S.track.ref : null;
        const mode = S.mode;
        const previousRole = S.role;
        readTrack();
        if ((S.discovery || S.ensemble || S.routing) && S.catalog.size && S.status!=='carico') return filterMap(false,true);
        if (S.mode !== mode) {
          if (S.catalog.size && S.status==='ok') filterMap(false,true);
          else loadMap();
        }
        else if (S.track && S.track.ref !== before) {
          if (S.status === 'carico') return; // the map in flight will pick up the new track
          if (!S.mine && !S.all && !S.search.trim() &&
              (previousRole.categoria !== S.role.categoria || previousRole.ruolo !== S.role.ruolo)) {
            filterMap();
            return;
          }
          const token = ++S.loadToken;
          S.found = null;
          placeCurrent(token).then(() => {
            renderPanel();
          });
        } else renderPanel();
      }),
      ...['solo','mute','loop','pinnedRows'].map(key=>store.on(key,()=>{
        if (key==='pinnedRows' && !S.ensemble) return;
        if (S.catalog.size && S.status!=='carico') filterMap(key==='loop' && !S.ensemble && !!S.pinned && !S.swap?.manual,true);
      })),
      onProjectChange(store,()=>{ if (S.scoreKey !== scoreKey()) loadMap(); }),
      store.on('voiceRec',rec=>{ if (rec && (S.orch || S.probe)) cancelTrial(); }),
      store.on('playing', (on) => {
        if (S.excerpt && on) return renderPanel();
        if (!on && S.excerpt) {
          const clip=S.excerpt;
          clearTimeout(clip.timer);
          S.excerpt=null;
          svc().audio.seek(clip.at);
        }
        if (S.layer || S.orch) return renderPanel();
        // Pause stops the preview, not the user's pending decision. A pinned
        // result may be outside the current map (search or similar sounds).
        stopAudition();
        if (on && S.candidate) {
          S.destination ??= destination(S.candidate);
          listen(S.candidate);
        } else if (!S.pinned) {
          S.swap = S.destination = S.candidate = null;
          S.focus = S.hover = -1;
        }
        renderPanel();
      }),
      store.on('soundPublished', event => {
        mapCache.clear();
        // Imports originating in the editor intentionally select the new row.
        // Background publications keep the current search, zoom and trial.
        loadMap(!event?.ref && !!S.index && (S.status === 'ok' || S.status === 'vuoto'));
      }),
      store.on('library', () => renderPanel()),
      store.on('caps', () => {
        if (S.status === 'nolib' && store.state.caps && store.state.caps.libreria) loadMap();
      }),
    );
    loadEdit();
    layout(true);
    start(ctx.opts);
  },

  unmount() {
    restoreAudition();
    svc().audio?.libraryGroup?.(null);
    clearTimeout(S.timer);
    for (const off of S.offs) off();
    S.offs = [];
    S.uploads?.destroy();
    S.uploads = null;
    if (S.panelOff) S.panelOff();
    S.panelOff = null;
    if (S.panel) S.panel.innerHTML = '';
    S.loadToken++;
    S.catalogToken++;
    if (S.G.canvas?.style) S.G.canvas.style.cursor='';
    S.panel?.classList?.remove('cielo','importing');
    S.routing = S.panel = S.sky = S.index = S.names = null;
    S.prefs=S.shelf=null;
    S.recent=[];
    S.catalog = new Map();
    S.planner=S.available=S.library=S.discovery=null;
    S.ranked=[];
    S.pool = [];
    S.active = null;
    resetData();
    mapCache.clear();
  },

  frame(now) {
    const G = S.G;
    if (!G) return;
    G.clear();
    if (S.status === 'nolib') {
      drawCalm(G);
      return;
    }
    layout();
    if (S.area) {
      draw(G, now);
      drawTracks(G, now);
    }
  },

  resize() {
    layout(true);
  },

  pointer(e) {
    if (!S.area || S.status === 'nolib' || S.renaming) return;
    if (e.type==='dblclick') {
      if (!S.ensemble && !e.button && S.pinned && S.focus>=0 && pick(e)===S.focus) chooseScope(false);
      return;
    }
    S.pointerX=e.type==='leave' ? null : e.x;
    if (S.status==='ok' && !S.pressed && mapGesture(e)) return;
    const overStrip = trackPointer(e);
    if (S.status !== 'ok') return;
    const i = e.type==='leave' || overStrip ? -1 : pick(e);
    if (i<0 && S.probe) leaveStar();
    if (!S.pinned && i < 0 && (e.type === 'leave' || S.hover >= 0 || overStrip) && S.candidate) {
      S.focus = S.hover = -1;
      restoreAudition();
      renderPanel();
    }
    if (e.type === 'leave') { S.hover = -1; S.keptRef=null; }
    if (overStrip || e.type === 'leave') return;
    if (e.type === 'move') {
      if (S.G.canvas?.style) S.G.canvas.style.cursor=i>=0?'pointer':S.cam.z>1?'grab':'';
      hoverStar(i,e);
    }
  },

  key(e) {
    const k = e.key;
    if (S.renaming) {
      if (k === 'Escape') { S.renaming = null; renderPanel(); return true; }
      return false;
    }
    if (k === '/') { toggleLens(true); return true; }
    if (S.prefs && !e.ctrlKey && !e.metaKey && !e.altKey && (k==='f' || k==='F')) {
      if (!e.repeat) {
        const button=e.target?.closest?.('.cs-saved-row button, .cs-favorite');
        const ref=button?.dataset.ref || (!S.shelf && chosenSound()?.ref);
        if (e.shiftKey || !S.catalog.has(ref)) showShelf(S.shelf ? null : 'favorites');
        else toggleFavorite(ref);
      }
      return true;
    }
    if (k==='Escape' && S.shelf) { showShelf(null); return true; }
    if (S.confirmAll && (k === 'Enter' || k === 'Tab' || k === '+')) return false;
    if (k === 'Escape') {
      if (S.probe && !S.probe.live) { leaveStar(); return true; }
      if (S.candidate || S.previewing) {
        cancelTrial();
        return true;
      }
      if (S.lens) { toggleLens(false); return true; }
      if (S.discovery) { discover(null); return true; }
      if (S.search || S.filtro || S.preset || S.mine || !S.all) {
        S.search = S.preset = ''; S.filtro = null; S.mine = false; S.all = true;
        filterMap(); return true;
      }
      const a = svc().actions;
      if (a && a.openView) a.openView('tela');
      return true;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (S.ensemble && (k==='v' || k==='V') && S.orch) {
      if (!e.repeat) tryOrchestra(S.orch.sound,true);
      return true;
    }
    if (S.ensemble && k==='+' && S.orch) return true;
    if (k==='0') { changeCamera(home); return true; }
    if ((k==='-' || k==='=' || k==='+' && !S.candidate) && S.area) {
      const at=middle();
      moveSky(at,at,k==='-'?1/1.5:1.5);
      return true;
    }
    if (!S.ensemble && !e.shiftKey && (k==='ArrowUp' || k==='ArrowDown') &&
        moveDestination(k==='ArrowUp' ? -1 : 1)) return true;
    const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[k];
    if (dir && S.ensemble) return false;
    if (dir) {
      if (S.status !== 'ok') return true;
      const fromI = S.focus >= 0 ? S.focus : S.cur;
      const from = fromI>=0 ? S.scr[fromI] : unproject(middle(),S.cam);
      const j = geo.nearestInDirection(S.scr, from, dir, fromI);
      if (j >= 0) {
        S.hover = -1;
        setFocus(j, { now: store.state.playing, pin: true });
      }
      return true;
    }
    if ((k === 'Enter' || k === 'Tab') && S.candidate && !e.shiftKey) {
      if (!e.repeat && (!S.layer || k === 'Tab')) keep(S.candidate);
      return true;
    }
    if (k === '+') {
      const f = S.candidate;
      if (f && !e.repeat) tryLayer(f);
      return true;
    }
    return false;
  },

  query(text) {
    if (S.status === 'nolib') return false;
    const parsed = geo.parseQuery(text);
    if (!parsed.handled) return false;
    runQuery(text, parsed);
    return true;
  },
};

export default view;
