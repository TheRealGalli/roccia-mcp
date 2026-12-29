import { t as ui } from './lingua.js';
// A gesture only changes the audition. Keep publishes the entire shape in one undo step.
import { buildModel } from './model.js';
import { changeMovement } from './scena.js';
import { selectionLabel } from './dock.js';
import { assertLocks } from './protezioni.js';
import { soundPlan, previewTargets, restorePreview, applySound } from './selezione-suono.js';
import { edit as modelEdit } from './model.js';
import { store, TOKENS } from './store.js';
import * as sg from './scolpisci-geo.js';
import { createOndaFX } from './onda-fx.js';
import { encodeWav } from './wav.js';
import { brushSettings, brushParams, localEdit, matchDb } from './forma.js';
import { gesture, saveSculpt, liveSteps, appendBells, appliedReport } from './gesto.js';
import { drawFocus } from './forma-visual.js';
import { sourceTraits, groupTraits, adaptGesture, adaptControls, guardPeaks } from './adatta-gesto.js';
import { choosePatch } from './tavolozza.js';
import { profileOf, previewProfile, bandBalance } from './profilo.js';
import { pickSurface, surfaceGesture, drawSurfaceGrip } from './solido.js';
import { createCloud, cloudLayout, shapePoint, shapeRegion, timbreParams, grabColumn, focusRegion } from './nuvola.js';
import { createGlyphs } from './glyph.js';
import { initMacros, profile } from './macros.js';
import { songSurface } from './sorgenti.js';
import { songGrid, voiceSlot } from './vista-geo.js';
import { createCrystal, displayValues, followCurves } from './cristallo.js';
import { showChain } from './catena-suono.js';
import { createMixLive, mixChange } from './mix-live.js';
import { stemPlacements } from './model-split.js';
import { roleLabel, guessRole, shortName, packName } from './costellazione-geo.js';

const HINTS = ui(
  'TRASCINA LA FORMA · Catena per pennello e raggio · E esplora preset · Alt dettaglio · Tab tieni · Esc scarta',
  'DRAG the shape · CHAIN brush and radius · E explore presets · ALT detail · TAB keep · ESC discard'
);
const PX_PER_SEMI = 10;
const NO_CUT = 3600; // live max_s meaning "the whole sample" (null would fall back to the track's own max_s)
const HANDLE_R = 16;

// ------------------------------------------------------------------ shared plumbing

let EDIT = modelEdit;
const preview = {};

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

function edgeInsets(G) {
  const ins = { left: 28, right: 28, top: 64, bottom: 56 };
  if (typeof document === 'undefined') return ins;
  const c = document.getElementById('claude');
  if (c && c.childElementCount && c.offsetWidth) ins.left = Math.round(c.getBoundingClientRect().right) + 16;
  const p = document.getElementById('pannello');
  if (!macros && p && p.childElementCount && p.offsetWidth) ins.right = Math.round(G.w - p.getBoundingClientRect().left) + 16;
  return ins;
}

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

// ------------------------------------------------------------------ state

const S = {
  ctx: null, G: null, offs: [], L: null, insetsAt: 0,
  status: 'vuoto',          // 'vuoto' | 'carico' | 'ok' | 'errore'
  trackId: null, prima: null, primaTrack: null, primaSound: null, role: null,
  now: null,                // trackValues of the arrangement shown (DOPO without the live drag)
  live: {},                 // values being dragged: semis, max_s, lp, reverb, gain_db, pan
  P: null,                  // PRIMA sample: {ref, data, prev, sr, lenS, cols, ref0}
  D: null,                  // DOPO sample (same object as P until the sound changes)
  nCols: 0, glyphCache: new Map(),
  sporcoN: 0, attaccoN: 0, pending: null,
  job: null, poll: null, cooked: [],
  drag: null, hot: null, buttons: [],
  lastHit: -Infinity, curve: null, loadToken: 0,
};

function pickTrackId(opts) {
  const st = store.state;
  return (opts && (opts.track || opts.traccia)) || st.selection?.tracks?.[0] || null;
}

function arrNow() {
  return store.state.model && store.state.model.arr;
}

function canBake() {
  return !!(S.singleSource && store.state.caps?.scolpisci && svc().api?.sculpt);
}

// ------------------------------------------------------------------ samples

async function loadSample(ref) {
  const audio = svc().audio;
  if (!audio || !audio.sample) throw new Error('audio.sample non disponibile');
  const p = store.state.project && store.state.project.p;
  const buf = audio.sampleCached?.(ref, p) || await audio.sample(ref, p);
  let sample = shapes.get(buf);
  if (sample?.ref === ref) return sample;
  const sr = buf.sampleRate || 48000;
  sample = { ref, buffer: buf, sr, lenS: buf.duration || buf.length / sr, cols: null };
  shapes.set(buf, sample);
  return sample;
}

// Reuse the envelope when revisiting a sound. Keep at most a short preview
// alongside each decoded buffer, never a second full-length mono stem.
const shapes = new WeakMap();
function columnsFor(sample) {
  if (!sample) return [];
  if (!sample.cols || sample.cols.length !== S.nCols) {
    const buf = sample.buffer;
    // Analyse long stems in bounded memory, even on a resize. A mono
    // copy of a three minute stereo stem would take another 33 MiB.
    if (!sample.prev && buf.length > 240000) {
      sample.stride = Math.ceil(buf.length / 240000);
      sample.prev = new Float32Array(Math.ceil(buf.length / sample.stride));
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const channel = buf.getChannelData(c);
        for (let j = 0; j < sample.prev.length; j++) sample.prev[j] += channel[j * sample.stride] / buf.numberOfChannels;
      }
    }
    const data = sample.prev ||
      sg.monoMix(Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)));
    sample.lenS ||= data.length / sample.sr;
    if (!sample.prev) {
      sample.stride = 1;
      sample.prev = data;
    }
    sample.cols = sg.envelopeColumns(data, S.nCols);
    if (sample.stride > 1) for (const col of sample.cols) col.zcr = null;
    sample.ref0 = sg.envelopeRef(sample.cols);
  }
  return sample.cols;
}

// ------------------------------------------------------------------ start

async function start(opts) {
  const token = ++S.loadToken;
  S.crystal?.close();
  S.crystal = S.group = null;
  S.solid = null;
  S.paint = createCloud();
  S.nextFrame = S.settle = 0;
  S.tap = -Infinity;
  S.thread = false;
  S.opened = -Infinity;
  S.pointer = null;
  S.tool = null;
  macros?.clearTool();
  discardTrial();
  S.trackId = pickTrackId(opts);
  S.prima = S.now = null;
  S.P = S.D = null;
  S.placements = null;
  S.pending = null;
  S.pitch = 0;
  S.lastHit = -Infinity;
  S.sporcoN = S.attaccoN = 0;
  S.cooked = [];
  S.glyphCache.clear();
  S.curve = null;
  const { arr, ids } = soundPlan(arrNow(), S.trackId, store.state.selection, true);
  const tv = ids.length ? sg.trackValues(arr, ids[0]) : null;
  S.canCut = ids.every(id => arr.tracks.find(t => t.id === id)?.sound != null);
  S.canTune = ids.every(id => sg.trackValues(arr, id).root != null);
  S.singleSource = !!tv && ids.every(id => sg.trackValues(arr, id).ref === tv.ref);
  S.before = new Map(ids.map(id => {
    const t = arr.tracks.find(x => x.id === id);
    return [id, { track: clone(t), sound: clone(arr.sounds?.[t.sound]) }];
  }));
  if (!tv || !tv.ref) {
    S.status = 'vuoto';
    return;
  }
  connectGroup(arr, ids);
  S.status = 'carico';
  S.family = profile({...S.before.get(ids[0]).track,...tv},svc().api?.soundInfo?.(tv.ref));
  S.prima = tv;
  S.now = tv;
  S.primaTrack = S.before.get(ids[0]).track;
  S.primaSound = tv.soundKey != null ? clone((arr.sounds || {})[tv.soundKey]) : null;
  const g = tv.kind === 'sound' ? guessRole(tv.ref, S.primaSound, svc().api?.soundInfo?.(tv.ref)) : { ruolo: null, categoria: null };
  S.role = g.ruolo || g.categoria || guessRole(tv.ref).ruolo;
  try {
    const P = await loadSample(tv.ref);
    if (token !== S.loadToken) return;
    S.P = P;
    S.D = P;
    layout(true);
    S.status = 'ok';
    refreshMacros();
  } catch (err) {
    if (token !== S.loadToken) return;
    console.warn('[scolpisci] campione', err);
    S.status = 'errore';
  }
}

/** The arrangement changed (an edit, a baked sound, Claude's proposal): new DOPO values, maybe a new sample. */
async function onModel() {
  if (!S.trackId || !S.prima) return;
  const { arr, ids } = soundPlan(arrNow(), S.trackId, store.state.selection, true);
  const tv = ids.length ? sg.trackValues(arr, ids[0]) : null;
  if (!tv) {
    S.now = null;
    S.status = 'vuoto';
    return;
  }
  S.now = tv;
  connectGroup(arr, ids);
  refreshMacros();
  S.glyphCache.clear();
  if (S.D && tv.ref && tv.ref !== S.D.ref) {
    const token = S.loadToken;
    try {
      const D = tv.ref === S.P.ref ? S.P : await loadSample(tv.ref);
      if (token !== S.loadToken || S.now !== tv) return;
      S.D = D;
      refreshMacros();
      S.glyphCache.clear();
    } catch (err) {
      console.warn('[scolpisci] nuovo campione', err);
    }
  }
}

// ------------------------------------------------------------------ geometry and values

function layout(force = false) {
  const G = S.G;
  if (!G) return;
  const t = nowMs();
  if (!force && t - S.insetsAt < 500) return;
  S.insetsAt = t;
  const L = sg.scolpisciLayout(G.w, G.h, edgeInsets(G));
  if (macros) {
    Object.assign(L, cloudLayout(G.w, G.h, L.left, L.right, S.expanded));
  }
  const changed = !S.L || ['x0', 'x1', 'cy', 'hh', 'valoriX'].some((k) => S.L[k] !== L[k]);
  S.L = L;
  const n = Math.round(sg.clamp((L.x1 - L.x0) / 5, 48, 160));
  if (force || changed) S.nextFrame = 0;
  if (n !== S.nCols || changed) {
    S.nCols = n;
    S.glyphCache.clear();
  }
}

/** The pitch a sound track plays: its single note, or its root when the hits carry no note. */
function effNote(v) {
  if (!v || v.root == null) return null;
  if (typeof v.note === 'number') return v.note;
  return v.note == null ? v.root : null;
}

/** The playback-rate of a track with its note against its sound's root (1 when not retuned). */
function rateFor(v, extraSemis = 0) {
  const n = effNote(v);
  return sg.rateOf((n != null ? n - v.root : 0) + extraSemis);
}

/** DOPO = what the arrangement says now + what is being dragged. */
function dopo() {
  return { ...(S.now || S.prima), ...trialFor(S.now?.id) };
}

function liveSemis() {
  return S.live.semis || 0;
}

/** Semitones between PRIMA and DOPO (for drawing). */
function semisDelta() {
  return S.pitch + liveSemis();
}

function primaPlayS() {
  return S.P ? S.P.lenS / rateFor(S.prima) : 1;
}

function sampleSeconds() {
  return S.D ? (S.point?.buffer?.duration ?? S.D.lenS) / rateFor(S.now || S.prima, liveSemis()) : 1;
}

function dopoPlayS() {
  return sampleSeconds() * (S.pending?.kind === 'coda' ? S.pending.n : 1);
}

// Keep the time axis stable while dragging, with room for a 2× stretch.
function spanS() {
  const full = Math.max(primaPlayS(), sampleSeconds());
  return full * (canBake() && S.prima.kind === 'sound' ? 2.05 : 1.3);
}

function xOfT(t) {
  const L = S.L;
  return L.x0 + (t / spanS()) * (L.x1 - L.x0);
}

function tOfX(x) {
  const L = S.L;
  return ((x - L.x0) / (L.x1 - L.x0)) * spanS();
}

const railY = (n) => S.L.cy + S.L.hh - n * 2 * S.L.hh;
const railN = (y) => sg.clamp((S.L.cy + S.L.hh - y) / (2 * S.L.hh), 0, 1);

function handles() {
  const L = S.L;
  const d = dopo();
  const out = [];
  const W = L.x1 - L.x0;
  if (canBake()) {
    out.push({ kind: 'sporco', x: L.sporcoX, y: railY(S.sporcoN), rail: true });
    out.push({ kind: 'attacco', x: L.x0 + S.attaccoN * 0.25 * W, y: L.axisY });
  }
  if (typeof d.lp !== 'string') out.push({ kind: 'luce', x: L.luceX, y: railY(sg.hzToNorm(d.lp)), rail: true });
  else out.push({ kind: 'luce', x: L.luceX, y: railY(1), rail: true, curva: true });
  if (S.prima.kind === 'sound') {
    const eff = d.max_s != null ? Math.min(d.max_s, dopoPlayS()) : dopoPlayS();
    out.push({ kind: 'coda', x: xOfT(eff), y: L.axisY });
  }
  return out;
}

// ------------------------------------------------------------------ live preview and commits

function connectGroup(arr, ids) {
  S.crystal?.close();
  S.crystal = S.group = null;
  if (ids.length < 2) return;
  const model = buildModel(arr, store.state.model);
  const grid = songGrid(model);
  const records = ids.map((id, index) => {
    const track = model.byId.get(id);
    return { id, index, track, family:profile(track,svc().api?.soundInfo?.(track.ref)), grid: grid.tracks[track.index], base: sg.trackValues(arr, id) };
  });
  S.group = new Map(records.map(r => [r.id, r]));
  S.crystal = createCrystal(store, records, () => { S.nextFrame = 0; }, true);
}

