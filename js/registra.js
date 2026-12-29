import { t as txt } from './lingua.js';
// Roccia MCP (D): the REGISTRA view (contract §7.1, §7.6), from Carlo's approved sketch:
// "Scegli la scheda audio, il ritardo si misura da solo e registri sopra il beat: la voce compare come una nuova riga
// di puntini. In loop ogni giro è una presa, e tieni la migliore. Con un controller MIDI suoni gli strumenti dal vivo."
//
// The input is recorded by an AudioWorklet (inline module, ScriptProcessor fallback) that stamps every chunk
// with the AudioContext frame, so a take is an exact slice of the recording: take k starts at
// (window start in the graph + output latency + input latency + user offset) + k × window, and lasts exactly the window.

import { TOKENS } from './store.js';
import { inputError } from './ingressi.js';
import { encodeWav, encodeRecording, RECORDING_BLOCK, RawRecording, takeLayout, chooseChannels, fitLength, stepPower, powerToLevel, ampToDb } from './wav.js';
import * as Model from './model.js';

const LS_OFFSET = 'roccia.registra.ritardo_ms';
const LS_DEVICE = 'roccia.registra.scheda';
const LS_NAME = 'roccia.registra.nome';
const MAX_TAKES = 16;
const HINTS = txt('R registra · SPAZIO ferma · INVIO tieni la migliore · ↑↓ A ascolta · [ ] ritardo · M colpi MIDI · ESC torna', 'R record · SPACE stop · ENTER keep best take · ↑↓ A listen · [ ] latency · M MIDI hits · ESC back');
const MINUS = '\u2212';

// ------------------------------------------------------------------ pure helpers

/** The bars to record: the selected bars, else the loop, else 4 bars from the playhead. → {from, to, len} */
export function recordWindow(selection, loop, posS, model) {
  const barS = (model && model.barS) || 2;
  const bars = (model && model.bars) || Infinity;
  let a;
  let b;
  if (selection && Array.isArray(selection.bars) && selection.bars[1] > selection.bars[0]) [a, b] = selection.bars;
  else if (Array.isArray(loop) && loop[1] > loop[0]) [a, b] = loop;
  else {
    a = Math.floor(Math.max(0, posS || 0) / barS);
    b = a + 4;
  }
  a = Math.max(0, Math.floor(a));
  b = Math.ceil(b);
  if (b > bars) {
    b = bars;
    a = Math.max(0, Math.min(a, b - 4));
  }
  if (b <= a) b = a + 1;
  return { from: a, to: b, len: b - a };
}

export function levelWord(db) {
  if (db >= -3) return txt('TROPPO ALTO', 'TOO LOUD');
  if (db < -30) return txt('TROPPO BASSO', 'TOO QUIET');
  return txt('BUONO', 'GOOD');
}

export function cleanName(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

export function uniqueId(model, base) {
  const ids = new Set(((model && model.tracks) || []).map((t) => t.id));
  if (!ids.has(base)) return base;
  for (let k = 2; ; k++) if (!ids.has(`${base}-${k}`)) return `${base}-${k}`;
}

/** Fallback when model.js has no edit.addStemTrack: the same shape (contract §7.3). */
export function addStemTrackLocal(arr, { id, bus, stem, from, to, lengthBars, gain_db }) {
  const out = typeof structuredClone === 'function' ? structuredClone(arr) : JSON.parse(JSON.stringify(arr));
  const part = { from, to };
  if (lengthBars) part.length_bars = lengthBars;
  const t = { id, bus, stem, parts: [part] };
  if (gain_db) t.gain_db = gain_db;
  out.tracks = [...(out.tracks || []), t];
  return out;
}

function projectP(m, st) {
  const p = m && (typeof m.project === 'string' ? m.project : m.project && m.project.p);
  return p || (st.state.project && st.state.project.p) || null;
}

// ------------------------------------------------------------------ recorder worklet (Blob URL, no extra file)

const WORKLET = `
class RocciaRegistra extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.on = false; this.buf = null; this.n = 0; this.start = 0; this.size = options.processorOptions?.blockSize || 4096;
    this.port.onmessage = (e) => {
      if (e.data && 'on' in e.data) { if (!e.data.on) this.flush(); this.on = !!e.data.on; }
    };
  }
  flush() {
    if (this.buf && this.n) {
      const chans = this.n === this.size ? this.buf : this.buf.map(c => c.subarray(0, this.n));
      this.port.postMessage({ frame: this.start, chans }, chans.map((c) => c.buffer));
    }
    this.buf = null; this.n = 0;
  }
  process(inputs) {
    const inp = inputs[0];
    if (!this.on || !inp || !inp.length) return true;
    const len = inp[0].length;
    if (this.buf && (this.buf.length !== inp.length || this.start + this.n !== currentFrame)) this.flush();
    for (let at = 0; at < len;) {
      if (!this.buf) { this.buf = inp.map(() => new Float32Array(this.size)); this.start = currentFrame + at; }
      const n = Math.min(len - at, this.size - this.n);
      for (let c = 0; c < inp.length; c++) {
        this.buf[c].set(n === len ? inp[c] : inp[c].subarray(at, at + n), this.n);
      }
      this.n += n;
      at += n;
      if (this.n === this.size) this.flush();
    }
    return true;
  }
}
registerProcessor('roccia-registra', RocciaRegistra);
`;

const workletLoads = new WeakMap();

// ------------------------------------------------------------------ the view state

const R = {
  mounted: false, session: 0, transport: 0, input: 0, opening: null, saved: null, G: null, store: null,
  phase: 'pronto',              // 'pronto' | 'preparo' | 'conto' | 'registro' | 'ascolto' | 'salvo'
  name: 'voce', bus: 'voce',
  err: null,
  devices: [], outputs: [], deviceId: '',
  stream: null, source: null, analyser: null, abuf: null, recNode: null, sink: null, recCtx: null,
  inLat: 0, offsetMs: 0,
  level: { db: -Infinity, hold: -Infinity, holdT: 0 },
  win: null, barS: 2, sr: 48000, T0: 0, countAt: 0, beatS: 0.5, L: 0, takeFrames: 0,
  rec: null, final: false, sel: -1, hidden: new Set(), envs: new Map(),
  listen: null, prevLoop: undefined,
  zones: [], onDevChange: null,
};

const audio = () => R.store && R.store.services.audio;
const midi = () => R.store && R.store.services.midi;
const model = () => R.store && R.store.state.model;

function lsGet(k, d) {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : v;
  } catch {
    return d;
  }
}

