// node --test tests/studio/js/   (piece E: COSTELLAZIONE)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as geo from '../../../src/roccia_music/studio/web/js/costellazione-geo.js';
import view, { _useEdit } from '../../../src/roccia_music/studio/web/js/costellazione.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ role and category guess

test('guessRole: pack, starter, project paths, the sound entry role wins', () => {
  assert.deepEqual(geo.guessRole('pack:core/drums/kick/roccia-kick-short-a'), { categoria: 'drums', ruolo: 'kick' });
  assert.deepEqual(geo.guessRole('pack:core/drums/hihat/x'), { categoria: 'drums', ruolo: 'hat' });
  assert.deepEqual(geo.guessRole('pack:core/drums/hat-closed/x'), { categoria: 'drums', ruolo: 'hat_closed' });
  assert.deepEqual(geo.guessRole('pack:core/drums/hihat/x', { role: 'hat_open' }), { categoria: 'drums', ruolo: 'hat_open' });
  assert.deepEqual(geo.guessRole('starter:drums/clap/clap'), { categoria: 'drums', ruolo: 'clap' });
  assert.deepEqual(geo.guessRole('pack:core/bass/808/roccia-808-g1'), { categoria: 'bass', ruolo: '808' });
  assert.deepEqual(geo.guessRole('parts/kick_hard.wav'), { categoria: 'drums', ruolo: 'kick' });
  assert.deepEqual(geo.guessRole('parts/808-long.wav'), { categoria: 'bass', ruolo: '808' });
  assert.deepEqual(geo.guessRole('parts/press_slam.wav'), { categoria: null, ruolo: null });
  assert.deepEqual(geo.guessRole('parts/x.wav', { role: 'snare' }), { categoria: 'drums', ruolo: 'snare' });
  assert.deepEqual(geo.guessRole('pack:core/drums/kick'), { categoria: 'drums', ruolo: null }); // too short: no role
  assert.deepEqual(geo.guessRole(null), { categoria: null, ruolo: null });
});

test('names: short name, pack, licence, Italian counts and words', () => {
  assert.equal(geo.shortName('pack:core/drums/kick/hardtekk-01'), 'hardtekk-01');
  assert.equal(geo.shortName('parts/kick_baked.wav'), 'kick_baked');
  assert.equal(geo.packName('pack:roccia-hardtekk/drums/kick/x'), 'roccia-hardtekk');
  assert.equal(geo.packName('starter:drums/clap/clap'), 'starter');
  assert.equal(geo.packName('parts/x.wav'), 'brano');
  assert.deepEqual(geo.licenceInfo({ licence: 'CC0-1.0', music_use: 'free' }), { short: 'CC0', use: 'free', bozze: false, credito: false });
  assert.equal(geo.licenceInfo({ licence: 'x', music_use: 'personal-only' }).bozze, true);
  assert.equal(geo.licenceInfo({}).bozze, true);
  assert.equal(geo.licenceInfo({ licence: 'CC-BY-4.0', music_use: 'attribution' }).credito, true);
  assert.equal(geo.fmtCount(4147), '4.147');
  assert.equal(geo.fmtCount(4021), '4.021');
  assert.equal(geo.roleWord('kick'), 'CASSA');
  assert.equal(geo.roleWord('kick_hard'), 'CASSA HARD');
  assert.equal(geo.roleWord('drums'), 'BATTERIA');
  assert.equal(geo.roleWord('gong'), 'GONG');
  assert.equal(geo.trunc('abcdefghij', 5), 'ab…ij');
});

// ------------------------------------------------------------------ map ↔ screen

test('map coordinates ↔ screen: brighter to the right, longer higher up, round trip', () => {
  const A = geo.mapArea(1000, 800, { left: 100, right: 300, top: 100, bottom: 100 }, 0);
  assert.deepEqual(A, { x0: 100, y0: 100, x1: 700, y1: 700 });
  assert.deepEqual(geo.toScreen({ x: 0, y: 0 }, A), { x: 100, y: 700 });
  assert.deepEqual(geo.toScreen({ x: 1, y: 1 }, A), { x: 700, y: 100 });
  const p = { x: 0.25, y: 0.8 };
  const s = geo.toScreen(p, A);
  const back = geo.fromScreen(s.x, s.y, A);
  assert.ok(Math.abs(back.x - p.x) < 1e-9 && Math.abs(back.y - p.y) < 1e-9);
  assert.deepEqual(geo.fromScreen(-50, 2000, A), { x: 0, y: 0 }); // clamped
});

test('pickPoint finds the nearest point within the radius', () => {
  const pts = [{ x: 10, y: 10 }, { x: 30, y: 10 }];
  assert.equal(geo.pickPoint(pts, 12, 11, 8), 0);
  assert.equal(geo.pickPoint(pts, 26, 10, 8), 1);
  assert.equal(geo.pickPoint(pts, 200, 200, 8), -1);
});

// ------------------------------------------------------------------ neighbours

test('nearestInDirection: the nearest neighbour on the asked side', () => {
  //        1 (100, 40)
  //  3 (40,100)   0 (100,100)   2 (160,100)   5 (300, 104)
  //        4 (100, 160)          6 (170, 30)
  const pts = [
    { x: 100, y: 100 }, { x: 100, y: 40 }, { x: 160, y: 100 }, { x: 40, y: 100 }, { x: 100, y: 160 },
    { x: 300, y: 104 }, { x: 170, y: 30 },
  ];
  assert.equal(geo.nearestInDirection(pts, pts[0], 'right', 0), 2);
  assert.equal(geo.nearestInDirection(pts, pts[0], 'left', 0), 3);
  assert.equal(geo.nearestInDirection(pts, pts[0], 'up', 0), 1);
  assert.equal(geo.nearestInDirection(pts, pts[0], 'down', 0), 4);
  assert.equal(geo.nearestInDirection(pts, pts[2], 'right', 2), 5);
  assert.equal(geo.nearestInDirection(pts, pts[5], 'right', 5), -1);
  assert.equal(geo.nearestInDirection(pts, pts[0], 'nowhere', 0), -1);
  // far off the axis is not "to the right"
  assert.equal(geo.nearestInDirection([{ x: 0, y: 0 }, { x: 5, y: 100 }], { x: 0, y: 0 }, 'right', 0), -1);
});

test('nearestK returns the closest indexes, nearest first', () => {
  const pts = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }];
  assert.deepEqual(geo.nearestK(pts, 0, 2), [2, 3]);
  assert.deepEqual(geo.nearestK(pts, { x: 4.6, y: 0 }, 1), [1]);
});

test('clusterLabels: centroid of each big enough group, spaced apart', () => {
  const pts = [];
  const sounds = [];
  for (let i = 0; i < 6; i++) {
    pts.push({ x: 100 + i, y: 100 });
    sounds.push({ role: 'kick' });
  }
  for (let i = 0; i < 6; i++) {
    pts.push({ x: 400 + i, y: 300 });
    sounds.push({ role: 'snare' });
  }
  pts.push({ x: 700, y: 700 });
  sounds.push({ role: 'clap' }); // alone: no label
  const L = geo.clusterLabels(pts, sounds, 'role');
  assert.deepEqual(L.map((l) => l.label).sort(), ['CASSA', 'RULLANTE']);
  const k = L.find((l) => l.key === 'kick');
  assert.equal(k.x, 102.5);
  assert.equal(k.n, 6);
  assert.equal(geo.groupOf({ subcategory: 'orchestral/world percussion' }, 'subcategory'), 'orchestral');
  assert.equal(geo.groupOf({ category: 'Drums' }, 'category'), 'drums');
});

test('estimatePosition: the mean of the similar sounds that are on the map', () => {
  const byRef = new Map([['a', { x: 0.2, y: 0.2 }], ['b', { x: 0.4, y: 0.6 }]]);
  assert.deepEqual(geo.estimatePosition(['zz', 'a', 'b'], byRef), { x: 0.30000000000000004, y: 0.4 });
  assert.equal(geo.estimatePosition(['zz'], byRef), null);
});

// ------------------------------------------------------------------ ⌘K words

test('parseQuery: words become moves and search terms', () => {
  const q = (t) => {
    const r = geo.parseQuery(t);
    return { handled: r.handled, dx: r.dx, dy: r.dy, terms: r.terms };
  };
  assert.deepEqual(q('più dura'), { handled: true, dx: 0, dy: 0, terms: ['hard'] });
  assert.deepEqual(q('più corta'), { handled: true, dx: 0, dy: -1, terms: [] });
  assert.deepEqual(q('Più lunga'), { handled: true, dx: 0, dy: 1, terms: [] });
  assert.deepEqual(q('più brillante'), { handled: true, dx: 1, dy: 0, terms: [] });
  assert.deepEqual(q('più scura e più corta'), { handled: true, dx: -1, dy: -1, terms: [] });
  assert.deepEqual(q('anni 80'), { handled: true, dx: 0, dy: 0, terms: ['80s'] });
  assert.deepEqual(q("anni '90, più secca"), { handled: true, dx: 0, dy: -1, terms: ['90s'] });
  assert.deepEqual(q('una cassa più dura e più scura'), { handled: true, dx: -1, dy: 0, terms: ['hard'] });
  assert.deepEqual(q('909'), { handled: true, dx: 0, dy: 0, terms: ['909'] });
  assert.deepEqual(q('taiko'), { handled: true, dx: 0, dy: 0, terms: ['taiko'] });
  // things only Claude can do
  assert.equal(geo.parseQuery('più spaziale').handled, false);
  assert.equal(geo.parseQuery('togli la cassa nel break e metti un riser prima del drop').handled, false);
  assert.equal(geo.parseQuery('').handled, false);
});

test('targetForMove: goes the asked way, inside the search results when given', () => {
  const pts = [
    { ref: 'cur', x: 0.5, y: 0.5 },
    { ref: 'right', x: 0.7, y: 0.5 },
    { ref: 'left', x: 0.3, y: 0.5 },
    { ref: 'up', x: 0.5, y: 0.72 },
    { ref: 'far-right', x: 0.95, y: 0.5 },
  ];
  const from = { x: 0.5, y: 0.5 };
  assert.equal(pts[geo.targetForMove(pts, from, { dx: 1, dy: 0 }, { skip: 'cur' })].ref, 'right');
  assert.equal(pts[geo.targetForMove(pts, from, { dx: -1, dy: 0 }, { skip: 'cur' })].ref, 'left');
  assert.equal(pts[geo.targetForMove(pts, from, { dx: 0, dy: 1 }, { skip: 'cur' })].ref, 'up');
  const allowed = new Map([['far-right', 0], ['left', 1]]);
  assert.equal(pts[geo.targetForMove(pts, from, { dx: 1, dy: 0 }, { allowed, skip: 'cur' })].ref, 'far-right');
  assert.equal(geo.targetForMove(pts, from, { dx: 0, dy: -1 }, { allowed, skip: 'cur' }), -1);
});

// ------------------------------------------------------------------ the view, with fakes (no DOM)

function fakeG(w = 1400, h = 900) {
  const G = { w, h, texts: [], glyphs: 0 };
  G.clear = () => {
    G.texts = [];
    G.glyphs = 0;
  };
  G.glyph = () => G.glyphs++;
  G.hit = () => G.glyphs++;
  G.text = (x, y, s) => (G.texts.push(String(s)), String(s).length * 7);
  G.line = G.rect = G.ring = () => {};
  G.measure = (s) => String(s).length * 7;
  return G;
}

