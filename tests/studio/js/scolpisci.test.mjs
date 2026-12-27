// node --test tests/studio/js/   (piece E: SCOLPISCI)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as sg from '../../../src/roccia_music/studio/web/js/scolpisci-geo.js';
import view, { _useEdit, quickControl, quickValues } from '../../../src/roccia_music/studio/web/js/scolpisci.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ------------------------------------------------------------------ Italian numbers and VALORI lines

test('fmtNum: Italian format, thousands with dots, decimals with comma, real minus', () => {
  assert.equal(sg.fmtNum(0.42, 2), '0,42');
  assert.equal(sg.fmtNum(4147), '4.147');
  assert.equal(sg.fmtNum(1234567.891, 1), '1.234.567,9');
  assert.equal(sg.fmtNum(-2), '−2');
  assert.equal(sg.fmtNum(-0.001, 1), '0,0');
  assert.equal(sg.fmtNum(null), '–');
  assert.equal(sg.fmtNumT(20, 1), '20');
  assert.equal(sg.fmtNumT(6.8, 1), '6,8');
  assert.equal(sg.fmtNumT(-1.5, 1), '−1,5');
});

test('valoreLine: PRIMA → DOPO as in the sketch', () => {
  const { val, valoreLine } = sg;
  assert.equal(valoreLine('CODA', val.coda(0.42), val.coda(0.3)), 'CODA 0,42 → 0,30 s');
  assert.equal(valoreLine('LUCE', val.luce(6800), val.luce(4100)), 'LUCE 6,8 → 4,1 kHz');
  assert.equal(valoreLine('LUCE', val.luce(null), val.luce(4100)), 'LUCE APERTA → 4,1 kHz');
  assert.equal(valoreLine('LUCE', val.luce(1200), val.luce(800)), 'LUCE 1,2 kHz → 800 Hz');
  assert.equal(valoreLine('LUCE', val.luce('curva'), val.luce(20000)), 'LUCE CURVA → 20 kHz');
  assert.equal(valoreLine('SPAZIO', val.spazio(null), val.spazio(0.25)), 'SPAZIO 0 → 25 %');
  assert.equal(valoreLine('VOLUME', val.volume(0), val.volume(-2)), 'VOLUME 0 → −2 dB');
  assert.equal(valoreLine('PAN', val.pan(0), val.pan(-0.3)), 'PAN C → S 30');
  assert.equal(valoreLine('ALTEZZA', val.nota(31), val.nota(33)), 'ALTEZZA G1 → A1');
  assert.equal(valoreLine('ALTEZZA', val.semis(0), val.semis(2)), 'ALTEZZA 0 → +2 st');
  assert.equal(valoreLine('SPORCO', val.sporco(null), val.sporco(sg.sporcoBake(0.35))), 'SPORCO 0 → 3×');
  assert.equal(valoreLine('CODA', val.coda(0.42), val.coda(0.42)), 'CODA 0,42 s');
});

test('noteName: MIDI → name (60 = C4)', () => {
  assert.equal(sg.noteName(60), 'C4');
  assert.equal(sg.noteName(31), 'G1');
  assert.equal(sg.noteName(33.03), 'A1');
  assert.equal(sg.noteName(61), 'C#4');
  assert.equal(sg.noteName(null), '—');
});

// ------------------------------------------------------------------ handle mappings

test('LUCE: log scale 300 Hz – 20 kHz, fully open removes it', () => {
  assert.equal(sg.normToHz(0), 300);
  assert.ok(near(sg.normToHz(1), 20000, 1e-6));
  assert.equal(sg.hzToNorm(null), 1);
  for (const hz of [300, 800, 2450, 6800, 20000]) assert.ok(near(sg.normToHz(sg.hzToNorm(hz)), hz, 1e-6));
  assert.ok(near(sg.normToHz(0.5), Math.sqrt(300 * 20000), 1e-6)); // geometric middle
  assert.equal(sg.luceFromNorm(1), null);
  assert.equal(sg.luceFromNorm(0.99), null);
  assert.equal(sg.luceFromNorm(0), 300);
  assert.equal(sg.luceFromNorm(0.5), 2400); // 2449 Hz rounded to 100
  assert.equal(sg.luceFromNorm(0.2), 690); // 694.9 Hz rounded to 10
  let prev = 0;
  for (let n = 0; n < 0.98; n += 0.05) {
    const hz = sg.luceFromNorm(n);
    assert.ok(hz >= prev);
    prev = hz;
  }
  assert.equal(sg.hzToNorm(50), 0);
  assert.equal(sg.hzToNorm(90000), 1);
});

test('SPAZIO, CODA, ALTEZZA mappings', () => {
  assert.equal(sg.spazioFromNorm(0), null);
  assert.equal(sg.spazioFromNorm(1), 0.6);
  assert.equal(sg.spazioFromNorm(0.5), 0.3);
  assert.equal(sg.spazioFromNorm(2), 0.6);
  assert.equal(sg.codaFromFrac(1, 0.42), null);
  assert.equal(sg.codaFromFrac(0.985, 0.42), null);
  assert.equal(sg.codaFromFrac(0, 0.42), 0.03);
  assert.equal(sg.codaFromFrac(0.5, 0.42), 0.21);
  assert.equal(sg.codaFromFrac(0.5, 4), 2);
  assert.equal(sg.codaFromFrac(0.5, 0), null);
  assert.equal(sg.semisFromDy(-24, 12), 2);
  assert.equal(sg.semisFromDy(36, 12), -3);
  assert.equal(sg.semisFromDy(-10000, 12), 24);
  assert.equal(sg.semisFromDy(3, 12), 0);
  assert.ok(near(sg.rateOf(12), 2));
  assert.ok(near(sg.rateOf(-12), 0.5));
});

test('baked handles: SPORCO saturate then bitcrush, ATTACCO multiband, ALTEZZA tune_to', () => {
  assert.equal(sg.sporcoBake(0), null);
  assert.deepEqual(sg.sporcoBake(0.35), { effetto: 'saturate', parametri: { drive: 3 } });
  assert.deepEqual(sg.sporcoBake(0.7), { effetto: 'saturate', parametri: { drive: 5 } });
  assert.deepEqual(sg.sporcoBake(0.71).effetto, 'bitcrush');
  assert.deepEqual(sg.sporcoBake(1), { effetto: 'bitcrush', parametri: { bits: 3, decimate: 10, mix: 1 } });
  assert.equal(sg.attaccoBake(0.01), null);
  assert.deepEqual(sg.attaccoBake(0.5), { effetto: 'multiband', parametri: { preset: 'ott', depth: 0.5, upward: 0 } });
  assert.equal(sg.altezzaBake(0), null);
  assert.deepEqual(sg.altezzaBake(-3), { effetto: 'tune_to', parametri: { root: 60, target: 57, keep_length: false } });
  assert.deepEqual(sg.effettoBake('altezza', 0.375), { effetto: 'pitch_shift', parametri: { semitones: -3 } });
  const n = sg.bakeName('Roccia Kick Short À!!', 'sporco', 1766230000000);
  assert.match(n, /^roccia-kick-short-a-sporco-[a-z0-9]+$/);
});

// ------------------------------------------------------------------ envelope → cloud

function decay(sr, seconds, hz) {
  const n = Math.round(sr * seconds);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * hz * i) / sr) * Math.exp((-6 * i) / n);
  return x;
}