// Preview and commit use the same per-track delta. The first instrument is
// the reference shown on the controls, never a preset for the other tracks.
function trialFor(id) {
  const r = S.group?.get(id);
  const v = S.live;
  const form = S.form ? sg.formChange(r?.base || S.now, r?.family || S.family, S.form) : null;
  if (!r || r.index === 0) return form ? { ...form, ...v } : v;
  const change = { ...form, ...v, ...mixChange(r.base,
    (v.gain_db ?? S.now.gain_db) - S.now.gain_db,
    (v.pan ?? S.now.pan) - S.now.pan) };
  const seconds = r.seconds / rateFor(r.base, liveSemis());
  const first = displayValues(S.now, sampleSeconds());
  const target = displayValues(r.base, seconds);
  if ('max_s' in v && S.pending?.kind !== 'coda') {
    const fraction = Math.min(1, (v.max_s ?? sampleSeconds()) / sampleSeconds());
    change.max_s = sg.codaFromFrac(sg.clamp(target.coda + fraction - first.coda, .05, 1), seconds);
  }
  if ('lp' in v) change.lp = sg.luceFromNorm(sg.clamp(target.luce + sg.hzToNorm(v.lp) - first.luce, 0, 1));
  if ('reverb' in v) change.reverb = sg.spazioFromNorm(target.spazio + (v.reverb || 0) / sg.REVERB_MAX - first.spazio);
  return change;
}

function liveParams(id) {
  const d = trialFor(id);
  const o = {};
  const part = S.point?.parts?.get(id);
  if (part?.fx) {
    o.eq = part.eq;
    if (part.fx.steps.length) o.sculpt = part.fx.steps;
  }
  if (typeof d.gain_db === 'number') o.gain_db = d.gain_db;
  if (typeof d.pan === 'number') o.pan = d.pan;
  if (typeof d.lp === 'number') o.lp = d.lp;
  else if ('lp' in d && d.lp == null) o.lp = sg.LP_MAX;
  if (typeof d.reverb === 'number') o.reverb = d.reverb;
  else if ('reverb' in d && d.reverb == null) o.reverb = 0;
  o.bake = S.pending?.kind === 'altezza' ? null : S.pending?.bake ?? null;
  o.semis = d.semis || 0;
  if ('max_s' in d) o.max_s = typeof d.max_s === 'number' ? d.max_s : NO_CUT;
  return o;
}

function pushLive(force = false) {
  refreshMacros();
  const audio = svc().audio;
  if (!audio || !S.trackId) return;
  try {
    const ids = previewTargets(store.state, audio, S.trackId, preview, true);
    for (const id of ids) {
      // Reusing a local PCM edit for another macro must not reschedule the
      // track. Each actual reshape makes a new point, even on the same buffer.
      if (S.point && S.point !== preview.point) audio.auditionBuffer(id, S.point.parts?.get(id)?.buffer || S.point.buffer);
      audio.setLive?.(id, liveParams(id), true);
    }
    preview.point = S.point;
  } catch (err) {
    console.warn('[scolpisci] setLive', err);
  }
  // stopped: let one hit sound now and then, so the gesture is heard
  if (!store.state.playing && S.prima && S.prima.kind === 'sound' && audio.playHit) {
    const t = nowMs();
    if (force || t - S.lastHit > 280) {
      S.lastHit = t;
      try {
        const n = S.now && typeof S.now.note === 'number' ? S.now.note : undefined;
        if (preview.ids?.length) audio.playHit(preview.ids[0], 1, n);
      } catch (err) {
        /* not fatal */
      }
    }
  }
}

// Preview gestures live only inside the current selection. Store references
// to previous PCM results, never clones or the in-progress scratch buffers.
const strokes=[];
let macroStart=null;
function checkpoint() {
  return {point:S.point,form:S.form,pending:S.pending,live:{...S.live}};
}
function remember({point,form,pending,live}) {
  if (!hasTrial()) return;
  if (point===S.point && form===S.form && pending===S.pending &&
      Object.keys(live).length===Object.keys(S.live).length &&
      Object.keys(live).every(k=>live[k]===S.live[k])) return;
  const buffers=point?.parts ? point.parts.values() : point ? [point] : [];
  let bytes=0;
  for (const {buffer} of buffers) bytes+=buffer.length*buffer.numberOfChannels*4;
  strokes.push({point,form,pending,live,bytes});
  // Keep the most recent undo even for an unusually long stereo stem.
  let total=strokes.reduce((n,d)=>n+d.bytes,0);
  while (strokes.length>1 && (strokes.length>32 || total>48*1024*1024)) total-=strokes.shift().bytes;
}
function adjustMacro(key,value,commit) {
  const before=macroStart ?? checkpoint();
  const ok=quickControl(key,value,commit);
  if (ok && commit) remember(before);
  macroStart=ok && !commit ? before : null;
  return ok;
}
function undoTrial() {
  if (mix) return mix.undoTrial();
  if (waveEditor || (!S.job && !S.drag && !hasTrial())) return false;
  if (S.job || S.curve) discardTrial();
  else if (S.drag && macros) cancelStroke();
  else {
    const d=macroStart ?? strokes.pop();
    macros?.endGesture?.();
    macroStart=null;
    S.drag=null;
    if (d) restoreStroke(d);
    else discardTrial();
  }
  S.nextFrame=0;
  return true;
}

function clearLive() {
  strokes.length=0;
  macroStart=null;
  refreshMacros();
  const audio = svc().audio;
  if (audio && audio.setLive && S.trackId) {
    try {
      restorePreview(store.state, audio, preview, id => {
        if (S.point) audio.auditionBuffer?.(id, null);
        audio.setLive(id, null);
      });
    } catch (err) {
      /* the engine may not accept null: the next model update resets it */
    }
  }
  S.live = {};
  S.form = null;
  if (S.group) for (const r of S.group.values()) r.previewRings=null;
  S.point = null;
  preview.point = null;
}

function apply(label, fn) {
  const actions = svc().actions;
  const edit = EDIT;
  if (!actions || !edit) {
    toast('Lo studio non è pronto per le modifiche.', 'errore');
    return false;
  }
  try {
    S.applying = true;
    const ok = applySound(store, S.trackId, label, (arr, id) => fn(arr, edit, id), true);
    if (ok) onModel();
    return ok;
  } catch (err) {
    console.warn('[scolpisci] apply', err);
    toast('Non sono riuscito a cambiare il suono.', 'errore');
    return false;
  } finally {
    S.applying = false;
  }
}

function hasTrial() {
  return !!(S.form || S.pending || S.curve || S.point || Object.keys(S.live).length);
}

function discardTrial() {
  macros?.endGesture?.();
  S.drag = null;
  stopWatch();
  S.job = null;
  S.curve = null;
  setPending(null);
  clearLive();
  refreshMacros();
}

// Preview even a full automation curve on a temporary model. Keep the mapping
// from split rows to the originals so the user's solo and mute still work.
function tryMovement(curve) {
  if (hasTrial() || S.job) return;
  const { model, selection } = store.state;
  const plan = soundPlan(model.arr, S.trackId, selection, true);
  if (!plan.ids.length) return;
  const arr = plan.ids.reduce((a,id) => changeMovement(a, id, curve), plan.arr);
  const parents = plan.selection && new Map(plan.selection.tracks.map((id,i) => [id, selection.tracks[i]]));
  S.curve = curve;
  Object.assign(preview, { model, selection, track: S.trackId, split: true, ids: plan.ids });
  svc().audio.update(buildModel(arr, model), parents || undefined);
  pushLive(true);
}

// Apply the exact same draft to the current plan, including all selected rows.
// No editor calls on pointer-up, a keyboard timeout, double click, or unmount.
function withTrial(arr, edit, id) {
  const v = trialFor(id);
  const now = sg.trackValues(arr, id);
  const part = S.point?.parts?.get(id);
  if (part?.fx) {
    arr = clone(arr);
    const track = arr.tracks.find(t=>t.id===id);
    if (part.eq.length) track.eq = part.eq;
    saveSculpt(arr,id,part.fx.steps);
  }
  if (S.curve) arr = changeMovement(arr, id, S.curve);
  if (v.semis && S.pending?.kind !== 'altezza') {
    if (now.root == null) throw new Error('Scegli un campione con una nota di base.');
    arr = sg.transposeTrack(arr, id, v.semis, now.root);
  }
  for (const k of ['gain_db', 'pan', 'max_s']) {
    if (!(k in v)) continue;
    arr = edit.setTrackParam(arr, id, k, v[k]);
    if (k === 'max_s') arr = sg.setPartsField(arr, id, k, v[k]);
  }
  for (const k of ['lp', 'reverb']) if (k in v) arr = edit.setAutomationConst(arr, id, k, v[k]);
  return arr;
}

function canPoint() {
  return S.status === 'ok' && !S.crystal && S.singleSource && S.now?.kind === 'sound' && S.D?.ref === S.now.ref &&
    S.D.lenS <= 15 && !!svc().audio?.auditionBuffer && !!svc().api?.saveProcessed;
}

function regionSources() {
  if (S.pending || !svc().api?.saveProcessed || !svc().audio?.auditionBuffer || !svc().audio.ctx?.createBuffer) return;
  const rows=S.group ? [...S.group.values()] : [{id:S.now.id,base:S.now,buffer:S.D.buffer,family:S.family}];
  if (!rows.every(r=>r.buffer && r.base.ref)) return;
  return rows;
}

// Trim the actual PCM. Work from the snapshot at pointerdown so reversing
// a drag recovers samples. Only the newly cut edge gets a short fade.
export function trimPCM(ctx,src,edge,fraction) {
  const count=Math.min(src.length-Math.min(src.length,Math.ceil(.012*src.sampleRate)),
    Math.max(0,Math.round(src.length*fraction)));
  if (!count) return src;
  const length=src.length-count, start=edge==='start' ? count : 0;
  const out=ctx.createBuffer(src.numberOfChannels,length,src.sampleRate);
  const fade=Math.min(length>>2,Math.ceil(.003*src.sampleRate));
  for (let ch=0;ch<src.numberOfChannels;ch++) {
    const data=out.getChannelData(ch);
    data.set(src.getChannelData(ch).subarray(start,start+length));
    for (let i=0;i<fade;i++) data[start ? i : length-1-i]*=.5-.5*Math.cos(Math.PI*i/fade);
  }
  return out;
}

// Long takes stay aligned with the beat. Gate the discarded frames without
// moving the surviving audio or changing the loop period of a stem.
export function trimStem(ctx,src,edge,fraction,dest) {
  const count=Math.floor(src.length*fraction);
  const out=dest || ctx.createBuffer(src.numberOfChannels,src.length,src.sampleRate);
  const fade=Math.min(src.length-count,Math.ceil(.004*src.sampleRate));
  const head=edge==='start';
  for (let ch=0;ch<src.numberOfChannels;ch++) {
    const data=out.getChannelData(ch);
    data.set(src.getChannelData(ch));
    data.fill(0,head ? 0 : src.length-count,head ? count : src.length);
    for (let i=0;i<fade;i++) data[head ? count+i : src.length-count-1-i]*=.5-.5*Math.cos(Math.PI*i/fade);
  }
  return out;
}

function trimStroke(d,dx) {
  const fraction=sg.clamp((d.edge==='start' ? dx : -dx)/d.span,0,.98);
  if (!fraction) { d.cut=0; return restoreStroke(d); }
  if (fraction===d.cut && S.point!==d.point) return;
  d.cut=fraction;
  const parts=new Map();
  for (const r of d.sources) {
    const prev=d.point?.parts?.get(r.id) || d.point;
    const source=prev?.buffer || r.buffer;
    const stem=r.base.kind==='stem';
    const ctx=svc().audio.ctx;
    const buffer=stem ? trimStem(ctx,source,d.edge,fraction,d.buffers.get(r.id)) : trimPCM(ctx,source,d.edge,fraction);
    if (stem) d.buffers.set(r.id,buffer);
    const frames=stem ? Math.floor(source.length*fraction) : source.length-buffer.length;
    const params={trim:d.edge,frames,sampleRate:source.sampleRate,aligned:stem};
    const history=prev?.history || (prev ? [prev.params] : []);
    const rings=stem ? previewProfile(buffer,profileOf(source),null,{at:d.edge==='start'?0:1,radius:fraction+.01}) : profileOf(buffer);
    r.previewRings=rings;
    parts.set(r.id,{buffer,params,history:[...history,params],rings,ref:r.base.ref,fx:prev?.fx,eq:prev?.eq});
  }
  S.point={...parts.values().next().value,parts};
  d.control=true;
  pushLive();
}