const fakeEdit = {
  setSound(arr, id, ref, { root_midi }) {
    const a = clone(arr);
    const t = a.tracks.find((x) => x.id === id);
    a.sounds[t.sound] = { ...a.sounds[t.sound], file: ref, root_midi };
    return a;
  },
  layerSound(arr, id, ref, { root_midi }) {
    const a = clone(arr);
    const t = a.tracks.find((x) => x.id === id);
    a.sounds[`${id}+2`] = { file: ref, root_midi };
    a.tracks.push({ ...clone(t), id: `${id}+2`, sound: `${id}+2` });
    return a;
  },
  removeTrack(arr, id) {
    const a = clone(arr);
    a.tracks = a.tracks.filter((t) => t.id !== id);
    return a;
  },
};

function setup({ libreria = true, selected = ['kick'] } = {}) {
  store._reset();
  const log = { apply: [], audition: [], preview: [], mode: [], views: [], ask: [], toasts: [] };
  const arr = {
    bpm: 120,
    sounds: { kick: { file: 'pack:core/drums/kick/k0', root_midi: 33, role: 'kick' } },
    tracks: [{ id: 'kick', bus: 'drums', sound: 'kick', note: 31, parts: [{ hits: [[0, 0, 1]] }] }],
  };
  const punti = [];
  for (let i = 0; i < 20; i++) {
    punti.push({ ref: `pack:core/drums/kick/k${i}`, role: 'kick', x: (i % 5) / 4, y: Math.floor(i / 5) / 3, licence: 'CC0-1.0', music_use: i === 3 ? 'unknown' : 'free', root_midi: 30 + i, star: i % 7 === 0 });
  }
  store.services.api = {
    soundMap: async () => ({ punti }),
    similar: async () => ({ simili: punti.slice(1, 6).map((p, i) => ({ ...p, distanza: i })) }),
    categories: async () => ({ categorie: [{ categoria: 'drums', n: 1400, ruoli: [] }] }),
    searchSounds: async ({ q }) => ({ risultati: q === 'hard' ? [punti[4]] : [] }),
  };
  log.updates = [];
  store.services.audio = {
    sample: async () => ({ duration: 2 }),
    update: (...a) => log.updates.push(a),
    audition: (...a) => log.audition.push(a),
    preview: (...a) => log.preview.push(a),
    setMode: (m) => {
      log.mode.push(m);
      store.set({ mode: m });
    },
  };
  store.services.actions = {
    apply(label, fn) {
      log.apply.push(label);
      const next = fn(clone(store.state.model.arr));
      store.set({ model: { arr: next } });
    },
    openView: (id) => log.views.push(id),
    toast: (t) => log.toasts.push(t),
    ask: (t, c) => log.ask.push([t, c]),
  };
  store.set({
    caps: { libreria },
    library: { suoni: 4147, synth: 4021 },
    model: { arr },
    project: { p: 'progetti/x' },
    selection: { tracks: selected, bars: null, cell: null },
  });
  _useEdit(fakeEdit);
  const G = fakeG();
  return { G, log, punti };
}

test('view: exports the contract interface and imports in node', () => {
  assert.equal(view.id, 'costellazione');
  assert.equal(view.nome, 'LIBRERIA');
  assert.equal(view.tasto, '3');
  for (const k of ['mount', 'unmount', 'frame', 'resize', 'pointer', 'key', 'query']) assert.equal(typeof view[k], 'function');
});

test('view: draws the track constellation, arrows audition in the beat, ENTER keeps a replacement and + previews a layer until Tab', async () => {
  const { G, log } = setup();
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  assert.match(store.state.hints, /↑ ↓ suono vicino/);
  await tick();
  view.frame(null, 0.016);
  assert.ok(G.texts.includes('CAMBIA SUONO · CASSA'));
  assert.ok(G.texts.some((t) => t.startsWith('ATTUALE · K0')));
  assert.ok(G.glyphs >= 20);

  // The engine owns the temporary switch. Never override the transport preference.
  store.set({ playing: true, mode: 'render' });
  assert.equal(view.key({ key: 'ArrowRight' }), true);
  await tick(160);
  assert.deepEqual(log.mode, []);
  const last = log.audition.at(-1);
  assert.equal(last[0], 'kick');
  assert.equal(last[1], 'pack:core/drums/kick/k1');
  assert.deepEqual(last[2], { root_midi: 31 });

  // ENTER keeps it
  assert.equal(view.key({ key: 'Enter' }), true);
  await tick();
  assert.equal(log.apply.at(-1), 'kick: suono → k1');
  assert.equal(store.state.model.arr.sounds.kick.file, 'pack:core/drums/kick/k1');
  assert.deepEqual(log.audition.at(-1), ['kick', null]); // back to the track's own (new) sound

  // + layers the next one
  view.key({ key: 'ArrowRight' });
  await tick(160);
  view.key({ key: '+' });
  await tick();
  assert.equal(log.apply.length, 1);
  const [draft, parents, sampler] = log.updates.at(-1);
  assert.equal(sampler, true);
  assert.equal(parents.get('kick+2'), 'kick');
  assert.equal(draft.byId.get('kick+2').ref, 'pack:core/drums/kick/k2');
  store.set({ playing: false });
  store.set({ playing: true });
  assert.equal(log.updates.at(-1)[0], draft);
  view.key({ key: 'Tab' });
  assert.equal(store.state.model.arr, draft.arr);
  assert.equal(log.apply.at(-1), 'kick: strato → k2');
  assert.ok(store.state.model.arr.tracks.some((t) => t.id === 'kick+2'));

  // ESC restores before a second press goes back to Tela
  view.key({ key: 'ArrowUp' });
  await tick(160);
  assert.equal(view.key({ key: 'Escape' }), true);
  assert.deepEqual(log.audition.at(-1), ['kick', null]);
  assert.deepEqual(log.views, []);
  assert.equal(view.key({ key: 'Escape' }), true);
  assert.deepEqual(log.views, ['tela']);
  view.unmount();
});

test('view: the side panel lists the current sound, the most similar, the layers and the counts', async () => {
  const { G } = setup();
  const panel = { innerHTML: '', listeners: 0, addEventListener() { this.listeners++; }, removeEventListener() { this.listeners--; } };
  view.mount({ G, store, canvas: null, panel, opts: {} });
  await tick();
  const html = panel.innerHTML;
  assert.match(html, /ATTUALE/);
  assert.match(html, /▶ suona ora/);
  assert.match(html, /I PIÙ SIMILI/);
  assert.match(html, /data-ref="pack:core\/drums\/kick\/k3"[^]*?solo bozze/);
  assert.match(html, /STRATI DELLA CASSA/);
  assert.match(html, /CAMPIONI 4\.147 · SYNTH 4\.021/);
  assert.match(html, /IN ASCOLTO[^]*passa su un suono/);
  assert.equal(panel.listeners, 5);
  view.unmount();
  assert.equal(panel.innerHTML, '');
  assert.equal(panel.listeners, 0);
});

test('view: stopped, hover previews one shot at the track note', async () => {
  const { G, log } = setup();
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  view.key({ key: 'ArrowRight' });
  await tick(160);
  assert.equal(log.audition.length, 0);
  assert.deepEqual(log.preview.at(-1), ['pack:core/drums/kick/k1', { p: 'progetti/x', note: 31, root_midi: 31 }]);
  view.key({ key: 'Escape' });
  assert.deepEqual(log.preview.at(-1), [null], 'Esc stops a long sample and cancels pending decode');
  view.unmount();
});

test('view: ⌘K words move on the map, sentences go to Claude', async () => {
  const { G, log } = setup();
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  assert.equal(view.query('più brillante'), true);
  await tick(160);
  assert.equal(log.preview.at(-1)[0], 'pack:core/drums/kick/k1');
  assert.equal(view.query('più dura'), true);
  await tick(20);
  assert.equal(log.preview.at(-1)[0], 'pack:core/drums/kick/k4');
  assert.equal(view.query('rifai tutto il beat più cattivo come nel secondo drop'), false);
  view.unmount();
});

test('view: without the library a calm message, and no track shows the library', async () => {
  let { G } = setup({ libreria: false });
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  assert.ok(G.texts.includes("LIBRERIA VUOTA"));
  assert.equal(view.query('più dura'), false);
  view.unmount();

  ({ G } = setup({ selected: [] }));
  view.mount({ G, store, canvas: null, panel: null, opts: {} });
  await tick();
  view.frame(null, 0.016);
  assert.ok(G.texts.includes('LIBRERIA'));
  view.unmount();
});

import { edit, buildModel, previewModel, previewSounds } from '../../../src/roccia_music/studio/web/js/model.js';

test('CAMBIA and + use the same selected cells across tracks, preview rolls back on Escape', async () => {
  const { G, log } = setup();
  _useEdit(edit);
  const arr = store.state.model.arr;
  arr.tracks[0].parts[0].hits.push([0, 4, 1], [0, 8, 1]);
  arr.tracks.push({ ...clone(arr.tracks[0]), id: 'other' });
  arr.sidechain = { from: ['kick'] };
  const original = buildModel(arr);
  const hits = [{ track: 'kick', bar: 0, step: 4 }, { track: 'other', bar: 0, step: 8 }];
  store.set({ model: original, selection: { scope: 'colpi', tracks: ['kick', 'other'], hits } });
  const updates = [];
  store.services.audio.update = m => updates.push(m);
  store.services.actions.select = selection => store.set({ selection });
  view.mount({ G, store, opts: {} });
  await tick();
  view.frame(null, 0.016);
  store.set({ playing: true, mode: 'anteprima' });
  view.key({ key: 'ArrowRight' });
  await tick(160);
  assert.deepEqual(log.audition.slice(-2).map(([id]) => id), ['kick-2', 'other-2']);
  assert.equal(updates.at(-1).byId.get('other-2').events.length, 1);
  view.key({ key: 'Escape' });
  assert.equal(updates.at(-1), original);
  assert.deepEqual(log.apply, []);
  view.key({ key: 'Enter' });
  view.key({ key: 'Tab' });
  await tick();
  assert.deepEqual(log.apply, []); // An abandoned preview can never be applied later.
  view.key({ key: 'ArrowRight' });
  view.key({ key: 'Tab' });
  await tick();
  assert.equal(log.apply.length, 1);
  const next = store.state.model.arr;
  assert.equal(next.sounds.kick.file, 'pack:core/drums/kick/k0');
  assert.deepEqual(next.sidechain.from, ['kick', 'kick-2']);
  for (const id of ['kick-2', 'other-2']) assert.equal(next.sounds[id].file, 'pack:core/drums/kick/k1');
  assert.deepEqual(store.state.selection.tracks, ['kick-2', 'other-2']);
  view.frame(null, 0.016);
  view.key({ key: 'ArrowRight' });
  view.key({ key: '+' });
  await tick();
  assert.equal(log.apply.length, 1);
  view.key({ key: 'Tab' });
  const reopened = buildModel(clone(store.state.model.arr));
  assert.equal(log.apply.length, 2);
  assert.equal(reopened.tracks.length, 6);
  assert.deepEqual(reopened.byId.get('kick-2+2').events.map(e => e.step), [4]);
  assert.deepEqual(reopened.byId.get('other-2+2').events.map(e => e.step), [8]);
  view.unmount();
});