test('envelopeColumns: peak, rms and brightness per column', () => {
  const x = decay(48000, 0.5, 100);
  const cols = sg.envelopeColumns(x, 160);
  assert.equal(cols.length, 160);
  assert.ok(cols[2].peak > cols[80].peak && cols[80].peak > cols[159].peak);
  assert.ok(cols[0].rms > 0 && cols[0].rms <= cols[0].peak);
  const bright = sg.envelopeColumns(decay(48000, 0.5, 6000), 160);
  assert.ok(bright[10].zcr > cols[10].zcr * 10);
  assert.ok(near(sg.brightHz(bright[10].zcr, 48000), 6000, 600));
  assert.deepEqual(sg.envelopeColumns(new Float32Array(0), 160), []);
  const strided = sg.envelopeColumns(x, 40, 4);
  assert.equal(strided[0].zcr, null);
  assert.deepEqual(sg.envelopeRef([{ peak: 0.5, rms: 0.2 }, { peak: 0.8, rms: 0.1 }]), { peak: 0.8, rms: 0.2 });
});

test('cloudGlyphs: amplitude = spread, energy = density and size, silent = nothing, stable', () => {
  const cols = sg.envelopeColumns(decay(48000, 0.5, 100), 120);
  const ref = sg.envelopeRef(cols);
  const g = sg.cloudGlyphs(cols, { ref, hh: 100, rowH: 10 });
  assert.ok(g.length > 100);
  const count = (c) => g.filter((x) => x.c === c).length;
  const spread = (c) => Math.max(0, ...g.filter((x) => x.c === c).map((x) => Math.abs(x.dy)));
  assert.ok(count(3) > count(110));
  assert.ok(spread(3) > spread(110));
  assert.ok(g.every((x) => Math.abs(x.dy) <= 100 && ['●', '•', '·'].includes(x.ch) && x.a > 0 && x.a <= 1));
  assert.ok(g.filter((x) => x.c === 3).some((x) => x.ch === '●'));
  assert.deepEqual(sg.cloudGlyphs(cols, { ref, hh: 100, rowH: 10 }), g); // no flicker
  assert.deepEqual(sg.cloudGlyphs([{ peak: 0, rms: 0, zcr: 0 }], { ref }), []);
  const louder = sg.cloudGlyphs(cols, { ref, hh: 100, rowH: 10, gain: 1.3 });
  assert.ok(louder.length > g.length);
});

test('applySporco: the same math as the MCP (saturate keeps the RMS, bitcrush quantizes)', () => {
  const x = decay(48000, 0.2, 200);
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const y = sg.applySporco(x, sg.sporcoBake(0.7));
  assert.ok(near(rms(y), rms(x), 1e-4));
  assert.ok(peak(y) / rms(y) < peak(x) / rms(x)); // flatter: less crest
  const b = sg.applySporco(x, { effetto: 'bitcrush', parametri: { bits: 3, decimate: 4 } });
  assert.ok(b.every((v) => near(v * 4, Math.round(v * 4))));
  assert.equal(b[1], b[0]);
  assert.equal(sg.applySporco(x, null), x);
});

// ------------------------------------------------------------------ the track: PRIMA values and transforms

function arrangement() {
  return {
    bpm: 120,
    sounds: {
      kick: { file: 'pack:core/drums/kick/k', root_midi: 33.03, role: 'kick' },
      clap: { file: 'starter:drums/clap/clap' },
    },
    tracks: [
      {
        id: 'kick', bus: 'drums', sound: 'kick', note: 31, max_s: 0.42,
        parts: [{ from: 0, to: 4, pattern16: 'x...x...x...x...' }, { hits: [[4, 0, 1], [4, 8, 1, 34]] }],
        automation: [{ type: 'lp', points: [[0, 6800]] }],
      },
      {
        id: 'clap', bus: 'drums', sound: 'clap',
        parts: [{ hits: [[0, 4, 1]], max_s: 0.2 }],
        automation: [{ type: 'lp', points: [[0, 500], [8, 9000]] }, { type: 'reverb', points: [[0, 0.3]], reverb: { room: 0.8 } }],
      },
      { id: 'pad', bus: 'music', stem: 'parts/pad.wav', parts: [{ from: 0, to: 8 }] },
    ],
  };
}

test('trackValues reads what the handles move', () => {
  const a = arrangement();
  assert.deepEqual(sg.trackValues(a, 'kick'), {
    id: 'kick', kind: 'sound', soundKey: 'kick', ref: 'pack:core/drums/kick/k', root: 33.03, note: 'varie',
    max_s: 0.42, lp: 6800, reverb: null, gain_db: 0, pan: 0,
  });
  const c = sg.trackValues(a, 'clap');
  assert.equal(c.lp, 'curva');
  assert.equal(c.reverb, 0.3);
  assert.equal(c.max_s, 0.2);
  assert.equal(c.root, null);
  assert.equal(c.note, null);
  const p = sg.trackValues(a, 'pad');
  assert.equal(p.kind, 'stem');
  assert.equal(p.ref, 'parts/pad.wav');
  assert.equal(sg.trackValues(a, 'nope'), null);
});

test('transposeTrack moves every note the track plays, input untouched', () => {
  const a = arrangement();
  const b = sg.transposeTrack(a, 'kick', 2, 33.03);
  const t = b.tracks[0];
  assert.equal(t.note, 33);
  assert.deepEqual(t.parts[1].hits, [[4, 0, 1], [4, 8, 1, 36]]);
  assert.equal(a.tracks[0].note, 31); // input untouched
  // hits without any note fall back to the root: the track gets root + k
  const c = { sounds: { s: { file: 'x', root_midi: 40 } }, tracks: [{ id: 's', sound: 's', parts: [{ hits: [[0, 0, 1]] }] }] };
  assert.equal(sg.transposeTrack(c, 's', -3, 40).tracks[0].note, 37);
  assert.deepEqual(sg.trackNotes(c.tracks[0]), { notes: [], fallsBack: true });
});

test('setPartsField and restoreTrack', () => {
  const a = arrangement();
  const b = sg.setPartsField(a, 'clap', 'max_s', 0.1);
  assert.equal(b.tracks[1].parts[0].max_s, 0.1);
  assert.equal(sg.setPartsField(a, 'clap', 'max_s', null).tracks[1].parts[0].max_s, undefined);
  assert.equal(sg.setPartsField(a, 'kick', 'max_s', 0.1).tracks[0].parts[0].max_s, undefined); // only where present
  // a baked sound under a new key, then back to PRIMA
  const prima = clone(a.tracks[0]);
  const primaSound = clone(a.sounds.kick);
  const c = clone(a);
  c.sounds.kick_baked = { file: 'parts/kick-sporco.wav', root_midi: 33.03 };
  c.tracks[0].sound = 'kick_baked';
  c.tracks[0].note = 36;
  const r = sg.restoreTrack(c, prima, primaSound);
  assert.deepEqual(r.tracks[0], prima);
  assert.equal(r.sounds.kick_baked, undefined);
  assert.deepEqual(r.sounds.kick, primaSound);
});

test('layout and halo: rails outside the cloud, the halo grows with the send', () => {
  const L = sg.scolpisciLayout(1400, 900, {});
  assert.ok(L.sporcoX < L.x0 && L.x0 < L.x1 && L.x1 < L.luceX && L.luceX < L.valoriX);
  assert.ok(L.cy - L.hh > L.titleY + 30 && L.wordsY > L.axisY);
  assert.equal(sg.haloScale(0), 1);
  assert.ok(near(sg.haloScale(0.6), 1.4));
  const rx = (L.x1 - L.x0) / 2 + 36;
  assert.ok(near(sg.haloDist(L.cx + rx, L.cy, L), 1));
  assert.equal(sg.spazioFromPoint(L.cx + rx, L.cy, L), null);
  assert.equal(sg.spazioFromPoint(L.cx + rx * 1.2, L.cy, L), 0.3);
  assert.equal(sg.spazioFromPoint(L.cx + rx * 3, L.cy, L), 0.6);
});