function moveRegion(d,dx,dy) {
  const y=+sg.clamp(dy*d.column.side/sg.clamp(S.L.hh*.6,74,134),-1,1).toFixed(2);
  const db=+(y*(y<0?15:7)).toFixed(1);
  const tone=+sg.clamp(dx/sg.clamp(d.span*.18,82,160),-1,1).toFixed(2);
  if (!db && !tone) return restoreStroke(d);
  if (d.lastDb===db && d.lastTone===tone && S.point!==d.point) return;
  d.lastDb=db; d.lastTone=tone;
  const parts=new Map();
  const settings=S.brush;
  const local=settings.tool!=='auto';
  const active=svc().audio.activeBuffers?.();
  if (local && settings.mixPct===0) return restoreStroke(d);
  const adaptive=!local && settings.adaptive!==false;
  // Resolve every interval first. Linked strokes either all fit or none of
  // them are auditioned. The overlay uses the same mapping and time origin.
  let time;
  const windows=[];
  const layers=S.crystal?.mesh?.[0]?.layers;
  const audible=r=>!r.track?.mute && !layers?.[r.index]?.muted && layers?.[r.index]?.loaded!==false;
  const count=Math.max(1,d.sources.filter(audible).length);
  for (const r of d.sources) {
    const prev=d.point?.parts?.get(r.id) || d.point;
    const source=prev?.buffer || r.buffer;
    const original=profileOf(source);
    const zone=focusRegion(original,source.duration,r.family,d.column,settings,null,{tone,y,time});
    if (!zone) {
      if (!d.warned) toast('Una sorgente finisce prima · sposta il gesto verso l’inizio.');
      d.warned=true;
      return restoreStroke(d);
    }
    time ??= zone.at*source.duration;
    const traits=adaptive ? sourceTraits(source,zone.at,zone.radius,count) : null;
    windows.push({r,id:r.id,family:r.family,prev,source,original,zone,traits});
  }
  const context=adaptive && count>1 ? groupTraits(windows.filter(({r})=>audible(r))) : null;
  if (adaptive && !d.quietNotice && windows.every(w=>!w.traits)) {
    toast('Nessun segnale rilevato nella zona · risposta standard della traccia.');
    d.quietNotice=true;
  }
  for (const {r,prev,source,original,zone,traits} of windows) {
    const {at,radius,width,energy}=zone;
    const band=traits ? traits.bands.indexOf(Math.max(...traits.bands)) : zone.band;
    const locks=d.plan.meta?.roccia_locks?.[r.id] || [];
    const eqAllowed=!local && !locks.includes('eq');
    const fx=local ? {steps:[],eq:[]} : gesture({id:r.id,family:r.family,x:tone,y,band,width,energy,
      balance:adaptive ? traits?.bands : bandBalance(source),scope:d.sources.length>1?'group':'single'});
    const adjustment=adaptive && adaptGesture(fx,traits,{
      band,db,overlap:context?.get(r.id)?.overlap[band],eq:eqAllowed,rack:!locks.includes('inserts'),
    });
    // Previous strokes belong to the same trial. Refine the EQ without
    // discarding an earlier compressor just because this move is small.
    const base=prev?.eq || d.eq.get(r.id);
    const eq=eqAllowed ? appendBells(d.plan,r.id,base,fx.eq) : base;
    if (fx.steps.length) {
      fx.steps=liveSteps(d.plan,r.id,fx.steps);
      if (!fx.steps.length && !d.warned) {
        toast('Catena protetta, piena o cambiata · mantengo gli insert.');
        d.warned=true;
      }
    }
    if (!fx.steps.length && prev?.fx?.steps.length) fx.steps=prev.fx.steps;
    const saved=arrNow().meta?.roccia_forme?.[r.id];
    const info=svc().api.soundInfo?.(r.base.ref);
    const history=prev?.history || (prev ? [prev.params] : []);
    const prior=saved?.ref===r.base.ref ? saved : null;
    const preset=history.findLast(step=>step.preset)?.preset || info?.preset || prior?.preset;
    const synth=!!(preset || info?.category==='synth' || r.base.ref.startsWith('pack:presets/') ||
      prior?.strokes?.some(step=>step.synth));
    const level=adjustment?.level ?? db;
    const params={at,radius,db:level,tone,y,band,family:r.family,synth,tool:settings.tool,
      explore:!local && settings.explore,nativeRequested:!local && settings.native};
    if (local) Object.assign(params,brushParams(settings));
    else {
      params.controls=adaptControls(timbreParams(r.family,tone,level,at,synth),adjustment);
      if (adjustment) params.adaptive=appliedReport(d.plan,r.id,fx.steps,adjustment.report);
    }
    if (preset) params.preset=preset;
    const channels=local && settings.tool==='width' && source.numberOfChannels===1 ? 2 : source.numberOfChannels;
    let buffer=d.buffers.get(r.id);
    if (buffer && active?.has(buffer)) {
      // Retain at most one spare per row for the duration of this gesture.
      d.spares ??= new Map();
      const spare=d.spares.get(r.id);
      d.spares.set(r.id,buffer);
      buffer=active.has(spare) ? null : spare;
    }
    if (!buffer || buffer.numberOfChannels!==channels)
      buffer=svc().audio.ctx.createBuffer(channels,source.length,source.sampleRate);
    d.buffers.set(r.id,buffer);
    if (local) localEdit(source,buffer,params,undefined,d.scratch ??= new WeakMap());
    else {
      d.scratch?.delete(buffer);
      shapeRegion(source,buffer,params);
      guardPeaks(source,buffer,params);
    }
    const rings=previewProfile(buffer,original,prev?.rings,params);
    r.previewRings=rings;
    parts.set(r.id,{buffer,params,rings,origin:local?{buffer:source,rings:prev?.rings}:null,fx:local?prev?.fx:fx,eq,history:[...history,params],ref:r.base.ref});
  }
  S.point={...parts.values().next().value,parts};
  d.control=true;
  pushLive();
}

// Render only after release. A new gesture, Keep, Escape or an unmount
// invalidates the response. The immediate local result is always playable.
let pendingPreset, renderingPreset=false;
async function refinePreset(d,point) {
  if (!point?.parts || ![...point.parts.values()].some(p=>p.params.synth && (p.params.nativeRequested || p.params.explore))) return;
  // A native host serves one note at a time. While it works, retain only
  // the newest request. Stale results never replace the current audition.
  pendingPreset={d,point};
  point.rendering=true;
  if (renderingPreset) return;
  renderingPreset=true;
  try {
    while (pendingPreset) {
      const current=pendingPreset;
      pendingPreset=null;
      try { await renderPreset(current.d,current.point); }
      finally { current.point.rendering=false; S.nextFrame=0; }
    }
  } finally { renderingPreset=false; }
}

async function renderPreset(d,point) {
  const {api,audio}=svc();
  if (!api || !point?.parts) return;
  const valid=()=>S.point===point && !point.cancelled && !S.job && !S.drag;
  for (const row of d.sources) {
    const part=point.parts.get(row.id), p=part.params;
    const note=row.base.root ?? api.soundInfo?.(row.base.ref)?.root_midi;
    if (!p.synth || !(p.nativeRequested || p.explore) || !valid()) continue;
    const source=d.point?.parts?.get(row.id)?.buffer || row.buffer;
    const saved=arrNow().meta?.roccia_forme?.[row.id];
    const previous=saved?.ref===row.base.ref ? saved.strokes || [] : [];
    // A native note starts at time zero. After a trim, use the same slice
    // of that note as the PCM being edited, preserving the removed attack.
    let offset=0,tail=0;
    for (const step of [...previous,...part.history]) {
      if (!step.trim || step.aligned || !(step.sampleRate>0)) continue;
      if (step.trim==='start') offset+=step.frames/step.sampleRate;
      else tail+=step.frames/step.sampleRate;
    }
    const seconds=offset+source.duration+tail;
    if (seconds>15) {
      if(p.nativeRequested) toast('Oltre 15 secondi · resta la prova locale.');
      continue;
    }
    const at=(offset+p.at*source.duration)/seconds;
    try {
      const alt=p.explore && Math.hypot(p.tone,p.y)>.58 ? await choosePatch(api,{
        id:row.id,family:p.family,band:p.band,x:p.tone,y:p.y,root:note,ref:row.base.ref
      }) : null;
      if (!valid()) return;
      const preset=alt ? alt.preset : p.preset;
      let patch;
      if (p.nativeRequested && preset && api.caps?.timbro && api.timbre && Number.isFinite(note)) {
        try {
          const result=await api.timbre({preset,note,seconds,at,db:p.db,tone:p.tone});
          if (!valid()) return;
          if (result?.wav) {
            patch=await audio.ctx.decodeAudioData(Uint8Array.from(atob(result.wav),c=>c.charCodeAt(0)).buffer);
            if (!valid()) return;
            p.native=result.knobs;
          }
        } catch { if (!valid()) return; }
      }
      if (!patch && p.nativeRequested) {
        p.fallback=true;
        toast('Nota nativa non disponibile · resta la prova locale.');
      }
      if (!patch && alt?.ref) {
        patch=await audio.sample(alt.ref,store.state.project.p);
        if (!valid()) return;
        if (Number.isFinite(note) && Number.isFinite(alt.root_midi)) p.patchRate=2**((note-alt.root_midi)/12);
      }
      if (!patch || offset+p.at*source.duration >= patch.duration/(p.patchRate || 1)) continue;
      if (alt?.ref) p.patchRef=alt.ref;
      if (preset) p.preset=preset;
      const buffer=audio.ctx.createBuffer(source.numberOfChannels,source.length,source.sampleRate);
      shapeRegion(source,buffer,p,patch,offset);
      guardPeaks(source,buffer,p);
      const rings=previewProfile(buffer,profileOf(source),null,p);
      Object.assign(part,{buffer,rings});
      if (row===d.sources[0]) Object.assign(point,{buffer,rings});
      row.previewRings=rings;
      preview.point=null;
      S.nextFrame=0;
      pushLive(true);
    } catch (error) {
      console.warn('[suono] Mantengo la forma locale',error);
    }
  }
}

function movePoint(d, dx, dy) {
  if (d.point?.parts) {
    if (!d.warned) toast('Prima tieni o scarta la forma in prova.');
    d.warned=true;
    return;
  }
  if (!canPoint() || S.pending) {
    if (!d.warned) toast('Prima tieni o scarta l’effetto in prova.');
    d.warned = true;
    return;
  }
  const previous = d.point?.params;
  if (previous && Math.abs(previous.at - d.at) > previous.radius) {
    if (!d.warned) toast('Prima tieni o scarta il punto in prova.');
    d.warned = true;
    return;
  }
  // A second stroke within the same interval refines the trial. Always
  // recompute from the unchanged sample and the gesture's initial values.
  const at = previous?.at ?? d.at;
  const radius = sg.clamp((previous?.radius ?? .095) + dx / (S.L.x1 - S.L.x0), .018, .45);
  const db = Math.round(sg.clamp((previous?.db ?? 0) + dy * (d.side || 1) / 5, -36, 12) * 10) / 10;
  if (!db) {
    if (!S.point) return;
    for (const id of preview.ids || []) svc().audio.auditionBuffer(id, null);
    S.point = null;
    return audition();
  }
  const current = S.point?.params;
  if (current && current.at === at && current.radius === radius && current.db === db) return;
  const src = S.D.buffer;
  const buffer = S.point?.buffer || svc().audio.ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  const params = { at, radius, db };
  shapePoint(src, buffer, params);
  S.point = { buffer, params };
  d.control = true;
  pushLive();
}

// Save an independent PCM copy only after Keep. Never rewrite a pack or
// point an arrangement at a partial result after a project switch.
async function keepPoint() {
  const { project, version, model } = store.state;
  const { params, buffer } = S.point;
  const ref = S.now.ref, track = S.trackId;
  const job = S.job = { label: 'Punto', model, project: project.p, version };
  refreshMacros();
  try {
    const parts=S.point.parts || new Map([[S.now.id,{params,buffer,ref}]]);
    const plan=soundPlan(model.arr,track,store.state.selection,true);
    assertLocks(model.arr,plan.arr);
    for(const id of parts.keys()) {
      if(plan.arr.meta?.roccia_locks?.[id]?.includes('source')) throw Error(id+' · sorgente bloccata.');
    }
    const candidate=plan.ids.reduce((a,id)=>withTrial(a,EDIT,id),plan.arr);
    assertLocks(plan.arr,candidate);
    const files=new Map();
    for (const [id,part] of parts) {
      const buf=part.buffer;
      const channels=Array.from({length:buf.numberOfChannels},(_,i)=>buf.getChannelData(i));
      const wav=encodeWav(channels,buf.sampleRate,24);
      const recipe=part.history ? {forma:part.history} : {punto:params};
      const {file}=await svc().api.saveProcessed(project.p,sg.bakeName(id,'punto'),wav,part.ref,recipe);
      if (S.job!==job || store.state.model!==model || store.state.version!==version || store.state.project?.p!==project.p) return;
      if (!file || file===part.ref) throw new Error('Impossibile creare la copia.');
      const sample=await loadSample(file);
      if (S.job!==job || store.state.model!==model || store.state.version!==version || store.state.project?.p!==project.p) return;
      files.set(id,sample);
    }
    const next=files.values().next().value;
    if (apply(track + ' · punto', (arr, edit, id) => {
      const current = sg.trackValues(arr, id);
      const file=files.get(id).ref;
      const next=edit.setSound(withTrial(arr, edit, id), id, file, { root_midi: current.root, gain_db: arr.sounds?.[current.soundKey]?.gain_db });
      const part=parts.get(id);
      const prior=arr.meta?.roccia_forme?.[id];
      const preset=part.history?.findLast(step=>step.preset)?.preset || svc().api.soundInfo?.(part.ref)?.preset || (prior?.ref===part.ref ? prior.preset : null);
      const previous=prior?.ref===part.ref ? prior.strokes || [] : [];
      const strokes=previous.concat(part.history || [part.params]);
      const source=prior?.ref===part.ref ? prior.source || part.ref : part.ref;
      const recipe={source,previous:part.ref,ref:file,strokes,...(preset ? {preset} : {})};
      next.meta={...next.meta,roccia_forme:{...next.meta?.roccia_forme,[id]:recipe}};
      return next;
    })) {
      S.D = next;
      S.pitch += S.live.semis || 0;
      S.curve = null;
      clearLive();
      toast('Punto tenuto · scegli il prossimo', 'ok');
    }
  } catch (e) {
    if (S.job === job) toast('Punto ancora in prova · ' + e.message, 'errore');
  } finally {
    if (S.job === job) { S.job = null; refreshMacros(); }
  }
}

