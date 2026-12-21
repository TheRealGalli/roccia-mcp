import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointAt, shapePoint } from '../../../src/roccia_music/studio/web/js/nuvola.js';

test('Punto edits only the chosen interval, without accumulating gain', () => {
  for (const n of [1, 2]) {
    const buffer = scale => {
      const channels = Array.from({length: n}, (_, c) => new Float32Array(101).fill(scale * (c ? -1 : 1)));
      return { length: 101, numberOfChannels: n, getChannelData: c => channels[c] };
    };
    const source = buffer(.25), draft = buffer(0);
    const apply = db => shapePoint(source, draft, { at: .5, radius: .1, db });
    apply(6);
    for (let c = 0; c < n; c++) {
      const data = draft.getChannelData(c);
      const frozen = data.slice();
      apply(6);
      assert.deepEqual(data, frozen);
      assert.ok(Math.abs(data[50]) > .49);
      assert.deepEqual(data.slice(0,40), source.getChannelData(c).slice(0,40));
      assert.deepEqual(data.slice(61), source.getChannelData(c).slice(61));
    }
    apply(0);
    for (let c = 0; c < n; c++) assert.deepEqual(draft.getChannelData(c), source.getChannelData(c));
  }
});

test('Punto follows the non-linear time axis of the visible waveform', () => {
  const rings = [.1,.2,.9].map(u => ({u}));
  const L = { x0:0, x1:1000, cx:500 };
  assert.equal(pointAt(rings,L,0,0),0);
  assert.equal(pointAt(rings,L,0,1000),1);
  assert.ok(Math.abs(pointAt(rings,L,1,500 + 65 - 264) - .5) < 1e-8);
});
