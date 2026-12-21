// Roccia Studio (D): MIDI controllers → store.services.midi (contract §7.6).
// Note-on plays the selected track through audio.playHit; armed during playback, every note-on becomes a hit
// (quantized to the sixteenth by default) and when the playback stops the notes are written as ONE new hits part per
// track, so the parts Claude wrote stay as they are. Sustain and note-off are ignored (the sampler plays one-shots).
// Nothing runs at import time; Web MIDI is requested only by midi.init() (Chrome asks the user's permission).

const LS_OFF = 'roccia.midi.spenti';

// ------------------------------------------------------------------ pure helpers (node-tested)

/**
 * Song seconds → {bar, step}. quantize: nearest sixteenth; off: the fractional step (3 decimals).
 * loop = [fromBar, toBar]: a note played just before the loop start (rounded onto toBar) wraps to fromBar.
 */
export function quantizeHit(t, stepS, quantize = true, loop = null) {
  let q = Math.max(0, t / stepS);
  q = quantize ? Math.round(q) : Math.round(q * 1000) / 1000;
  if (Array.isArray(loop) && loop[1] > loop[0]) {
    const a = loop[0] * 16;
    const b = loop[1] * 16;
    if (q >= b && q < b + 1) q -= b - a;
  }
  const bar = Math.floor(q / 16 + 1e-9);
  const step = Math.round((q - bar * 16) * 1000) / 1000;
  return { bar, step };
}

/**
 * Recorded notes [{track, t, vel, note}] → Map(trackId → hits [[bar, step, vel] or [bar, step, vel, note]]).
 * pitched(id): keep the note (the track's sound has a root_midi). bars: hits at or after it are dropped.
 * Same track/bar/step twice: the louder one stays.
 */