function lsSet(k, v) {
  try { localStorage.setItem(k, String(v)); } catch { /* storage blocked */ }
}

function toast(testo, tipo = 'info') {
  R.store.emit('toast', { testo, tipo });
}

// ---------------------------------------------------------------- devices
async function refreshDevices() {
  const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
  if (!md || !md.enumerateDevices) return;
  try {
    const ds = await md.enumerateDevices();
    let k = 0;
    R.devices = ds.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications').map((d) => ({
      id: d.deviceId,
      gruppo: d.groupId,
      nome: d.label
        ? (d.deviceId === 'default' ? `${txt('Predefinita', 'Default')} · ${d.label.replace(/^(Default|Predefinito) - /, '')}` : d.label)
        : `${txt('Scheda', 'Device')} ${++k}`,
    }));
    const a = audio();
    R.outputs = a && typeof a.outputs === 'function' ? (await a.outputs()) || [] : [];
  } catch { /* enumerate refused */ }
}

function closeInput() {
  R.input++;
  R.opening = null;
  if (R.stream) for (const t of R.stream.getTracks()) t.stop();
  try { if (R.source) R.source.disconnect(); } catch { /* gone */ }
  R.stream = null;
  R.source = null;
  R.analyser = null;
}

function openInput(id) {
  closeInput();
  const ticket = R.input;
  R.opening = connectInput(id, ticket).catch(() => {
    if (ticket !== R.input) return;
    closeInput();
    R.err = txt('Non riesco a preparare la registrazione', 'Could not prepare to record');
  }).finally(() => {
    if (ticket === R.input) R.opening = null;
  });
  return R.opening;
}

async function connectInput(id, ticket) {
  R.err = null;
  const a = audio();
  const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
  const ctx = a && a.ctx;
  if (!md || !md.getUserMedia || !ctx) {
    R.err = a && a.stub && md && md.getUserMedia ? txt('AUDIO NON ANCORA PRONTO: premi R', 'AUDIO NOT READY · press R') : txt('Questo browser non registra: usa Chrome o Edge', 'Recording unavailable · use Chrome or Edge');
    return;
  }
  const constraints = (dev) => ({
    audio: {
      deviceId: dev ? { exact: dev } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      channelCount: { ideal: 2 },
    },
  });
  let stream = null;
  let error = null;
  try {
    stream = await md.getUserMedia(constraints(id));
  } catch (err) {
    if (ticket !== R.input) return;
    error = err;
    if (id && err && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
      try {
        stream = await md.getUserMedia(constraints(''));
        if (ticket === R.input && R.mounted) toast(txt('Ingresso scollegato. Uso il microfono predefinito del sistema.', 'Input disconnected. Switching to the system microphone.'));
      } catch (e2) { error = e2; }
    }
  }
  if (ticket !== R.input || !R.mounted) {
    if (stream) for (const t of stream.getTracks()) t.stop();
    return;
  }
  if (!stream) {
    R.err = inputError(error);
    return;
  }
  R.stream = stream;
  const track = stream.getAudioTracks()[0];
  const st = (track && track.getSettings && track.getSettings()) || {};
  R.deviceId = st.deviceId || id || '';
  R.inLat = typeof st.latency === 'number' && st.latency >= 0 && st.latency < 0.5 ? st.latency : 0;
  R.source = ctx.createMediaStreamSource(stream);
  R.analyser = ctx.createAnalyser();
  R.analyser.fftSize = 2048;
  R.abuf = new Float32Array(R.analyser.fftSize);
  R.source.connect(R.analyser);
  if (track) track.onended = () => {
    if (R.stream !== stream) return;
    closeInput();
    stopRecording();
    R.err = txt('La scheda audio si è scollegata', 'Audio interface disconnected');
  };
  await ensureRecorder(ctx, ticket);
  if (ticket !== R.input) return;
  R.source.connect(R.recNode);
  refreshDevices();
  return stream;
}

// Both recorders timestamp chunks on the same clock as the backing track.
export async function captureNode(ctx, receive, mono = false) {
  const blockSize = mono ? 1024 : 4096;
  const worklet = ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined';
  // A file:// document can have an opaque origin. Chromium may refuse a
  // blob:null module in AudioWorklet even though standard Workers support it.
  if (worklet && !workletLoads.has(ctx)) {
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(WORKLET);
    workletLoads.set(ctx, ctx.audioWorklet.addModule(url).then(()=>true, err=>{
      if (!ctx.createScriptProcessor) throw err;
      return false;
    }));
  }
  if (worklet && await workletLoads.get(ctx)) {
    const node = new AudioWorkletNode(ctx, 'roccia-registra', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: mono ? 1 : 2,
      channelCountMode: mono ? 'explicit' : 'max', processorOptions: { blockSize },
    });
    node.port.onmessage = (e) => receive(e.data.frame, e.data.chans);
    node.kind = 'worklet';
    return node;
  }
  const sp = ctx.createScriptProcessor(blockSize, mono ? 1 : 2, 1);
  sp.onaudioprocess = (e) => {
    if (!sp.on) return;
    const ib = e.inputBuffer;
    const chans = [];
    for (let c = 0; c < ib.numberOfChannels; c++) chans.push(new Float32Array(ib.getChannelData(c)));
    receive(Math.round(e.playbackTime * ctx.sampleRate) - ib.length, chans);   // approximate: the offset fixes it
  };
  sp.kind = 'script';
  return sp;
}

async function ensureRecorder(ctx, ticket) {
  if (R.recNode && R.recCtx === ctx) return;
  const node = await captureNode(ctx, (frame, chans) => {
    if (R.recNode === node) onChunk(frame, chans);
  });
  if (ticket !== R.input) return;
  R.recCtx = ctx;
  R.sink = ctx.createGain();
  R.sink.gain.value = 0;
  R.sink.connect(ctx.destination);
  node.connect(R.sink);
  R.recNode = node;
}