function keepTrial() {
  if (S.drag?.queued) { sculptMove(S.drag,S.drag.queued); S.drag.queued=null; }
  if (!hasTrial() || S.job) return;
  if (S.point?.rendering) return toast('Attendi il timbro del synth prima di tenere la modifica.');
  macros?.endGesture?.();
  S.drag = null;
  if (S.point) return keepPoint();
  if (S.pending) return cook();
  if (apply(S.trackId + ' · forma del suono', withTrial)) {
    S.pitch += S.live.semis || 0;
    S.curve = null;
    clearLive();
    toast('Forma tenuta · ⌘Z per annullare', 'ok');
  }
}

function setPending(p) {
  refreshMacros();
  if (!p?.bake) p = null;
  if (S.pending?.kind === 'altezza' && !p) delete S.live.semis;
  if (S.pending?.kind === 'coda' && !p) delete S.live.max_s;
  S.pending = p;
  S.sporcoN = p?.kind === 'sporco' ? p.n : 0;
  S.attaccoN = p?.kind === 'attacco' ? p.n : 0;
  if (p?.kind === 'coda') S.live.max_s = null;
  if (p?.kind === 'altezza') S.live.semis = p.semis;
  S.glyphCache.clear();
}

function pendingLabel(p) {
  if (!p) return '';
  if (p.kind === 'coda') return `CODA ${sg.fmtNum(p.n, 2)}×`;
  if (p.kind === 'sporco') return `SPORCO ${sg.val.sporco(p.bake).n}`;
  if (p.kind === 'attacco') return `ATTACCO ${sg.val.attacco(p.bake).n} % PIÙ MORBIDO`;
  return `ALTEZZA ${sg.val.semis(p.semis).n} ST`;
}

// ------------------------------------------------------------------ baking (fx_apply through /api/scolpisci)

async function cook() {
  const p = S.pending;
  if (!p || S.job) return;
  const api = svc().api;
  const st = store.state;
  if (!canBake() || !st.project) {
    toast('Scegli un solo campione nel progetto per applicare questo effetto.');
    return;
  }
  const now = S.now || S.prima;
  const { arr, ids } = soundPlan(arrNow(), S.trackId, st.selection, true);
  if (!ids.length || ids.some(id => sg.trackValues(arr, id).ref !== now.ref)) {
    toast('Per cuocere insieme più colpi, scegli un solo campione.');
    return;
  }
  const context = { model: st.model, project: st.project.p, version: st.version, pending: p };
  S.job = { ...context, label: pendingLabel(p) };
  refreshMacros();
  const request = S.job;
  const nome = sg.bakeName(shortName(now.ref), p.kind);
  try {
    const job = await api.sculpt(st.project.p, { ref: now.ref, effetto: p.bake.effetto, parametri: p.bake.parametri, nome });
    if (S.job !== request) return;
    if (!job || !job.id) throw new Error('nessun lavoro');
    S.job = {
      ...context, id: job.id, label: pendingLabel(p), kind: p.kind, root: p.kind === 'altezza' ? null : now.root, stato: job.stato,
      trackId: S.trackId, isSound: now.kind === 'sound',
      p: st.project.p, da: now.ref, effetto: p.bake.effetto, parametri: p.bake.parametri,
    };
    if (job.stato === 'fatto') onJobs([job]);
    else watchJob();
  } catch (err) {
    if (S.job !== request) return;
    S.job = null;
    refreshMacros();
    console.warn('[scolpisci] cuoci', err);
    toast('Non sono riuscito a cuocere il suono.', 'errore');
  }
}

function onJobs(jobs) {
  if (!S.job?.id) return;
  const j = (jobs || []).find((x) => x && x.id === S.job.id);
  if (!j) return;
  S.job.stato = j.stato;
  if (j.stato === 'fatto') finishJob(j);
  else if (j.stato === 'errore') {
    toast(j.errore ? `Cottura non riuscita: ${j.errore}` : 'Cottura non riuscita.', 'errore');
    stopWatch();
    S.job = null;
    refreshMacros();
  }
}

function watchJob() {
  stopWatch();
  onJobs(store.state.jobs);
  const api = svc().api;
  if (!S.job || !api || !api.jobs) return;
  S.poll = setInterval(async () => {
    if (!S.job) return stopWatch();
    try {
      const ans = await api.jobs();
      onJobs((ans && ans.lavori) || (Array.isArray(ans) ? ans : []));
    } catch (err) {
      /* keep waiting: store.state.jobs may still bring it */
    }
  }, 1500);
}

function stopWatch() {
  if (S.poll) clearInterval(S.poll);
  S.poll = null;
}

async function finishJob(j) {
  const info = S.job;
  stopWatch();
  S.job = null;
  refreshMacros();
  const file = j.risultato && j.risultato.file;
  if (!file || !info) {
    toast('Il suono è cotto ma non trovo il file.', 'errore');
    return;
  }
  const st = store.state;
  if (info.model !== st.model || info.project !== st.project?.p || info.version !== st.version || info.pending !== S.pending) {
    toast('Il contesto è cambiato. Il file cotto resta separato.');
    return;
  }
  const id = info.trackId;
  // edit.setSound points a stem track at the new file too
  const ok = apply(`${id}: suono scolpito`, (arr, edit, id) => {
    arr = withTrial(arr, edit, id);
    const next = edit.setSound(arr, id, file, { root_midi: info.kind === 'altezza' ? null : sg.trackValues(arr, id).root });
    // The previous cut would silence the extended tail.
    return info.kind === 'coda' ? sg.setPartsField(edit.setTrackParam(next, id, 'max_s', null), id, 'max_s', null) : next;
  });
  if (ok) {
    S.cooked.push(info.label);
    if (info.kind !== 'altezza') S.pitch += S.live.semis || 0;
    S.curve = null;
    if (S.pending && S.pending.kind === info.kind) {
      S.pending = null;
      if (info.kind === 'sporco') S.sporcoN = 0;
      if (info.kind === 'attacco') S.attaccoN = 0;
      if (info.kind === 'altezza') delete S.live.semis;
    }
    clearLive();
  }
  if (ok) {
    toast(`${id}: suono scolpito · ${file}`, 'ok');
    for (const trackId of S.before.keys()) logBake({ ...info, trackId }, file);
  }
}

/** registro.jsonl: what the user baked by hand, so Claude does not undo it (the server adds "quando"). */
function logBake(info, file) {
  const api = svc().api;
  if (!api || !api.log) return;
  const entry = {
    azione: 'scolpisci', progetto: info.p, traccia: info.trackId, da: info.da, file,
    effetto: info.effetto, parametri: info.parametri,
  };
  Promise.resolve()
    .then(() => api.log(entry))
    .catch((err) => console.warn('[scolpisci] registro', err));
}

// ------------------------------------------------------------------ pointer

function hitTest(x, y) {
  for (const b of S.buttons) if (x >= b.x && x <= b.x + b.w && y >= b.y - b.h / 2 && y <= b.y + b.h / 2) return { kind: b.act };
  const hs = handles();
  for (const h of hs) if (Math.hypot(h.x - x, h.y - y) <= HANDLE_R) return { ...h, grab: true };
  const L = S.L;
  for (const h of hs) {
    if (h.rail && Math.abs(x - h.x) <= 14 && y >= L.cy - L.hh - 8 && y <= L.cy + L.hh + 8) return { ...h, grab: false };
  }
  if (Math.abs(y - L.axisY) < 12 && x >= L.x0 - 20 && x <= L.x1 + 20) return null; // the bare time axis
  const d = sg.haloDist(x, y, L);
  if (Math.abs(d - sg.haloScale(dopo().reverb === 'curva' ? 0 : dopo().reverb)) < 0.09 && d > 0.85) return { kind: 'spazio' };
  if (d < 1 && x >= L.x0 - 20) return { kind: 'nuvola' };
  return null;
}

export function quickValues() {
  if (S.status !== 'ok' || !S.now || !S.D || mix || waveEditor) return null;
  const d = dopo();
  const lenS = sampleSeconds();
  return {
    gain_db: d.gain_db, pan: d.pan, altezza: semisDelta(), lenS,
    coda: S.pending?.kind === 'coda' ? S.pending.n : d.max_s == null ? 1 : Math.min(1, d.max_s / lenS),
    sporco: S.sporcoN, attacco: S.attaccoN,
    luce: d.lp === 'curva' ? 1 : sg.hzToNorm(d.lp),
    spazio: typeof d.reverb === 'number' ? sg.clamp(d.reverb / sg.REVERB_MAX, 0, 1) : 0,
  };
}

// Sliders use absolute values. Only the difference from committed notes goes to the sampler.
export function quickControl(key, value, commit = false, stage = false) {
  if (!quickValues() || S.job || !Number.isFinite(value)) return false;
  const requiresFile = ['sporco','attacco'].includes(key) || (key === 'altezza' && S.now.root == null) || (key === 'coda' && value > 1);
  if (requiresFile && (S.point || (S.pending && S.pending.kind !== key))) {
    if (commit) toast('Prima tieni o scarta l’effetto in prova.');
    return false;
  }
  const n = sg.clamp(value, 0, 1);
  switch (key) {
    case 'gain_db': S.live.gain_db = Number(sg.clamp(value, -40, 12).toFixed(1)); break;
    case 'pan': S.live.pan = Number(sg.clamp(value, -1, 1).toFixed(2)); break;
    case 'luce': S.live.lp = sg.luceFromNorm(n); break;
    case 'spazio': S.live.reverb = sg.spazioFromNorm(n); break;
    case 'altezza': {
      const semis = Math.round(sg.clamp(value, -12, 12)) - S.pitch;
      if (S.canTune) S.live.semis = semis;
      else {
        if (!canBake()) return false;
        setPending({ kind: key, semis, bake: sg.altezzaBake(semis) });
      }
      break;
    }
    case 'coda': {
      if (!S.canCut) return false;
      const ratio = Number(sg.clamp(value, 0.05, canBake() ? 2 : 1).toFixed(3));
      if (ratio > 1) {
        setPending({ kind: key, n: ratio, bake: { effetto: 'stretch', parametri: { ratio } } });
      } else {
        if (S.pending?.kind === key) setPending(null);
        S.live.max_s = sg.codaFromFrac(ratio, sampleSeconds());
      }
      break;
    }
    case 'sporco':
    case 'attacco':
      if (!canBake()) return false;
      setPending({ kind: key, n, bake: key === 'sporco' ? sg.sporcoBake(n) : sg.attaccoBake(n) });
      break;
    default: return false;
  }
  // A return to neutral removes the override, including any temporary
  // replacement of an existing filter curve or part-specific length.
  const baseline = displayValues(S.now, sampleSeconds(), S.pitch);
  const prop = { altezza: 'semis', luce: 'lp', spazio: 'reverb', coda: 'max_s' }[key] || key;
  if (Math.abs(value - baseline[key]) < 1e-6 ||
      (S.pending?.kind !== key && Object.hasOwn(S.live, prop) && (prop === 'semis' ? !S.live.semis : S.live[prop] === S.now[prop]))) {
    if (S.pending?.kind === key) setPending(null);
    delete S.live[prop];
  }
  if (!stage) audition(commit);
  return true;
}

function audition(force = false) {
  if (hasTrial()) {
    pushLive(force);
  } else {
    clearLive();
    refreshMacros();
  }
}

function surfaceHit(e) {
  return pickSurface(S.solid, e, e.raw?.pointerType === 'touch' ? 23 : 12);
}

function gesturePoint(e) {
  if (!S.expanded && !e.alt && !e.raw?.altKey && !S.tool && S.L) {
    const {x0,x1,cy,hh}=S.L;
    return e.x>=x0-20 && e.x<=x1+20 && Math.abs(e.y-cy)<=hh*1.12+28;
  }
  if (S.crystal) return !!S.crystal.pick(e, e.raw?.pointerType === 'touch' ? 23 : 12);
  return !!surfaceHit(e);
}