// ------------------------------------------------------------------ the view, with fakes (no DOM)

function fakeG(w = 1400, h = 900) {
  const G = { w, h, texts: [], glyphs: 0 };
  G.clear = () => {
    G.texts = [];
    G.glyphs = G.lines = 0;
    G.strokes = [];
  };
  G.glyph = () => G.glyphs++;
  G.hit = () => G.glyphs++;
  G.text = (x, y, s) => (G.texts.push(String(s)), String(s).length * 7);
  G.line = (...line) => { G.lines++; G.strokes.push(line); };
  G.rect = G.ring = () => {};
  G.measure = (s) => String(s).length * 7;
  return G;
}

const fakeEdit = {
  setTrackParam(arr, id, k, v) {
    const a = clone(arr);
    const t = a.tracks.find((x) => x.id === id);
    t[k] = v;
    return a;
  },
  setAutomationConst(arr, id, type, v) {
    const a = clone(arr);
    const t = a.tracks.find((x) => x.id === id);
    t.automation = (t.automation || []).filter((x) => x.type !== type);
    if (v != null) t.automation.push({ type, points: [[0, v]] });
    return a;
  },
  setSound(arr, id, ref, { root_midi }) {
    const a = clone(arr);
    const t = a.tracks.find((x) => x.id === id);
    a.sounds[t.sound] = { ...a.sounds[t.sound], file: ref, root_midi };
    return a;
  },
};

function setup({ selected = ['kick'], scolpisci = true } = {}) {
  store._reset();
  const log = { apply: [], live: [], hits: [], sculpt: [], ask: [], mode: [], views: [], toasts: [], registro: [] };
  const sr = 48000;
  const data = decay(sr, 0.5, 120);
  store.services.audio = {
    sample: async (ref) => ({ numberOfChannels: 1, getChannelData: () => data, sampleRate: sr, duration: data.length / sr, ref }),
    setLive: (id, p) => log.live.push([id, p]),
    playHit: (...a) => log.hits.push(a),
    setMode: (m) => {
      log.mode.push(m);
      store.set({ mode: m });
    },
  };
  store.services.api = {
    sculpt: async (p, o) => {
      log.sculpt.push([p, o]);
      return { id: 'j1', tipo: 'scolpisci', stato: 'in coda' };
    },
    jobs: async () => ({ lavori: store.state.jobs }),
    log: async (e) => {
      log.registro.push(e);
      return { ok: true };
    },
  };
  store.services.actions = {
    apply(label, fn) {
      log.apply.push(label);
      store.set({ model: { arr: fn(clone(store.state.model.arr)), tracks: [], barS: 2 } });
    },
    ask: (t, c) => log.ask.push([t, c]),
    openView: (id) => log.views.push(id),
    toast: (t) => log.toasts.push(t),
  };
  store.set({
    caps: { libreria: true, scolpisci },
    model: { arr: arrangement(), tracks: [], barS: 2 },
    project: { p: 'progetti/x' },
    selection: { tracks: selected, bars: null, cell: null },
  });
  _useEdit(fakeEdit);
  return { G: fakeG(), log };
}

test('view: exports the contract interface and imports in node', () => {
  assert.equal(view.id, 'scolpisci');
  assert.equal(view.nome, 'SCOLPISCI');
  assert.equal(view.tasto, '2');
  for (const k of ['mount', 'unmount', 'frame', 'resize', 'pointer', 'key', 'query']) assert.equal(typeof view[k], 'function');
});

test('view: no selection opens the live mix geometry without an edit', async () => {
  const { G } = setup({ selected: [] });
  store.set({ model: buildModel(arrangement()) });
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  assert.ok(G.texts.some(s=>/STIMA IN PAUSA|PROFILO/.test(s)));
  assert.ok(G.texts.includes('BASSI'));
  const thread=G.strokes.filter(line=>['#ff9a54','#ffd197','#cbe9ff','#68baff'].includes(line[4]));
  assert.equal(thread.length,24);
  assert.ok(thread.every(([,y,,end])=>y===thread[0][1] && end===y));
  assert.ok(G.glyphs>=24);
  store.set({ playing: true });
  view.frame(0.4, 0.016);
  assert.ok(G.texts.some(s=>s.includes('STIMA LIVE')));
  view.unmount();
});