function recOn(on) {
  enableCapture(R.recNode, on);
}

export function enableCapture(n, on) {
  if (!n) return;
  n.on = !!on;
  if (n.kind === 'worklet') n.port.postMessage({ on: !!on });
}

function onChunk(frame, chans) {
  if (!R.rec || !chans || !chans.length) return;
  R.rec.push(frame, chans);
  if (R.phase === 'registro' && completeTakes().length >= MAX_TAKES) stopRecording();
}

// ---------------------------------------------------------------- latency
function outLatency() {
  const a = audio();
  if (a && typeof a.latency === 'function') return a.latency();
  const c = a && a.ctx;
  return c ? (c.baseLatency || 0) + (c.outputLatency || 0) : 0;
}

/** The measured part of the round trip (s): the output path, plus the input when the browser reports it. */
function measuredLatency() {
  return outLatency() + R.inLat;
}

function totalLatency() {
  return measuredLatency() + R.offsetMs / 1000;
}

function takeStart() {
  return Math.round((R.T0 + R.L) * R.sr);
}

// ---------------------------------------------------------------- takes
function completeTakes() {
  if (!R.rec) return [];
  return takeLayout(takeStart(), R.takeFrames, R.rec.endFrame, { final: false });
}

function takes() {
  if (!R.rec) return [];
  return takeLayout(takeStart(), R.takeFrames, R.rec.endFrame, { final: R.final }).filter((t) => !R.hidden.has(t.index));
}

function takeEnv(t) {
  const steps = R.win.len * 16;
  const key = `${t.start}|${t.filled}`;
  let e = R.envs.get(t.index);
  if (e && e.key === key) return e.env;
  const pow = stepPower(R.rec.slice(t.start, t.filled), R.sr, R.barS / 16, { steps });
  const env = new Float32Array(steps);
  for (let i = 0; i < steps; i++) env[i] = powerToLevel(pow[i]);
  e = { key, env };
  R.envs.set(t.index, e);
  return env;
}

function selectedTake() {
  const list = takes();
  return list.find((t) => t.index === R.sel) || list[list.length - 1] || null;
}

function takeChannels(t) {
  return fitLength(R.rec.slice(t.start, t.filled), R.takeFrames);
}

// ---------------------------------------------------------------- count-in click
export function click(ctx, t, accent, a = audio()) {
  const o = ctx.createOscillator();
  o.frequency.value = accent ? 1760 : 1320;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(accent ? 0.5 : 0.35, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0005, t + 0.07);
  o.connect(g);
  g.connect((a && a.masterIn) || ctx.destination);
  o.start(t);
  o.stop(t + 0.08);
  return o;
}

// ---------------------------------------------------------------- recording
async function startRecording() {
  if (R.phase !== 'pronto' && R.phase !== 'ascolto') return;
  const a = audio();
  const m = model();
  if (!a || a.stub || !m) {
    toast(m ? txt('Audio non disponibile: non posso registrare', 'Cannot record because audio is unavailable') : txt('Apri un brano prima di registrare', 'Open a song before recording'));
    return;
  }
  stopListening();
  const run = ++R.transport;
  const current = () => run === R.transport && R.mounted && m === model();
  R.phase = 'preparo';
  try {
    await a.unlock();
  } catch {
    if (current()) {
      R.phase = 'pronto';
      toast(txt('Impossibile avviare l’audio', 'Could not start audio'), 'errore');
    }
    return;
  }
  if (!current()) return;
  if (R.opening) await R.opening;
  else if (!R.stream || !R.recNode) await openInput(R.deviceId);
  if (!current()) return;
  R.phase = 'pronto';
  if (!R.stream || !R.recNode) {
    if (R.err) toast(R.err, 'errore');
    return;
  }
  const ctx = a.ctx;
  const s = R.store.state;
  const pos = a.position() || 0;
  if (s.playing) a.stop();
  R.win = recordWindow(s.selection, s.loop, pos, m);
  R.barS = m.barS;
  R.beatS = m.barS / 4;
  R.sr = ctx.sampleRate;
  R.takeFrames = Math.round(R.win.len * m.barS * R.sr);
  if (R.prevLoop === undefined) R.prevLoop = s.loop;
  a.setLoop([R.win.from, R.win.to]);
  R.phase = 'conto';
  R.saved = null;
  R.rec = null;
  R.final = false;
  R.hidden = new Set();
  R.envs = new Map();
  R.sel = -1;
  try {
    await a.load(m);                                         // the beat is ready before the count-in starts
  } catch { /* the sampler plays what it has */ }
  if (!current() || R.phase !== 'conto') return;
  R.countAt = ctx.currentTime + 0.15;
  for (let i = 0; i < 4; i++) click(ctx, R.countAt + i * R.beatS, i === 0);
  const at = R.countAt + m.barS;
  try {
    await a.play(R.win.from * m.barS, { at });
  } catch {
    if (current()) {
      stopRecording();
      toast(txt('Impossibile avviare il beat', 'Could not start the beat'), 'errore');
    }
    return;
  }
  if (!current() || R.phase !== 'conto') return;
  const tr = a.transport;
  R.T0 = tr && tr.playing ? tr.startCtx : at;
  R.L = totalLatency();
  R.rec = new RawRecording({ maxChannels: 2, meter: { startFrame: takeStart(), stepFrames: R.takeFrames / (R.win.len * 16) } });
  recOn(true);
}

function stopRecording() {
  const was = R.phase;
  if (was === 'preparo') {
    R.transport++;
    R.phase = 'pronto';
    return;
  }
  if (was !== 'conto' && was !== 'registro') return;
  R.transport++;
  recOn(false);
  const a = audio();
  if (a) a.stop();
  R.final = true;
  R.phase = 'pronto';
  const list = takes();
  if (!list.length) {
    toast(was === 'conto' ? txt('Fermato prima di cominciare', 'Stopped before recording began') : txt('Nessuna presa: registra almeno un giro', 'No takes yet. Record at least one full loop.'));
    return;
  }
  R.sel = list[list.length - 1].index;
}