test('first gesture + layers only the selected cell and keeps the original sample on both rows', async () => {
  const { G, log } = setup();
  _useEdit(edit);
  const arr = store.state.model.arr;
  arr.tracks[0].parts[0].hits.push([0, 4, 1, 42]);
  const cell = { track: 'kick', bar: 0, step: 4 };
  store.set({ model: buildModel(arr), selection: { scope: 'colpo', tracks: ['kick'], hits: [cell], cell } });
  store.services.actions.select = selection => store.set({ selection });
  view.mount({ G, store, opts: {} });
  await tick();
  view.frame(null, 0.016);
  view.key({ key: 'ArrowRight' });
  await tick(160);
  assert.equal(log.preview.at(-1)[1].note, 42);
  view.key({ key: '+' });
  await tick();
  assert.equal(log.apply.length, 0);
  assert.equal(store.state.model.arr, arr);
  const [draft, parents] = log.updates.at(-1);
  assert.equal(parents.get('kick+2'), 'kick');
  assert.equal(draft.tracks.length, 2);
  assert.deepEqual(draft.arr.tracks[0], arr.tracks[0]);
  view.key({ key: 'Tab' });
  assert.equal(log.apply.length, 1);
  const next = store.state.model.arr;
  assert.equal(next, draft.arr);
  assert.deepEqual(next.tracks[1].parts[0].hits, [[0, 4, 1, 42]]);
  assert.equal(next.sounds['kick+2'].file, 'pack:core/drums/kick/k1');
  view.unmount();
});

function liveLibrary(extra = []) {
  const { G, log, punti } = setup({ selected: [] });
  const arr = store.state.model.arr;
  arr.tracks.push(...extra);
  const model = buildModel(arr);
  store.set({ playing: true, model, hover: { track: 'unrelated' } });
  store.services.actions.select = selection => store.set({ selection });
  const area = geo.mapArea(G.w, G.h, { top: 104, bottom: 128 });
  const point = geo.toScreen(punti[1], area);
  view.mount({ G, store, opts: {} });
  return { G, log, model, point, sound: punti[1] };
}

test('library: brief flyover is silent, click auditions the matching row, Enter commits without moving notes', async () => {
  const { G, model, log, point, sound } = liveLibrary();
  await tick();
  view.pointer({ type: 'move', ...point });
  await tick(70);
  assert.deepEqual(log.audition, []);
  assert.deepEqual(log.preview, []);
  view.pointer({ type: 'down', ...point });
  view.pointer({ type: 'up', ...point });
  assert.deepEqual(log.audition.at(-1), ['kick', sound.ref, { root_midi: 31 }]);
  assert.deepEqual(store.state.selection.tracks, []);
  assert.equal(store.state.model, model);
  view.frame(0);
  assert.ok(G.texts.includes('KICK · G1'));
  view.pointer({ type: 'move', x: point.x + 30, y: point.y });
  assert.equal(log.audition.at(-1)[1], sound.ref);
  view.key({key:'Escape'});
  assert.deepEqual(log.audition.at(-1), ['kick', null]);
  view.pointer({ type: 'down', ...point });
  view.pointer({ type: 'up', ...point });
  view.key({ key: 'Enter' });
  await tick();
  const next = buildModel(store.state.model.arr);
  assert.equal(next.tracks[0].ref, sound.ref);
  assert.equal(next.tracks[0].root_midi, 31);
  assert.deepEqual(next.tracks[0].events, model.tracks[0].events);
  assert.equal(log.apply.length, 1);
  view.unmount();
  assert.equal(store.state.playing, true);
});

test('library: ambiguous role only previews a sample, selecting a row requires a deliberate click', async () => {
  const { G, log, point } = liveLibrary([{ id: 'other', sound: 'kick', parts: [{ hits: [[0, 3, 1]] }] }]);
  await tick();
  view.pointer({ type: 'down', ...point });
  view.pointer({ type: 'up', ...point });
  view.frame(0);
  assert.ok(G.texts.some(t => t.includes('SOLO CAMPIONE')));
  assert.equal(log.preview.length, 1);
  view.pointer({ type: 'dblclick', ...point });
  await tick();
  assert.deepEqual(log.apply, []);
  assert.deepEqual(log.audition, []);
  const row = { x: 204, y: G.h - 90 };
  view.pointer({ type: 'down', ...row });
  view.pointer({ type: 'move', ...row, x: row.x + 12 });
  view.pointer({ type: 'up', ...row });
  assert.deepEqual(store.state.selection.tracks, []);
  view.pointer({ type: 'down', ...row });
  view.pointer({ type: 'up', ...row });
  assert.deepEqual(store.state.selection.tracks, ['other']);
  await tick();
  view.key({ key: 'ArrowRight' });
  assert.equal(log.audition.at(-1)[0], 'other');
  view.unmount();
  assert.deepEqual(log.audition.at(-1), ['other', null]);
});

test('library: real attacks light the row and its map reference, respecting mute, loop and playback', async () => {
  const { G, model } = liveLibrary();
  await tick();
  const pulses = now => {
    let count = 0;
    G.ring = (x, y, r, color) => { if (color === '#FF6A1A') count++; };
    view.frame(now);
    return count;
  };
  assert.equal(pulses(0), 2);
  assert.equal(pulses(0.5), 0);
  store.set({ mute: ['kick'] });
  assert.equal(pulses(0), 0);
  store.set({ mute: [], loop: [1, 2] });
  model.tracks[0].events.push({ t: model.barS - 0.05, vel: 1 });
  assert.equal(pulses(model.barS), 0);
  store.set({ loop: null });
  assert.equal(pulses(model.barS), 2);
  store.set({ playing: false });
  assert.equal(pulses(0), 0);
  view.unmount();
});

test('library: candidate follows a melodic track and displays its current note on seeks', async () => {
  const { G, log } = setup({ selected: [] });
  const arr = store.state.model.arr;
  arr.tracks[0].parts[0].hits.push([0, 4, 1, 36]);
  store.set({ playing: true, model: buildModel(arr) });
  view.mount({ G, store, opts: {} });
  await tick();
  view.key({ key: 'ArrowRight' });
  view.frame(0.5);
  assert.ok(G.texts.includes('KICK · C2'));
  view.frame(0);
  assert.ok(G.texts.includes('KICK · G1'));
  view.key({ key: 'Escape' });
  assert.deepEqual(log.audition.at(-1), ['kick', null]);
  view.unmount();
});

function catalogPanel() {
  const handlers = new Map();
  return {
    addEventListener(type, cb) { handlers.set(type, cb); },
    removeEventListener(type) { handlers.delete(type); },
    send(act, attrs = {}, type = 'click') {
      const target = {
        value: attrs.value,
        getAttribute: name => name === 'data-act' ? act : attrs[name],
        closest: selector => selector === '[data-ref]' && !attrs['data-ref'] ? null : target,
      };
      handlers.get(type)({ type, target });
    },
  };
}

test('I miei: personal sounds cross category boundaries, refresh on publication, and keep notes on Tab', async t => {
  const { G, log, punti } = setup();
  _useEdit(edit);
  const panel = catalogPanel();
  const personal = { ref: '../../suoni-miei/loops/take_01.wav', description: 'Èco <mio>', category: 'keys',
    x: .41, y: .32, role: 'piano', root_midi: 61, licence: 'CC0-1.0', music_use: 'free' };
  const rows = punti.map(p => ({ ...p, category: 'drums' }));
  const queries = [];
  let mine = [];
  store.services.api.soundMap = async q => {
    queries.push(q);
    return { punti: q.personali ? mine : rows };
  };
  const original = clone(store.state.model.arr);
  store.set({ playing: true, mode: 'anteprima' });
  view.mount({ G, store, panel, opts: {} });
  t.after(() => view.unmount());
  await tick();
  assert.match(panel.innerHTML, /I miei/);
  mine = [personal];
  store.emit('soundPublished', { ref: personal.ref });
  await tick();
  assert.equal(queries.filter(q => q.personali && q.limite === 400).length, 2);
  assert.equal(geo.packName(personal.ref), 'I miei');
  const point = geo.toScreen(personal, geo.mapArea(G.w, G.h, { top: 104, bottom: 90 }));
  view.pointer({ type: 'down', ...point });
  view.pointer({ type: 'up', ...point });
  view.pointer({ type: 'leave' });
  await tick();
  assert.deepEqual(log.audition.at(-1), ['kick', personal.ref, { root_midi: 61 }]);
  assert.match(panel.innerHTML, /Èco &lt;mio&gt;/);
  assert.match(panel.innerHTML, /Solo una sezione/);
  assert.deepEqual(log.apply, []);
  view.key({ key: 'Escape' });
  assert.deepEqual(log.audition.at(-1), ['kick', null]);
  assert.deepEqual(log.views, []);
  assert.deepEqual(store.state.model.arr, original);
  panel.send('scope', { 'data-filter': 'mine' });
  panel.send('name', { value: 'eco' }, 'input');
  assert.match(panel.innerHTML, /Èco &lt;mio&gt;/);
  assert.doesNotMatch(panel.innerHTML, /I PIÙ SIMILI/);
  panel.send('focus', { 'data-ref': personal.ref });
  assert.deepEqual(log.apply, []);
  view.key({ key: 'Tab' });
  await tick();
  assert.equal(log.apply.length, 1);
  assert.equal(store.state.model.arr.sounds.kick.file, personal.ref);
  assert.equal(store.state.model.arr.sounds.kick.root_midi, 61);
  assert.equal(store.state.model.arr.sounds.kick.role, 'piano', 'keep the chosen sample role for other views');
  assert.deepEqual(store.state.model.arr.tracks, original.tracks);
});

test('a large sky shows every star on entry and search reaches the last one without loading 1,787 samples', async t => {
  const { G, log, punti } = setup({ selected: [] });
  const panel = catalogPanel();
  const sounds = Array.from({ length: 1787 }, (_, i) => ({ ...punti[i % 20],
    ref: 'pack:core/drums/kick/k' + i, description: i === 1786 ? 'ultima cassa' : 'drum' }));
  const calls = [];
  store.services.api.soundMap = async q => {
    calls.push(q);
    return { punti: q.personali ? [] : sounds.slice(0, q.limite) };
  };
  store.set({ playing: true });
  view.mount({ G, store, panel, opts: {} });
  t.after(() => view.unmount());
  await tick();
  view.frame(0);
  assert.equal(G.glyphs,1787);
  assert.match(panel.innerHTML, /1\.787 suoni/);
  assert.match(panel.innerHTML, /data-act="lens"/);
  assert.doesNotMatch(panel.innerHTML, /data-act="next"/);
  panel.send('name', { value: 'ultima cassa' }, 'input');
  assert.match(panel.innerHTML, /k1786/);
  assert.deepEqual(log.audition, []);
  panel.send('focus', { 'data-ref': sounds.at(-1).ref });
  assert.deepEqual(log.apply, []);
  panel.send('keep');
  await tick();
  assert.equal(log.apply.length, 1);
  assert.equal(store.state.model.arr.sounds.kick.file, sounds.at(-1).ref);
  assert.equal(calls.length, 2);
});

test('indexed family wins over pack directory, legacy role and upload filename', () => {
  const ref = 'pack:live/live/karoryfer-swirly-drums/kick';
  assert.deepEqual(geo.guessRole(ref, {role:'perc'}, {category:'drums', role:'kick'}),
    {categoria:'drums', ruolo:'kick'});
  assert.deepEqual(geo.guessRole(ref, null, {category:'vocal', role:null}),
    {categoria:'vocal', ruolo:'vocal'});
  assert.deepEqual(geo.guessRole('../../suoni-miei/loops/kick.wav', {role:'kick'}, {category:'bass', role:'bass'}),
    {categoria:'bass', ruolo:'bass'});
  assert.deepEqual(geo.guessRole('../../suoni-miei/loops/take.wav', null, {category:'snare'}),
    {categoria:'drums', ruolo:'snare'});
});

test('Italian library terms find instruments without mixing up marching drums and strings', () => {
  const drum = { ref:'pack:live/live/bank/marching', role:'kick_hard', category:'drums' };
  const bow = { ref:'pack:live/live/instruments/violin', category:'strings' };
  const a = { ref:'../../suoni-miei/loops/take.wav', role:'vocal', description:'Èco A' };
  assert.deepEqual([drum,bow].filter(geo.matchName('archi')), [bow]);
  assert.ok(geo.matchName('cassa hard')(drum));
  assert.ok(geo.matchName('voce eco')(a));
  assert.ok(geo.matchName('fiati')({category:'woodwinds', ref:'sax'}));
});

