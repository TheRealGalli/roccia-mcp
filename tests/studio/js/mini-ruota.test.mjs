import test from 'node:test';
import assert from 'node:assert/strict';
import { ringSpan } from '../../../src/roccia_music/studio/web/js/mini-ruota.js';

test('la ruota include gli anelli saltati e toglie quelli lasciati tornando indietro', () => {
  const groups = [[0,1],[2],[3],[4]].map(rings => ({rings}));
  const tracks = ['kick','snare','bass','lead','fx'].map(id => ({id}));
  const span = (start,end) => [...ringSpan(groups,tracks,start,end)];
  assert.deepEqual(span(0,3), tracks.map(t=>t.id));
  assert.deepEqual(span(0,1), ['kick','snare','bass']);
  assert.deepEqual(span(0,0), ['kick','snare']);
  assert.deepEqual(span(3,0), span(0,3));
  assert.deepEqual(span(3,2), ['lead','fx']);
});
