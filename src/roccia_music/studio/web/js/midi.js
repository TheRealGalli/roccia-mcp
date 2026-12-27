// Web MIDI. Keep the controller session local and append one undoable part per track on stop.
import { onProjectChange } from './store.js';
import { installMidiPanel } from './midi-panel.js';

const LS_OFF = 'roccia.midi.spenti';
const LS_CC = 'roccia.midi.cc';
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const round = x => Math.round(x * 1000) / 1000;
const strength = x => clamp(Number(x) || 0, 0, 1);
const learnable = cc => Number.isInteger(cc) && cc >= 0 && cc < 120 && cc !== 64;
const targets = ['quantize', 'velocity'];
const matches = (a, b) => a && a.input === b.input && a.channel === b.channel && a.controller === b.controller;
const drumRoles = new Set(['kick', 'snare', 'hat_closed', 'hat_open', 'clap', 'tom', 'perc']);
const melodic = t => Number.isFinite(t?.root_midi) && t.bus !== 'drums' && !drumRoles.has(t.role);

/** Song seconds → sixteenths. Strength 0 keeps timing, 1 snaps fully. */
export function quantizeHit(t, stepS, quantize = true, loop = null) {
  const pos = Math.max(0, t / stepS);
  let q = round(pos + (Math.round(pos) - pos) * strength(quantize));
  if (Array.isArray(loop) && loop[1] > loop[0]) {
    const a = loop[0] * 16;
    const b = loop[1] * 16;
    if (q >= b && q < b + 1) q -= b - a;
  }
  const bar = Math.floor(q / 16);
  return { bar, step: round(q - bar * 16) };
}