test('Italian search combines instrument and articulation in compound tags without changing the role', () => {
  const choir = Object.freeze({ ref:'a', category:'vocal', role:'vox_chop_choir_breathy' });
  const phrase = { ref:'b', category:'vocal', role:'vox-phrase-breathy' };
  const shout = { ref:'c', category:'vocal', subcategory:'vox_shout' };
  const trill = { ref:'d', category:'strings', role:'violin_trill' };
  const find = text => [choir, phrase, shout, trill].filter(geo.matchName(text));
  assert.deepEqual(find('coro soffiato'), [choir]);
  assert.deepEqual(find('CORI'), [choir]);
  assert.deepEqual(find('frasi vocali'), [phrase]);
  assert.deepEqual(find('grida'), [shout]);
  assert.deepEqual(find('trillo'), [trill]);
  assert.deepEqual(find('trillo vocale'), []);
  assert.deepEqual(find('vox_chop_choir_breathy'), [choir]);
});

test('OK focuses a matched track only after confirmation and Suono opens the new timbre', async t => {
  const { G, log, punti } = setup({ selected: [] });
  _useEdit(edit);
  const panel = catalogPanel();
  const model = buildModel(store.state.model.arr);
  store.set({ playing: true, model });
  store.services.actions.select = selection => store.set({ selection });
  store.services.actions.openView = (id, opts) => log.views.push([id, opts.track]);
  view.mount({ G, store, panel, opts: {} });
  t.after(() => view.unmount());
  await tick();
  const point = geo.toScreen(punti[2], geo.mapArea(G.w, G.h, { top: 104, bottom: 128 }));
  view.pointer({ type: 'down', ...point });
  view.pointer({ type: 'up', ...point });
  assert.match(panel.innerHTML, /Tutta la traccia/);
  assert.deepEqual(store.state.selection.tracks, []);
  assert.equal(store.state.model, model);
  view.key({key:'Tab'});
  await tick();
  assert.equal(log.apply.length, 1);
  assert.deepEqual(store.state.selection.tracks, ['kick']);
  assert.deepEqual(log.views, []);
  assert.match(panel.innerHTML, /data-act="shape"/);
  panel.send('shape');
  assert.deepEqual(log.views, [['scolpisci', 'kick']]);
  const next = buildModel(store.state.model.arr).byId.get('kick');
  assert.equal(next.ref, punti[2].ref);
  assert.deepEqual(next.events, model.byId.get('kick').events);
  assert.equal(store.state.playing, true);
});

test('pinned off-map preview survives pause and resumes with catalog tuning before Tab', async t => {
  const { G, log } = setup();
  _useEdit(edit);
  const panel = catalogPanel();
  const ref = 'pack:live/live/keys/felt';
  store.services.api.similar = async () => ({ simili: [{ ref }] });
  store.services.api.soundInfo = key => key === ref ? { category: 'keys', role: 'piano', root_midi: 62 } : null;
  store.set({ playing: true, mode: 'anteprima' });
  view.mount({ G, store, panel, opts: {} });
  t.after(() => view.unmount());
  await tick();
  panel.send('focus', { 'data-ref': ref });
  assert.deepEqual(log.audition.at(-1), ['kick', ref, { root_midi: 62 }]);
  store.set({ playing: false });
  assert.deepEqual(log.audition.at(-1), ['kick', null]);
  assert.match(panel.innerHTML, /Tutta la traccia/);
  store.set({ playing: true });
  assert.deepEqual(log.audition.at(-1), ['kick', ref, { root_midi: 62 }]);
  assert.deepEqual(log.apply, []);
  view.key({ key: 'Tab' });
  await tick();
  assert.deepEqual(store.state.model.arr.sounds.kick, { file: ref, role: 'piano', root_midi: 62 });
  assert.equal(log.apply.length, 1);
});

test('readable catalog names distinguish variants and retain searches by original ref and Italian label', () => {
  const short = { ref:'pack:core/drums/kick/roccia-originals-roccia-kick-short-a' };
  const long = { ref:'pack:synths-vintage/drums/kick/synth-jupiter4-hits-xpander-kick-long' };
  assert.equal(geo.displayName(short), 'Cassa breve A');
  assert.match(geo.displayName(long), /^Cassa lunga xpander$/i);
  assert.ok(geo.matchName('cassa lunga')(long));
  assert.ok(geo.matchName('xpander-kick-long')(long));
  const other = { ref:'pack:live/live/kit/kick-short-a' };
  const names = geo.catalogNames([short,other]);
  assert.notEqual(names.get(short.ref),names.get(other.ref));
  assert.deepEqual(geo.catalogNames([other,short]),names);
});

test('multi-track opens Tutti, lists actual destinations and never replaces distinct sounds on a stray Tab', async t => {
  const { G, log, punti } = setup({ selected:['audio','kick','lead'] });
  const panel = catalogPanel();
  const arr = store.state.model.arr;
  arr.sounds.lead = { file:'pack:other/keys/lead/new-lead', role:'lead' };
  arr.tracks.push({...clone(arr.tracks[0]),id:'lead',sound:'lead'}, { id:'audio', stem:'parts/to.wav' });
  punti.forEach(p => p.category = 'drums');
  punti.push({ ref:arr.sounds.lead.file, category:'keys', role:'lead', x:.8, y:.33 });
  store.set({ playing:true, mode:'anteprima' });
  view.mount({ G, store, panel, opts: {} });
  t.after(() => view.unmount());
  await tick();
  assert.match(panel.innerHTML,/data-filter="all" aria-pressed="true"/);
  assert.match(panel.innerHTML,/21 suoni/);
  assert.match(panel.innerHTML,/2 tracce/);
  assert.match(panel.innerHTML,/1 riga esclusa/);
  assert.doesNotMatch(panel.innerHTML,/Affini/);
  panel.send('focus', {'data-ref':punti[4].ref});
  assert.deepEqual(log.audition.map(a => a[0]),['kick','lead']);
  view.key({key:'Tab'});
  view.key({key:'Tab'});
  await tick();
  assert.equal(log.apply.length,0);
  assert.match(panel.innerHTML,/Sostituisci su 2 tracce/);
  panel.send('confirm-all');
  await tick();
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr.sounds.lead.file,punti[4].ref);
  assert.equal(store.state.model.arr.sounds.kick.file,punti[4].ref);
  assert.equal(store.state.model.arr.tracks.at(-1).stem,'parts/to.wav');
});