async function listen() {
  if (R.phase === 'ascolto') {
    stopListening();
    return;
  }
  if (R.phase !== 'pronto') return;
  const t = selectedTake();
  const a = audio();
  const m = model();
  if (!t || !a || !m) return;
  const ctx = a.ctx;
  const ch = takeChannels(t);
  const buf = ctx.createBuffer(ch.length, R.takeFrames, R.sr);
  ch.forEach((c, i) => buf.copyToChannel(c, i));
  if (R.store.state.playing) a.stop();
  if (R.prevLoop === undefined) R.prevLoop = R.store.state.loop;
  a.setLoop([R.win.from, R.win.to]);
  const run = ++R.transport;
  R.phase = 'ascolto';
  try {
    await a.play(R.win.from * m.barS, { at: ctx.currentTime + 0.12 });
  } catch {
    if (run === R.transport) {
      stopListening();
      toast(txt('Impossibile ascoltare la presa', 'Could not play the take'), 'errore');
    }
    return;
  }
  if (run !== R.transport || R.phase !== 'ascolto') return;
  const tr = a.transport;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.connect(a.masterIn || ctx.destination);
  src.start(Math.max(ctx.currentTime, tr.startCtx));
  R.listen = src;
}

function stopListening() {
  if (R.listen) {
    try { R.listen.stop(); } catch { /* ended */ }
    R.listen = null;
  }
  if (R.phase === 'ascolto') {
    R.transport++;
    R.phase = 'pronto';
    const a = audio();
    if (a) a.stop();
  }
}

async function keep() {
  if (R.phase === 'conto' || R.phase === 'registro') stopRecording();
  if (R.phase === 'ascolto') stopListening();
  if (R.phase !== 'pronto') return;
  const t = selectedTake();
  const m = model();
  const st = R.store;
  const api = st.services.api;
  const actions = st.services.actions;
  if (!t) {
    toast(txt('Nessuna presa da tenere: premi R per registrare', 'No takes to keep. Press R to record.'));
    return;
  }
  if (!m || !api || !actions) return;
  const p = projectP(m, st);
  if (!p || (st.state.project?.p && st.state.project.p !== p)) return;
  const { win, session, name, bus } = R;
  const save = R.pendingSave = Symbol();
  const version = st.state.version;
  R.phase = 'salvo';
  try {
    // A completed upload can be attached on retry without writing a second WAV.
    const key = [t.start, t.filled, name].join('|');
    let file = R.saved?.key === key && R.saved.file;
    if (!file) {
      const cancelled = () => !R.mounted || session !== R.session || m !== model() ||
        st.state.version !== version || projectP(model(), st) !== p || R.pendingSave !== save;
      // Short clips fit a single scratch block and can start saving immediately.
      const wav = R.takeFrames <= RECORDING_BLOCK
        ? encodeWav(chooseChannels(takeChannels(t)), R.sr, 24)
        : await encodeRecording(R.rec, t.start, R.takeFrames, R.sr, { filled:t.filled, autoChannels:true, cancelled });
      if (!wav || cancelled()) return;
      const res = await api.saveRecording(p, name, wav, {
        version, bpm: m.bpm, from: win.from, to: win.to, start_s: win.from * m.barS,
        frames: R.takeFrames, sample_rate: R.sr,
      });
      file = res?.file || `parts/${name}.wav`;
      if (R.pendingSave === save) R.saved = { key, file };
    }
    if (!R.mounted || session !== R.session || m !== model() || st.state.version !== version ||
        projectP(model(), st) !== p || R.pendingSave !== save) {
      st.emit('toast', { testo: txt(`Presa salvata in ${p}/${file} · traccia non inserita`,
        `Take saved to ${p}/${file} · track not added`), tipo: 'info' });
      return;
    }
    const base = cleanName(file.split('/').pop().replace(/\.[a-z0-9]+$/i, '')) || name;
    const id = uniqueId(m, base);
    const o = { id, bus, stem: file, from: win.from, to: win.to, lengthBars: win.len };
    const addStem = Model.edit && typeof Model.edit.addStemTrack === 'function'
      ? (arr) => Model.edit.addStemTrack(arr, o)
      : (arr) => addStemTrackLocal(arr, o);
    if (actions.apply(name === 'voce' ? txt('registrata la voce', 'vocals recorded') : `${txt('registrata', 'recorded')}: ${name}`, addStem) === null) return;
    // No api.log here: api.saveRecording writes the 'registrazione' line itself, in both modes.
    toast(txt(`Presa ${t.index + 1} tenuta: ${file}`, `Take ${t.index + 1} saved to ${file}`), 'ok');
    if (typeof actions.select === 'function') actions.select({ tracks: [id], bars: [win.from, win.to], cell: null });
    R.phase = 'pronto';
    clearTakes();
    actions.openView('tela');
  } catch (err) {
    const detail = err?.message || err?.errore || err;
    toast(txt(`Presa in memoria · ${detail} · Premi Tieni per riprovare.`,
      `Take in memory · ${detail} · Press Keep to retry.`), 'errore');
  } finally {
    if (R.pendingSave === save) R.phase = 'pronto';
  }
}

function clearTakes() {
  R.pendingSave = R.rec = R.saved = R.win = null;
  R.envs.clear();
  R.hidden.clear();
  R.sel = -1;
}

// Keep one draft while navigating views. Release its PCM even when this view is closed.
function watchSong(st) {
  R.unsubscribe?.();
  st.services.hasAudioDraft = () => st === R.store && (R.phase === 'registro' || R.phase === 'salvo' || takes().length > 0);
  const scope = () => JSON.stringify([st.state.project?.p || projectP(model(), st), st.state.version ?? model()?.version]);
  const sync = () => {
    const next = scope();
    if (R.scope !== next || R.folder !== st.state.folder) {
      R.session++;
      R.prevLoop = undefined;
      clearTakes();
      R.phase = 'pronto';
    }
    R.scope = next;
    R.folder = st.state.folder;
  };
  sync();
  R.unsubscribe = st.on?.('change', keys => {
    if (!keys.some(k => ['project', 'version', 'folder', 'model'].includes(k))) return;
    if (R.mounted && (keys.includes('model') || scope() !== R.scope || R.folder !== st.state.folder)) {
      stopRecording();
      stopListening();
    }
    sync();
  });
}