/** Dedupe by pitch for instruments and by cell for drums (including tuned drums). */
export function collectHits(notes, { stepS, quantize = true, bars = Infinity, loop = null,
  pitched = () => false, polyphonic = pitched, accept = () => true }) {
  const byTrack = new Map();
  for (const n of notes || []) {
    if (!n || !accept(n.track)) continue;
    let { bar, step } = quantizeHit(n.t, stepS, n.quantize ?? quantize, loop);
    // Keep an attack played inside the last sixteenth even when a full snap
    // would move it past the arrangement. Preserve its timing at this edge.
    if (bar === bars && bars > 0 && n.t < bars * 16 * stepS) {
      bar = bars - 1;
      step = Math.min(15.999, round(n.t / stepS - bar * 16));
    }
    if (bar < 0 || bar >= bars) continue;
    const vel = clamp(Math.round((n.vel ?? 1) * 100) / 100, 0.05, 1);
    const hit = [bar, step, vel];
    const tuned = pitched(n.track) && Number.isFinite(n.note);
    const chord = tuned && polyphonic(n.track);
    if (tuned) hit.push(n.note);
    if (chord && Number.isFinite(n.duration)) hit.push(Math.max(0.001, round(n.duration / stepS)));
    if (!byTrack.has(n.track)) byTrack.set(n.track, new Map());
    const m = byTrack.get(n.track);
    const k = [bar, step, chord ? n.note : ''].join(':');
    if (!m.has(k) || m.get(k)[2] < vel) m.set(k, hit);
  }
  const out = new Map();
  for (const [id, m] of byTrack) {
    out.set(id, [...m.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  }
  return out;
}

function appendParts(arr, groups, polyphonic = () => false) {
  const out = typeof structuredClone === 'function' ? structuredClone(arr) : JSON.parse(JSON.stringify(arr));
  for (const t of out.tracks || []) {
    const hits = groups.get(t.id);
    if (!hits?.length || t.stem != null || t.sound == null) continue;
    const part = { hits: hits.map(h => h.slice()) };
    if (polyphonic(t.id)) part.choke = false;
    t.parts = [...(t.parts || []), part];
  }
  return out;
}

export function addHitsPart(arr, trackId, hits) {
  return appendParts(arr, new Map([[trackId, hits]]));
}

export function createMidi(store) {
  const M = {
    available: false, nota: null, access: null, inputs: [], last: null,
    armed: false, quantize: 1, velocity: 1, bendRange: 2, pending: [],
    learning: null, mappings: {}, problem: null, added: 0,
  };
  const ports = new Map();
  let off = new Set();
  let warnedNoTrack = false;
  let initPromise = null;
  let take = null;
  const refresh = () => store.emit('midiChange', M);
  const trackOf = id => store.state.model?.byId?.get(id) || store.state.model?.tracks?.find(t => t.id === id);
  const polyphonic = id => melodic(trackOf(id));

  try {
    off = new Set(JSON.parse(localStorage.getItem(LS_OFF) || '[]'));
    const saved = JSON.parse(localStorage.getItem(LS_CC) || '{}');
    for (const target of targets) {
      const cc = saved?.[target];
      if (typeof cc?.input === 'string' && Number.isInteger(cc.channel) && cc.channel >= 1 &&
          cc.channel <= 16 && learnable(cc.controller)) M.mappings[target] = cc;
    }
  } catch { /* optional storage */ }

  // AudioContext time is monotonic even across loop boundaries and transport stops.
  function clock(timeStamp) {
    const audio = store.services.audio;
    const lag = timeStamp && typeof performance !== 'undefined' ?
      clamp((performance.now() - timeStamp) / 1000, 0, .5) : 0;
    const t = audio?.position?.() ?? 0;
    return { position: t - lag, now: (audio?.ctx?.currentTime ?? t) - lag };
  }

  function lane(input, channel) {
    if (!ports.has(input)) ports.set(input, new Map());
    const channels = ports.get(input);
    if (!channels.has(channel)) channels.set(channel, { keys: new Map(), sustain: false, bend: 0 });
    return channels.get(channel);
  }

  function release(l, note, timeStamp) {
    const key = l.keys.get(note);
    if (!key) return;
    l.keys.delete(note);
    key.released = true;
    key.release?.();
    if (key.hit) key.hit.duration = Math.max(0, clock(timeStamp).now - key.start);
  }

  function lift(l, timeStamp, all = false) {
    l.sustain = false;
    for (const [note, key] of l.keys) if (all || key.up) release(l, note, timeStamp);
  }

  function clearPort(input) {
    for (const l of ports.get(input)?.values() || []) lift(l, null, true);
    ports.delete(input);
  }

  function bind() {
    if (!M.access) return;
    const list = [];
    M.access.inputs.forEach(inp => {
      const attivo = !off.has(inp.id) && inp.state !== 'disconnected';
      inp.onmidimessage = attivo ? e => onMessage(e, inp.id) : null;
      if (inp.state !== 'disconnected') list.push({ id: inp.id, nome: inp.name || 'Controller MIDI', attivo });
    });
    for (const id of ports.keys()) if (!list.some(i => i.id === id && i.attivo)) clearPort(id);
    M.inputs = list;
    if (!list.some(i => i.attivo)) {
      M.learning = null;
      if (M.armed) {
        M.arm(false);
        store.emit('toast', { testo: 'Nessun ingresso attivo. Registrazione MIDI disarmata.', tipo: 'info' });
      }
    }
    refresh();
  }

  function saveMappings() {
    try { localStorage.setItem(LS_CC, JSON.stringify(M.mappings)); } catch { /* session only */ }
    refresh();
  }

  M.learn = target => {
    M.learning = targets.includes(target) ? target : null;
    refresh();
  };
  M.forget = target => {
    delete M.mappings[target];
    M.learning = null;
    saveMappings();
  };

  function control(input, channel, controller, value, timeStamp) {
    const cc = { input, channel, controller };
    // A temporary mapping in the automation editor takes priority over a saved assignment.
    const message = { ...cc, value, timeStamp };
    store.emit('midiCC', message);
    if (message.handled && learnable(controller)) return;
    const l = lane(input, channel);
    if (controller === 64) {
      if (value >= 64) l.sustain = true;
      else lift(l, timeStamp);
    } else if (controller === 120 || controller === 123) lift(l, timeStamp, true);
    else if (controller === 121) {
      l.bend = 0;
      lift(l, timeStamp);
    } else if (learnable(controller)) {
      const target = targets.find(t => matches(M.mappings[t], cc));
      if (M.learning) {
        if (target) delete M.mappings[target];
        M.mappings[M.learning] = cc;
        M.learning = null;
        saveMappings();
      } else if (target === 'quantize') M.setQuantize(value / 127);
      else if (target === 'velocity') M.setVelocity(.5 + value / 127);
    }
  }

  function onMessage(e, input) {
    const d = e.data;
    if (!d || d.length < 3) return;
    const cmd = d[0] & 0xf0;
    const ch = (d[0] & 0xf) + 1;
    if (cmd === 0x90 && d[2] > 0) M.noteOn(d[1], d[2], e.timeStamp, ch, input);
    else if (cmd === 0x80 || cmd === 0x90) M.noteOff(d[1], e.timeStamp, ch, input);
    else if (cmd === 0xb0) control(input, ch, d[1], d[2], e.timeStamp);
    else if (cmd === 0xe0) {
      const bend = (d[2] << 7) + d[1] - 8192;
      lane(input, ch).bend = bend / (bend < 0 ? 8192 : 8191);
    }
  }

  M.init = function init() {
    if (initPromise) return initPromise;
    const nav = globalThis.navigator;
    if (!nav?.requestMIDIAccess) {
      M.nota = 'MIDI non disponibile. Apri lo Studio in Chrome o Edge su localhost o HTTPS.';
      return Promise.resolve(M);
    }
    initPromise = Promise.resolve().then(() => nav.requestMIDIAccess({ sysex: false })).then(
      acc => {
        M.access = acc;
        M.available = true;
        M.nota = null;
        acc.onstatechange = bind;
        bind();
        return M;
      },
      err => {
        M.nota = ['SecurityError', 'NotAllowedError'].includes(err?.name)
          ? 'Accesso MIDI negato. Consenti MIDI nelle impostazioni del sito, poi riprova.'
          : 'Connessione MIDI non riuscita. Ricollega il controller e riprova.';
        initPromise = null;
        return M;
      },
    );
    return initPromise;
  };

  M.toggleInput = function toggleInput(id) {
    if (off.has(id)) off.delete(id); else off.add(id);
    try { localStorage.setItem(LS_OFF, JSON.stringify([...off])); } catch { /* storage blocked */ }
    bind();
  };

  M.noteOn = function noteOn(note, vel127 = 100, timeStamp = null, channel = 1, input = '') {
    if (!vel127) return M.noteOff(note, timeStamp, channel, input);
    const id = store.state.selection?.tracks?.[0];
    const track = trackOf(id);
    const audio = store.services.audio;
    if (store.state.voiceRec) return;
    if (!track || track.kind === 'stem') {
      if (!warnedNoTrack) {
        warnedNoTrack = true;
        store.emit('toast', { testo: 'MIDI · scegli una traccia strumento', tipo: 'info' });
      }
      return;
    }
    warnedNoTrack = false;
    const l = lane(input, channel);
    release(l, note, timeStamp);
    const vel = clamp(vel127 / 127 * M.velocity, 0, 1);
    // Arrangement pitches can be fractional. A bend is sampled at attack only.
    const pitch = melodic(track) ? round(clamp(note + l.bend * M.bendRange, 0, 127)) : note;
    const { now, position } = clock(timeStamp);
    const key = melodic(track) ? { start: now, released: false } : null;
    if (key) l.keys.set(note, key);
    audio?.playHit(id, vel, pitch, key);
    M.last = { note: pitch, vel, channel, track: id, quando: globalThis.performance?.now() ?? Date.now() };
    if (M.armed && store.state.playing && store.state.version !== 'live' && audio) {
      if (!M.pending.length) take = { song: store.state.project?.p, version: store.state.version };
      const hit = { track: id, t: position, vel, note: pitch, quantize: M.quantize };
      M.pending.push(hit);
      if (key) key.hit = hit;
    }
    store.emit('midiNote', M.last);
  };

  M.noteOff = function noteOff(note, timeStamp = null, channel = 1, input = '') {
    const l = ports.get(input)?.get(channel);
    const key = l?.keys.get(note);
    if (!key) return;
    if (l.sustain) key.up = true;
    else release(l, note, timeStamp);
  };

  M.arm = function arm(on) {
    const was = M.armed;
    M.armed = !!on && !M.problem && store.state.version !== 'live' && !store.state.voiceRec;
    if (M.armed) M.added = 0;
    if (was && !M.armed) M.commit();
    refresh();
    return M.armed;
  };

  M.setQuantize = amount => { M.quantize = strength(amount); refresh(); };
  M.setVelocity = amount => { M.velocity = clamp(Number(amount) || 1, .5, 1.5); refresh(); };
  M.setBendRange = semis => { M.bendRange = clamp(Number(semis) || 0, 0, 12); refresh(); };

  M.commit = function commit() {
    if (!M.pending.length) return 0;
    // A single store patch can notify a transport stop before the new project/version.
    if (take && (take.song !== store.state.project?.p || take.version !== store.state.version)) {
      reset();
      return 0;
    }
    for (const channels of ports.values()) for (const l of channels.values()) {
      for (const [note, key] of l.keys) if (key.hit) release(l, note);
    }
    const model = store.state.model;
    const actions = store.services.actions;
    function retain(reason) {
      M.armed = false;
      M.problem = reason + ' Presa in memoria. Riprova da MIDI (⇧M).';
      store.emit('toast', { testo: M.problem, tipo: 'errore' });
      refresh();
      return 0;
    }
    if (!model || !actions || store.state.version === 'live') return retain('Brano non modificabile.');
    if (M.pending.some(n => trackOf(n.track)?.kind !== 'sound')) {
      return retain('Manca una traccia suonata. Ripristinala con Annulla.');
    }
    const groups = collectHits(M.pending, {
      stepS: model.stepS || model.barS / 16, quantize: M.quantize, bars: model.bars, loop: store.state.loop,
      pitched: id => Number.isFinite(trackOf(id)?.root_midi), polyphonic,
    });
    if (!groups.size) return retain('Le note cadono fuori dal brano.');
    const ids = [...groups.keys()];
    const n = [...groups.values()].reduce((s, h) => s + h.length, 0);
    try {
      const result = actions.apply(ids.join(', ') + ' · MIDI dal vivo', arr => appendParts(arr, groups, polyphonic));
      if (result === null) return retain('Non è stato possibile inserire le note.');
    } catch (e) {
      return retain(e?.message || 'Non è stato possibile inserire le note.');
    }
    M.pending = [];
    M.problem = null;
    M.added = n;
    take = null;
    refresh();
    store.emit('toast', { testo: (n === 1 ? 'Una nota MIDI aggiunta' : n + ' note MIDI aggiunte') +
      ' · Salva una versione per conservarle.', tipo: 'ok' });
    return n;
  };

  M.discard = () => {
    if (!M.problem) return;
    M.pending = [];
    take = null;
    M.problem = null;
    refresh();
  };

  function reset() {
    M.pending = [];
    take = null;
    M.problem = null;
    M.last = null;
    M.added = 0;
    M.armed = false;
    M.learning = null;
    for (const id of ports.keys()) clearPort(id);
    refresh();
  }
  onProjectChange(store, reset);
  store.on('version', reset);
  store.on('playing', playing => {
    if (playing && M.armed) M.added = 0;
    if (!playing && !M.problem) M.commit();
  });
  store.on('voiceRec', rec => { if (rec && M.armed) M.arm(false); });
  store.on('view', view => { if (!['tela', 'registra'].includes(view) && M.armed) M.arm(false); });

  // No permission prompt until the user presses Attiva MIDI.
  try {
    const nav = globalThis.navigator;
    if (nav?.permissions?.query && nav.requestMIDIAccess) {
      nav.permissions.query({ name: 'midi' }).then(st => { if (st?.state === 'granted') M.init(); }, () => {});
    }
  } catch { /* permissions API without MIDI */ }

  installMidiPanel(store, M);
  if (!store.services.midi) store.services.midi = M;
  return M;
}

export default createMidi;