test('local alias and placement work without a destination. Renaming never mutates the shared bank', async t => {
  const {G,punti,log} = setup({selected:[]});
  const panel = catalogPanel();
  const storage = new Map(), places = [];
  const old = globalThis.window;
  globalThis.window = { localStorage:{ getItem:k => storage.get(k), setItem:(k,v) => storage.set(k,v) } };
  t.after(() => {
    view.unmount();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  const picked = clone(punti[8]);
  store.services.actions.placeSound = (...args) => places.push(args);
  view.mount({ G, store, panel, opts:{} });
  await tick();
  panel.send('focus',{'data-ref':picked.ref});
  panel.send('rename');
  panel.send('alias',{value:'Bàttito <rosso>'},'input');
  panel.send('save-name');
  assert.match(panel.innerHTML,/Bàttito &lt;rosso&gt;/);
  assert.match(panel.innerHTML,/Porta in Tela/);
  panel.send('place',{'data-view':'tela'});
  assert.deepEqual(places,[[{...picked,displayName:'Bàttito <rosso>'},'tela']]);
  view.unmount();
  store.set({ project:{p:'progetti/altro'} });
  view.mount({G,store,panel,opts:{}});
  await tick();
  panel.send('name',{value:'battito'},'input');
  assert.match(panel.innerHTML,/1 suono/);
  panel.send('name',{value:'kick k8'},'input');
  assert.match(panel.innerHTML,/Bàttito &lt;rosso&gt;/);
  panel.send('focus',{'data-ref':picked.ref});
  assert.doesNotMatch(panel.innerHTML,/Ruota/i);
  panel.send('place',{'data-view':'tela'});
  assert.equal(places.at(-1)[1],'tela');
  panel.send('rename');
  panel.send('reset-name');
  assert.doesNotMatch(panel.innerHTML,/Bàttito &lt;rosso&gt;/);
  assert.deepEqual(punti[8],picked);
  assert.equal(log.apply.length,0);
});

test('a single match has a bright labelled point and its label plays it without overlap on hover', async t => {
  const {G,punti,log} = setup({selected:[]});
  const panel = catalogPanel();
  const match = { ...punti[4], ref:'pack:core/drums/kick/roccia-kick-short-a', x:.4,y:.4 };
  punti.push(match);
  const hits = [];
  const text = G.text;
  let label;
  G.text = (x,y,s,o) => { if (s === 'Cassa breve A') label = {x:x+23,y}; return text(x,y,s,o); };
  G.glyph = (...args) => hits.push(args);
  view.mount({G,store,panel,opts:{}});
  t.after(() => view.unmount());
  await tick();
  panel.send('name',{value:'roccia-kick-short-a'},'input');
  view.frame(0);
  assert.ok(label);
  assert.ok(hits.some(([, ,glyph, ,size]) => glyph === '●' && size >= 16));
  view.pointer({ type:'down', ...label });
  view.pointer({ type:'up', ...label });
  view.frame(0);
  assert.equal(log.preview.at(-1)[0],match.ref);
  assert.equal(G.texts.filter(t => t.toUpperCase().includes('CASSA BREVE')).length,1);
});

test('labels for eight coincident sounds avoid one another and the map edges', () => {
  const points = Array.from({length:8},() => ({x:88,y:150}));
  const labels = geo.resultLabels(points, points.map((_,i) => 'Chitarra '+i), geo.mapArea(810,640), s => s.length * 8);
  assert.equal(labels.length,8);
  assert.equal(new Set(labels.map(l => l.y)).size,8);
  assert.ok(labels.every(l => l.left>=54 && l.right<=756));
});

test('ricerca per nota di base italiana, inglese e con alterazioni', () => {
  const r = {ref:'pack:test/keys/pad',category:'keys',root_midi:61.14};
  for (const t of ['Do♯4','C#4','Reb4','D♭4']) assert.ok(geo.matchName(t)(r), t);
  assert.ok(!geo.matchName('Do4')(r));
  assert.ok(geo.matchName('pad La4')({...r, root_midi:69}));
  assert.ok(!geo.matchName('basso La4')({...r, root_midi:69}));
});

test('Tutti include le categorie dopo la diciottesima e combina filtro e nota anche partendo da una traccia', async t => {
  const {G,punti,log} = setup();
  const panel = catalogPanel();
  punti.forEach((s,i) => {s.category = 'categoria'+i; s.root_midi = 69;});
  punti.push({...punti[19], ref:'../../suoni-miei/loops/un-piano.wav', root_midi:70});
  view.mount({G,store,panel,opts:{}});
  t.after(() => view.unmount());
  await tick();
  panel.send('scope', {'data-filter':'all'});
  assert.match(panel.innerHTML,/data-cat="categoria18"/);
  assert.match(panel.innerHTML,/21 suoni/);
  panel.send('cat', {'data-cat':'categoria19'});
  assert.match(panel.innerHTML,/2 suoni/);
  panel.send('name', {value:'La4'}, 'input');
  assert.match(panel.innerHTML,/1 suono/);
  panel.send('cat', {'data-cat':''});
  assert.match(panel.innerHTML,/20 suoni/);
  assert.deepEqual(log.apply,[]);
  assert.deepEqual(log.audition,[]);
});

test('il coro O mantiene il riferimento storico senza apparire tra i piatti', () => {
  const ref = 'pack:core/drums/hat-open/epic-choir-s-oh-mf-e4';
  const sound = {ref, category:'choir', role:'choir', root_midi:64.01, description:'Coro O mezzoforte E4 · soprano'};
  assert.equal(geo.guessRole(ref).categoria, 'choir');
  assert.equal(geo.displayName(sound), 'Coro O mezzoforte E4');
  assert.ok(!geo.matchName('hat')(sound));
  assert.ok(geo.matchName('coro Mi4')(sound));
  assert.equal(geo.displayName({ref:'pack:scene/scene/foley/colpo-di-lattina', description:'Colpo di lattina · Can hits'}), 'Colpo di lattina');
  assert.equal(geo.guessRole('pack:scene/scene/foley/colpo-di-lattina').categoria,'foley');
});

test('coro con vocale e nota distingue O da I anche se il nome contiene entrambe le lettere', () => {
  const sound = {ref:'pack:scene/scene/choir/coro-lungo-i-c4', category:'choir', subcategory:'sustain',
    root_midi:60.07, description:'Coro lungo I C4 · soprano'};
  assert.ok(geo.matchName('coro I Do4')(sound));
  assert.ok(!geo.matchName('coro O Do4')(sound));
});

test('le vocali dei tagli brevi della libreria usano gli stessi nomi dei cori tenuti', () => {
  const sound = {ref:'pack:crate/vocal/vox-chop-choir/vocal-chops-local-orks-vox-chop-choir-oo-c5',
    category:'vocal', subcategory:'vox_chop_choir', root_midi:72};
  assert.equal(geo.displayName(sound), 'Coro breve U C5');
  assert.ok(geo.matchName('coro U Do5')(sound));
  assert.ok(!geo.matchName('coro O Do5')(sound));
});

test('con strumenti diversi la prova isolata del coro mantiene la nota originale', async t => {
  const {G,punti,log} = setup({selected:['kick','lead','pad']});
  const panel = catalogPanel();
  const arr = store.state.model.arr;
  for (const id of ['lead','pad']) {
    arr.sounds[id] = {file:'pack:other/keys/keys/'+id};
    arr.tracks.push({...clone(arr.tracks[0]),id,sound:id});
  }
  const choir = {ref:'pack:scene/scene/choir/coro-lungo-i-c4', category:'choir', role:'choir',
    root_midi:60.07, x:.2,y:.6, licence:'CC-BY-4.0', music_use:'attribution', credit:'Coro <nome>'};
  punti.push(choir);
  store.set({playing:true, mode:'anteprima'});
  view.mount({G,store,panel,opts:{}});
  t.after(() => view.unmount());
  await tick();
  panel.send('focus', {'data-ref':choir.ref});
  assert.equal(log.preview.at(-1)[1].note,null);
  assert.equal(log.preview.at(-1)[1].root_midi,60.07);
  assert.match(panel.innerHTML,/Coro &lt;nome&gt;/);
  assert.equal(log.audition.length,0);
  assert.equal(log.apply.length,0);
});

test('a revised upload pitch can be tried, dismissed and explicitly kept on the same file', async t=>{
  const { G, log, punti }=setup();
  const panel=catalogPanel();
  const ref='../../suoni-miei/loops/take.wav';
  const sound={...punti[0],ref,category:'keys',role:'keys',upload:true,root_midi:57};
  punti.splice(0,1,sound);
  const prev={file:ref,root_midi:69,role:'keys',gain_db:-5,licence:'CC0-1.0'};
  store.state.model.arr.sounds.kick=prev;
  const before=clone(store.state.model.arr);
  store.set({playing:true,mode:'anteprima'});
  view.mount({G,store,panel,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  panel.send('focus',{'data-ref':ref});
  assert.equal(log.audition.at(-1)[2].root_midi,57);
  assert.match(panel.innerHTML,/Solo una sezione/);
  view.key({key:'Escape'});
  assert.deepEqual(store.state.model.arr,before);
  panel.send('focus',{'data-ref':ref});
  view.key({key:'Tab'});
  await tick();
  assert.equal(log.apply.length,1);
  assert.deepEqual(store.state.model.arr.sounds.kick,{...prev,root_midi:57});
  assert.deepEqual(store.state.model.arr.tracks,before.tracks);
});

test('layer requests are disposable during decode, during playback and on exit', async t => {
  const { G, log, punti } = setup();
  const panel = catalogPanel();
  const audio = store.services.audio;
  let finish;
  audio.sample = () => new Promise(resolve => { finish = resolve; });
  store.set({ playing:true, mode:'anteprima' });
  view.mount({ G, store, panel, opts:{} });
  t.after(() => view.unmount());
  await tick();
  const original = store.state.model;
  const layer = () => panel.send('layer', {'data-ref': punti[2].ref});
  layer();
  assert.match(panel.innerHTML,/PREPARO LO STRATO/);
  view.key({key:'Tab'});
  view.key({key:'Escape'});
  finish({duration:3});
  await tick();
  assert.deepEqual(log.updates, []);
  audio.sampleCached = ref => ({ duration: ref === punti[2].ref ? 3 : .21 });
  layer();
  assert.match(panel.innerHTML,/Tieni · Tab/);
  assert.equal(log.updates.at(-1)[0].tracks.length,2);
  panel.send('cancel');
  assert.equal(log.updates.at(-1)[0], original);
  layer();
  panel.send('focus', {'data-ref': punti[2].ref});
  assert.equal(log.updates.at(-1)[0], original);
  assert.deepEqual(log.audition.at(-1).slice(0,2), ['kick', punti[2].ref]);
  layer();
  assert.deepEqual(log.audition.at(-1), ['kick', null]);
  view.unmount();
  assert.equal(log.updates.at(-1)[0], original);
  assert.deepEqual(log.apply, []);
  assert.equal(store.state.playing,true);
});

test('mixed layer needs explicit confirmation and keeps all selected rows audible in Solo', async t => {
  const {G, log, punti} = setup({selected:['kick','lead']});
  const panel = catalogPanel();
  const arr = store.state.model.arr;
  arr.sounds.lead = {file:'lead.wav',role:'lead'};
  arr.tracks.push({...clone(arr.tracks[0]),id:'lead',sound:'lead'});
  store.set({playing:true,mode:'anteprima',model:buildModel(arr)});
  store.services.ascolta = {active:true};
  store.services.actions.select = selection => store.set({selection});
  view.mount({G,store,panel,opts:{}});
  t.after(() => view.unmount());
  await tick();
  panel.send('layer', {'data-ref':punti[4].ref});
  await tick();
  assert.match(panel.innerHTML,/Tieni su 2 tracce/);
  assert.equal(log.updates.at(-1)[1].size,2);
  view.key({key:'Tab'});
  view.key({key:'Enter'});
  assert.equal(log.apply.length,0);
  panel.send('confirm-all');
  assert.equal(log.apply.length,1);
  assert.deepEqual(store.state.selection.tracks,['kick','lead','kick+2','lead+2']);
  assert.equal(store.state.model.arr.sounds.lead.file,'lead.wav');
  assert.equal(store.state.model.arr.sounds['lead+2'].file,punti[4].ref);
});

test('the kept layer opens its own geometry, with a local source missing from the catalog', async t => {
  const {G, log, punti} = setup();
  const panel = catalogPanel();
  const arr = store.state.model.arr;
  arr.sounds.kick.file = 'parts/old.wav';
  store.set({ model:buildModel(arr) });
  const samples = new Map([[punti[4].ref,{duration:2}]]);
  store.services.audio.sampleCached = ref => samples.get(ref);
  store.services.audio.sample = async ref => {
    assert.equal(ref,'parts/old.wav');
    samples.set(ref,{duration:.22});
    return samples.get(ref);
  };
  store.services.actions.select = selection => store.set({selection});
  store.services.actions.openView = (id, opts) => log.views.push([id,opts.track]);
  view.mount({G,store,panel,opts:{}});
  t.after(() => view.unmount());
  await tick();
  panel.send('layer', {'data-ref':punti[4].ref});
  await tick();
  assert.ok(log.updates.at(-1)[0].byId.get('kick+2').events[0].max_s < .26);
  view.key({key:'Enter'});
  assert.equal(log.apply.length,0);
  panel.send('keep');
  assert.match(panel.innerHTML,/data-act="layer-shape"/);
  panel.send('layer-shape',{'data-id':'kick+2'});
  assert.deepEqual(store.state.selection.tracks,['kick+2']);
  assert.deepEqual(log.views,[['scolpisci','kick+2']]);
});

test('Preset V6 separa i motori, combina la ricerca e non cambia la traccia', async t => {
  const {G,punti,log} = setup();
  const panel = catalogPanel();
  const patch = {...punti[0], category:'synth', ref:'pack:presets/surge/bass/low-aabbccddeeff',
    description:'Low Sky · surge:Basses/Low Sky · Artista', preset:'surge:Basses/Low Sky'};
  punti.push(patch, {...patch,ref:'pack:presets/dexed/bass/sub-112233445566',
    description:'Low Echo · dexed:1/1', preset:'dexed:1/1'});
  view.mount({G,store,panel,opts:{}});
  t.after(() => view.unmount());
  await tick();
  panel.send('scope', {'data-filter':'preset'});
  assert.match(panel.innerHTML,/2 suoni/);
  assert.match(panel.innerHTML,/Surge XT · 1/);
  panel.send('name', {value:'low'}, 'input');
  panel.send('engine', {'data-engine':'surge'});
  assert.match(panel.innerHTML,/1 suono/);
  assert.match(panel.innerHTML,/Low Sky/);
  assert.doesNotMatch(panel.innerHTML,/Low Echo/);
  panel.send('engine', {'data-engine':'dexed'});
  assert.match(panel.innerHTML,/Low Echo/);
  panel.send('scope', {'data-filter':'all'});
  assert.match(panel.innerHTML,/22 suoni/);
  assert.deepEqual(log.apply,[]);
  assert.deepEqual(log.audition,[]);
});

test('pan, pinch and cancellation never audition. A click at the projected position chooses the original sound',async t=>{
  const {G,punti,log}=setup({selected:[]});
  view.mount({G,store,panel:catalogPanel(),opts:{}});
  t.after(()=>view.unmount());
  await tick();
  const p=geo.toScreen(punti[8],geo.mapArea(G.w,G.h,{top:104,bottom:90}));
  const send=(type,x,id=1,raw={})=>view.pointer({type,x,y:p.y,raw:{pointerId:id,...raw}});
  send('down',p.x);
  send('up',p.x,1,{type:'pointercancel'});
  send('down',p.x);
  send('down',p.x+20,2);
  send('move',p.x+40,2);
  send('up',p.x+40,2);
  send('up',p.x);
  send('down',p.x);
  send('move',p.x+22);
  send('up',p.x+22);
  assert.equal(log.preview.length,0);
  assert.equal(log.apply.length,0);
  send('down',p.x+22);
  send('up',p.x+22);
  assert.equal(log.preview.at(-1)[0],punti[8].ref);
  view.key({key:'Escape'});
  assert.equal(view.key({key:'0'}),true);
  send('down',p.x);
  send('up',p.x);
  assert.equal(log.preview.at(-1)[0],punti[8].ref);
});

test('reopening reuses the immutable bank, changing one record or an alias refreshes the search index',async t=>{
  const {G,punti}=setup({selected:[]});
  const panel=catalogPanel();
  const old=globalThis.window;
  let aliases={};
  globalThis.window={localStorage:{getItem:()=>JSON.stringify(aliases)}};
  let reads=0;
  Object.defineProperty(punti[8],'description',{get(){reads++;return 'Kalimba';}});
  t.after(()=>{
    view.unmount();
    if (old===undefined) delete globalThis.window;
    else globalThis.window=old;
  });
  async function visit(query) {
    view.mount({G,store,panel,opts:{}});
    await tick();
    panel.send('name',{value:query},'input');
    const one=/1 suono/.test(panel.innerHTML);
    view.unmount();
    return one;
  }
  assert.ok(await visit('Kalimba'));
  const count=reads;
  assert.ok(count>0);
  assert.ok(await visit('Kalimba'));
  assert.equal(reads,count);
  punti[8]={...punti[8],description:'Serenata'};
  assert.equal(await visit('Kalimba'),false);
  assert.ok(await visit('Serenata'));
  aliases[punti[8].ref]='Aurora';
  assert.ok(await visit('Aurora'));
  aliases={};
  assert.equal(await visit('Aurora'),false);
});

test('dwell auditions the beat, mouseout reverts, click pins without a second attack, Esc restores',async t=>{
  const {point,model,log,sound}=liveLibrary();
  t.after(()=>view.unmount());
  await tick();
  const hover=()=>view.pointer({type:'move',...point});
  hover();
  await tick(220);
  assert.deepEqual(log.audition.at(-1),['kick',sound.ref,{root_midi:31}]);
  view.pointer({type:'leave'});
  assert.deepEqual(log.audition.at(-1),['kick',null]);
  hover();
  await tick(220);
  view.pointer({type:'down',...point});
  view.pointer({type:'up',...point});
  view.pointer({type:'leave'});
  assert.equal(log.audition.length,3);
  view.key({key:'Escape'});
  assert.deepEqual(log.audition.at(-1),['kick',null]);
  assert.equal(store.state.model,model);
  assert.equal(store.state.playing,true);
  assert.deepEqual(log.apply,[]);
});

test('one slow decode, only the last settled sound follows, no stale playback on exit',async t=>{
  const {G,point,log}=liveLibrary();
  t.after(()=>view.unmount());
  const jobs=[];
  store.services.audio.prepareHover=ref=>new Promise(resolve=>jobs.push({ref,resolve}));
  await tick();
  const area=geo.mapArea(G.w,G.h,{top:104,bottom:128});
  const move=x=>view.pointer({type:'move',...geo.toScreen({x,y:0},area)});
  view.pointer({type:'move',...point});
  await tick(220);
  move(.5);
  await tick(220);
  move(.75);
  await tick(220);
  assert.equal(jobs.length,1);
  jobs[0].resolve(true);
  await tick();
  assert.equal(jobs.length,2);
  assert.match(jobs[1].ref,/kick\/k3$/);
  view.pointer({type:'leave'});
  jobs[1].resolve(true);
  await tick();
  assert.deepEqual(log.audition,[]);
  assert.deepEqual(log.apply,[]);
});

test('hover on touch, a cancelled dwell or a wheel gesture never reads a sample',async t=>{
  const {point,log}=liveLibrary();
  t.after(()=>view.unmount());
  const reads=[];
  store.services.audio.prepareHover=ref=>reads.push(ref);
  await tick();
  view.pointer({type:'move',...point,raw:{pointerType:'touch'}});
  await tick(215);
  view.pointer({type:'leave'});
  view.pointer({type:'move',...point});
  view.key({key:'Escape'});
  view.pointer({type:'leave'});
  view.pointer({type:'move',...point});
  view.pointer({type:'wheel',...point,deltaY:-30});
  await tick(215);
  assert.deepEqual(reads,[]);
  assert.deepEqual(log.audition,[]);
  assert.deepEqual(log.views,[]);
});

test('pinned trials show the destination when stopped and clear details above the confirmation buttons', async t => {
  const { G, log, punti } = setup();
  const panel = catalogPanel();
  view.mount({ G, store, panel, opts: {} });
  t.after(() => view.unmount());
  await tick();
  panel.send('lens');
  panel.send('more');
  assert.match(panel.innerHTML, /class="cs-details" *>/);
  panel.send('focus', {'data-ref': punti[4].ref});
  await tick();
  assert.match(panel.innerHTML, /class="cs-details" hidden/);
  assert.match(panel.innerHTML, /class="cs-h cs-monitor">KICK/);
  assert.match(panel.innerHTML, /data-act="whole"/);
  assert.match(panel.innerHTML, /data-act="section"/);
  assert.doesNotMatch(panel.innerHTML.split('class="cs-trial"')[1].split('class="cs-details"')[0], /Rinomina|Annulla|Porta in Tela|Clic fuori/);
  assert.equal(log.apply.length, 0);
  panel.send('cancel');
  panel.send('more');
  panel.send('layer', {'data-ref': punti[4].ref});
  await tick();
  assert.match(panel.innerHTML, /class="cs-details" hidden/);
  assert.match(panel.innerHTML, /data-act="cancel"/);
  assert.equal(log.apply.length, 0);
});

test('orange selection constrains search, auditions and commits exactly one compatible row, blank click releases it',async t=>{
  const {G,log,punti}=setup();
  const panel=catalogPanel();
  const arr=store.state.model.arr;
  arr.sounds.lead={file:'pack:other/keys/lead/new-lead',role:'lead'};
  for (const id of ['hat','snare','lead']) {
    arr.sounds[id]={file:'pack:core/'+(id==='lead'?'keys':'drums')+'/'+id+'/base',role:id};
    arr.tracks.push({...clone(arr.tracks[0]),id,sound:id,bus:id==='lead'?'music':'drums'});
  }
  const names=['kick','hat','snare'];
  const model=buildModel(arr);
  punti.push({ref:'pack:presets/surge/lead/snarling-cat',category:'synth',role:'lead',x:.1,y:.3});
  store.set({model,playing:true,mode:'anteprima',solo:names,selection:{scope:'riga',tracks:names}});
  view.mount({G,store,panel,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  assert.match(panel.innerHTML,/20 suoni/);
  panel.send('name',{value:'gatto'},'input');
  assert.match(panel.innerHTML,/0 suoni/);
  panel.send('name',{value:''},'input');
  const area=geo.mapArea(G.w,G.h,{top:104,bottom:128});
  const p=geo.toScreen(punti[6],area);
  const click=point=>{for(const type of ['down','up']) view.pointer({type,...point})};
  view.pointer({type:'move',...p});
  await tick(210);
  click(p);
  assert.equal(log.preview.length,0);
  assert.equal(log.audition.length,1);
  assert.deepEqual(log.audition[0].slice(0,2),['kick',punti[6].ref]);
  click({x:area.x0+40,y:area.y0+40});
  assert.deepEqual(log.audition.at(-1),['kick',null]);
  assert.equal(log.apply.length,0);
  view.pointer({type:'move',...p});
  await tick(210);
  assert.equal(log.audition.length,3);
  click(p);click({x:area.x0+40,y:area.y0+40});
  assert.deepEqual(log.audition.at(-1),['kick',null]);
  click(p);
  view.key({key:'Tab'});
  await tick();
  assert.equal(log.apply.length,1);
  const result=store.state.model.arr;
  assert.equal(result.sounds.kick.file,punti[6].ref);
  for(const id of ['snare','hat','lead']) assert.deepEqual(result.sounds[id],arr.sounds[id]);
});

test('hover from rest borrows the transport for a real attack and restores the cursor on leave',async t=>{
  const {G,punti,log}=setup({selected:[]});
  const arr=store.state.model.arr;
  arr.bars=8;
  arr.tracks[0].parts[0].hits=[[3,0,1]];
  const model=buildModel(arr);
  store.set({model});
  const calls=[];
  Object.assign(store.services.audio,{
    position:()=>1.25,
    play:at=>{calls.push(['play',at]);store.set({playing:true})},
    stop:()=>{calls.push(['stop']);store.set({playing:false})},
    seek:at=>calls.push(['seek',at]),
  });
  view.mount({G,store,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  const p=geo.toScreen(punti[6],geo.mapArea(G.w,G.h,{top:104,bottom:128}));
  view.pointer({type:'move',...p});
  await tick(210);
  assert.equal(store.state.playing,true);
  assert.equal(log.preview.length,0);
  assert.equal(log.updates[0][0].byId.get('kick').ref,punti[6].ref);
  assert.equal(log.updates[0][2],true);
  view.pointer({type:'leave'});
  assert.equal(store.state.playing,false);
  assert.deepEqual(calls,[['play',3*model.barS-.10],['stop'],['seek',1.25]]);
  assert.equal(log.updates.at(-1)[0],model);
  assert.equal(log.apply.length,0);
});

test('↑↓ keeps one timbre, skips distant, muted and melodic lines, double click applies the audible draft',async t=>{
  const {G,punti,log}=setup({selected:[]});
  const arr=store.state.model.arr;
  arr.bars=16;
  for (const id of ['far','muted','lead','snare','rim']) {
    arr.sounds[id]={file:'pack:core/'+(id==='lead'?'keys':'drums')+'/'+id+'/base',role:id};
    arr.tracks.push({id,sound:id,bus:id==='lead'?'music':'drums',parts:[
      {hits:id==='lead'?[[0,4,1,65],[0,9,1,67]]:[[id==='far'?10:0,4,1]]}
    ]});
  }
  store.clock=()=>0;
  const model=buildModel(arr);
  store.set({model,playing:true,mode:'anteprima',mute:['muted']});
  view.mount({G,store,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  const p=geo.toScreen(punti[6],geo.mapArea(G.w,G.h,{top:104,bottom:128}));
  view.pointer({type:'move',...p});
  await tick(210);
  for (const [key,id] of [['ArrowDown','snare'],['ArrowDown','rim'],['ArrowUp','snare']]) {
    assert.equal(view.key({key}),true);
    assert.equal(log.updates.at(-1)?.[0].byId.get(id).ref,punti[6].ref);
    assert.equal(store.state.model,model);
    assert.equal(log.apply.length,0);
  }
  const draft=log.updates.at(-1)[0];
  for (const type of ['down','up','down','up']) view.pointer({type,...p});
  assert.equal(log.apply.length,0);
  view.pointer({type:'dblclick',...p});
  await tick();
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,draft.arr);
});

async function openOrchestra(t) {
  const {G,punti,log}=setup({selected:['kick','snare']});
  const arr=store.state.model.arr;
  arr.bars=8;
  arr.sounds.snare={file:'pack:core/drums/snare/base',role:'snare'};
  arr.tracks.push({id:'snare',bus:'drums',sound:'snare',parts:[{hits:[[1,4,1]]}]},
    {id:'voce',bus:'vocals',stem:'takes/original.wav',parts:[{from:0,to:8}]});
  for (let i=0;i<6;i++) punti.push({ref:'pack:core/drums/snare/'+i,role:'snare',category:'drums',x:.1+i*.11,y:.15});
  const panel=catalogPanel();
  const model=buildModel(arr);
  store.set({model,playing:true,mode:'anteprima',selection:{tracks:['kick','snare'],scope:'riga'}});
  const reads=[];
  store.services.audio.prepareHover=async ref=>{reads.push(ref); return {duration:1};};
  view.mount({G,store,panel,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  assert.doesNotMatch(panel.innerHTML,/data-act="orchestra"/);
  assert.match(panel.innerHTML,/data-act="monitor" data-mode="music"/);
  panel.send('monitor');
  assert.match(panel.innerHTML,/data-mode="solo"/);
  panel.send('monitor');
  assert.match(panel.innerHTML,/data-mode="constellation"/);
  const point=geo.toScreen(punti[6],geo.mapArea(G.w,G.h,{top:104,bottom:128}));
  const click=()=>{ for (const type of ['down','up']) view.pointer({type,...point}); };
  const hover=(i=6)=>view.pointer({type:'move',...geo.toScreen(punti[i],geo.mapArea(G.w,G.h,{top:104,bottom:128}))});
  return {log,punti,panel,point,click,reads,model,hover};
}

test('Costellazione previews on hover, click pins and Porta keeps the exact draft without a second decode', async t=>{
  const {log,punti,click,reads,model,hover,panel}=await openOrchestra(t);
  hover();
  await tick(150);
  const draft=log.updates[0][0];
  assert.equal(draft.byId.get('kick').ref,punti[6].ref);
  assert.notEqual(draft.byId.get('snare').ref,model.byId.get('snare').ref);
  assert.deepEqual(draft.arr.tracks.at(-1),model.arr.tracks.at(-1));
  assert.equal(store.state.model,model);
  assert.equal(log.apply.length,0);
  click();
  assert.equal(log.apply.length,0);
  assert.match(panel.innerHTML,/Porta solo/);
  panel.send('keep');
  hover();
  await tick(150);
  view.pointer({type:'leave'});
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,draft.arr);
  assert.equal(log.updates.length,1);
  assert.equal(reads.length,2);
});

test('Costellazione skips flyovers and touch, releases previews on mouseout, and does not commit on drag', async t=>{
  const {log,point,reads,hover,model}=await openOrchestra(t);
  hover();
  view.pointer({type:'leave'});
  view.pointer({type:'move',...point,raw:{pointerType:'touch'}});
  await tick(150);
  assert.deepEqual(reads,[]);
  hover();
  await tick(150);
  view.pointer({type:'leave'});
  assert.equal(log.updates.length,2);
  assert.equal(log.updates.at(-1)[0],model);
  hover();
  await tick(150);
  view.pointer({type:'down',...point});
  view.pointer({type:'move',x:point.x+14,y:point.y});
  view.pointer({type:'up',x:point.x+14,y:point.y});
  assert.equal(log.updates.at(-1)[0],model);
  assert.equal(log.apply.length,0);
});

test('Costellazione discards stale loads, auditions only the latest target, cancels for recording',async t=>{
  const {log,hover,model,punti}=await openOrchestra(t);
  let unblock;
  const wait=new Promise(resolve=>{unblock=resolve;});
  store.services.audio.prepareHover=()=>wait;
  hover();
  await tick(150);
  hover(7);
  await tick(150);
  hover(8);
  await tick(150);
  unblock(true);
  await tick();
  assert.equal(log.updates.length,1);
  assert.equal(log.updates[0][0].byId.get('kick').ref,punti[8].ref);
  store.set({voiceRec:{active:true}});
  assert.equal(log.updates.at(-1)[0],model);
  assert.equal(log.apply.length,0);
});

test('Costellazione from pause returns to the original position on hover exit',async t=>{
  const {log,hover,model}=await openOrchestra(t);
  const calls=[];
  Object.assign(store.services.audio,{
    position:()=>2.5,
    play:at=>{calls.push(['play',at]);store.set({playing:true});},
    stop:()=>{calls.push(['stop']);store.set({playing:false});},
    seek:at=>calls.push(['seek',at]),
  });
  store.set({playing:false});
  hover();
  await tick(150);
  assert.equal(store.state.playing,true);
  view.pointer({type:'leave'});
  assert.deepEqual(calls,[['play',0],['stop'],['seek',2.5]]);
  assert.equal(log.updates.at(-1)[0],model);
  assert.equal(log.apply.length,0);
});

test('Costellazione quick click previews, keeps a seed across variants and confirms one exact group', async t=>{
  const {log,punti,panel,point,click,reads,model}=await openOrchestra(t);
  click();
  view.key({key:'Tab'});
  assert.equal(log.apply.length,0);
  await tick();
  assert.equal(log.updates.length,1,JSON.stringify(log.toasts));
  assert.equal(reads.length,2);
  const draft=log.updates[0][0];
  assert.equal(draft.byId.get('kick').ref,punti[6].ref);
  assert.notEqual(draft.byId.get('snare').ref,model.byId.get('snare').ref);
  assert.deepEqual(draft.arr.tracks.at(-1),model.arr.tracks.at(-1));
  assert.equal(store.state.model,model);
  panel.send('variant');
  await tick();
  assert.equal(log.updates.length,2);
  const next=log.updates[1][0];
  assert.equal(next.byId.get('kick').ref,punti[6].ref);
  assert.notEqual(next.byId.get('snare').ref,draft.byId.get('snare').ref);
  view.pointer({type:'dblclick',...point});
  assert.equal(log.apply.length,0);
  assert.ok(view.key({key:'Tab'}));
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,next.arr);
  assert.equal(log.updates.length,2);
});

test('Costellazione rolls back on Escape and ignores slow decodes after changes or recording', async t=>{
  const {log,panel,click,model}=await openOrchestra(t);
  click();
  await tick();
  assert.equal(log.updates.length,1);
  view.key({key:'Escape'});
  assert.equal(log.updates[1][0],model);
  let resolve;
  const wait=new Promise(r=>resolve=r);
  store.services.audio.prepareHover=()=>wait;
  click();
  store.set({voiceRec:{active:true}});
  resolve({duration:2});
  await tick();
  click();
  await tick();
  assert.equal(log.updates.length,2);
  assert.equal(log.apply.length,0);
  store.set({voiceRec:null});
  panel.send('monitor');
  assert.match(panel.innerHTML,/data-mode="music"/);
  click();
  assert.equal(log.audition.length,1);
});

test('Costellazione from rest borrows the transport, Escape restores the original cursor once', async t=>{
  const {log,click,model}=await openOrchestra(t);
  const transport=[];
  Object.assign(store.services.audio,{
    position:()=>2.5,
    play:at=>{transport.push(['play',at]);store.set({playing:true});},
    stop:()=>{transport.push(['stop']);store.set({playing:false});},
    seek:at=>transport.push(['seek',at]),
  });
  store.set({playing:false});
  click();
  await tick();
  assert.equal(store.state.playing,true);
  view.key({key:'Escape'});
  assert.equal(store.state.playing,false);
  assert.deepEqual(transport,[['play',0],['stop'],['seek',2.5]]);
  assert.equal(log.updates.length,2);
  assert.equal(log.updates[1][0],model);
});

test('a variant started from rest replaces the excerpt timer and releases both palette pins',async t=>{
  const {click,panel,model}=await openOrchestra(t);
  const active=new Set(), calls=[];
  Object.assign(store.services.audio,{
    position:()=>2.5,
    pinAudition:refs=>{
      assert.ok(!refs.includes(model.byId.get('voce').ref));
      assert.ok(refs.includes(model.byId.get('snare').ref));
      active.add(refs);
      return ()=>assert.ok(active.delete(refs));
    },
    play:at=>{calls.push(['play',at]);store.set({playing:true});},
    stop:()=>{calls.push(['stop']);store.set({playing:false});},
    seek:at=>calls.push(['seek',at]),
  });
  store.set({playing:false});
  t.mock.timers.enable({apis:['setTimeout']});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  click();
  await flush();
  assert.equal(active.size,1);
  const [first]=active;
  t.mock.timers.tick(250);
  panel.send('variant');
  await flush();
  assert.equal(active.size,1);
  assert.ok(!active.has(first));
  assert.deepEqual(calls,[['play',0],['stop'],['seek',2.5],['play',0]]);
  assert.ok(store.state.playing);
  view.key({key:'Escape'});
  assert.equal(active.size,0);
  assert.deepEqual(calls.slice(-2),[['stop'],['seek',2.5]]);
  t.mock.timers.tick(60000);
  assert.equal(calls.length,6);
});

test('the note cycles back to music without committing a constellation or losing the original tracks', async t=>{
  const {panel,click,log,model}=await openOrchestra(t);
  click();
  await tick();
  assert.notEqual(log.updates.at(-1)[0],model);
  panel.send('monitor');
  assert.match(panel.innerHTML,/data-mode="music"/);
  assert.equal(log.updates.at(-1)[0],model);
  assert.equal(log.apply.length,0);
  assert.equal(store.state.model,model);
  assert.equal(panel.innerHTML.match(/data-act="monitor"/g).length,1);
  store.set({voiceRec:{active:true}});
  panel.send('monitor');
  assert.match(panel.innerHTML,/data-mode="music"/);
});

test('Costellazione search and recent buttons preview on hover, click commits only the active version', async t=>{
  const {panel,punti,log,model}=await openOrchestra(t);
  const a={'data-ref':punti[6].ref},b={'data-ref':punti[7].ref};
  panel.send('focus',a,'mouseover');
  await tick(150);
  assert.equal(log.updates[0][0].byId.get('kick').ref,punti[6].ref);
  panel.send('focus',a,'mouseout');
  assert.equal(log.updates.at(-1)[0],model);
  panel.send('recent',b,'mouseover');
  await tick(150);
  const trial=log.updates.at(-1)[0];
  assert.equal(trial.byId.get('kick').ref,punti[7].ref);
  panel.send('recent',b);
  assert.equal(log.apply.length,0);
  panel.send('keep');
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,trial.arr);
});

test('early click does not keep unheard audio, second click keeps the existing preview',async t=>{
  const {click,hover,log}=await openOrchestra(t);
  let unblock;
  const wait=new Promise(resolve=>{unblock=resolve;});
  store.services.audio.prepareHover=()=>wait;
  hover();
  await tick(150);
  click();
  unblock(true);
  await tick();
  assert.equal(log.updates.length,1);
  assert.equal(log.apply.length,0);
  click();
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,log.updates[0][0].arr);
});

test('Costellazione with Auto measures decoded sounds once and keeps the balanced preview including the untouched vocal',async t=>{
  const {log,model,hover,click}=await openOrchestra(t);
  let reads=0;
  const pcm=value=>({length:48000,numberOfChannels:1,sampleRate:48000,
    getChannelData:()=>{reads++;return new Float32Array(48000).fill(value);}});
  const old=pcm(.1), loud=pcm(.7);
  const refs=new Set(model.tracks.map(t=>t.ref));
  store.services.monitorState=()=>({auto:true});
  store.services.audio.sampleCached=ref=>refs.has(ref)?old:loud;
  hover();
  await tick(160);
  const preview=log.updates.at(-1)[0];
  assert.equal(preview.arr.meta.constellation_mix.kick.db,-8);
  assert.equal(reads,2);
  assert.deepEqual(preview.arr.tracks.at(-1),model.arr.tracks.at(-1));
  assert.equal(model.arr.meta?.constellation_mix,undefined);
  click();
  view.key({key:"Tab"});
  assert.equal(store.state.model.arr,preview.arr);
  assert.equal(reads,2);
});

test('Costellazione filters hover, playback and Keep to one row, leaving the rest untouched',async t=>{
  const {log,punti,panel,reads,model,hover,click}=await openOrchestra(t);
  const groups=[];
  store.services.audio.libraryGroup=ids=>groups.push(ids && [...ids]);
  store.set({selection:{scope:'riga',tracks:['kick']}});
  assert.deepEqual(groups.at(-1),['kick']);
  panel.send('focus',{'data-ref':punti[20].ref},'mouseover');
  await tick(160);
  assert.deepEqual(reads,[]);
  hover();
  await tick(160);
  assert.deepEqual(reads,[punti[6].ref]);
  const draft=log.updates.at(-1)[0];
  assert.equal(draft.byId.get('kick').ref,punti[6].ref);
  assert.deepEqual(draft.arr.tracks.slice(1),model.arr.tracks.slice(1));
  click();
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,draft.arr);
  panel.send('monitor');
  assert.equal(groups.at(-1),null);
});

test('changing the group during decode discards stale previews even with just vocals left',async t=>{
  const {log,punti,panel,model,hover}=await openOrchestra(t);
  const groups=[];
  let finish;
  store.services.audio.libraryGroup=ids=>groups.push(ids && [...ids]);
  store.services.audio.prepareHover=()=>new Promise(resolve=>{finish=resolve;});
  store.set({selection:{scope:'riga',tracks:['kick']}});
  hover();
  await tick(160);
  store.set({selection:{scope:'riga',tracks:['voce']}});
  finish({duration:1});
  await tick();
  assert.deepEqual(groups.at(-1),['voce']);
  assert.equal(log.updates.length,0);
  store.services.audio.prepareHover=async()=>({duration:1});
  panel.send('focus',{'data-ref':punti[6].ref},'mouseover');
  await tick(160);
  assert.equal(log.updates.length,0);
  store.set({pinnedRows:['snare','voce'],solo:['snare','voce']});
  panel.send('focus',{'data-ref':punti[20].ref},'mouseover');
  await tick(160);
  assert.deepEqual(groups.at(-1),['snare','voce']);
  const draft=log.updates.at(-1)[0];
  assert.equal(draft.byId.get('snare').ref,punti[20].ref);
  assert.equal(draft.byId.get('kick').ref,model.byId.get('kick').ref);
  assert.deepEqual(draft.arr.tracks.at(-1),model.arr.tracks.at(-1));
  store.set({pinnedRows:null,solo:[]});
});

test('Porta solo previews and commits just the chosen sounds and their measured Auto levels',async t=>{
  const {log,model,hover,click,panel,reads}=await openOrchestra(t);
  const pcm=v=>({length:400,numberOfChannels:1,sampleRate:8000,getChannelData:()=>new Float32Array(400).fill(v)});
  const refs=new Set(model.tracks.map(t=>t.ref));
  store.services.monitorState=()=>({auto:true});
  store.services.audio.sampleCached=ref=>pcm(refs.has(ref)?.1:.8);
  hover();await tick(160);
  const full=log.updates.at(-1)[0];
  click();
  panel.send('pick');
  assert.equal(log.updates.at(-1)[0],model);
  panel.send('keep');
  assert.equal(log.apply.length,0);
  panel.send('choose-row',{'data-id':'snare'});
  const partial=log.updates.at(-1)[0];
  assert.equal(partial.byId.get('snare').ref,full.byId.get('snare').ref);
  assert.equal(partial.byId.get('kick').ref,model.byId.get('kick').ref);
  assert.deepEqual(partial.arr.meta.constellation_mix,{snare:full.arr.meta.constellation_mix.snare});
  assert.deepEqual(partial.arr.tracks.at(-1),model.arr.tracks.at(-1));
  assert.equal(store.state.model,model);
  panel.send('keep');
  assert.equal(log.apply.length,1);
  assert.equal(store.state.model.arr,partial.arr);
  assert.equal(reads.length,0);
});

test('Library shows all matching stars, with search, monitor and saved sounds', async t=>{
  const {G,punti,log}=setup();
  const panel=catalogPanel();
  const model=buildModel({...store.state.model.arr,bars:4});
  for (let i=20;i<44;i++) punti.push({...punti[i%20],ref:'pack:core/drums/kick/k'+i});
  store.set({model,playing:true});
  view.mount({G,store,panel,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  const checkBar=()=>{
    assert.doesNotMatch(panel.innerHTML,/Scopri|data-act="(?:discover|affinity|suggest)"/);
    for (const key of ['monitor','shelf','lens']) assert.ok(panel.innerHTML.includes('data-act="'+key+'"'));
  };
  checkBar();
  panel.send('lens');
  panel.send('name',{value:'cassa'},'input');
  checkBar();
  assert.match(panel.innerHTML,/44 suoni/);
  panel.send('name',{value:'k43'},'input');
  assert.match(panel.innerHTML,/1 suono</);
  assert.match(panel.innerHTML,/data-ref="pack:core\/drums\/kick\/k43"/);
  assert.equal(log.audition.length,0);
  assert.equal(log.apply.length,0);
  assert.equal(store.state.model,model);
});

test('Switching group cancels the constellation trial and leaves the voice intact', async t=>{
  const {log,panel,model,click}=await openOrchestra(t);
  assert.doesNotMatch(panel.innerHTML,/data-act="discover"/);
  click();
  await tick();
  const preview=log.updates.at(-1)[0];
  assert.notEqual(preview.byId.get('kick').ref,model.byId.get('kick').ref);
  assert.equal(preview.byId.get('voce').ref,model.byId.get('voce').ref);
  store.set({pinnedRows:['voce']});
  assert.equal(log.updates.at(-1)[0],model);
  assert.equal(log.apply.length,0);
});

test('Preferiti recalls outside the current search, preserving filters, audition and arrangement until explicit keep', async t=>{
  const {G,punti,log}=setup();
  const panel=catalogPanel();
  const {soundPreferences}=await import('../../../src/roccia_music/studio/web/js/preferenze-suoni.js');
  const prefs=soundPreferences(store);
  const model=buildModel({...store.state.model.arr,bars:4});
  store.set({model,playing:true});
  view.mount({G,store,panel,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  const a=punti[7].ref,b=punti[8].ref;
  panel.send('focus',{'data-ref':a});
  assert.equal(view.key({key:'f'}),true);
  assert.equal(prefs.favorite(a),true);
  assert.deepEqual(prefs.refs('recent',[a]),[]);
  panel.send('lens');
  panel.send('name',{value:'k8'},'input');
  panel.send('focus',{'data-ref':b});
  assert.equal(log.audition.at(-1)[1],b);
  assert.ok(panel.innerHTML.includes('data-ref="'+b+'"'));
  const previous=log.audition.slice();
  assert.equal(view.key({key:'F',shiftKey:true}),true);
  assert.match(panel.innerHTML,/data-act="recall"[^>]+Prova k7/);
  panel.send('shelf-tab',{'data-list':'recent'});
  assert.doesNotMatch(panel.innerHTML,/data-act="recall"/);
  view.key({key:'Escape'});
  assert.deepEqual(log.audition,previous);
  assert.equal(log.apply.length,0);
  assert.equal(store.state.model,model);
  panel.send('shelf');
  panel.send('recall',{'data-ref':a});
  assert.equal(log.audition.at(-1)[1],a);
  assert.ok(panel.innerHTML.includes('data-ref="'+b+'"'));
  assert.equal(store.state.model,model);
  panel.send('keep');
  await tick();
  assert.equal(log.apply.length,1);
  assert.deepEqual(prefs.refs('recent',[a,b]),[a]);
  panel.send('shelf');
  panel.send('shelf-tab',{'data-list':'recent'});
  panel.send('clear-recent');
  assert.deepEqual(prefs.refs('recent',[a,b]),[]);
  assert.equal(prefs.favorite(a),true);
  panel.send('favorite',{'data-ref':a});
  assert.equal(prefs.favorite(a),false);
  assert.equal(log.apply.length,1);
});

test('Recenti stores only applied rows from an orchestra and never the discarded trial', async t=>{
  const {panel,punti,click,log}=await openOrchestra(t);
  const {soundPreferences}=await import('../../../src/roccia_music/studio/web/js/preferenze-suoni.js');
  const prefs=soundPreferences(store);
  const refs=punti.map(s=>s.ref);
  click();
  await tick();
  assert.deepEqual(prefs.refs('recent',refs),[]);
  const draft=log.updates.at(-1)[0];
  const snare=draft.byId.get('snare').ref;
  panel.send('pick');
  panel.send('choose-row',{'data-id':'snare'});
  panel.send('keep');
  assert.equal(log.apply.length,1);
  assert.deepEqual(prefs.refs('recent',refs),[snare]);
});

test('demo has no favorites controls, shortcuts or persistent writes', async t=>{
  const {G,punti}=setup();
  store.services.api.demo={names:[]};
  const panel=catalogPanel();
  view.mount({G,store,panel,opts:{}});
  t.after(()=>view.unmount());
  await tick();
  panel.send('focus',{'data-ref':punti[4].ref});
  panel.send('shelf');
  assert.equal(view.key({key:'f'}),false);
  assert.equal(view.key({key:'F',shiftKey:true}),false);
  assert.doesNotMatch(panel.innerHTML,/data-act="(?:favorite|shelf|recall)"/);
});

test('orchestra previews reuse only unchanged scores and isolate levels, vertices and MIDI', () => {
  const arr={bpm:115,bars:4,sounds:{one:{file:'old',gain_db:-2}},tracks:[
    {id:'a',sound:'one',parts:[{hits:[[1,0,1]]}]},
    {id:'b',sound:'one',parts:[{hits:[[2,1,.75]]}]},
    {id:'c',stem:'lead.wav',parts:[{from:0,to:3}]},
  ],meta:{roccia_vertices:{a:{ref:'old'}},roccia_midi:{}}};
  const snapshot=clone(arr);
  const base=buildModel(arr,{project:'demo',version:'v2',file:'arr.json'});
  const choices=[{id:'a',ref:'new'},{id:'c',ref:'flute',events:[{bar:0,step:4,vel:1,note:62,max_s:.25}]}];
  const draft=previewSounds(arr,choices.values());
  const model=previewModel(draft,base);
  assert.deepEqual(model,buildModel(edit.setSounds(arr,choices),base));
  assert.equal(model.byId.get('a').events,base.byId.get('a').events);
  assert.equal(model.byId.get('b').active,base.byId.get('b').active);
  assert.equal(model.byId.get('c').events[0].note,62);
  draft.sounds[draft.tracks[0].sound].gain_db=3;
  assert.equal(draft.sounds.one.gain_db,-2);
  assert.deepEqual(arr,snapshot);
  for (const change of [{bpm:90},{bars:6},{tracks:[{...draft.tracks[0],note:50}]},
    {tracks:[{...draft.tracks[0],parts:[{hits:[[2,0,.4]]}]}]}]) {
    const next={...draft,...change};
    const updated=previewModel(next,base);
    assert.deepEqual(updated,buildModel(next,base));
    assert.notEqual(updated.byId.get('a').events,base.byId.get('a').events);
  }
});

test('plugin notices keep the fast path and unreadable parts keep their diagnostics', () => {
  const arr={bpm:120,bars:2,sounds:{one:{file:'old'}},tracks:[
    {id:'a',sound:'one',parts:[{hits:[[1,0,1]]}],inserts:[{effect:'gain',params:{db:-2}}]},
    {id:'b',sound:'one',parts:[{hits:[null]}]},
  ]};
  const base=buildModel(arr);
  assert.equal(base.warnings.length,2);
  const draft=previewSounds(arr,[{id:'a',ref:'new'}]);
  const model=previewModel(draft,base);
  assert.deepEqual(model,buildModel(draft,base));
  assert.equal(model.byId.get('a').events,base.byId.get('a').events);
  assert.deepEqual(model.warnings,base.warnings);
});

test('personal stars persist their name in the shared library, without a browser alias', async t => {
  const {G,punti,log} = setup({selected:[]});
  const panel = catalogPanel(), ref = '../../suoni-miei/loops/test.wav';
  const old = globalThis.window;
  const labels = [];
  globalThis.window = { localStorage:{ getItem:()=>null, setItem:(key,v)=>labels.push(JSON.parse(v)) } };
  t.after(() => {
    view.unmount();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  punti[8] = {...punti[8], ref, name:'Luce', upload:true};
  const calls = [];
  store.services.api.renameSound = async (target, name, previous) => {
    calls.push([target,name,previous]);
    return punti[8] = {...punti[8], name};
  };
  view.mount({G,store,panel,opts:{}});
  await tick();
  panel.send('focus',{'data-ref':ref});
  panel.send('rename');
  panel.send('alias',{value:'Luce blu'},'input');
  panel.send('save-name');
  await tick();
  assert.deepEqual(calls,[[ref,'Luce blu','Luce']]);
  assert.ok(labels.every(names=>!(ref in names)));
  assert.match(panel.innerHTML,/Luce blu/);
  assert.equal(log.apply.length,0);
});
