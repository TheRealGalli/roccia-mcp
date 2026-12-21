import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyArrangement } from '../../../src/roccia_music/studio/web/js/api.js';
import { promptFor, parseReply } from '../../../src/roccia_music/studio/web/js/chat.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
const req = { id: 'r-1', testo: 'Una cassa dritta', contesto: {} };
const base = emptyArrangement({ title: 'test', bpm: 120 });
const reply = (change) => JSON.stringify({ id: req.id, risposta: 'Ok', modifiche: [change] });
const pattern = { traccia: 'kick', pattern16: 'x...x...x...x...' };
test('a vocal mix preserves the recorded stem and other tracks', () => {
  const v = { id: 'voce', bus: 'voce', stem: 'parts/v.wav', parts: [{ from: 0, to: 4 }] };
  const arr = { ...base, tracks: [...base.tracks, v] };
  const request = { ...req, contesto: { tracce: ['voce'], ambito: 'riga' } };
  assert.ok(!promptFor(request, arr).includes('parts/v.wav'));
  const { arrangement } = parseReply(reply({ traccia: 'voce', gain_db: -1, hp: 80, reverb: .07 }), request, arr);
  assert.equal(arrangement.tracks.at(-1).stem, v.stem);
  assert.equal(arrangement.tracks.at(-1).automation[0].points[0][1], 80);
  assert.deepEqual(arrangement.tracks.slice(0, -1), base.tracks);
  assert.throws(() => parseReply(reply({ traccia: 'voce', hp: 800, lp: 600 }), request, arr));
});
test('portable prompt omits source files and first draft only fills empty tracks', () => {
  const text = promptFor(req, base);
  assert.ok(text.includes(req.id) && !text.includes('starter:'));
  const { arrangement } = parseReply(reply(pattern), req, base);
  assert.equal(buildModel(arrangement).byId.get('kick').events.length, 32);
  assert.equal(base.tracks[0].parts.length, 0);
  assert.throws(() => parseReply(reply(pattern), req, arrangement));
});
test('a chat reply changes one hit without changing the source or other instruments', () => {
  const { arrangement } = parseReply(reply(pattern), req, base);
  const sel = { ...req, contesto: { tracce: ['kick'], ambito: 'colpo', colpi: [{ traccia: 'kick', battuta: 0, passo: 4 }] } };
  const out = parseReply(reply({ traccia:'kick', gain_db: -4, lp: 800 }), sel, arrangement);
  const m = buildModel(out.arrangement);
  assert.equal(m.byId.get('kick').events.length, 31);
  assert.equal(m.byId.get('kick-2').events.length, 1);
  assert.equal(out.arrangement.tracks[1].gain_db, -4);
  assert.equal(arrangement.tracks.length, 4);
  assert.throws(() => parseReply(reply({ traccia: 'hat', gain_db: 2 }), sel, arrangement));
});
test('mismatched and unsupported replies cannot change files, sample paths or out-of-range controls', () => {
  for (const change of [{ pan: -99 }, { gain_db: '5' }, { file: 'a.wav' }, { pattern16: 'xx' }, { lp: null }])
    assert.throws(() => parseReply(reply({ traccia:'kick', ...change }), req, base));
  assert.throws(() => parseReply(reply(pattern), { ...req, id: 'wrong' }, base));
});