test('view: LUCE stays live until Tab, double click only discards the next preview', async () => {
  const { G, log } = setup();
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  assert.match(store.state.hints, /TRASCINA LA FORMA/);
  await tick();
  view.frame(null, 0.016);
  assert.ok(G.texts.includes('SCOLPISCI · CASSA'));
  assert.ok(G.texts.includes('K · CORE'));
  assert.ok(G.texts.includes('VALORI'));
  assert.ok(G.texts.includes('LUCE 6,8 kHz'));
  assert.ok(G.texts.includes('CODA 0,42 s'));
  assert.ok(G.glyphs > 200);

  const L = sg.scolpisciLayout(G.w, G.h, {});
  // a click on the LUCE rail, then a drag down: darker
  view.pointer({ type: 'down', x: L.luceX, y: L.cy, button: 0 });
  view.pointer({ type: 'move', x: L.luceX, y: L.cy + L.hh * 0.5 });
  const live = log.live.at(-1);
  assert.equal(live[0], 'kick');
  assert.equal(live[1].lp, sg.luceFromNorm(0.25));
  assert.equal(log.hits.length > 0, true); // stopped: one hit so the gesture is heard
  view.frame(null, 0.016);
  assert.ok(G.texts.includes('LUCE 6,8 kHz → 860 Hz'));
  view.pointer({ type: 'up', x: L.luceX, y: L.cy + L.hh * 0.5 });
  await tick();
  assert.deepEqual(log.apply, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  assert.equal(log.live.at(-1)[1].lp, 860);
  assert.equal(view.key({ key: 'Tab' }), true);
  await tick();
  assert.equal(log.apply.length, 1);
  assert.deepEqual(store.state.model.arr.tracks[0].automation, [{ type: 'lp', points: [[0, 860]] }]);
  assert.equal(log.live.at(-1)[1], null); // the live override is cleared once applied
  assert.equal(log.live.at(-2)[1].semis, 0); // setLive merges: every key is sent

  const kept = clone(store.state.model.arr);
  // CODA: drag the tail handle shorter
  const span = 0.5 * 2.05; // two notes on this kick: shown at the sample's own speed
  const xOf = (t) => L.x0 + (t / span) * (L.x1 - L.x0);
  view.pointer({ type: 'down', x: xOf(0.42), y: L.axisY, button: 0 });
  view.pointer({ type: 'move', x: xOf(0.3), y: L.axisY });
  view.pointer({ type: 'up', x: xOf(0.3), y: L.axisY });
  await tick();
  assert.equal(log.apply.length, 1);
  assert.ok(log.live.at(-1)[1].max_s < kept.tracks[0].max_s);
  assert.deepEqual(store.state.model.arr, kept);
  for (let i = 0; i < 2; i++) {
    // Cancel CODA, then repeat when idle. Neither action can undo the kept LUCE.
    view.pointer({ type: 'dblclick', x: L.cx, y: L.cy });
    await tick();
    assert.equal(log.apply.length, 1);
    assert.deepEqual(store.state.model.arr, kept);
    assert.equal(log.live.at(-1)[1], null);
  }
  view.unmount();
});

test('view: drag and arrows share one preview, no debounce commit, Enter keeps all changes', async () => {
  const { G, log } = setup();
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  const L = sg.scolpisciLayout(G.w, G.h, {});
  store.set({ playing: true, mode: 'render' });
  view.pointer({ type: 'down', x: L.x0 + 30, y: L.cy, button: 0, shift: true });
  view.pointer({ type: 'move', x: L.x0 + 30, y: L.cy - 10 });
  view.pointer({ type: 'move', x: L.x0 + 30, y: L.cy - 20 });
  assert.deepEqual(log.mode, []); // setLive owns the temporary switch
  assert.equal(log.live.at(-1)[1].semis, 2);
  view.pointer({ type: 'up', x: L.x0 + 30, y: L.cy - 20 });
  await tick();
  assert.deepEqual(log.apply, []);
  assert.deepEqual(store.state.model.arr, arrangement());

  assert.equal(view.key({ key: 'ArrowDown' }), true);
  assert.equal(view.key({ key: 'ArrowLeft', shiftKey: true }), true);
  await tick(650);
  assert.deepEqual(log.apply, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  assert.equal(log.live.at(-1)[1].semis, 2);
  assert.equal(log.live.at(-1)[1].gain_db, -1);
  assert.equal(log.live.at(-1)[1].pan, -0.3);
  assert.equal(view.key({ key: 'Enter' }), true);
  await tick();
  assert.equal(log.apply.length, 1);
  const t = store.state.model.arr.tracks[0];
  assert.equal(t.note, 33);
  assert.deepEqual(t.parts[1].hits[1], [4, 8, 1, 36]);
  assert.equal(store.state.model.arr.tracks[0].gain_db, -1);
  assert.equal(store.state.model.arr.tracks[0].pan, -0.3);
  view.unmount();
});

test('view: SPORCO and live macros are kept together only after the bake succeeds', async () => {
  const { G, log } = setup();
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  const L = sg.scolpisciLayout(G.w, G.h, {});
  view.pointer({ type: 'down', x: L.sporcoX, y: L.cy + L.hh * 0.3, button: 0 }); // n = 0.35
  view.pointer({ type: 'up', x: L.sporcoX, y: L.cy + L.hh * 0.3 });
  await tick();
  quickControl('gain_db', -4, true);
  quickControl('pan', 0.25, true);
  assert.deepEqual(log.apply, []);
  assert.deepEqual(log.sculpt, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  view.frame(null, 0.016);
  assert.ok(G.texts.includes('SPORCO 0 → 3×'));
  assert.equal(view.key({ key: 'Enter' }), true);
  await tick();
  assert.equal(log.sculpt.length, 1);
  assert.deepEqual(log.apply, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  const [p, o] = log.sculpt[0];
  assert.equal(p, 'progetti/x');
  assert.equal(o.ref, 'pack:core/drums/kick/k');
  assert.equal(o.effetto, 'saturate');
  assert.deepEqual(o.parametri, { drive: 3 });
  assert.match(o.nome, /^k-sporco-/);
  store.set({ jobs: [{ id: 'j1', tipo: 'scolpisci', stato: 'fatto', risultato: { file: 'parts/k-sporco.wav' } }] });
  await tick();
  assert.equal(log.apply.length, 1);
  assert.equal(store.state.model.arr.tracks[0].gain_db, -4);
  assert.equal(store.state.model.arr.tracks[0].pan, 0.25);
  assert.deepEqual(store.state.model.arr.sounds.kick, { file: 'parts/k-sporco.wav', root_midi: 33.03, role: 'kick' });
  await tick();
  assert.deepEqual(log.registro, [{
    azione: 'scolpisci', progetto: 'progetti/x', traccia: 'kick', da: 'pack:core/drums/kick/k', file: 'parts/k-sporco.wav',
    effetto: 'saturate', parametri: { drive: 3 },
  }]);
  view.unmount();
});

test('view: without the MCP no baked handles; ⌘K goes to Claude with the track', async () => {
  const { G, log } = setup({ scolpisci: false });
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  assert.ok(!G.texts.includes('SPORCO'));
  assert.ok(G.texts.includes('LUCE ↕'));
  assert.equal(view.query('più corta e più scura'), true);
  assert.deepEqual(log.ask[0], ['più corta e più scura', { tracce: ['kick'], vista: 'scolpisci' }]);
  store.set({ requests: [{ id: 'r1', creata: '2026-12-20T15:00:00', testo: 'più corta e più scura', contesto: { tracce: ['kick'] }, stato: 'aperta' }] });
  view.frame(null, 0.016);
  assert.ok(G.texts.includes('«più corta e più scura» · RICHIESTA IN ATTESA'));
  assert.equal(view.key({ key: 'Escape' }), true);
  assert.deepEqual(log.views, ['tela']);
  view.unmount();
});

import { edit, buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { soundPlan } from '../../../src/roccia_music/studio/web/js/selezione-suono.js';

test('single note is split only on confirmation and double click preserves kept edits', async () => {
  const { G, log } = setup();
  _useEdit(edit);
  const cell = { track: 'kick', bar: 4, step: 8 };
  const original = buildModel(arrangement());
  const updates = [];
  store.services.audio.update = model => updates.push(model);
  store.services.actions.select = selection => store.set({ selection });
  store.set({ model: original, selection: { scope: 'colpo', tracks: ['kick'], hits: [cell], cell } });
  view.mount({ G, store, opts: {} });
  await tick();
  view.frame(null, 0.016);
  const L = sg.scolpisciLayout(G.w, G.h, {});
  const drag = () => {
    view.pointer({ type: 'down', x: L.x0 + 30, y: L.cy, button: 0, shift: true });
    view.pointer({ type: 'move', x: L.x0 + 30, y: L.cy - 20 });
  };
  drag();
  assert.equal(updates.at(-1).byId.get('kick-2').events[0].note, 34);
  assert.equal(log.live.at(-1)[0], 'kick-2');
  assert.equal(log.hits.at(-1)[2], 34);
  assert.equal(store.state.model, original);
  view.key({ key: 'Escape' });
  assert.equal(updates.at(-1), original);
  assert.equal(log.apply.length, 0);
  drag();
  view.pointer({ type: 'up' });
  await tick();
  assert.equal(log.apply.length, 0);
  assert.equal(store.state.model, original);
  assert.equal(store.state.selection.cell.track, 'kick');
  assert.equal(view.key({ key: 'Tab' }), true);
  await tick();
  assert.equal(log.apply.length, 1);
  assert.equal(store.state.selection.cell.track, 'kick-2');
  assert.equal(store.state.selection.hits[0].track, 'kick-2');
  assert.deepEqual(store.state.model.arr.tracks[1].parts[0].hits, [[4, 8, 1, 36]]);
  assert.deepEqual(store.state.model.arr.tracks[0].parts[1].hits, [[4, 0, 1]]);
  drag();
  view.pointer({ type: 'up' });
  await tick();
  assert.equal(log.apply.length, 1);
  assert.deepEqual(store.state.model.arr.tracks[1].parts[0].hits, [[4, 8, 1, 36]]);
  assert.equal(view.key({ key: 'Enter' }), true);
  await tick();
  assert.equal(store.state.model.arr.tracks.length, 4);
  assert.deepEqual(store.state.model.arr.tracks[1].parts[0].hits, [[4, 8, 1, 38]]);
  view.pointer({ type: 'dblclick' });
  await tick();
  assert.equal(log.apply.length, 2);
  assert.deepEqual(store.state.model.arr.tracks[1].parts[0].hits, [[4, 8, 1, 38]]);
  view.unmount();
});

test('zone expands pattern cells, whole rows stay together, empty cells never edit a whole row', () => {
  const arr = arrangement();
  const tracks = ['kick', 'clap'];
  const plan = soundPlan(arr, 'kick', { tracks, scope: 'zona', bars: [1, 2] });
  assert.deepEqual(plan.ids, ['kick-2']);
  assert.equal(buildModel(plan.arr).byId.get('kick-2').events.length, 4);
  assert.deepEqual(soundPlan(arr, 'kick', { tracks, scope: 'riga' }).ids, tracks);
  assert.deepEqual(soundPlan(arr, 'kick', { tracks, scope: 'colpi', hits: [] }).ids, []);
  assert.deepEqual(soundPlan(arr, 'kick', { tracks, scope: 'zona', bars: [6, 8] }).ids, []);
  assert.deepEqual(arr, arrangement());
});

test('CUOCI drops stale completions on version change, project change or local edit', async () => {
  for (const patch of [{ version: 'v14' }, { project: { p: 'altro' } }, { model: buildModel(arrangement()) }]) {
    const { G, log } = setup();
    view.mount({ G, store, opts: {} });
    await tick();
    view.frame(null, 0.016);
    const L = sg.scolpisciLayout(G.w, G.h, {});
    view.pointer({ type: 'down', x: L.sporcoX, y: L.cy + L.hh * 0.3, button: 0 });
    view.pointer({ type: 'up' });
    view.key({ key: 'Enter' });
    await tick();
    assert.equal(log.sculpt.length, 1);
    store.set(patch);
    store.set({ jobs: [{ id: 'j1', stato: 'fatto', risultato: { file: 'parts/stale.wav' } }] });
    await tick();
    assert.deepEqual(log.apply, []);
    view.unmount();
  }
});

test('vertical drag sets dB, slider pitch is absolute, pending effects survive mixer edits', async () => {
  const { G, log } = setup();
  view.mount({ G, store, opts: {} });
  await tick();
  view.frame(null, 0.016);
  const L = sg.scolpisciLayout(G.w, G.h, {});
  view.pointer({ type: 'down', x: L.cx, y: L.cy });
  view.pointer({ type: 'move', x: L.cx, y: L.cy + 36 });
  assert.equal(log.live.at(-1)[1].gain_db, -6);
  assert.equal(log.apply.length, 0);
  view.pointer({ type: 'up' });
  assert.equal(quickValues().gain_db, -6);
  assert.deepEqual(store.state.model.arr, arrangement());
  quickControl('altezza', 3, true);
  quickControl('altezza', 2, true);
  assert.equal(quickValues().altezza, 2);
  assert.equal(store.state.model.arr.tracks[0].note, 31);
  quickControl('sporco', 0.4);
  assert.deepEqual(log.live.at(-1)[1].bake, sg.sporcoBake(0.4));
  quickControl('sporco', 0.95, true);
  quickControl('pan', -0.5, true);
  assert.deepEqual(log.live.at(-1)[1].bake, sg.sporcoBake(0.95));
  // A second file effect cannot silently replace the first unconfirmed one.
  assert.equal(quickControl('attacco', 0.5, true), false);
  assert.deepEqual(log.live.at(-1)[1].bake, sg.sporcoBake(0.95));
  assert.equal(quickValues().sporco, 0.95);
  assert.equal(quickValues().gain_db, -6);
  assert.equal(quickValues().pan, -0.5);
  assert.equal(quickValues().altezza, 2);
  assert.equal(view.key({ key: 'Escape' }), true);
  await tick();
  assert.deepEqual(log.views, []);
  assert.deepEqual(log.apply, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  assert.equal(log.live.at(-1)[1], null);
  assert.equal(log.sculpt.length, 0);
  view.unmount();
});

test('stretch previews the full tail and clears old cuts only when the file is ready', async () => {
  const { G, log } = setup();
  view.mount({ G, store, opts: {} });
  await tick();
  view.frame(null, 0.016);
  const L = sg.scolpisciLayout(G.w, G.h, {});
  view.pointer({ type: 'down', x: L.x0 + 30, y: L.cy });
  view.pointer({ type: 'move', x: L.x1, y: L.cy });
  view.pointer({ type: 'up' });
  assert.equal(quickValues().coda, 2);
  const live = log.live.at(-1)[1];
  assert.deepEqual(live.bake, { effetto: 'stretch', parametri: { ratio: 2 } });
  assert.ok(live.max_s > 1);
  assert.equal(log.apply.length, 0);
  view.key({ key: 'Enter' });
  await tick();
  assert.equal(log.sculpt[0][1].effetto, 'stretch');
  assert.equal(log.sculpt[0][1].parametri.ratio, 2);
  store.set({ jobs: [{ id: 'j1', tipo: 'scolpisci', stato: 'fatto', risultato: { file: 'parts/lunga.wav' } }] });
  await tick();
  assert.equal(log.apply.length, 1);
  assert.equal(store.state.model.arr.tracks[0].max_s ?? null, null);
  assert.equal(log.live.at(-1)[1], null);
  view.unmount();
});

test('point surface: a diagonal stroke previews gain and duration and commits one undoable edit', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  const model = buildModel(arrangement(), { project: 'p', version: 'v13' });
  store.set({ model, selection: { scope: 'riga', tracks: ['kick'] } });
  store.services.actions.apply = (label, fn) => {
    log.apply.push(label);
    store.set({ model: buildModel(fn(clone(store.state.model.arr)), model) });
  };
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  view.mount({ G, store, canvas: new dom.El(), panel: dom.els.pannello, opts: {} });
  await tick();
  view.frame(0, .016);
  assert.equal(G.strokes.filter(([,y,,end])=>y===end).length,20);
  assert.ok(G.glyphs>0);
  const original = model.arr.tracks[0];
  const down = () => view.pointer({ type: 'down', x: 700, y: 430 });
  const drag = () => view.pointer({ type: 'move', x: 549, y: 467 });
  down();
  drag();
  assert.ok(log.live.at(-1)[1].max_s < original.max_s);
  assert.equal(log.live.at(-1)[1].gain_db, (original.gain_db || 0) - 5);
  assert.equal(log.apply.length, 0);
  view.pointer({ type: 'up', raw: { type: 'pointercancel' } });
  assert.equal(log.apply.length, 0);
  down();
  drag();
  view.pointer({ type: 'up', x: 549, y: 467 });
  await tick();
  assert.equal(log.apply.length, 0);
  assert.equal(store.state.model, model);
  const previous=log.live.at(-1)[1];
  down();
  drag();
  view.pointer({ type: 'up', x: 549, y: 467 });
  assert.notDeepEqual(log.live.at(-1)[1],previous);
  assert.equal(view.undoTrial(),true);
  assert.deepEqual(log.live.at(-1)[1],previous);
  view.key({key:'ArrowDown'});
  assert.equal(view.key({key:'z',ctrlKey:true}),true);
  assert.deepEqual(log.live.at(-1)[1],previous);
  assert.equal(view.key({ key: 'Tab' }), true);
  await tick();
  const edited = store.state.model.arr.tracks[0];
  assert.ok(edited.max_s < original.max_s);
  assert.equal(edited.gain_db, (original.gain_db || 0) - 5);
  assert.equal(log.apply.length, 1);
});

test('Forma previews saturation without rescanning PCM for the fallback cloud', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  const model = buildModel(arrangement());
  store.set({ model, playing: true, mode: 'anteprima' });
  let reads = 0;
  const data = decay(48000, 5, 120);
  store.services.audio.sample = async () => ({
    length: data.length, numberOfChannels: 1, duration: 5, sampleRate: 48000,
    getChannelData() { reads++; return data; },
  });
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  view.mount({ G, store, canvas: new dom.El(), panel: dom.els.pannello, opts: {} });
  await tick();
  view.frame(0, .016);
  assert.ok(reads > 0);
  reads = 0;
  for (const n of [.2, .3, .4, .55]) {
    quickControl('sporco', n);
    view.frame(0, .016);
    assert.deepEqual(log.live.at(-1)[1].bake, sg.sporcoBake(n));
  }
  assert.equal(reads, 0);
  assert.equal(view.key({ key: 'Escape' }), true);
  assert.equal(store.state.model, model);
  assert.equal(log.apply.length, 0);
  assert.equal(log.sculpt.length, 0);
});

test('drag updates the live controls once per visible frame while audio follows each change', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  let ms = 1000, lookups = 0;
  t.mock.method(performance, 'now', () => ms);
  const arr = arrangement();
  while (arr.tracks.length < 46) arr.tracks.push({ ...arr.tracks[0], id: 'hit' + arr.tracks.length });
  const model = buildModel(arr);
  store.set({ model, playing: true, mode: 'anteprima', selection: { scope: 'riga', tracks: ['kick'] } });
  store.services.api.soundInfo = () => { lookups++; return null; };
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  view.mount({ G, store, canvas: new dom.El(), panel: dom.els.pannello, opts: {} });
  await tick();
  view.frame(0, .016);
  lookups = 0;
  view.pointer({ type: 'down', x: 700, y: 430 });
  for (let i = 0; i < 10; i++) {
    view.pointer({ type: 'move', x: 549, y: 467 + i });
    await Promise.resolve();
    assert.equal(log.live.at(-1)[1].gain_db, Number((-5 - i / 6).toFixed(1)));
  }
  assert.equal(lookups, 0);
  ms += 33;
  view.frame(.033, .016);
  assert.ok(lookups > 0 && lookups <= model.tracks.length);
  view.pointer({ type: 'up', x: 549, y: 476 });
  assert.equal(view.key({ key: 'Escape' }), true);
  assert.equal(log.live.at(-1)[1], null);
  assert.equal(store.state.model, model);
});

test('quickControl releases replace individual preview values and Tab keeps the final combination once', async () => {
  const { G, log } = setup();
  view.mount({ G, store, opts: {} });
  await tick();
  quickControl('pan', -0.4, true);
  quickControl('gain_db', -7, true);
  quickControl('pan', 0.35, true);
  quickControl('luce', 0.25, true);
  await tick();
  assert.deepEqual(log.apply, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  assert.equal(view.key({ key: 'Tab' }), true);
  await tick();
  view.key({ key: 'Tab' });
  view.key({ key: 'Enter' });
  await tick();
  assert.equal(log.apply.length, 1);
  const track = store.state.model.arr.tracks[0];
  assert.equal(track.pan, 0.35);
  assert.equal(track.gain_db, -7);
  assert.deepEqual(track.automation, [{ type: 'lp', points: [[0, 860]] }]);
  assert.equal(log.live.at(-1)[1], null);
  view.unmount();
});

test('unmount drops the entire live preview, including an unconfirmed bake', async () => {
  const { G, log } = setup();
  view.mount({ G, store, opts: {} });
  await tick();
  quickControl('gain_db', -8, true);
  quickControl('sporco', 0.4, true);
  assert.ok(log.live.at(-1)[1].bake);
  view.unmount();
  await tick();
  assert.equal(log.live.at(-1)[1], null);
  assert.deepEqual(log.apply, []);
  assert.deepEqual(log.sculpt, []);
  assert.deepEqual(store.state.model.arr, arrangement());
  view.mount({ G, store, opts: {} });
  await tick();
  assert.equal(quickValues().gain_db, 0);
  assert.equal(quickValues().sporco, 0);
  view.unmount();
});

test('Mix and a single row share one sound view and expose the chain outside navigation', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom({width:390});
  const { G, log } = setup({ selected:[] });
  G.w = 390;
  const panel = dom.els.pannello;
  const parent = new dom.El();
  const canvas = parent.appendChild(new dom.El('canvas'));
  dom.El.prototype.append = function(...children) {
    for (const child of children) { child.remove(); this.appendChild(child); }
  };
  Object.defineProperty(dom.El.prototype, 'firstChild', { get() { return this.firstElementChild; } });
  dom.El.prototype.setAttribute = function(k,v) { this[k] = v; };
  panel.replaceChildren = () => { panel.innerHTML = ''; };
  panel.style.removeProperty = () => {};
  const query = panel.querySelector.bind(panel);
  panel.querySelector = s => s.startsWith('header ') ? panel.children[0].children[s.endsWith('strong') ? 1 : 0] : query(s);
  const nav = () => parent.children.find(e=>e.className==='sc-nav');
  const chain = () => parent.children.filter(e=>e.className==='sc-chain');
  store.services.actions.select = selection => store.set({selection});
  store.services.actions.openView = (id, opts) => {
    assert.equal(id,'scolpisci');
    view.unmount();
    view.mount({G,store,canvas,panel,opts});
  };
  store.set({ model:buildModel(arrangement()), playing:true, mode:'anteprima' });
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  view.mount({G,store,canvas,panel,opts:{}});
  view.frame(.2,.016);
  assert.equal(nav(),undefined);
  assert.deepEqual(chain().map(b=>b.textContent),['· Catena']);
  panel.children.find(e => e.title==='Modifica clap').onclick();
  await tick();
  assert.deepEqual(nav().children.map(b=>b.textContent),['Mix']);
  assert.equal(chain().length,1);
  quickControl('gain_db',-5,true);
  assert.equal(view.key({key:'Escape'}),true);
  assert.deepEqual(store.state.selection.tracks,['clap']);
  nav().children[0].onclick();
  assert.equal(nav(),undefined);
  assert.equal(chain().length,1);
  assert.deepEqual(store.state.selection.tracks,[]);
  assert.equal(store.state.playing,true);
  assert.deepEqual(log.apply,[]);
});

test('one wave stroke on one note auditions PCM, EQ and inserts, Esc restores and Tab saves one split', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  _useEdit(edit);
  const arr=arrangement();
  arr.tracks[0].eq=[[400,-1,1]];
  const selection = {scope:'colpo',tracks:['kick'],hits:[{track:'kick',bar:0,step:0}]};
  const model=buildModel(arr);
  store.set({model,selection,playing:true,mode:'anteprima'});
  const data=decay(48000,.5,120);
  const make=d=>({length:d.length,duration:d.length/48000,sampleRate:48000,numberOfChannels:1,getChannelData:()=>d});
  const copies=[];
  Object.assign(store.services.audio,{
    ctx:{createBuffer:(_,n)=>make(new Float32Array(n))},
    update(){}, auditionBuffer:(id,pcm)=>copies.push([id,pcm]),
    sample:async()=>make(data),
  });
  store.services.api.saveProcessed=async()=>({file:'parts/edited.wav'});
  store.services.actions.apply=(label,fn)=>{
    log.apply.push(label);
    store.set({model:buildModel(fn(store.state.model.arr))});
  };
  store.services.actions.select=selection=>store.set({selection});
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  view.mount({G,store,canvas:new dom.El(),panel:dom.els.pannello,opts:{track:'kick'}});
  await tick();
  view.frame(.2,.016);
  const stroke=()=>{
    view.pointer({type:'down',x:510,y:430});
    view.pointer({type:'move',x:610,y:350});
    view.pointer({type:'up',x:610,y:350});
    return log.live.at(-1);
  };
  const [id,patch]=stroke();
  assert.notEqual(id,'kick');
  assert.equal(copies.at(-1)[0],id);
  assert.ok(copies.at(-1)[1]);
  assert.deepEqual(patch.eq[0],arr.tracks[0].eq[0]);
  assert.ok(patch.sculpt.some(s=>s.effect==='compressor'));
  assert.equal(view.key({key:'Escape'}),true);
  assert.deepEqual(copies.at(-1),[id,null]);
  assert.equal(store.state.model,model);
  assert.deepEqual(log.apply,[]);
  stroke();
  assert.equal(view.key({key:'Tab'}),true);
  await tick();
  assert.equal(log.apply.length,1);
  const result=store.state.model.arr.tracks.find(t=>t.id===id);
  assert.deepEqual(result.eq,patch.eq);
  assert.deepEqual(result.inserts,patch.sculpt);
  const a=store.state.model.arr.meta.roccia_forme[id].strokes.at(-1).adaptive;
  assert.ok(a.why && Number.isFinite(a.peakDb) && Number.isFinite(a.crestDb));
  assert.equal(store.state.model.arr.sounds[result.sound].file,'parts/edited.wav');
  assert.deepEqual(arr.tracks[0].eq,[[400,-1,1]]);
  assert.equal(arr.tracks[0].inserts,undefined);
});

test('dragging a facet previews the whole mix, release is temporary and the origin is a true no-op', async t => {
  const { G, log } = setup({ selected: [] });
  const arr = arrangement();
  arr.tracks[1].gain_db = -12;
  arr.tracks[2].pan = -.45;
  store.set({ model: buildModel(arr), playing: true, mode: 'anteprima' });
  const dot={x:480,y:370};
  t.after(() => view.unmount());
  view.mount({ G, store, opts: {} });
  await tick();
  view.frame(.2, .016);
  const event = (type, x = 0, y = 0) => view.pointer({ type, x: dot.x + x, y: dot.y + y });
  event('down');
  event('move', 60, 32);
  view.frame(.2, .016);
  assert.equal(log.live.length, 3);
  assert.ok(log.live.every(([,patch])=>patch.eq.some(([,db])=>db!==0)));
  event('move');
  view.frame(.2, .016);
  assert.ok(log.live.slice(-3).every(([,v]) => v === null));
  event('up');
  assert.equal(view.key({ key: 'Tab' }), false);
  assert.equal(log.apply.length, 0);
  event('down');
  event('move', 0, 32);
  event('up', 0, 32);
  assert.equal(log.apply.length, 0);
  assert.equal(view.key({ key: 'Tab' }), true);
  assert.equal(log.apply.length, 1);
  for (const track of store.state.model.arr.tracks) {
    const patch=log.live.findLast(([id,p])=>id===track.id && p)?.[1];
    assert.deepEqual(track.eq,patch.eq);
    assert.equal(track.pan ?? 0,patch.pan ?? arr.tracks.find(t=>t.id===track.id).pan ?? 0);
  }
  assert.ok(store.state.playing);
});

test('linked rows include stems for level and pan only in Suono and keep their separate starting values', async t => {
  const tracks = ['kick','clap','pad'];
  const { G, log } = setup({ selected: tracks });
  const arr = arrangement();
  arr.tracks[1].gain_db = -11;
  arr.tracks[2].pan = -.3;
  const selection = { scope: 'riga', tracks };
  assert.deepEqual(soundPlan(arr,'kick',selection).ids, ['kick','clap']);
  assert.deepEqual(soundPlan(arr,'pad',selection,true).ids, ['pad','kick','clap']);
  store.set({ model: buildModel(arr), selection, playing: true, mode: 'anteprima' });
  view.mount({ G, store, opts: {} });
  t.after(() => view.unmount());
  await tick();
  assert.equal(quickControl('coda', .3), false);
  quickControl('gain_db', -4);
  quickControl('pan', .2);
  assert.equal(log.live.at(-2)[1].gain_db, -15);
  assert.equal(log.live.at(-1)[1].pan, -.1);
  quickControl('gain_db', 0);
  assert.ok(!('gain_db' in log.live.at(-2)[1]));
  quickControl('pan', 0);
  assert.equal(view.key({ key: 'Tab' }), false);
  assert.equal(log.apply.length, 0);
  quickControl('gain_db', -4);
  assert.equal(view.key({ key: 'Tab' }), true);
  assert.equal(log.apply.length, 1);
  assert.deepEqual(store.state.model.arr.tracks.map(t => t.gain_db), [-4, -15, -4]);
  assert.deepEqual(store.state.model.arr.tracks[1].automation, arr.tracks[1].automation);
});

test('a gesture must start on the surface, return to origin restores prior trial, no confirmation on click', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  store.set({ model: buildModel(arrangement()), playing: true, mode: 'anteprima' });
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  view.mount({ G, store, canvas: new dom.El(), panel: dom.els.pannello, opts: {} });
  await tick();
  view.frame(0, .016);
  const gesture = (x, y) => {
    view.pointer({ type:'down', x, y });
    view.pointer({ type:'move', x:x-90, y:y-25 });
    view.pointer({ type:'move', x, y });
    view.pointer({ type:'up', x, y });
  };
  gesture(10, 10);
  assert.equal(log.live.length, 0);
  gesture(700, 430);
  assert.ok(log.live.length);
  assert.equal(log.live.at(-1)[1], null);
  assert.equal(view.key({key:'Tab'}),false);
  quickControl('pan', .28);
  gesture(700, 430);
  assert.equal(view.key({key:'Tab'}),true);
  assert.equal(log.apply.length,1);
  const expected = arrangement();
  expected.tracks[0].pan = .28;
  assert.deepEqual(store.state.model.arr,expected);
});

test('single-sample rim edits the touched audio interval, protects it on a distant stroke, and waits for Tab', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  const make = data => ({ length:data.length, numberOfChannels:1, sampleRate:48000,
    duration:data.length/48000, getChannelData:() => data });
  const samples = new Float32Array(24000).fill(.25);
  const copies = [], saved = [];
  Object.assign(store.services.audio, {
    sample: async () => make(samples),
    ctx: { createBuffer: (_, n) => make(new Float32Array(n)) },
    auditionBuffer: (_, b) => copies.push(b?.getChannelData(0).slice() ?? null),
  });
  store.services.api.saveProcessed = async (...args) => { saved.push(args); return {file:'parts/edited.wav'}; };
  const arr = arrangement();
  delete arr.tracks[0].max_s;
  const model = buildModel(arr, {project:'p',version:'v1'});
  store.set({ model, selection:{scope:'riga',tracks:['kick']} });
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  const edges = [];
  G.glyph = (x,y,ch,color,size) => { if (size === 7) edges.push({x,y}); };
  view.mount({ G, store, canvas:new dom.El(), panel:dom.els.pannello, opts:{} });
  await tick();
  view.frame(0,.016);
  assert.ok(!G.texts.some(s => s.includes('BORDO')));
  assert.equal(edges.length,0);
  view.pointer({ type:'move', x:700, y:450, alt:true });
  view.frame(0,.016);
  const top = edges[10], bottom = edges[11], far = edges[32];
  const event = (type,p,dy=0,raw) => view.pointer({ type, x:p.x, y:p.y+dy, raw, alt:true });
  event('down',top);
  event('up',top);
  assert.equal(log.hits.length,1);
  assert.equal(copies.length,0);
  event('down',top);
  event('move',top,-20);
  event('move',top,-20);
  event('up',top,-20);
  quickControl('pan', .25);
  quickControl('pan', 0);
  assert.equal(copies.length, 1, 'same position, pointer release and pan do not reschedule the point buffer');
  const first = copies.at(-1);
  assert.ok(Math.max(...first) > .38);
  assert.equal(first[0],.25);
  assert.equal(first.at(-1),.25);
  assert.equal(samples.every(x => x === .25),true);
  assert.equal(log.apply.length,0);
  assert.equal(saved.length,0);

  event('down',bottom);
  event('move',bottom,10);
  assert.ok(Math.max(...copies.at(-1)) > .48);
  event('move',bottom);
  assert.deepEqual(copies.at(-1), first);
  event('move',bottom,20);
  event('up',bottom,20,{type:'pointercancel'});
  assert.deepEqual(copies.at(-1), first);

  event('down',far);
  event('move',far,-30);
  event('up',far,-30);
  assert.deepEqual(copies.at(-1), first);
  assert.match(log.toasts.at(-1), /punto in prova/);
  assert.equal(saved.length,0);
  assert.equal(view.key({key:'Tab'}),true);
  await tick();
  assert.equal(saved.length,1);
  assert.equal(saved[0].at(-1).punto.db,4);
  assert.equal(log.apply.length,1);
});