export function collectHits(notes, { stepS, quantize = true, bars = Infinity, loop = null, pitched = () => false, accept = () => true }) {
  const byTrack = new Map();
  for (const n of notes || []) {
    if (!n || !accept(n.track)) continue;
    const { bar, step } = quantizeHit(n.t, stepS, quantize, loop);
    if (bar < 0 || bar >= bars) continue;
    const vel = Math.max(0.05, Math.min(1, Math.round((n.vel ?? 1) * 100) / 100));
    const hit = pitched(n.track) && n.note != null ? [bar, step, vel, n.note] : [bar, step, vel];
    if (!byTrack.has(n.track)) byTrack.set(n.track, new Map());
    const m = byTrack.get(n.track);
    const k = `${bar}:${step}`;
    const old = m.get(k);
    if (!old || old[2] < vel) m.set(k, hit);
  }
  const out = new Map();
  for (const [id, m] of byTrack) {
    const hits = [...m.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (hits.length) out.set(id, hits);
  }
  return out;
}

/** A copy of arr with one new hits part on the sound track `trackId` (the other parts untouched). */
export function addHitsPart(arr, trackId, hits) {
  const out = typeof structuredClone === 'function' ? structuredClone(arr) : JSON.parse(JSON.stringify(arr));
  if (!hits || !hits.length) return out;
  const t = (out.tracks || []).find((x) => x.id === trackId);
  if (!t || t.stem != null || t.sound == null) return out;
  t.parts = [...(t.parts || []), { hits: hits.map((h) => h.slice()) }];
  return out;
}

// ------------------------------------------------------------------ the service

export function createMidi(store) {
  const M = {
    available: false,
    nota: null,                  // short Italian note when MIDI cannot work here
    access: null,
    inputs: [],                  // [{id, nome, attivo}]
    armed: false,
    quantize: true,
    pending: [],
    last: null,                  // {note, vel, track, quando} for the view
  };
  let off = new Set();
  let warnedNoTrack = false;
  let initPromise = null;

  try {
    off = new Set(JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(LS_OFF)) || '[]'));
  } catch { off = new Set(); }

  function trackOf(id) {
    const m = store.state.model;
    if (!m) return null;
    return (m.byId && m.byId.get(id)) || (m.tracks || []).find((t) => t.id === id) || null;
  }

  function bind() {
    const acc = M.access;
    if (!acc) return;
    const list = [];
    acc.inputs.forEach((inp) => {
      const attivo = !off.has(inp.id) && inp.state !== 'disconnected';
      inp.onmidimessage = attivo ? onMessage : null;
      if (inp.state !== 'disconnected') list.push({ id: inp.id, nome: inp.name || 'Controller MIDI', attivo });
    });
    M.inputs = list;
  }

  function onMessage(e) {
    const d = e.data;
    if (!d || d.length < 3) return;
    const cmd = d[0] & 0xf0;
    if (cmd === 0x90 && d[2] > 0) M.noteOn(d[1], d[2], e.timeStamp);
    // note-off, sustain (CC 64) and everything else: ignored
  }

  M.init = function init() {
    if (initPromise) return initPromise;
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav || typeof nav.requestMIDIAccess !== 'function') {
      M.nota = 'MIDI: usa Chrome o Edge';
      initPromise = Promise.resolve(M);
      return initPromise;
    }
    initPromise = nav.requestMIDIAccess({ sysex: false }).then(
      (acc) => {
        M.access = acc;
        M.available = true;
        M.nota = null;
        acc.onstatechange = () => bind();
        bind();
        return M;
      },
      (err) => {
        M.nota = err && err.name === 'SecurityError' ? 'MIDI: permesso negato nel browser' : 'MIDI: non disponibile';
        initPromise = null;                                  // allow a retry after the user changes the permission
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

  /** A note from a controller (or the screen): plays the selected track; armed + playing: recorded. */
  M.noteOn = function noteOn(note, vel127 = 100, timeStamp = null) {
    const id = store.state.selection && store.state.selection.tracks && store.state.selection.tracks[0];
    const audio = store.services.audio;
    if (!id || !trackOf(id)) {
      if (!warnedNoTrack) {
        warnedNoTrack = true;
        store.emit('toast', { testo: 'MIDI: scegli una traccia da suonare', tipo: 'info' });
      }
      return;
    }
    const vel = Math.max(0, Math.min(1, vel127 / 127));
    if (audio) audio.playHit(id, vel, note);
    M.last = { note, vel, track: id, quando: typeof performance !== 'undefined' ? performance.now() : Date.now() };
    if (M.armed && store.state.playing && audio) {
      let lag = 0;
      if (timeStamp && typeof performance !== 'undefined') lag = Math.max(0, Math.min(0.5, (performance.now() - timeStamp) / 1000));
      M.pending.push({ track: id, t: audio.position() - lag, vel, note });
    }
  };

  M.arm = function arm(on) {
    const was = M.armed;
    M.armed = !!on;
    if (was && !M.armed) M.commit();
    return M.armed;
  };

  M.setQuantize = function setQuantize(on) {
    M.quantize = !!on;
  };

  /** Writes the recorded notes as new hits parts (one actions.apply). */
  M.commit = function commit() {
    if (!M.pending.length) return 0;
    const notes = M.pending;
    M.pending = [];
    const model = store.state.model;
    const actions = store.services.actions;
    if (!model || !actions) return 0;
    const groups = collectHits(notes, {
      stepS: model.stepS || model.barS / 16,
      quantize: M.quantize,
      bars: model.bars,
      loop: store.state.loop,
      pitched: (id) => typeof trackOf(id)?.root_midi === 'number',
      accept: (id) => trackOf(id) && trackOf(id).kind !== 'stem',
    });
    if (!groups.size) return 0;
    const ids = [...groups.keys()];
    const n = [...groups.values()].reduce((s, h) => s + h.length, 0);
    actions.apply(`${ids.join(', ')}: suonato dal vivo`, (arr) => {
      let a = arr;
      for (const [id, hits] of groups) a = addHitsPart(a, id, hits);
      return a;
    });
    store.emit('toast', { testo: `${n === 1 ? 'Un colpo suonato' : `${n} colpi suonati`} dal vivo`, tipo: 'ok' });
    return n;
  };

  store.on('playing', (p) => {
    if (!p && M.pending.length) M.commit();
  });

  // Already allowed in this browser: connect now, without a prompt (otherwise REGISTRA asks, on purpose)
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && nav.permissions && typeof nav.permissions.query === 'function' && typeof nav.requestMIDIAccess === 'function') {
      nav.permissions.query({ name: 'midi' }).then((st) => { if (st && st.state === 'granted') M.init(); }, () => {});
    }
  } catch { /* permissions API without 'midi' */ }

  if (!store.services.midi) store.services.midi = M;
  return M;
}

export default createMidi;
