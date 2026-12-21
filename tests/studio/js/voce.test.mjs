import test from 'node:test';
import assert from 'node:assert/strict';
import { melodiaVoce, sungNote } from '../../../src/roccia_music/studio/web/js/voce.js';

test('Voce: silenzio, note tenute e cambio di altezza sulla seconda battuta dello stem', async () => {
  const rate = 44100;
  const samples = Float32Array.from({ length: 4 * rate }, (_, i) =>
    i < 2 * rate ? 0 : 0.3 * Math.sin(2 * Math.PI * i * (i < 3 * rate ? 220 : 440) / rate));
  assert.equal(sungNote(samples, rate, rate), null);
  const t = { kind: 'stem', id: 'voce', ref: 'voce.wav', parts: [{ from: 4, to: 6 }] };
  const model = { bars: 8, arr: { tracks: [t], bpm: 120 }, stepS: 0.125, byId: new Map([[t.id, t]]) };
  const notes = await melodiaVoce({
    state: { model, selection: { tracks: [t.id], bars: [5, 6] }, project: { p: 'brano' } },
    services: { audio: { sample: async () => ({ getChannelData: () => samples, sampleRate: rate, duration: 4 }) } },
  });
  assert.equal(notes.length, 16);
  assert.equal(notes[0], 57);
  assert.equal(notes[8], 69);
  assert.equal(notes.filter(Number.isInteger).length, 2);
});