test('Alt precision mode: upper and lower faces change light and space while the song keeps playing, Esc leaves the model intact', async t => {
  const { installDom } = await import('./dom-stub.mjs');
  const dom = installDom();
  const { G, log } = setup();
  const model = buildModel(arrangement());
  store.set({ model, playing:true, mode:'anteprima' });
  t.after(() => { view.unmount(); dom.stop(); store._reset(); });
  const edges = [];
  G.glyph = (x,y,ch,color,size) => { if (size === 7) edges.push({x,y}); };
  view.mount({ G, store, canvas:new dom.El(), panel:dom.els.pannello, opts:{} });
  await tick();
  view.frame(0,.016);
  const top = edges[6], bottom = edges[7];
  const stroke = (frac,dy) => {
    const x = top.x+(bottom.x-top.x)*frac, y = top.y+(bottom.y-top.y)*frac;
    view.pointer({type:'down',x,y,alt:true});
    view.pointer({type:'move',x,y:y+dy});
    view.pointer({type:'up',x,y:y+dy});
  };
  stroke(.2,75);
  const a = log.live.at(-1)[1];
  assert.ok(a.lp < 6800);
  stroke(.8,-80);
  const b = log.live.at(-1)[1];
  assert.ok(b.reverb > 0);
  assert.equal(b.lp,a.lp);
  assert.equal(quickValues().gain_db,0);
  assert.equal(view.key({key:'Escape'}),true);
  assert.equal(log.live.at(-1)[1],null);
  assert.equal(store.state.model,model);
  assert.equal(store.state.playing,true);
  assert.equal(log.apply.length,0);
});