function nudgeOffset(ms) {
  R.offsetMs = Math.max(-500, Math.min(500, R.offsetMs + ms));
  lsSet(LS_OFFSET, R.offsetMs);
  if (R.rec && R.phase !== 'registro' && R.phase !== 'conto') {
    R.L = totalLatency();                                    // takes are slices of the recording: they just move
    R.envs.clear();
  }
}

function selectTake(dir) {
  const list = takes();
  if (!list.length) return;
  let i = list.findIndex((t) => t.index === R.sel);
  if (i < 0) i = list.length - 1;
  i = Math.max(0, Math.min(list.length - 1, i + dir));
  if (R.sel !== list[i].index) stopListening();
  R.sel = list[i].index;
}

function chooseDevice(d) {
  if (R.phase !== 'pronto') return;
  lsSet(LS_DEVICE, d.id);
  openInput(d.id).then(stream => {
    if (!stream || R.stream !== stream) return;
    // the same card for the output too, when the browser can choose it
    const a = audio();
    const out = R.outputs.find((o) => o.gruppo && o.gruppo === d.gruppo && o.id !== 'default' && o.id !== 'communications');
    if (a && out && a.ctx && typeof a.ctx.setSinkId === 'function' && a.output !== out.id) a.setOutput(out.id);
  });
}

function cycleOutput() {
  const a = audio();
  if (!a || !R.outputs.length) return;
  const i = R.outputs.findIndex((o) => o.id === a.output);
  a.setOutput(R.outputs[(i + 1) % R.outputs.length].id);
}

// ---------------------------------------------------------------- drawing
function drawText(x, y, s, o = {}) {
  return R.G.text(x, y, s, { font: 'mono', size: 12, spacing: 2, color: TOKENS.testo, ...o });
}

function drawControls(x, y, width) {
  const ready = R.phase === 'pronto';
  const playing = R.phase === 'ascolto';
  const take = (ready || playing) && selectedTake();
  const cell = Math.min(152, width / 4);
  const controls = [
    ['●', txt('REGISTRA', 'RECORD'), ready || playing, startRecording, TOKENS.arancio],
    ['■', txt('FERMA', 'STOP'), !ready && R.phase !== 'salvo', playing ? stopListening : stopRecording, TOKENS.arancio],
    ['▶', txt('ASCOLTA', 'LISTEN'), take && ready, listen, TOKENS.testo],
    ['★', txt('TIENI', 'KEEP'), take, keep, TOKENS.crema],
  ];
  controls.forEach(([icon, label, enabled, action, active], i) => {
    const color = enabled ? active : TOKENS.grigio2;
    const left = x + i * cell;
    R.G.glyph(left + 7, y, icon, color, 15);
    drawText(left + 22, y, label, { color, size: cell < 110 ? 11 : 14, spacing: cell < 125 ? 1 : 2 });
    if (enabled) zone(left, y - 18, cell - 5, 36, action);
  });
}

function zone(x, y, w, h, fn, take = false) {
  R.zones.push({ x, y, w, h, fn, take });
}

// A compact overview of the arrangement. Each dot counts the tracks written
// in that bar. The cursor and the beat lights share the audible transport clock.
const densities = new WeakMap();
function drawSong(m, pos, win, x0, x1, y) {
  let levels = densities.get(m);
  if (!levels) {
    levels = new Uint32Array(m.bars);
    for (const track of m.tracks || []) {
      if (track.active) for (let b = 0; b < m.bars; b++) levels[b] += track.active[b] || 0;
    }
    densities.set(m, levels);
  }
  const bar = Math.floor(pos);
  const section = m.sections?.find(part => part.from <= bar && bar < part.to);
  const name = section?.name || m.title || projectP(m, R.store) || '';
  const maxName = Math.max(0, Math.floor((x1 - x0 - 460) / 9));
  const label = [String(name).toUpperCase().slice(0, maxName),
    `${txt('BATTUTA', 'BAR')} ${bar} / ${m.bars}`, m.bpm && `${m.bpm} BPM`].filter(Boolean).join(' · ');
  drawText(x1, y - 31, label, { align: 'right', size: 12, spacing: 1, color: TOKENS.crema });
  const dx = (x1 - x0) / m.bars;
  const stride = Math.max(1, Math.ceil(5 / dx));
  for (let b = 0; b < m.bars; b += stride) {
    const end = Math.min(m.bars, b + stride);
    const x = x0 + (b + end) * dx / 2;
    const inWindow = b < win.to && end > win.from;
    const color = inWindow ? TOKENS.crema : TOKENS.grigio2;
    let n = 0;
    for (let i = b; i < end; i++) n = Math.max(n, levels[i]);
    R.G.glyph(x, y, n ? '●' : '·', color, n ? Math.min(14, 4 + Math.sqrt(n) * 2, dx * stride + 1) : 11);
  }
  R.G.glyph(x0 + pos * dx, y, '│', TOKENS.arancio, 21);
  if (R.phase === 'pronto') zone(x0, y - 14, x1 - x0, 28, e => {
    audio()?.seekBar?.(Math.min(m.bars - 1, Math.floor((e.x - x0) / dx)));
  });
}

