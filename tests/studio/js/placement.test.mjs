import test from 'node:test';
import assert from 'node:assert/strict';
import { automationAt, planSound, stemPlacements as playback } from '../../../src/roccia_music/studio/web/js/audio.js';
import { stemPlacements as edit } from '../../../src/roccia_music/studio/web/js/model-split.js';

test('silent trigger cuts previous sample without scheduling another voice', () => {
  const events = [{ t: 0, vel: 1, choke: true }, { t: .00000125, vel: 0 }];
  assert.deepEqual(planSound(events, {bufDur: 1}), []);
  events[1].t = .002;
  const hits = planSound(events, {bufDur: 1});
  assert.equal(hits.length, 1);
  assert.equal(hits[0].dur, .002);
  assert.equal(hits[0].i, 0);
});

test('native sample boundary, signed gain, simultaneous independent layers', () => {
  const events = [{t: 0, vel: 1, max_s: .49/48000}, {t: 0, vel: -.8, max_s: .51/48000}, {t: 0, vel: .7}];
  const hits = planSound(events, {bufDur: 1});
  assert.deepEqual(hits.map(h => [h.i, h.gain]), [[1, -.8], [2, .7]]);
});

test('editor and player skip invalid stem periods and keep other parts', () => {
  const valid = {from: 1, to: 2, length_bars: .25};
  for (const bad of [0, -1, 1e-12, NaN, true, '1', Infinity]) {
    const parts = [{from: 0, to: 1, length_bars: bad}, valid];
    const expected = [1, 1.25, 1.5, 1.75];
    assert.deepEqual(edit({bpm: 120}, {parts}, 1).map(p => p.start), expected);
    assert.deepEqual(playback(parts, 2, 1).map(p => p.bar), expected);
  }
  assert.deepEqual(playback([{bar:0,toBar:1,lengthBars:1e-12}], 2, 1), []);
});

test('unknown duration stays a single editor placement and known halves round to even', () => {
  const parts = [{from: 0, to: 5}];
  assert.equal(edit({bpm: 120}, {parts}).length, 1);
  assert.deepEqual(edit({bpm: 120}, {parts}, 5).map(p => p.start), [0, 2, 4]);
  assert.deepEqual(playback(parts, 2, 5).map(p => p.bar), [0, 2, 4]);
});

test('coincident control points at song zero match the native mixer in either written order', () => {
  for (const pair of [[-80, 0], [0, -80]]) {
    const pts = Object.freeze([[0, pair[0]], [0, pair[1]], [1, 0]].map(p => Object.freeze(p)));
    assert.deepEqual([-1, 0, .5, 1, 2].map(b => automationAt(pts, b)), [-80, 0, 0, 0, 0]);
  }
  assert.equal(automationAt([], 0), null);
  assert.equal(automationAt([[1, -6]], 0), -6);
});

test('both sides of a jump, including an interior extreme in a group of three', () => {
  for (const type of ['volume', 'pan', 'reverb']) {
    const pts = [[0, .5], [1, .6], [1, .1], [1, .8], [2, .4], [2, .2]];
    const actual = [-1, 0, .5, 1, 1.5, 2, 3].map(b => automationAt(pts, b, type));
    const expected = [.5, .5, .3, .8, .5, .4, .4];
    actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-12));
  }
});

test('filter steps retain author order, interpolate in log frequency, and hold each outer edge', () => {
  for (const type of ['lp', 'hp']) {
    const pts = [[0, 800], [0, 200], [1, 3200], [1, 100], [2, 400]];
    const expected = [800, 200, 800, 100, 200, 400, 400];
    [-1, 0, .5, 1, 1.5, 2, 3].forEach((b, i) => assert.ok(Math.abs(automationAt(pts, b, type) - expected[i]) < 1e-9));
  }
});