// A two-dimensional stroke can change length and volume in a single undo step.
// The small dead zone keeps a natural, almost straight motion a one-parameter edit.
function sculptMove(d, e) {
  const dx = e.x - d.x, dy = d.y - e.y;
  if (!d.moved && Math.hypot(dx, dy) < 5) return;
  d.moved = true;
  // Recompute from the gesture origin on both axes. Returning to the
  // start also restores the exact unrounded state of a previous trial.
  if (Math.hypot(dx, dy) < 3) {
    restoreStroke(d);
    d.control = null;
    return;
  }
  if (d.sources && !d.checked) {
    d.checked=true;
    try {
      assertLocks(arrNow(),d.plan);
      for (const {id} of d.sources) if (d.plan.meta?.roccia_locks?.[id]?.includes('source'))
        throw Error(id+' · sorgente bloccata. Sblocca prima di modificare.');
    } catch (e) { d.blocked=true; toast(e.message); }
  }
  if (d.blocked) return;
  if (d.sources && d.edge) {
    d.trimming ??= Math.abs(dx)>Math.abs(dy);
    if (d.trimming) return trimStroke(d,dx);
  }
  if (d.sources) return moveRegion(d,dx,dy);
  if (d.macro && (S.crystal || S.now.kind==='stem' || S.D.lenS>15)) {
    const next=sg.formStroke(d.form || {x:0,y:0},dx,dy*(d.column?.side || 1),S.L.x1-S.L.x0);
    if (next.x===(S.form?.x||0) && next.y===(S.form?.y||0)) return;
    S.form=next.x || next.y ? next : null;
    d.control=true;
    return audition();
  }
  const v = d.base;
  const horiz = S.canCut ? 'coda' : 'pan';
  const w = Math.max(130, (S.L.x1 - S.L.x0) * .45);
  const height = Math.max(110, Math.min(235, S.L.hh * 1.6));
  if (d.tool === 'punto') return movePoint(d, dx, dy);
  if (d.tool) {
    const key = d.tool;
    const change = key === 'pan' ? dx * 2 / w : key === 'gain_db' ? dy / 6 :
      key === 'altezza' ? dy / 10 : key === 'sporco' ? dy * .7 / height :
      key === 'coda' ? (dx / w + dy / height) : dy / height;
    const value = Math.min(key === 'sporco' ? .7 : Infinity, v[key] + change);
    if (quickControl(key, value)) d.control = true;
    return;
  }
  if (Math.abs(dx) > 10) d.horizontal = true;
  if (Math.abs(dy) > 7) d.vertical = true;
  if (!d.horizontal && !d.vertical) return;
  if (d.horizontal) {
    const delta = Math.sign(dx) * Math.max(0, Math.abs(dx) - 10) / w;
    const amount = v[horiz] + delta * (horiz === 'pan' ? 2 : 1);
    // Keep an unrelated pending effect intact until the user applies it.
    const cap = S.pending && S.pending.kind !== 'coda' ? 1 : 2;
    quickControl(horiz, Math.min(cap, amount), false, true);
  }
  if (d.vertical) quickControl('gain_db', v.gain_db + Math.sign(dy) * Math.max(0, Math.abs(dy) - 7) / 6, false, true);
  audition();
}

function restoreStroke(d) {
  if (S.point && !d.point) for (const id of preview.ids || []) svc().audio.auditionBuffer(id, null);
  S.point = d.point;
  if (d.point && !d.point.parts) shapePoint(S.D.buffer, d.point.buffer, d.point.params);
  if (S.group) for (const r of S.group.values()) r.previewRings=d.point?.parts?.get(r.id)?.rings;
  setPending(d.pending);
  S.form = d.form;
  S.live = { ...d.live };
  audition();
}

function cancelStroke() {
  const d = S.drag;
  S.drag = null;
  if (d?.moved) restoreStroke(d);
}

function sculptPointer(e) {
  S.settle = nowMs() + 550;
  const canvas = S.ctx.canvas;
  const id = e.raw?.pointerId;
  if (S.drag && S.drag.id !== id) return;
  if (e.raw?.type === 'pointercancel' || e.type==='cancel') {
    cancelStroke();
    S.pointer = null;
  } else if (e.type === 'down') {
    if (S.job || (e.button ?? 0) !== 0 || !gesturePoint(e)) return;
    const hit = S.crystal ? null : surfaceHit(e);
    const explicit = e.shift && (S.canTune || canBake()) ? 'altezza' : S.tool;
    const macro = !explicit && !S.expanded && !e.alt && !e.raw?.altKey;
    const zone = !macro && !explicit && surfaceGesture(S.solid, hit, e, canPoint() && !S.pending, e.raw?.pointerType === 'touch');
    const tool = explicit || zone?.tool;
    S.drag = { id, x: e.x, y: e.y, macro, form:S.form, tool, hit, side: zone?.side, base: quickValues(), pending: S.pending,
      point: S.point, live: { ...S.live } };
    if (macro && S.pending) {
      S.drag=null;
      toast('Prima tieni o scarta l’effetto in prova.');
      return;
    }
    if (macro) {
      const column=grabColumn(S.crystal?.mesh || S.solid,e);
      if (column && S.thread) column.side=1;
      if (column) {
        const mesh=S.crystal?.mesh || S.solid;
        const left=mesh[0].points[0].x,right=mesh.at(-1).points[0].x;
        const near=e.raw?.pointerType==='touch' ? 38 : 28;
        const edge=S.brush.tool!=='auto' ? null : Math.abs(e.x-left)<=near ? 'start' : Math.abs(e.x-right)<=near ? 'end' : null;
        const sources=regionSources();
        if (!sources && svc().api?.saveProcessed && svc().audio?.auditionBuffer) {
          S.drag=null;
          toast('Attendi il caricamento delle onde selezionate.');
          return;
        }
        const plan=soundPlan(arrNow(),S.trackId,store.state.selection,true).arr;
        const eq=new Map(plan.tracks.map(t=>[t.id,t.eq || []]));
        Object.assign(S.drag,{column,sources,eq,plan,buffers:new Map(),edge,span:right-left});
      }
    }
    if (tool === 'punto') {
      if (!canPoint() || !hit) { S.drag = null; return; }
      S.drag.at = hit.time;
    }
    S.pointer = { x: e.x, y: e.y };
  } else if (e.type === 'move') {
    const inspect = !store.state.playing && (e.alt || e.raw?.altKey || S.expanded || S.tool);
    S.pointer = S.drag || gesturePoint(e) ? { x: e.x, y: e.y, inspect } : null;
    if (S.drag?.sources) S.drag.queued={x:e.x,y:e.y};
    else if (S.drag) sculptMove(S.drag, e);
  } else if (e.type === 'up' && S.drag) {
    const d = S.drag;
    if (d.queued) sculptMove(d,d.queued);
    S.drag = null;
    if (d.moved) remember(d);
    if (d.control && hasTrial()) {
      pushLive(true);
      if (d.sources && !d.trimming && S.point!==d.point) refinePreset(d,S.point);
    }
    else if ((d.horizontal || d.vertical) && hasTrial()) pushLive(true);
    else if (!d.moved && !store.state.playing && S.prima.kind === 'sound') {
      svc().audio?.playHit?.(preview.ids?.[0] ?? S.trackId, 1, effNote(S.now));
      S.tap = nowMs();
    }
    if ((d.control && S.point?.parts) || e.raw?.pointerType === 'touch' || !gesturePoint(e)) S.pointer = null;
  } else if (e.type === 'leave') {
    if (!S.drag) S.pointer = null;
  }
  if (canvas?.style) {
    const mesh=S.crystal?.mesh || S.solid;
    const edge=S.drag?.edge || (S.brush.tool==='auto' && mesh?.length && S.pointer && [mesh[0],mesh.at(-1)].some(c=>Math.abs(S.pointer.x-c.points[0].x)<=28));
    canvas.style.cursor=edge ? 'ew-resize' : S.drag ? 'grabbing' : S.pointer ? 'grab' : '';
  }
}

function dragTo(e) {
  const D = S.drag;
  const L = S.L;
  let key = D.kind;
  let value;
  if (key === 'nuvola') {
    const dx = e.x - D.x;
    const dy = e.y - D.y;
    if (!D.axis) {
      if (Math.hypot(dx, dy) < 6) return;
      D.axis = D.shift || e.shift || e.shiftKey ? 'altezza'
        : Math.abs(dx) > Math.abs(dy) && S.prima.kind === 'sound' ? 'coda' : 'gain_db';
      D.base = quickValues()[D.axis];
      D.span = spanS() / sampleSeconds();
    }
    key = D.axis;
    if (key === 'altezza') value = D.base + sg.semisFromDy(dy, PX_PER_SEMI);
    else if (key === 'gain_db') value = D.base - dy / 6;
    else value = D.base + dx / (L.x1 - L.x0) * D.span;
  } else if (key === 'coda') value = tOfX(e.x) / sampleSeconds();
  else if (key === 'spazio') value = (sg.haloDist(e.x, e.y, L) - 1) / 0.4;
  else if (key === 'attacco') value = (e.x - L.x0) / (0.25 * (L.x1 - L.x0));
  else value = railN(e.y);
  if (quickControl(key, value)) D.control = { key, value };
  else if (!D.warned && !S.job) {
    toast('Questo gesto non è disponibile nella selezione attuale.');
    D.warned = true;
  }
}

function release() {
  const control = S.drag?.control;
  S.drag = null;
  if (control) quickControl(control.key, control.value, true);
}

// ------------------------------------------------------------------ keys: volume and pan

function nudge(key, delta) {
  const before=checkpoint();
  const d = dopo();
  if (key === 'gain_db') S.live.gain_db = Math.round(sg.clamp((d.gain_db || 0) + delta, -40, 12) * 10) / 10;
  else S.live.pan = Math.round(sg.clamp((d.pan || 0) + delta, -1, 1) * 100) / 100;
  remember(before);
  pushLive(true);
}

// ------------------------------------------------------------------ drawing

function glyphsFor(which) {
  const key = `${which}|${S.nCols}|${S.L.hh}`;
  let gl = S.glyphCache.get(key);
  if (gl) return gl;
  const sample = which === 'prima' ? S.P : S.D;
  let cols = columnsFor(sample);
  // Only the fallback glyph renderer needs a saturated PCM envelope. The
  // interactive surface uses the original profile and the live macro value.
  if (which === 'dopo' && S.pending?.kind === 'sporco') {
    const base = cols;
    cols = sg.envelopeColumns(sg.applySporco(sample.prev, S.pending.bake), S.nCols);
    if (sample.stride > 1) cols.forEach((c, i) => { c.zcr = base[i]?.zcr ?? null; });
  }
  const ref = S.P.ref0 || sg.envelopeRef(columnsFor(S.P));
  gl = sg.cloudGlyphs(cols, { ref, hh: S.L.hh, rowH: 10 });
  S.glyphCache.set(key, gl);
  return gl;
}

function drawCloud(G, which, playhead) {
  const L = S.L;
  const isPrima = which === 'prima';
  const sample = isPrima ? S.P : S.D;
  if (!sample) return;
  const gl = glyphsFor(which);
  const d = dopo();
  const play = isPrima ? primaPlayS() : dopoPlayS();
  const cut = isPrima ? (S.prima.max_s != null ? S.prima.max_s : null) : typeof d.max_s === 'number' ? d.max_s : null;
  const gain = isPrima ? 1 : 10 ** ((d.gain_db - S.prima.gain_db) / 32);
  const yOff = isPrima ? 0 : sg.clamp(-semisDelta() * PX_PER_SEMI, -L.hh * 0.9, L.hh * 0.9);
  const lp = isPrima ? (typeof S.prima.lp === 'number' ? S.prima.lp : null) : typeof d.lp === 'number' ? d.lp : null;
  const rate = isPrima ? rateFor(S.prima) : rateFor(S.now || S.prima, d.root != null ? liveSemis() : 0);
  const n = S.nCols;
  const colW = ((play / n) / spanS()) * (L.x1 - L.x0);
  const xMax = L.luceX - 26;
  for (const g of gl) {
    const t = ((g.c + 0.5) / n) * play;
    if (cut != null && t > cut) continue;
    const x = xOfT(t);
    if (x > xMax) continue;
    let a = g.a;
    if (cut != null && t > cut - 0.012) a *= sg.clamp((cut - t) / 0.012, 0, 1);
    if (isPrima) {
      if (g.c & 1) continue; // the faint PRIMA needs half the points
      G.glyph(x, L.cy + g.dy, g.ch, TOKENS.grigio2, g.s, a * 0.33);
      continue;
    }
    const hz = sg.brightHz(g.zcr, sample.sr);
    const f = hz == null ? null : hz * rate;
    if (lp != null && f != null && f > lp) a *= sg.clamp((lp / f) ** 0.9, 0.12, 1);
    let color = f == null ? TOKENS.hitO : f > 3500 ? TOKENS.hitX : f > 900 ? TOKENS.hitO : TOKENS.hitG;
    if (playhead != null && Math.abs(x - playhead) <= Math.max(2, colW)) color = TOKENS.crema;
    const dy = g.dy * Math.min(1.6, gain);
    if (Math.abs(dy) > L.hh * 1.5) continue;
    G.glyph(x, L.cy + dy + yOff, g.ch, color, g.s, a);
  }
}

/** Where the track's last hit is now, as an x on the cloud (the sound lit as it plays), or null. */
function playProgress() {
  const st = store.state;
  if (!st.playing || !S.D || st.mute?.includes(S.trackId) ||
      (st.solo?.length && !st.solo.includes(S.trackId))) return null;
  const now = store.clock();
  const m = st.model;
  if (now == null || !m) return null;
  const t = (m.byId && m.byId.get ? m.byId.get(S.trackId) : null) || (m.tracks || []).find((x) => x.id === S.trackId);
  if (t?.kind === 'stem') {
    const bar = now / m.barS;
    S.placements ??= stemPlacements(m.arr, t, S.D.lenS);
    const pl = S.placements.find(p => p.start <= bar && p.end > bar);
    const elapsed = pl ? now - pl.start * m.barS + (t.parts[pl.parte].offset_s || 0) : Infinity;
    return elapsed < S.D.lenS ? elapsed / S.D.lenS : null;
  }
  const ev = t && t.events;
  if (!ev || !ev.length) return null;
  let lo = 0;
  let hi = ev.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const et = ev[mid].t != null ? ev[mid].t : (ev[mid].bar + ev[mid].step / 16) * (m.barS || 2);
    if (et <= now) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (k < 0) return null;
  const e0 = ev[k];
  const dt = now - (e0.t != null ? e0.t : (e0.bar + e0.step / 16) * (m.barS || 2));
  const d = dopo();
  const lim = typeof d.max_s === 'number' ? Math.min(d.max_s, dopoPlayS()) : dopoPlayS();
  return dt >= 0 && dt <= lim ? dt / dopoPlayS() : null;
}

