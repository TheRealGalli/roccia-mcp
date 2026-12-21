// Tests for web/js/model-split.js (piece E, round 2): node --test tests/studio/js/
import test from 'node:test';
import assert from 'node:assert/strict';

const M = await import('../../../src/roccia_music/studio/web/js/model-split.js');
const { buildModel } = await import('../../../src/roccia_music/studio/web/js/model.js');

const TRACK_KEYS = new Set(['id', 'bus', 'sound', 'stem', 'gain_db', 'pan', 'note', 'choke', 'max_s', 'align_end', 'parts',
  'automation', 'mute', 'main', 'tuning', 'role']);
const PART_KEYS = new Set(['from', 'to', 'pattern16', 'last', 'vel', 'note', 'gain_db', 'choke', 'max_s', 'align_end', 'hits',
  'length_bars']);

function song() {
  return {
    schema: 'roccia.arrangement/1', bpm: 120, bars: 16,
    sounds: {
      kick: { file: 'pack:x/kick/k1.wav', root_midi: 36, role: 'kick' },
      hat: { file: 'pack:x/hat/h1.wav' },
    },
    sidechain: [{ from: ['kick'], to: ['music'], db: -6 }],
    tracks: [
      {
        id: 'kick', bus: 'drums', sound: 'kick', gain_db: -2, pan: 0.1, max_s: 0.4,
        automation: [{ type: 'lp', points: [[0, 8000]] }],
        parts: [
          { from: 0, to: 4, pattern16: ['x...o...x...g...'], last: 'x.x.x.x.x.x.x.x.', gain_db: -1 },
          { hits: [[4, 0, 1, 38], [4, 8, 0.5]], vel: 0.9 },
        ],
      },
      { id: 'hat', bus: 'drums', sound: 'hat', parts: [{ from: 0, to: 8, pattern16: 'x.x.x.x.x.x.x.x.' }] },
      { id: 'lead', bus: 'music', stem: 'parts/lead.wav', gain_db: -3, parts: [{ from: 0, to: 16, length_bars: 4 }] },
      { id: 'pad', bus: 'music', stem: 'parts/pad.wav', parts: [{ from: 2, to: 6 }] },
    ],
  };
}

/** The same checks /api/valida makes on what these functions touch: known keys, one source, parts in range. */
function shapeErrors(a) {
  const E = [];
  const ids = new Set();
  for (const t of a.tracks) {
    if (ids.has(t.id)) E.push(`id doppio ${t.id}`);
    ids.add(t.id);
    for (const k of Object.keys(t)) if (!TRACK_KEYS.has(k)) E.push(`${t.id}: chiave ${k}`);
    if (('sound' in t) === ('stem' in t)) E.push(`${t.id}: sound o stem`);
    if ('sound' in t && !a.sounds[t.sound]) E.push(`${t.id}: suono ${t.sound} mancante`);
    for (const p of t.parts) {
      for (const k of Object.keys(p)) if (!PART_KEYS.has(k)) E.push(`${t.id}: parte con ${k}`);
      if ('hits' in p) continue;
      if (!(p.to > p.from) || p.from < 0 || p.to > a.bars + 2) E.push(`${t.id}: parte ${p.from}..${p.to}`);
      if ('sound' in t && !p.pattern16) E.push(`${t.id}: parte senza pattern16`);
    }
    for (const au of t.automation || []) {
      if (au.type === 'volume' && au.points.some(([, v]) => v < -80 || v > 12)) E.push(`${t.id}: volume fuori scala`);
    }
  }
  for (const sc of a.sidechain || []) for (const s of sc.from) if (!ids.has(s)) E.push(`sidechain da ${s}`);
  return E;
}

/** Every event of a sound track as "time|vel|note|max_s" (what is heard). */
function heard(a, ids) {
  const m = buildModel(a);
  const out = [];
  for (const id of ids) {
    const tr = m.byId.get(id);
    if (!tr) continue;
    for (const e of tr.events) out.push(`${e.t.toFixed(4)}|${e.vel.toFixed(4)}|${e.note}|${e.max_s}`);
  }
  return out.sort();
}

test('splitHits: the chosen hits move to kick-2, everything sounds as before', () => {
  const a = song();
  const b = M.splitHits(a, 'kick', [{ bar: 0, step: 4 }, { bar: 3, step: 2 }, { bar: 4, step: 0 }]);
  assert.deepEqual(a, song(), 'input untouched');
  assert.deepEqual(shapeErrors(b), []);
  const k2 = b.tracks[1];
  assert.equal(k2.id, 'kick-2');
  assert.equal(k2.bus, 'drums');
  assert.equal(k2.sound, 'kick-2');
  assert.deepEqual(b.sounds['kick-2'], a.sounds.kick);
  assert.notEqual(b.sounds['kick-2'], b.sounds.kick);
  assert.equal(k2.gain_db, -2);
  assert.equal(k2.max_s, 0.4);
  assert.deepEqual(k2.automation, a.tracks[0].automation);
  assert.ok(!('main' in k2));
  // the pattern part became hits (its gain kept), the moved hits keep their own part settings
  assert.deepEqual(k2.parts, [
    { gain_db: -1, hits: [[0, 4, 0.78], [3, 2, 1]] },
    { vel: 0.9, hits: [[4, 0, 1, 38]] },
  ]);
  const left = b.tracks[0].parts;
  assert.ok(left.every((p) => 'hits' in p));
  assert.equal(left[0].hits.length, 3 * 4 + 8 - 2);
  assert.deepEqual(left[1].hits, [[4, 8, 0.5]]);
  assert.deepEqual(heard(b, ['kick', 'kick-2']), heard(a, ['kick']), 'same events, same velocities and notes');
  assert.deepEqual(b.sidechain[0].from, ['kick', 'kick-2'], 'the new track ducks the bus like the old one');
});