function drawLevel(cx, cy, rad, dt) {
  const G = R.G;
  let peak = 0;
  if (R.analyser) {
    R.analyser.getFloatTimeDomainData(R.abuf);
    for (let i = 0; i < R.abuf.length; i++) {
      const v = Math.abs(R.abuf[i]);
      if (v > peak) peak = v;
    }
  }
  const db = ampToDb(peak);
  const lv = R.level;
  lv.db = Math.max(db, (Number.isFinite(lv.db) ? lv.db : -90) - 24 * (dt || 0.016));
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (db >= lv.hold || nowMs - lv.holdT > 1500) {
    lv.hold = db;
    lv.holdT = nowMs;
  }
  const N = 48;
  const lit = Math.max(0, Math.min(N, Math.round(N * ((lv.db + 60) / 60))));
  for (let k = 0; k < N; k++) {
    const ang = -Math.PI / 2 + (k / N) * Math.PI * 2;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    const thr = -60 + (60 * (k + 1)) / N;
    if (k < lit) G.glyph(x, y, '●', thr > -6 ? TOKENS.arancio : TOKENS.crema, 11);
    else G.glyph(x, y, '·', TOKENS.grigio3, 14);
  }
  const hold = Number.isFinite(lv.hold) ? lv.hold : -90;
  const shown = Math.max(-60, Math.round(hold));
  const num = `${shown < 0 ? MINUS : ''}${Math.abs(shown)}`;
  const word = levelWord(hold);
  const good = word === txt('BUONO', 'GOOD');
  const warm = good ? TOKENS.crema : TOKENS.arancio;
  if (!R.stream) {
    drawText(cx, cy, R.opening ? txt('APERTURA…', 'OPENING…') : txt('ATTIVA MIC', 'ENABLE MIC'), { align: 'center', color: TOKENS.crema, spacing: 1 });
    if (!R.opening && R.phase === 'pronto') zone(cx - rad, cy - rad, rad * 2, rad * 2, () => openInput(R.deviceId));
    return;
  }
  G.text(cx, cy - 4, num, { font: 'title', size: Math.round(rad * 0.55), align: 'center', color: warm });
  G.text(cx, cy + rad * 0.38, 'dB', { font: 'mono', size: 11, align: 'center', spacing: 2, color: TOKENS.grigio2 });
  const line = `${txt('LIVELLO', 'LEVEL')} ${num} dB · ${word}`;
  drawText(cx, cy + rad + 30, line, { align: 'center', color: good ? TOKENS.testo : TOKENS.arancio });
}

function drawCount(cx, y, pos) {
  const G = R.G;
  const a = audio();
  const ctx = a && a.ctx;
  const t = ctx ? ctx.currentTime : 0;
  const gap = 40;
  const x0 = cx - gap * 1.5;
  for (let i = 0; i < 4; i++) {
    let c = TOKENS.grigio3;
    if (R.phase === 'conto') {
      if (t >= R.countAt + i * R.beatS) c = t < R.countAt + (i + 1) * R.beatS ? TOKENS.crema : TOKENS.hitO;
    } else if (R.store.state.playing) {
      const beat = Math.floor(pos * 4) % 4;
      if (beat === i) c = R.phase === 'registro' ? TOKENS.arancio : TOKENS.crema;
    }
    G.glyph(x0 + i * gap, y, '●', c, 26);
  }
  let label = R.store.state.playing ? txt('IN ASCOLTO', 'PLAYING') : txt('CONTO DI 4', '4-BEAT COUNT-IN');
  let color = TOKENS.grigio3;
  if (R.phase === 'preparo') {
    label = txt('PREPARO IL MICROFONO…', 'SETTING UP MIC…');
    color = TOKENS.crema;
  } else if (R.phase === 'conto') {
    label = txt('PRONTI…', 'GET READY…');
    color = TOKENS.crema;
  } else if (R.phase === 'registro') {
    const done = R.rec && R.rec.endFrame != null ? R.rec.endFrame - takeStart() : 0;
    label = `${txt('● REGISTRO · PRESA', '● RECORDING · TAKE')} ${Math.max(0, Math.floor(done / R.takeFrames)) + 1}`;
    color = TOKENS.arancio;
  } else if (R.phase === 'ascolto') {
    label = `${txt('ASCOLTO LA PRESA', 'PLAYING TAKE')} ${((selectedTake() && selectedTake().index) || 0) + 1}`;
    color = TOKENS.crema;
  } else if (R.phase === 'salvo') {
    label = txt('SALVO LA PRESA…', 'SAVING TAKE…');
    color = TOKENS.crema;
  }
  drawText(cx, y + 30, label, { align: 'center', color });
}

function drawTakes(x0, x1, y0, y1) {
  const G = R.G;
  drawText(x0, y0, txt('PRESE', 'TAKES'), { color: TOKENS.grigio2, size: 11, spacing: 3 });
  const steps = R.win ? R.win.len * 16 : 64;
  const xs = x0 + 54;
  const dx = Math.max(2, Math.min(14, (x1 - xs) / steps));
  const rowH = 24;
  const rows = [];
  const selT = selectedTake();
  for (const t of takes()) {
    const sel = !!selT && t.index === selT.index;
    rows.push({ t, env: takeEnv(t), color: sel ? TOKENS.crema : TOKENS.hitO, sel });
  }
  if (R.phase === 'registro' && R.rec && R.rec.endFrame != null) {
    const done = R.rec.endFrame - takeStart();
    if (done > 0) {
      const k = Math.floor(done / R.takeFrames);
      const filled = Math.min(steps, Math.floor(((done - k * R.takeFrames) / R.takeFrames) * steps));
      const env = new Float32Array(steps);
      for (let j = 0; j < filled; j++) env[j] = powerToLevel(R.rec.stepPowerAt(k * steps + j));
      rows.push({ live: k, env, color: TOKENS.arancio, filled });
    }
  }
  if (!rows.length) {
    if (R.phase === 'pronto') drawText(x0, y0 + rowH + 4, txt('NESSUNA PRESA · PREMI R', 'NO TAKES · PRESS R'), { color: TOKENS.grigio3 });
    return;
  }
  const fit = Math.max(1, Math.floor((y1 - y0 - rowH) / rowH));
  rows.slice(-fit).forEach((r, i) => {
    const y = y0 + rowH * (i + 1) + 4;
    const label = r.live != null ? `● ${r.live + 1}` : `${r.sel ? '★' : ' '} ${r.t.index + 1}`;
    drawText(xs - 14, y, label, { color: r.color, align: 'right' });
    const n = r.filled ?? steps;
    for (let k = 0; k < steps; k++) {
      const x = xs + k * dx + dx / 2;
      const v = k < n ? r.env[k] : 0;
      if (v > 0.04) G.hit(x, y, v, r.color, Math.min(14, dx * 1.4 + 4));
      else if (k % 4 === 0) G.glyph(x, y, '.', k % 16 === 0 ? TOKENS.grigio2 : TOKENS.grigio3, 12);
    }
    if (r.t) zone(x0, y - rowH / 2, x1 - x0, rowH, () => { stopListening(); R.sel = r.t.index; }, true);
  });
}