function drawHalo(G) {
  const L = S.L;
  const d = dopo();
  const send = typeof d.reverb === 'number' ? d.reverb : 0;
  const { rx, ry } = sg.haloRadii(L, send);
  const per = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const n = Math.max(24, Math.floor(per / 16));
  const hot = S.hot === 'spazio' || (S.drag && S.drag.kind === 'spazio');
  const a = hot ? 0.6 : 0.16 + (send / sg.REVERB_MAX) * 0.4;
  for (let i = 0; i < n; i++) {
    const th = (i / n) * Math.PI * 2;
    const x = L.cx + Math.cos(th) * rx;
    const y = L.cy + Math.sin(th) * ry;
    if (x < L.sporcoX + 18 || x > L.luceX - 18) continue;
    G.glyph(x, y, '·', hot ? TOKENS.testo : TOKENS.grigio2, 11, a);
  }
  const lx = L.cx + rx * 0.72;
  const ly = L.cy - ry * 0.72 - 12;
  G.text(lx, ly, ui("SPAZIO · trascina l'alone", "SPACE · drag the halo"), { color: hot ? TOKENS.testo : TOKENS.grigio2, size: 9, spacing: 1.5, alpha: 0.85 });
}

function drawRail(G, x, label, top, bottom, n, hot, opts = {}) {
  const L = S.L;
  for (let y = L.cy - L.hh; y <= L.cy + L.hh; y += 12) G.glyph(x, y, '·', TOKENS.grigio3, 10, 0.9);
  const y = railY(n);
  G.glyph(x, y, hot ? '●' : '•', opts.color || (hot ? TOKENS.crema : TOKENS.testo), hot ? 17 : 15, 1);
  G.text(x, L.cy - L.hh - 34, label, { color: hot ? TOKENS.testo : TOKENS.grigio2, size: 9, spacing: 2, align: 'center' });
  const small = { color: TOKENS.grigio3, size: 9, spacing: 0.5, align: 'center', font: 'sans' };
  if (top) G.text(x, L.cy - L.hh - 17, top, small);
  if (bottom) G.text(x, L.cy + L.hh + 17, bottom, small);
}

function valoriLines() {
  const a = S.prima;
  const d = dopo();
  const lines = [];
  const add = (txt, state = 'same') => lines.push({ txt, state });
  const changed = (x, y) => JSON.stringify(x) !== JSON.stringify(y);
  // ALTEZZA
  if (a.kind === 'sound' && effNote(a) != null && effNote(S.now) != null) {
    const na = effNote(a);
    const nb = effNote(S.now) + liveSemis();
    add(sg.valoreLine('ALTEZZA', sg.val.nota(na), sg.val.nota(nb)), Math.round(nb) !== Math.round(na) ? 'chg' : 'same');
  } else if (a.kind === 'sound' && a.root != null) {
    const k = semisDelta();
    add(sg.valoreLine('ALTEZZA', sg.val.semis(0), sg.val.semis(k)), k ? 'chg' : 'same');
  } else if (S.pending && S.pending.kind === 'altezza') {
    add(sg.valoreLine('ALTEZZA', sg.val.semis(0), sg.val.semis(S.pending.semis)), 'bake');
  } else add(canBake() ? 'ALTEZZA 0 st · DA CUOCERE' : 'ALTEZZA —', 'same');
  // CODA
  if (a.kind === 'sound') {
    const pa = a.max_s != null ? Math.min(a.max_s, primaPlayS()) : primaPlayS();
    const pd = typeof d.max_s === 'number' ? Math.min(d.max_s, dopoPlayS()) : dopoPlayS();
    const va = sg.val.coda(pa);
    const vd = sg.val.coda(pd);
    add(sg.valoreLine('CODA', va, vd), S.pending?.kind === 'coda' ? 'bake' : changed(va, vd) ? 'chg' : 'same');
  }
  const la = sg.val.luce(a.lp);
  const ld = sg.val.luce(d.lp);
  add(sg.valoreLine('LUCE', la, ld), changed(la, ld) ? 'chg' : 'same');
  const ra = sg.val.spazio(a.reverb);
  const rd = sg.val.spazio(d.reverb);
  add(sg.valoreLine('SPAZIO', ra, rd), changed(ra, rd) ? 'chg' : 'same');
  if (canBake()) {
    const sb = S.drag && S.drag.kind === 'sporco' ? sg.sporcoBake(S.sporcoN) : S.pending && S.pending.kind === 'sporco' ? S.pending.bake : null;
    add(sg.valoreLine('SPORCO', sg.val.sporco(null), sg.val.sporco(sb)), sb ? 'bake' : 'same');
    const ab = S.drag && S.drag.kind === 'attacco' ? sg.attaccoBake(S.attaccoN) : S.pending && S.pending.kind === 'attacco' ? S.pending.bake : null;
    add(sg.valoreLine('ATTACCO', sg.val.attacco(null), sg.val.attacco(ab)), ab ? 'bake' : 'same');
  }
  const va = sg.val.volume(a.gain_db);
  const vd = sg.val.volume(d.gain_db);
  add(sg.valoreLine('VOLUME', va, vd), changed(va, vd) ? 'chg' : 'same');
  const pa = sg.val.pan(a.pan);
  const pd = sg.val.pan(d.pan);
  add(sg.valoreLine('PAN', pa, pd), changed(pa, pd) ? 'chg' : 'same');
  if (S.now && S.now.ref !== a.ref) add(`SUONO ${(svc().api?.soundInfo?.(S.now.ref)?.name || shortName(S.now.ref)).toUpperCase()}`, 'chg');
  for (const c of S.cooked) add(`COTTO · ${c}`, 'chg');
  return lines;
}

function drawValori(G) {
  const L = S.L;
  let y = L.cy - L.hh - 22;
  G.text(L.valoriX, y, ui('VALORI', 'VALUES'), { color: TOKENS.grigio2, size: 9, spacing: 2.5 });
  y += 26;
  for (const l of valoriLines()) {
    const color = l.state === 'bake' ? TOKENS.arancio : l.state === 'chg' ? TOKENS.testo : TOKENS.grigio2;
    G.text(L.valoriX, y, l.txt, { color, size: 10, spacing: 1.2 }); // words are uppercase, units stay (kHz, s)
    if (l.state === 'bake') G.text(L.valoriX, y + 13, ui('DA CUOCERE', 'TO BAKE'), { color: TOKENS.arancio, size: 8, spacing: 2, alpha: 0.8 });
    y += l.state === 'bake' ? 32 : 22;
  }
  drawBeat(G, L.valoriX, y + 18);
}

/** NEL BEAT: this track's sixteenths in the bar playing now (or its first bar), lit by the playhead. */
function drawBeat(G, x, y) {
  const m = store.state.model;
  if (!m || !S.prima || S.prima.kind !== 'sound') return;
  const t = (m.byId && m.byId.get ? m.byId.get(S.trackId) : null) || (m.tracks || []).find((tr) => tr.id === S.trackId);
  const ev = (t && t.events) || [];
  if (!ev.length) return;
  const now = store.state.playing ? store.clock() : null;
  const barS = m.barS || 2;
  const bar = now != null ? Math.floor(now / barS) : Math.floor(ev[0].bar);
  const stepNow = now != null ? Math.floor((now / barS - bar) * 16) : -1;
  const row = new Array(16).fill(0);
  for (const e of ev) {
    if (Math.floor(e.bar) !== bar) continue;
    const i = Math.max(0, Math.min(15, Math.round(e.step)));
    row[i] = Math.max(row[i], e.vel || 0);
  }
  G.text(x, y, ui('NEL BEAT', 'IN THE BEAT'), { color: TOKENS.grigio2, size: 9, spacing: 2.5 });
  const step = Math.min(12, (S.L.valoriW - 10) / 16);
  for (let s = 0; s < 16; s++) {
    const gx = x + 4 + s * step;
    const gy = y + 20;
    if (row[s] > 0) G.hit(gx, gy, row[s], s === stepNow ? TOKENS.crema : TOKENS.hitX, 12, 1);
    else if (s % 4 === 0) G.glyph(gx, gy, '.', s === stepNow ? TOKENS.crema : TOKENS.grigio3, 12, 1);
  }
}

function lastRequest() {
  const reqs = store.state.requests || [];
  let best = null;
  for (const r of reqs) {
    const tr = (r && r.contesto && r.contesto.tracce) || [];
    if (!tr.includes(S.trackId) || r.stato === 'annullata') continue;
    if (!best || String(r.creata || '') > String(best.creata || '')) best = r;
  }
  return best;
}

function drawWords(G) {
  const L = S.L;
  const y = L.wordsY;
  const r = lastRequest();
  if (r && r.stato === 'aperta') {
    G.glyph(L.x0, y, '●', TOKENS.blu, 12, 1);
    G.text(L.x0 + 14, y, `«${r.testo}» · ${ui('RICHIESTA IN ATTESA', 'REQUEST QUEUED')}`, { color: TOKENS.blu, size: 10, spacing: 1.5 });
  } else if (r && r.stato === 'fatta' && r.risposta) {
    G.glyph(L.x0, y, '●', TOKENS.blu, 12, 0.7);
    G.text(L.x0 + 14, y, `«${r.testo}»`, { color: TOKENS.blu, size: 10, spacing: 1.5, alpha: 0.8 });
    G.text(L.x0 + 14, y + 18, String(r.risposta), { color: TOKENS.blu, size: 13, font: 'sans', alpha: 0.8 });
  } else {
    G.glyph(L.x0, y, '●', TOKENS.blu, 12, 0.9);
    G.text(L.x0 + 14, y, ui('O A PAROLE, CON L’AI · ⌘K «più corta e più scura»', 'OR ASK AI · ⌘K “shorter and darker”'), { color: TOKENS.grigio2, size: 10, spacing: 1.5 });
  }
}

function drawCook(G) {
  const L = S.L;
  S.buttons = [];
  const y = L.axisY + 46;
  if (S.job) {
    G.text(L.x0, y, `${ui('APPLICO', 'APPLYING')} · ${S.job.label} · ${String(S.job.stato || 'in coda').toUpperCase()}`, { color: TOKENS.arancio, size: 10, spacing: 2 });
    return;
  }
  if (!S.pending) return;
  const t1 = `${pendingLabel(S.pending)} · fx ${S.pending.bake.effetto}`;
  if (macros) {
    G.text(L.x0, y, pendingLabel(S.pending), { color: TOKENS.arancio, size: 10, spacing: 1.5 });
    return;
  }
  const w0 = G.text(L.x0, y, t1.toUpperCase(), { color: TOKENS.arancio, size: 10, spacing: 1.5 });
  let x = L.x0 + w0 + 22;
  const hotC = S.hot === 'cuoci';
  const w1 = G.text(x, y, ui('CUOCI ↵', 'BAKE ↵'), { color: hotC ? TOKENS.crema : TOKENS.testo, size: 11, spacing: 2.5 });
  S.buttons.push({ act: 'cuoci', x: x - 4, y, w: w1 + 8, h: 22 });
  x += w1 + 18;
  const hotA = S.hot === 'annulla';
  const w2 = G.text(x, y, ui('ANNULLA esc', 'CANCEL esc'), { color: hotA ? TOKENS.testo : TOKENS.grigio2, size: 10, spacing: 2 });
  S.buttons.push({ act: 'annulla', x: x - 4, y, w: w2 + 8, h: 22 });
}