test('undoing a new line in Suono restores the ranged mix, redo restores its single shape', async t => {
  const { G } = setup();
  const base = arrangement();
  for (let i=0; i<43; i++) base.tracks.push({...base.tracks[0], id:'extra'+i});
  const withLine = clone(base);
  withLine.tracks.push({...base.tracks[1], id:'voce'});
  const row = {scope:'riga',tracks:['voce']};
  const all = {scope:'riga',tracks:base.tracks.map(t=>t.id)};
  const opened = [];
  const targets = [];
  store.services.audio.spectrum = ids => { targets.push(ids); return null; };
  store.services.actions.openView = (name, opts) => {
    opened.push([name,opts.track]);
    view.unmount();
    view.mount({ G, store, opts });
  };
  t.after(() => { view.unmount(); store._reset(); });
  store.set({model:buildModel(withLine),selection:row,playing:true,mode:'anteprima'});
  view.mount({G,store,opts:{}});
  await tick();
  store.set({model:buildModel(base)});
  store.set({selection:all});
  await tick();
  view.frame(.2,.016);
  assert.deepEqual(targets,[null]); // Full mix uses the master spectrum.
  store.set({model:buildModel(withLine)});
  store.set({selection:row});
  await tick();
  assert.deepEqual(opened,[['scolpisci','kick'],['scolpisci','voce']]);
  assert.equal(store.state.playing,true);
  store.set({selection:all});
  view.unmount();
  await tick();
  assert.equal(opened.length,2);
});