test('splitHits: first free name, [bar, step] pairs, untouched parts stay patterns', () => {
  const a = song();
  a.tracks.push({ id: 'kick-2', bus: 'drums', sound: 'hat', parts: [] });
  const b = M.splitHits(a, 'kick', [[4, 8]]);
  assert.equal(M.splitTrackId(a, 'kick'), 'kick-3');
  const k3 = b.tracks.find((t) => t.id === 'kick-3');
  assert.deepEqual(k3.parts, [{ vel: 0.9, hits: [[4, 8, 0.5]] }]);
  assert.deepEqual(b.tracks[0].parts[0], a.tracks[0].parts[0], 'the pattern part is not converted');
  assert.equal(b.sounds['kick-3'].file, a.sounds.kick.file);
  // a split of every hit of a part removes it; nothing matched → same arrangement
  const c = M.splitHits(a, 'kick', [[4, 0], [4, 8]]);
  assert.equal(c.tracks[0].parts.length, 1);
  assert.deepEqual(M.splitHits(a, 'kick', [[9, 9]]), a);
  assert.throws(() => M.splitHits(a, 'lead', [[0, 0]]), /stem/);
  assert.throws(() => M.splitHits(a, 'nessuna', [[0, 0]]), /non trovata/);
});

test('pyRound rounds halves to even, like the engine', () => {
  assert.equal(M.pyRound(2.5), 2);
  assert.equal(M.pyRound(3.5), 4);
  assert.equal(M.pyRound(2.4), 2);
  assert.equal(M.pyRound(0.5), 0);
});

test('stemSourceRange: seconds inside one loop, pieces across a restart', () => {
  const a = song(); // 120 bpm: 2 s a bar; lead loops every 4 bars from 0
  assert.deepEqual(M.stemSourceRange(a, 'lead', 5, 7), { inizio_s: 2, fine_s: 6, da: 5, a: 7 });
  assert.deepEqual(M.stemSourceRange(a, 'lead', 8, 12), { inizio_s: 0, fine_s: 8, da: 8, a: 12 });
  const r = M.stemSourceRange(a, 'lead', 6, 10);
  assert.ok(Array.isArray(r));
  assert.deepEqual(r.map((p) => [p.da, p.a, p.inizio_s, p.fine_s]), [[6, 8, 4, 8], [8, 10, 0, 4]]);
  // pad has no length_bars: the file length decides (5 s = 2.5 bars → round half to even = 2)
  const q = M.stemSourceRange(a, 'pad', 3, 5, 5);
  assert.deepEqual(q.map((p) => [p.da, p.a, p.inizio_s, p.fine_s]), [[3, 4, 2, 4], [4, 5, 0, 2]]);
  // without the length it is one long placement; a file shorter than its loop stops at its end
  assert.deepEqual(M.stemSourceRange(a, 'pad', 3, 5), { inizio_s: 2, fine_s: 6, da: 3, a: 5 });
  assert.deepEqual(M.stemSourceRange(a, 'lead', 1, 3, 3), { inizio_s: 2, fine_s: 3, da: 1, a: 3 });
  assert.equal(M.stemSourceRange(a, 'pad', 8, 10), null, 'nothing plays there');
  assert.deepEqual(M.stemSourceRange(a, 'pad', 0, 3), { inizio_s: 0, fine_s: 2, da: 2, a: 3 }, 'silent bars left out');
});

test('stemBakePlan: one rule for every range', () => {
  const a = song();
  const s = M.stemBakePlan(a, 'lead', 5, 7);
  assert.deepEqual(s, { taglio: { inizio_s: 2, fine_s: 6 }, da: 5, a: 7, lengthBars: 2, modo: 'sezione' });
  const l = M.stemBakePlan(a, 'lead', 4, 14);
  assert.deepEqual(l, { taglio: { inizio_s: 0, fine_s: 8 }, da: 4, a: 14, lengthBars: 4, modo: 'loop' });
  const r = M.stemBakePlan(a, 'lead', 6, 10);
  assert.deepEqual(r, { taglio: { inizio_s: 4, fine_s: 8 }, da: 6, a: 8, lengthBars: 2, modo: 'ridotto' });
  assert.equal(M.stemBakePlan(a, 'pad', 8, 10), null);
});

