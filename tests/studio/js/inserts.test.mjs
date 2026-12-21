import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, diffModels } from '../../../src/roccia_music/studio/web/js/model.js';
import { setVoiceTake } from '../../../src/roccia_music/studio/web/js/linee-voce.js';

test('Studio compares insert-only changes and retains the chain across takes', () => {
  const parts = [{ from: 0, to: 2 }];
  const a = { bpm: 96, bars: 2, tracks: [{ id: 'voce', bus: 'voce', stem: 'parts/a.wav', parts }] };
  const b = structuredClone(a);
  b.tracks[0].inserts = [{ effect: 'deess' }];
  const model = buildModel(b);
  assert.deepEqual(diffModels(buildModel(a), model).tracks.voce.params, ['inserts']);
  assert.ok(model.warnings.some(w => w.includes('render')));
  const other = setVoiceTake(b, 'voce', 0, { stem: 'parts/b.wav', parts });
  assert.deepEqual(other.tracks[0].inserts, b.tracks[0].inserts);
  assert.equal(other.tracks[0].stem, 'parts/b.wav');
});