function drawLeft(x0, y) {
  const G = R.G;
  const a = audio();
  const lineH = 22;
  drawText(x0, y, txt('SCHEDA AUDIO', 'AUDIO INTERFACE'), { color: TOKENS.grigio2, size: 11, spacing: 3 });
  y += lineH;
  if (!R.devices.length) {
    drawText(x0, y, R.err || (R.stream ? txt('MICROFONO ATTIVO', 'MIC ON') : txt('MICROFONO SPENTO', 'MIC OFF')), { color: R.err ? TOKENS.arancio : TOKENS.grigio3 });
    y += lineH;
  }
  for (const d of R.devices.slice(0, 7)) {
    const on = d.id === R.deviceId || (!R.deviceId && d.id === 'default');
    G.glyph(x0 + 5, y, on ? '●' : '·', on ? TOKENS.crema : TOKENS.grigio2, on ? 11 : 16);
    const nome = d.nome.length > 40 ? `${d.nome.slice(0, 39)}…` : d.nome;
    const w = drawText(x0 + 20, y, nome.toUpperCase(), { color: on ? TOKENS.testo : TOKENS.hitG, spacing: 1 });
    zone(x0, y - lineH / 2, w + 24, lineH, () => chooseDevice(d));
    y += lineH;
  }
  if (R.err && R.devices.length) {
    drawText(x0, y, R.err, { color: TOKENS.arancio, font: 'sans', spacing: 0, size: 13 });
    y += lineH;
  }
  if (a && R.outputs.length) {
    const out = R.outputs.find((o) => o.id === a.output) || R.outputs[0];
    const nome = (out && out.nome) || '';
    const w = drawText(x0, y, `${txt('USCITA', 'OUTPUT')} · ${(nome.length > 36 ? `${nome.slice(0, 35)}…` : nome).toUpperCase()}`, { color: TOKENS.hitG, spacing: 1 });
    zone(x0, y - lineH / 2, w, lineH, cycleOutput);
    y += lineH;
  }
  y += lineH * 0.6;
  const mi = midi();
  if (mi && !mi.access && !mi.nota) {
    const w = drawText(x0, y, txt('ATTIVA MIDI', 'ENABLE MIDI'), { color: TOKENS.crema });
    zone(x0, y - lineH / 2, w, lineH, () => mi.init());
    y += lineH;
  } else if (!mi || mi.nota) {
    drawText(x0, y, (mi && mi.nota) || txt('MIDI: usa Chrome o Edge', 'MIDI · use Chrome or Edge'), { color: TOKENS.grigio2 });
    y += lineH;
  } else if (!mi.inputs.length) {
    drawText(x0, y, txt('MIDI · NESSUN CONTROLLER', 'MIDI · NO CONTROLLER'), { color: TOKENS.grigio2 });
    y += lineH;
  } else {
    for (const inp of mi.inputs.slice(0, 4)) {
      const w = drawText(x0, y, `MIDI · ${inp.nome.toUpperCase()}`, { color: inp.attivo ? TOKENS.testo : TOKENS.grigio3, spacing: 1 });
      zone(x0, y - lineH / 2, w, lineH, () => mi.toggleInput(inp.id));
      y += lineH;
    }
  }
  if (mi?.access) {
    const sel = R.store.state.selection && R.store.state.selection.tracks && R.store.state.selection.tracks[0];
    const who = sel ? `${txt('SUONA', 'PLAY')} ${String(sel).toUpperCase()}` : txt('SCEGLI UNA TRACCIA DA SUONARE', 'CHOOSE A TRACK TO PLAY');
    const lit = mi.last && typeof performance !== 'undefined' && performance.now() - mi.last.quando < 120;
    const color = mi.armed ? TOKENS.arancio : lit ? TOKENS.crema : TOKENS.hitG;
    drawText(x0, y, `${who} · ${txt('COLPI', 'HITS')} ${mi.armed ? txt('IN REGISTRAZIONE', 'RECORDING') : 'NO'} (M)`, { color, size: 11 });
    y += lineH;
  }
  if (mi?.openPanel) {
    const w = drawText(x0, y, txt('IMPOSTAZIONI MIDI · MIDI LEARN', 'MIDI SETTINGS · MIDI LEARN'), { color: TOKENS.crema, size: 11 });
    zone(x0, y - lineH / 2, w, lineH, () => mi.openPanel());
    y += lineH;
  }
  y += lineH * 0.6;
  const ms = Math.round(measuredLatency() * 1000);
  const off = R.offsetMs ? ` ${R.offsetMs > 0 ? '+' : MINUS}${Math.abs(R.offsetMs)} ms` : ' ±';
  drawText(x0, y, `${txt('RITARDO', 'LATENCY')} ${ms} ms · ${txt('CORREGGI', 'ADJUST')}${off}`, { color: TOKENS.testo });
  return y + lineH;
}