test('splitStemRange on a loop boundary: the parts are cut, the bake plays only there', () => {
  const a = song();
  const b = M.splitStemRange(a, 'lead', 4, 8, 'parts/lead-eco.wav');
  assert.deepEqual(a, song(), 'input untouched');
  assert.deepEqual(shapeErrors(b), []);
  const lead = b.tracks.find((t) => t.id === 'lead');
  assert.deepEqual(lead.parts, [{ from: 0, to: 4, length_bars: 4 }, { from: 8, to: 16, length_bars: 4 }]);
  assert.ok(!lead.automation, 'no dip needed');
  const fx = b.tracks[b.tracks.indexOf(lead) + 1];
  assert.equal(fx.id, 'lead-fx-1');
  assert.equal(fx.stem, 'parts/lead-eco.wav');
  assert.equal(fx.bus, 'music');
  assert.equal(fx.gain_db, -3);
  assert.deepEqual(fx.parts, [{ from: 4, to: 8, length_bars: 4 }]);
  // a second section gets the next name; a loop bake repeats every lengthBars
  const c = M.splitStemRange(b, 'lead', 8, 16, 'parts/lead-radio.wav', 4);
  assert.equal(c.tracks.find((t) => t.stem === 'parts/lead-radio.wav').id, 'lead-fx-2');
  assert.deepEqual(c.tracks.find((t) => t.id === 'lead-fx-2').parts, [{ from: 8, to: 16, length_bars: 4 }]);
  assert.deepEqual(c.tracks.find((t) => t.id === 'lead').parts, [{ from: 0, to: 4, length_bars: 4 }]);
});

test('splitStemRange mid-loop: the left side is cut, the right keeps its phase with a volume dip', () => {
  const a = song();
  a.tracks[2].automation = [{ type: 'volume', points: [[0, -6], [16, 0]] }];
  const b = M.splitStemRange(a, 'lead', 5, 7, 'parts/lead-x.wav', 2);
  assert.deepEqual(shapeErrors(b), []);
  const lead = b.tracks.find((t) => t.id === 'lead');
  assert.deepEqual(lead.parts, [{ from: 0, to: 16, length_bars: 4 }], 'kept whole: a part at bar 7 would restart the file');
  const vol = lead.automation.find((x) => x.type === 'volume').points;
  assert.deepEqual(vol, [[0, -6], [4.99, -4.12875], [5, -80], [6.99, -80], [7, -3.375], [16, 0]]);
  const fx = b.tracks.find((t) => t.id === 'lead-fx-1');
  assert.deepEqual(fx.automation, a.tracks[2].automation, 'the bake keeps the old curve');
  assert.deepEqual(fx.parts, [{ from: 5, to: 7, length_bars: 2 }]);
  // a range ending where the part ends cuts it on the right too
  const c = M.splitStemRange(song(), 'pad', 4, 6, 'parts/pad-x.wav', 2, { stemS: 8 });
  assert.deepEqual(c.tracks.find((t) => t.id === 'pad').parts, [{ from: 2, to: 4 }]);
  assert.ok(!c.tracks.find((t) => t.id === 'pad').automation);
  assert.throws(() => M.splitStemRange(a, 'kick', 0, 2, 'x.wav'), /stem/);
  assert.throws(() => M.splitStemRange(a, 'lead', 3, 3, 'x.wav'), /vuoto/);
});

test('volumeDip on a track without volume automation, and the tail of a bake', () => {
  assert.deepEqual(M.volumeDip(null, 0, 2), [{ type: 'volume', points: [[0, -80], [1.99, -80], [2, 0]] }]);
  assert.equal(M.curveAt([[0, 0], [4, -8]], 1), -2);
  assert.equal(M.curveAt([[2, -3]], 0), -3);
  const a = song();
  assert.deepEqual(M.fxPart(a, 4, 8, 4, 2), { from: 4, to: 10, length_bars: 6 }, 'rings 2 bars past the section');
  assert.deepEqual(M.fxPart(a, 12, 16, 4, 3), { from: 12, to: 16, length_bars: 4 }, 'not past the song end');
  assert.deepEqual(M.fxPart(a, 4, 12, 4, 2), { from: 4, to: 12, length_bars: 4 }, 'a loop has no tail');
});

test('replaceStemSection and undoSplit', () => {
  const a = song();
  const b = M.splitStemRange(a, 'lead', 4, 8, 'parts/a.wav');
  const c = M.replaceStemSection(b, 'lead-fx-1', 'parts/b.wav', 4, 8, 4, 1);
  assert.equal(c.tracks.find((t) => t.id === 'lead-fx-1').stem, 'parts/b.wav');
  assert.deepEqual(c.tracks.find((t) => t.id === 'lead-fx-1').parts, [{ from: 4, to: 9, length_bars: 5 }]);
  const back = M.undoSplit(c, a.tracks[2], null, 'lead-fx-1');
  assert.deepEqual(back, a);
  const h = M.splitHits(a, 'kick', [[0, 0]]);
  assert.deepEqual(M.undoSplit(h, a.tracks[0], a.sounds.kick, 'kick-2'), a);
});