test('a linked gesture blends a different installed synth on release and saves separate chains', async t=>{
  const { installDom } = await import('./dom-stub.mjs');
  const dom=installDom();
  const {G,log}=setup();
  _useEdit(edit);
  const arr=arrangement(), tracks=['kick','clap'];
  const first='pack:presets/original', other='pack:presets/alternate';
  arr.sounds.clap={file:first,root_midi:60};
  store.set({model:buildModel(arr),selection:{scope:'riga',tracks},playing:true,mode:'anteprima'});
  const buf=d=>({numberOfChannels:1,sampleRate:48000,length:d.length,duration:d.length/48000,getChannelData:()=>d});
  const reads=[], previews=[],saved=[];
  Object.assign(store.services.audio,{
    ctx:{createBuffer:(_,n)=>buf(new Float32Array(n))},
    sample:async ref=>{
      reads.push(ref);
      return buf(new Float32Array(24000).fill(ref===other ? -.3 : .14));
    },
    auditionBuffer:(id,b)=>{if (b && id==='clap') previews.push(b.getChannelData(0).slice());}
  });
  const alternate={ref:other,root_midi:60,role:'pad'};
  Object.assign(store.services.api,{
    soundMap:async()=>({punti:[alternate]}),
    soundInfo:ref=>ref===first?{category:'synth',preset:'original',root_midi:60}:null,
    saveProcessed:async(_,name,wav,ref,recipe)=>{
      saved.push({ref,recipe});
      return {file:'parts/'+name+'.wav'};
    }
  });
  store.services.actions.apply=(label,fn)=>{
    log.apply.push(label);
    store.set({model:buildModel(fn(clone(store.state.model.arr)))});
  };
  t.after(()=>{view.unmount();dom.stop();store._reset();});
  view.mount({G,store,canvas:new dom.El(),panel:dom.els.pannello,opts:{}});
  await tick();
  view.frame(.2,.016);
  view.pointer({type:'down',x:490,y:430});
  view.pointer({type:'move',x:630,y:352});
  view.pointer({type:'up',x:630,y:352});
  await tick();
  assert.ok(!reads.includes(other),'Modella preserves the preset even with a large gesture');
  assert.equal(view.undoTrial(),true);
  await tick();
  previews.length=0;
  assert.equal(view.key({key:'e'}),true); // opt into preset exploration
  view.frame(.2,.016);
  view.pointer({type:'down',x:490,y:430});
  view.pointer({type:'move',x:630,y:352});
  view.pointer({type:'up',x:630,y:352});
  await tick();
  assert.ok(reads.includes(other));
  assert.equal(previews.length,2);
  assert.notDeepEqual(previews[0],previews[1]);
  view.pointer({type:'down',x:520,y:430});
  view.pointer({type:'move',x:560,y:396});
  view.pointer({type:'up',x:560,y:396});
  assert.notDeepEqual(previews.at(-1),previews[1]);
  assert.equal(view.undoTrial(),true);
  await tick();
  assert.deepEqual(previews.at(-1),previews[1]);
  assert.equal(view.key({key:'Tab'}),true);
  await tick();
  assert.equal(log.apply.length,1);
  assert.equal(saved.length,2);
  assert.equal(saved.find(p=>p.ref===first).recipe.forma[0].patchRef,other);
  const [kick,clap]=store.state.model.arr.tracks;
  assert.ok(kick.inserts.length && clap.inserts.length);
  assert.notDeepEqual(kick.inserts,clap.inserts);
});