function drawSculpture(G) {
  const L = S.L;
  const narrow = G.w < 800;
  const t = nowMs();
  const audio = svc().audio;
  const values = quickValues();
  const playing = store.state.playing;
  const elapsed = (t - S.tap) / 1000;
  let rings = S.crystal ? null : profileOf(S.D.buffer);
  if (S.point?.parts) {
    if (!S.crystal) rings=S.point.rings;
  } else if (S.point) {
    const { at, radius, db } = S.point.params;
    rings = rings.map((r,i) => {
      const t = ((i + .5) / rings.length - at) / radius;
      if (Math.abs(t) >= 1) return r;
      const gain = 1 + (10 ** (db / 20) - 1) * (1 - t * t) ** 2;
      return { ...r, radius: r.radius * Math.sqrt(gain), strength: r.strength * gain, chosen: true };
    });
  }
  const tap = !playing && elapsed < Math.min(5, dopoPlayS(), values.lenS * values.coda);
  const progress = tap ? elapsed / dopoPlayS() : playProgress();
  const meter = !S.crystal && (playing || tap) ? audio?.trackLevel?.(S.trackId) : null;
  const now = store.clock() ?? 0;
  const bar = now / store.state.model.barS;
  // Show the faces on deliberate inspection so Alt/precision gestures can
  // still reach both rims while paused. A passive hover leaves one thread.
  if (playing) {
    S.tap = -Infinity;
    if (S.pointer) S.pointer.inspect=false;
  }
  const inspect=!!(S.drag || S.pointer?.inspect);
  const flat=!playing && !tap && !inspect;
  // Ease the opening over four frames. Use the same mesh for drawing
  // and picking. A short audition or a grab always opens immediately.
  if (playing && S.thread) S.opened=t;
  S.thread=flat;
  const opening=playing && !inspect && t-S.opened<140 &&
    !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const projection=opening ? {...L, hh:L.hh*(1-.83*(1-(t-S.opened)/140)**3)} : L;
  S.crystal?.paint(S.foreground || G, projection, t, now, S.expanded ? S.pointer : null, false, r => {
    const trial = trialFor(r.id);
    const v = displayValues({ ...r.base, ...trial }, r.seconds / rateFor(r.base, liveSemis()), values.altezza);
    v.attacco = values.attacco;
    v.sporco = values.sporco;
    if (S.pending?.kind === 'coda') v.coda = values.coda;
    return followCurves(v, r.track.automation, bar, trial, S.curve);
  }, null, inspect || tap);
  const animated = followCurves({ ...values }, store.state.model.byId?.get(S.trackId)?.automation, bar, trialFor(S.now.id), S.curve);
  if (!S.crystal) S.solid = S.paint(S.foreground || G, projection, rings, animated, {
    progress, playing, meter, inspect, seconds:tap ? elapsed : now, source: S.point && !S.point.parts && profileOf(S.D.buffer), pointer: !S.expanded || S.drag ? null : S.pointer,
  });
  const drag = S.drag;
  if (!S.expanded) {
    const surface=S.crystal?.mesh || S.solid;
    const sources=surface?.length && regionSources();
    drawFocus(S.foreground || G,L,S,surface,flat,sources);
    if (sources && S.brush.tool==='auto') {
      const ink=S.foreground || G;
      for (const [edge,col] of [['start',surface[0]],['end',surface.at(-1)]]) {
        const x=col.points[0].x, hot=drag?.edge===edge || (S.pointer && Math.abs(S.pointer.x-x)<28);
        ink.ring?.(x,col.center,hot?10:6,hot?TOKENS.arancio:TOKENS.crema,hot?1:.88,1.4);
        const dir=edge==='start' ? 1 : -1;
        for (const sign of [-1,1]) ink.line?.(x+dir*16,col.center+sign*4,x+dir*20,col.center,hot?TOKENS.arancio:TOKENS.crema,.85,1.3);
      }
    }
    if (drag?.edge && drag.cut) {
      const x=drag.x+(drag.edge==='start'?1:-1)*drag.span*drag.cut;
      G.line(x,L.cy-L.hh,x,L.cy+L.hh,TOKENS.arancio,.7,1);
    } else if (drag?.column || (surface?.length && S.pointer)) {
      const mesh=surface;
      const column=drag?.column || grabColumn(mesh,S.pointer);
      if (!drag && S.brush.tool==='auto' && (S.pointer.x<=mesh[0].points[0].x+28 || S.pointer.x>=mesh.at(-1).points[0].x-28)) return;
      const ink=S.foreground || G;
      const k=sg.clamp(Math.floor(column.u*(mesh.length-3))+1,1,mesh.length-3);
      const a=mesh[k], b=mesh[k+1], t=(column.u-a.u)/(b.u-a.u);
      const x=a.points[0].x*(1-t)+b.points[0].x*t;
      if (flat) ink.ring?.(x,a.center,6,TOKENS.arancio,1,1.3);
      else for (const i of [0,a.points.length-1]) {
        const y=a.points[i].y*(1-t)+b.points[i].y*t;
        ink.ring?.(x,y,6,TOKENS.arancio,1,1.3);
      }
    }
    const label=S.job ? ui('APPLICO…', 'APPLYING…') : S.point?.rendering ? ui('SYNTH · IN ELABORAZIONE…', 'SYNTH · PROCESSING…') : S.point?.fx?.label;
    if (label) G.text(L.cx,L.hint,label,{align:'center',color:TOKENS.arancio,size:10});
    return;
  }
  const local = canPoint() && !S.pending;
  const hit = !flat && !S.crystal && S.pointer ? drag?.hit ?? surfaceHit(S.pointer) : null;
  const zone = !drag && !S.tool && surfaceGesture(S.solid, hit, S.pointer, local);
  const tool = drag ? drag.tool : S.tool || zone?.tool;
  if (tool && hit) drawSurfaceGrip(S.foreground || G, S.solid, hit, tool);
  if (narrow) return;
  const pending = S.pending;
  const request = lastRequest();
  const curved = S.now.lp === 'curva' || S.now.reverb === 'curva';
  if (pending || (S.expanded && request) || curved) {
    const label = pending ? pendingLabel(pending) + ui(' · ANTEPRIMA', ' · PREVIEW')
      : request ? ('AI · ' + (request.risposta || request.testo)).slice(0, 42)
      : ui('REGOLARE IL FILTRO O LO SPAZIO SOSTITUISCE LA RELATIVA CURVA', 'ADJUSTING FILTER OR SPACE REPLACES ITS CURVE');
    G.text(L.left + 4, L.titleY + 40, label, { color: pending ? TOKENS.arancio : request ? TOKENS.blu : TOKENS.grigio2, size: 9, spacing: 1 });
  }
}

function draw(G) {
  const L = S.L;
  const st = store.state;
  if (macros && !S.expanded && S.status==='ok') return drawSculpture(G);
  const a = S.prima;
  const word = S.crystal ? ui('INSIEME', 'GROUP') : S.role ? roleLabel(S.role) : String(S.trackId).toUpperCase();
  const left = L.left + 4;

  G.text(L.cx, L.cy, word, { font: 'title', size: macros ? Math.min(L.hh * 1.36, G.w * 1.22 / word.length) : Math.min(G.h * 0.28, 230), align: 'center', color: TOKENS.testo, alpha: 0.06, outline: 1, spacing: 2 });
  const count = S.group?.size || 1;
  const scope = count > 1 && st.selection?.scope === 'riga' ? ' · ' + count + ui(' TRACCE', ' TRACKS')
    : st.selection?.scope ? ' · ' + selectionLabel(st.selection) : '';
  const narrow = macros && G.w < 800;
  const title = narrow ? word : ui('SCOLPISCI · ', 'SCULPT · ') + word + scope;
  G.text(left, L.titleY, title, { color: TOKENS.testo, size: 11, spacing: 2 });
  const nowRef = (S.now || a).ref;
  const file = S.crystal ? [...S.group.keys()].join(' · ').toUpperCase()
    : ((svc().api?.soundInfo?.(nowRef)?.name || shortName(nowRef)) + ' · ' + packName(nowRef)).toUpperCase();
  const limit = Math.max(12, Math.floor((G.w / 2 - left - 12) / 8));
  if (!narrow) G.text(left, L.titleY + 20, file.length > limit ? file.slice(0, limit - 1) + '…' : file,
    { color: TOKENS.grigio2, size: 10, spacing: 2 });

  if (S.status === 'carico') {
    G.text(L.cx, L.cy, ui('LEGGO IL SUONO…', 'LOADING SOUND…'), { color: TOKENS.grigio2, size: 11, spacing: 3, align: 'center' });
    return;
  }
  if (S.status === 'errore') {
    G.text(L.cx, L.cy, ui('NON RIESCO A LEGGERE QUESTO SUONO', 'CANNOT READ THIS SOUND'), { color: TOKENS.grigio2, size: 11, spacing: 3, align: 'center' });
    return;
  }

  if (macros) return drawSculpture(G);

  // legend
  const ly = L.cy - L.hh - 44;
  G.glyph(L.x0, ly, '·', TOKENS.grigio2, 13, 0.5);
  G.text(L.x0 + 10, ly, ui('PRIMA', 'BEFORE'), { color: TOKENS.grigio2, size: 9, spacing: 2, alpha: 0.7 });
  G.glyph(L.x0 + 70, ly, '●', TOKENS.testo, 11, 1);
  G.text(L.x0 + 80, ly, ui('DOPO', 'AFTER'), { color: TOKENS.testo, size: 9, spacing: 2 });
  const hotCloud = S.hot === 'nuvola' || (S.drag && S.drag.kind === 'nuvola');
  G.text(L.cx, ly, ui('VOLUME ↕ · ⇧↕ ALTEZZA · ↔ CODA', 'VOLUME ↕ · ⇧↕ PITCH · ↔ TAIL'), { color: hotCloud ? TOKENS.testo : TOKENS.grigio2, size: 9, spacing: 2, align: 'center', alpha: 0.85 });

  drawHalo(G);
  const changed = S.D !== S.P || S.drag || S.pending || S.sporcoN > 0 || JSON.stringify(dopo()) !== JSON.stringify(S.prima);
  if (changed) drawCloud(G, 'prima', null);
  const progress = playProgress();
  drawCloud(G, 'dopo', progress == null ? null : xOfT(progress * dopoPlayS()));

  // axis, attack and tail
  for (let x = L.x0; x <= L.x1; x += 12) G.glyph(x, L.axisY, '·', TOKENS.grigio3, 10, 0.8);
  const hs = handles();
  for (const h of hs) {
    const hot = S.hot === h.kind || (S.drag && S.drag.kind === h.kind);
    if (h.kind === 'luce') {
      drawRail(G, h.x, 'LUCE ↕', 'più brillante', 'più scura', h.curva ? 1 : railN(h.y), hot, h.curva ? { color: TOKENS.arancio } : {});
      if (h.curva) G.text(h.x, L.cy - L.hh - 50, 'SOSTITUISCE LA CURVA', { color: TOKENS.arancio, size: 8, spacing: 1.5, align: 'center' });
    } else if (h.kind === 'sporco') {
      drawRail(G, h.x, 'SPORCO', 'più sporco', 'pulito', S.sporcoN, hot, S.pending && S.pending.kind === 'sporco' ? { color: TOKENS.arancio } : {});
    } else {
      const pend = S.pending && S.pending.kind === h.kind;
      G.glyph(h.x, h.y, hot ? '●' : '•', pend ? TOKENS.arancio : hot ? TOKENS.crema : TOKENS.testo, hot ? 17 : 15, 1);
      const lab = h.kind === 'coda' ? 'CODA ↔ più lunga o più corta' : 'ATTACCO → più morbido';
      const att = hs.find((o) => o.kind === 'attacco');
      const above = h.kind === 'coda' && att && Math.abs(h.x - att.x) < 230;
      G.text(h.x, above ? h.y - 16 : h.y + 18, lab, { color: hot ? TOKENS.testo : TOKENS.grigio2, size: 9, spacing: 1.5, align: h.kind === 'coda' ? 'center' : 'left' });
    }
  }
  drawCook(G);
  if (!macros || lastRequest()) drawWords(G);
  if (!macros) drawValori(G);
  else drawBeat(G, Math.max(L.x0, L.x1 - 130), L.wordsY - 5);
  if (st.playing && st.mode !== 'anteprima') {
    G.text(left, L.titleY + 40, 'RENDER · TRASCINA PER SENTIRE LE MODIFICHE NEL BRANO', { color: TOKENS.grigio3, size: 9, spacing: 1.5 });
  }
}

// ------------------------------------------------------------------ the view

let waveEditor = null;
let mix = null;
let offSelection;
let back = null, chain = null, report = null;
let comparison=null;
function restoreTrial() {
  if (!comparison) return;
  if (S.point===comparison.point && store.state.model===comparison.model) {
    preview.point=null;
    pushLive();
  }
  comparison=null;
}
function comparePCM() {
  if (!S.point?.parts) return false;
  comparison ??= {point:S.point,model:store.state.model,original:false};
  comparison.original=!comparison.original;
  const audio=svc().audio;
  for (const [id,part] of S.point.parts) {
    const source=S.group?.get(id)?.buffer || S.D.buffer;
    const params=liveParams(id);
    const gain=params.gain_db ?? (S.group?.get(id)?.base || S.now).gain_db ?? 0;
    audio.auditionBuffer(id,comparison.original?null:part.buffer);
    audio.setLive(id,comparison.original?null:{...params,gain_db:gain+matchDb(source,part.buffer)},true);
    if (!store.state.playing && S.now.kind==='sound') audio.playHit?.(id,1);
  }
  return comparison.original;
}
function closeReport() {
  restoreTrial();
  report?.dispatchEvent?.(new Event('forma-close'));
  report?.remove();
  report=null;
}
function openChain(id) {
  const bars=store.clock()/store.state.model.barS;
  const rows=mix?.strips || (S.group ? [...S.group.values()] : [{id:S.now?.id || id,family:S.family,track:store.state.model.byId.get(id)}]);
  const trial=mix ? mix.pending : hasTrial();
  closeReport();
  const options={wave:!mix,native:!!svc().api?.caps?.timbro,
    selection:store.state.selection,selectionLabel:selectionLabel(store.state.selection),
    sourceBuffer:id=>S.group?.get(id)?.buffer || S.D?.buffer,
    stroke:!mix && S.point?.parts && !S.point.rendering && !S.curve && !S.job ? {
      point:S.point, audio:svc().audio, store, id,
      replace(point,expected) {
        if (S.point!==expected || S.job) return false;
        restoreTrial();
        const before=checkpoint();
        S.point=point;
        if (S.group) for (const [k,row] of S.group) row.previewRings=point.parts.get(k)?.rings;
        remember(before);
        pushLive();
        S.nextFrame=0;
        return true;
      },
    }:null,
    durationMs:(S.point?.buffer || S.D?.buffer)?.duration*1000,
    channels:(S.point?.buffer || S.D?.buffer)?.numberOfChannels,
    change:()=>{chain.textContent=S.brush.explore?ui('Esplora', 'Explore'):ui('· Catena', '· Chain');},
    compare:!mix && S.point?.parts && !S.point.rendering && !S.curve ? comparePCM : null,
    cancelNative:S.point?.rendering ? ()=>{
      if (!S.point?.rendering) return report?.close();
      S.point.cancelled=true;
      S.point.rendering=false;
      report.close();
    }:null};
  report=showChain(rows,svc().audio,bars,arrNow(),trial,mix ? null : S.point,{store,settings:S.brush,options});
  report.addEventListener('close',restoreTrial);
  const end=chain?.getBoundingClientRect?.().right;
  if (end) report.style.setProperty('--chain-right',Math.max(12,Math.min(innerWidth-end,innerWidth-526))+'px');
}
let macros = null;
let queued = false;