// ---------------------------------------------------------------- the view object
const view = {
  id: 'registra',
  nome: txt('REGISTRA', 'RECORD'),
  tasto: '5',

  mount(ctx) {
    R.mounted = true;
    R.G = ctx.G;
    R.store = ctx.store;
    watchSong(ctx.store);
    if (R.phase !== 'salvo') R.phase = 'pronto';
    R.err = null;
    R.offsetMs = Number(lsGet(LS_OFFSET, 0)) || 0;
    R.deviceId = lsGet(LS_DEVICE, '');
    R.name = cleanName((ctx.opts && (ctx.opts.nome || ctx.opts.name)) || lsGet(LS_NAME, 'voce')) || 'voce';
    R.bus = cleanName(ctx.opts && ctx.opts.bus) || 'voce';
    R.prevLoop = undefined;
    R.store.set({ hints: HINTS });
    R.level = { db: -Infinity, hold: -Infinity, holdT: 0 };
    R.devices = [];
    R.outputs = [];
    refreshDevices();
    const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
    if (md && md.addEventListener) {
      R.onDevChange = () => refreshDevices();
      md.addEventListener('devicechange', R.onDevChange);
    }
  },

  unmount() {
    R.session++;
    stopRecording();
    stopListening();
    recOn(false);
    closeInput();
    try { if (R.recNode) R.recNode.disconnect(); } catch { /* gone */ }
    try { if (R.sink) R.sink.disconnect(); } catch { /* gone */ }
    R.recNode = null;
    R.sink = null;
    R.recCtx = null;
    const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
    if (md && R.onDevChange) md.removeEventListener('devicechange', R.onDevChange);
    R.onDevChange = null;
    const a = audio();
    if (a && R.prevLoop !== undefined) a.setLoop(R.prevLoop);
    R.prevLoop = undefined;
    R.mounted = false;
    R.zones = [];
  },

  frame(now, dt) {
    const G = R.G;
    if (!G) return;
    G.clear();
    R.zones = [];
    const a = audio();
    const ctx = a && a.ctx;
    if (R.phase === 'conto' && ctx && R.rec && ctx.currentTime >= R.T0) R.phase = 'registro';
    const m = model();
    const w = G.w;
    const h = G.h;
    const x0 = Math.max(56, Math.round(w * 0.07));
    const x1 = w - x0;
    const top = 92;
    G.text(x0, top, `${txt('REGISTRA', 'RECORD')} · ${R.name.toUpperCase()}`, { font: 'title', size: 46, spacing: 1, baseline: 'alphabetic' });
    if (!m) {
      drawText(x0, top + 34, txt('APRI UN BRANO PER REGISTRARE SOPRA IL BEAT', 'OPEN A SONG TO RECORD OVER THE BEAT'), { color: TOKENS.grigio2 });
      return;
    }
    const s = R.store.state;
    const seconds = now ?? a?.position() ?? 0;
    const pos = Math.max(0, Math.min(m.bars - 1e-6, seconds / m.barS));
    const idle = R.phase === 'pronto' && !R.rec;
    const win = idle || !R.win ? recordWindow(s.selection, s.loop, seconds, m) : R.win;
    if (idle) R.win = win;
    drawText(x0, top + 30, `${txt('PRESA', 'TAKE')} · ${win.from}–${win.to}`, { color: R.phase === 'registro' ? TOKENS.arancio : TOKENS.testo2, spacing: 2 });

    drawSong(m, pos, win, x0, x1, top + 61);
    drawControls(x0, top + 98, x1 - x0);
    const leftBottom = drawLeft(x0, top + 146);
    const rad = Math.max(54, Math.min(112, Math.min(w, h) * 0.13, (h - 470) / 2));
    const cx = Math.min(Math.max(x0 + 460, Math.round(w * 0.64)), x1 - rad - 10);
    const cy = top + 138 + rad;
    drawLevel(cx, cy, rad, dt);
    drawCount(cx, cy + rad + 74, pos);
    drawTakes(x0, x1, Math.max(leftBottom + 26, cy + rad + 150), h - 56);
  },

  resize() {},

  pointer(e) {
    if (e.type !== 'down' && e.type !== 'dblclick') return false;
    for (const z of R.zones) {
      if (e.x >= z.x && e.x <= z.x + z.w && e.y >= z.y && e.y <= z.y + z.h) {
        if (e.type === 'down') z.fn(e);
        else if (z.take && R.phase === 'pronto' && selectedTake()) keep();
        return true;
      }
    }
    return false;
  },

  key(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const k = e.key;
    if (k === 'r' || k === 'R') { startRecording(); return true; }
    if (k === ' ' || k === 'Spacebar') {
      if (R.phase === 'preparo' || R.phase === 'conto' || R.phase === 'registro') { stopRecording(); return true; }
      if (R.phase === 'ascolto') { stopListening(); return true; }
      return false;
    }
    if (k === 'Enter' || k === '*' || k === '★') { keep(); return true; }
    if (k === 'ArrowUp') { selectTake(-1); return true; }
    if (k === 'ArrowDown') { selectTake(1); return true; }
    if (k === 'a' || k === 'A') { listen(); return true; }
    if (k === '[') { nudgeOffset(e.shiftKey ? -10 : -1); return true; }
    if (k === ']') { nudgeOffset(e.shiftKey ? 10 : 1); return true; }
    if (k === '{') { nudgeOffset(-10); return true; }
    if (k === '}') { nudgeOffset(10); return true; }
    if (k === 'm' || k === 'M') {
      const mi = midi();
      if (mi?.access) mi.arm(!mi.armed);
      else if (mi) {
        const session = R.session;
        mi.init().then(() => { if (mi.access && R.mounted && session === R.session) mi.arm(true); });
      }
      return true;
    }
    if ((k === 'Backspace' || k === 'Delete') && R.phase === 'pronto') {
      const t = selectedTake();
      if (t) {
        R.hidden.add(t.index);
        const rest = takes();
        R.sel = rest.length ? rest[rest.length - 1].index : -1;
      }
      return true;
    }
    if (k === 'Escape') {
      if (R.phase === 'preparo' || R.phase === 'conto' || R.phase === 'registro') { stopRecording(); return true; }
      if (R.phase === 'ascolto') { stopListening(); return true; }
      const actions = R.store.services.actions;
      if (actions) actions.openView('tela');
      return true;
    }
    return false;
  },

  query(text) {
    const t = String(text || '').trim();
    if (!t) return false;
    const bus = /^bus\s+(.+)$/i.exec(t);
    if (bus) {
      R.bus = cleanName(bus[1]) || 'voce';
      toast(`${txt('Bus della registrazione', 'Recording bus')}: ${R.bus}`);
      return true;
    }
    const name = cleanName(t);
    if (!name) return false;
    R.name = name;
    lsSet(LS_NAME, name);
    return true;
  },
};

export default view;