// A single slider event can clear, preview and commit in one turn. Read only the
// final state and leave the DOM alone on playback frames.
function refreshMacros() {
  // A surface drag can emit several moves between two paints. Send live
  // audio immediately, but refresh the controls only with the visible mesh.
  if (macros && S.drag) {
    S.refreshOnFrame = true;
    return;
  }
  S.refreshOnFrame = false;
  S.nextFrame = 0;
  if (!macros || queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    macros?.refresh();
  });
}

function closeMacros() {
  S.foreground?.canvas.remove();
  S.foreground = null;
  macros?.stop();
  macros = null;
}

function openTela() {
  svc().actions?.openView?.('tela');
}

// Never replace a partial selection with an edit to whole tracks.
const shapeLimit = 4;
function groupScope(id, sel) {
  if (!sel?.tracks?.includes(id)) return { tracks: [id], partial: false };
  const partial = sel.scope !== 'riga' && !!(sel.bars || sel.hits?.length);
  if (partial && (sel.tracks.length > 1 || arrNow()?.tracks.some(t => t.id === id && t.stem))) return null;
  return { tracks: sel.tracks, partial };
}

function fitNavigation(w) {
  if (!back) return;
  // Keep the navigation clear of the macro controls and their second bank.
  back.style.flexWrap = 'wrap';
  back.style.maxWidth = w < 800 ? 'calc(100vw - 2 * var(--bordo) - 80px)'
    : Math.max(150, (w - 708) / 2 - 38) + 'px';
  back.style.gap = w < 800 ? '4px' : '7px';
  for (const button of back.children) {
    button.style.paddingInline = w < 370 ? '4px' : '';
    button.style.whiteSpace = 'nowrap';
  }
}

function navigation(ctx, id = null) {
  if (typeof document === 'undefined' || !ctx.canvas?.parentNode) return;
  back?.remove();
  back = null;
  if (id) {
    back = document.createElement('nav');
    back.className = 'sc-nav';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mix-indietro';
    button.textContent = 'Mix';
    button.onclick = openMix;
    back.appendChild(button);
    if (macros && !S.expanded) back.hidden = true;
    fitNavigation(ctx.G.w);
    ctx.canvas.parentNode.appendChild(back);
  }
  chain?.remove();
  chain = document.createElement('button');
  chain.type='button';
  chain.className='sc-chain';
  chain.textContent=ui('· Catena', '· Chain');
  chain.title=ui('Pennello, raggio e catena · E per esplorare altri preset', 'Brush, radius and chain · E to explore other presets');
  chain.onclick=()=>openChain(id);
  ctx.canvas.parentNode.appendChild(chain);
  if (Object.isExtensible(ctx)) ctx.chain=chain;
}

function openMix() {
  const a = svc().actions;
  a.select({ tracks: [], scope: null });
  a.openView('scolpisci', { mix: true });
}

const view = {
  undoTrial,
  id: 'scolpisci',
  commitForSave() {
    if (mix) return mix.keep();
    if (!waveEditor) return keepTrial();
  },
  get editing() { return mix ? mix.pending : !!(S.job || hasTrial()); },
  nome: 'SCOLPISCI',
  tasto: '2',

  mount(ctx) {
    S.G = ctx.G;
    S.brush=brushSettings();
    ctx={...ctx,forma:S.brush};
    // History can restore a whole mix from a single row, or vice versa.
    // Reuse the same scope decision as entering Suono. A list click may
    // already open its own editor synchronously, so let that take priority.
    const off = offSelection = store.on('selection', sel => {
      const track = sel?.tracks?.[0];
      if (S.applying) {
        S.trackId = track;
        navigation(ctx, track);
      } else if (mix || waveEditor || !track || groupScope(track, sel)?.tracks.length > shapeLimit) {
        queueMicrotask(() => {
          if (offSelection === off && store.state.selection === sel)
            svc().actions.openView('scolpisci', { track });
        });
      } else {
        navigation(ctx, track);
        start({ track });
      }
    });
    const sel = store.state.selection;
    const id = pickTrackId(ctx.opts);
    if (ctx.opts?.mix || !id || !soundPlan(arrNow(), id, sel, true).ids.length) {
      navigation(ctx);
      mix = songSurface(ctx);
      return;
    }
    const scope = groupScope(id, sel);
    const lane=voiceSlot(store.state.model.byId?.get(id));
    if (lane && scope && !scope.partial && scope.tracks.every(k=>voiceSlot(store.state.model.byId.get(k))===lane)) {
      navigation(ctx);
      mix=songSurface(ctx,lane);
      return;
    }
    if (scope && scope.tracks.length > shapeLimit) {
      navigation(ctx, id);
      mix = createMixLive(ctx, scope.tracks);
      return;
    }
    navigation(ctx, id);
    if (sel?.bars && sel.scope !== 'riga' && sel.tracks.includes(id) &&
        arrNow()?.tracks.some(t => t.id === id && t.stem)) {
      waveEditor = createOndaFX(ctx, id, sel.bars);
      return;
    }
    S.ctx = ctx;
    S.offs = [];
    S.drag = null;
    S.hot = null;
    if (ctx.panel) ctx.panel.innerHTML = '';
    store.set({ hints: HINTS });
    S.offs.push(
      store.on('model', () => {
        if (!S.applying) start({ track: S.trackId || undefined });
      }),
      store.on('soundPublished', () => {
        if (S.now?.kind !== 'sound') return;
        const g = guessRole(S.now.ref, S.primaSound, svc().api?.soundInfo?.(S.now.ref));
        S.role = g.ruolo || g.categoria || guessRole(S.now.ref).ruolo;
        if (S.crystal) {
          const plan = soundPlan(arrNow(), S.trackId, store.state.selection, true);
          connectGroup(plan.arr, plan.ids);
        }
        S.nextFrame = 0;
        refreshMacros();
      }),
      store.on('jobs', (jobs) => onJobs(jobs)),
    );
    start(ctx.opts);
    if (ctx.panel && typeof document !== 'undefined') {
      // This transparent, pointer-free layer spans the header and the footer.
      // Keep input on the original canvas and the buttons underneath it.
      if (document.body && ctx.canvas?.getContext && typeof HTMLCanvasElement !== 'undefined') {
        const layer = document.createElement('canvas');
        layer.className = 'sc-cloud';
        layer.setAttribute('aria-hidden', 'true');
        document.body.appendChild(layer);
        S.foreground = createGlyphs(layer, { transparent: true });
        S.foreground.resize();
      }
      S.expanded = false;
      const endInspection = e => {
        if (e.key !== 'Alt' || !S.pointer?.inspect || S.expanded || S.tool) return;
        S.pointer.inspect=false;
        S.nextFrame=0;
      };
      globalThis.addEventListener?.('keyup', endInspection);
      S.offs.push(() => globalThis.removeEventListener?.('keyup', endInspection));
      if (back) back.hidden=true;
      macros = initMacros({
        onExpand(value) {
          S.expanded=value;
          S.pointer=null;
          if (!value) macros?.clearTool();
          if (back) back.hidden=!value;
          layout(true);
        },
        store, panel: ctx.panel, trackId: id, quickControl:adjustMacro, onTool: key => { S.tool = key; S.nextFrame = 0; },
        quickValues: () => S.job ? null : quickValues(),
        pending: () => hasTrial() && !S.job, canPoint, onMovement: tryMovement,
        onConfirm: keepTrial, onCancel: discardTrial, onExit: openTela,
      });
    }
    layout(true);
  },

  unmount() {
    offSelection?.();
    offSelection = null;
    closeMacros();
    S.crystal?.close();
    S.crystal = S.group = S.solid = S.pointer = S.paint = null;
    svc().audio?.trackLevel?.(null);
    if (S.ctx?.canvas?.style) S.ctx.canvas.style.cursor = '';
    back?.remove();
    back = null;
    chain?.remove();
    closeReport();
    chain=report=null;
    if (mix) {
      mix.unmount();
      mix = null;
      return;
    }
    if (waveEditor) {
      waveEditor.unmount();
      waveEditor = null;
      return;
    }
    discardTrial();
    for (const off of S.offs) off();
    S.offs = [];
    S.loadToken++;
    S.P = S.D = null;
    S.drag = null;
  },

  frame(now, dt) {
    if (mix) {
      // On phones the confirmation controls occupy the same bottom row.
      const confirming = S.G.w <= 760 && mix.pending;
      if (back && back.hidden !== confirming) back.hidden = confirming;
      return mix.frame(now, dt);
    }
    if (waveEditor) return waveEditor.frame(now, dt);
    const G = S.G;
    if (!G) return;
    if (macros && S.status === 'ok') {
      // Only the sculpture is throttled. Audio, transport and HUD keep their clocks.
      const time = nowMs();
      const active = store.state.playing || S.drag || time < S.settle ||
        time < S.tap + 500 + Math.min(dopoPlayS(), 5) * 1000;
      if (time < S.nextFrame && active === S.animated) return;
      if (S.drag?.queued) {
        sculptMove(S.drag,S.drag.queued);
        S.drag.queued=null;
      }
      S.nextFrame = time + (active ? 31 : 500);
      S.animated = active;
      if (S.refreshOnFrame) {
        S.refreshOnFrame = false;
        macros.refresh();
      }
    }
    G.clear();
    S.foreground?.clear();
    if (S.status === 'vuoto' || !S.prima) {
      svc().audio?.trackLevel?.(null);
      closeMacros();
      navigation(S.ctx);
      mix = songSurface(S.ctx);
      for (const off of S.offs) off();
      S.offs = [];
      mix.frame(now, dt);
      return;
    }
    layout();
    if (S.L) draw(G);
  },

  resize() {
    fitNavigation(S.G.w);
    if (mix) return mix.resize();
    if (waveEditor) return;
    S.foreground?.resize();
    layout(true);
  },

  pointer(e) {
    if (mix) return mix.pointer(e);
    if (waveEditor) return;
    if (S.status !== 'ok' || !S.L) return;
    if (macros) return sculptPointer(e);
    if (e.type === 'move') {
      if (S.drag) {
        if (!S.drag.moved && Math.hypot(e.x - S.drag.x, e.y - S.drag.y) < 3) return;
        S.drag.moved = true;
        dragTo(e);
      } else {
        const h = hitTest(e.x, e.y);
        S.hot = h ? h.kind : null;
      }
    } else if (e.type === 'down') {
      if (e.button != null && e.button !== 0) return;
      const h = hitTest(e.x, e.y);
      if (!h) return;
      if (h.kind === 'cuoci') return void keepTrial();
      if (h.kind === 'annulla') return void discardTrial();
      if (S.job && (h.kind === 'sporco' || h.kind === 'attacco')) return;
      S.drag = { kind: h.kind, shift: !!(e.shift || e.shiftKey), x: e.x, y: e.y, axis: null, moved: false };
      if (h.rail && !h.grab) {
        S.drag.moved = true;
        dragTo(e);
      }
    } else if (e.type === 'up') {
      release();
    } else if (e.type === 'leave') {
      S.hot = null;
      if (S.drag) release();
    } else if (e.type === 'dblclick') {
      S.drag = null;
      discardTrial();
    }
  },

  key(e) {
    if (report?.open) return false;
    if (!waveEditor && e.key.toLowerCase()==='e' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!e.repeat) {
        S.brush.explore=!S.brush.explore;
        if(S.brush.explore) S.brush.tool='auto';
        if(chain) chain.textContent=S.brush.explore?ui('Esplora', 'Explore'):ui('· Catena', '· Chain');
        toast(S.brush.explore?ui('Esplora · i prossimi gesti possono cambiare preset', 'Explore · your next gestures can change presets'):ui('Modella · sorgenti conservate', 'Shape · sources preserved'));
      }
      return true;
    }
    if (mix) {
      if (mix.key(e)) return true;
      if (e.key !== 'Escape') return false;
      svc().actions.openView('tela');
      return true;
    }
    if (waveEditor) return waveEditor.key(e);
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') return undoTrial();
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const k = e.key;
    if (k === 'Escape') {
      if (hasTrial() || S.drag || S.job) { discardTrial(); return true; }
      if (macros?.clearTool() || macros?.collapse()) return true;
      const a = svc().actions;
      if (a && a.openView) a.openView('tela');
      return true;
    }
    if (S.status !== 'ok') return false;
    if ((k === 'Enter' || (k === 'Tab' && !e.shiftKey)) && hasTrial()) {
      if (!e.repeat) keepTrial();
      return true;
    }
    if (S.job) return false;
    const big = e.shiftKey ? 3 : 1;
    if (k === 'ArrowUp') return nudge('gain_db', big), true;
    if (k === 'ArrowDown') return nudge('gain_db', -big), true;
    if (k === 'ArrowLeft') return nudge('pan', -0.1 * big), true;
    if (k === 'ArrowRight') return nudge('pan', 0.1 * big), true;
    return false;
  },

  query(text) {
    if (mix) return false;
    if (waveEditor) return waveEditor.query(text);
    if (!S.trackId || !S.prima) return false;
    const a = svc().actions;
    if (!a || !a.ask) return false;
    a.ask(text, { tracce: [S.trackId], vista: 'scolpisci' });
    return true;
  },
};

export default view;
