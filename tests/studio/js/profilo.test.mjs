import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileOf } from '../../../src/roccia_music/studio/web/js/profilo.js';

function audio(sampleRate, ...channels) {
  return { sampleRate, numberOfChannels: channels.length, getChannelData: ch => channels[ch] };
}

function tones(sr) {
  return Float32Array.from({ length: sr }, (_, i) =>
    Math.sin(2 * Math.PI * (i < sr / 2 ? 110 : 6400) * i / sr));
}

test('PCM geometry preserves rests, attacks and timbre across gain, polarity and sample rates', () => {
  const pcm = tones(48000);
  const a = profileOf(audio(48000, pcm));
  const b = profileOf(audio(48000, pcm.map(x => x / 8), pcm.map(x => -x / 8)));
  const c = profileOf(audio(44100, tones(44100)));
  assert.equal(a.length, 128);
  for (const [i, ring] of a.entries()) {
    assert.ok(ring.u > (a[i - 1]?.u ?? 0));
    for (const [k, v] of Object.entries(ring)) {
      assert.ok(v >= 0 && v <= 1, k);
      assert.ok(Math.abs(v - b[i][k]) < 1e-6, k);
    }
    assert.ok(Math.abs(ring.light - c[i].light) < .02);
  }
  assert.ok(a[90].light > a[20].light + .5);
  assert.ok(a[64].flux > .6 && a[90].flux < .03);
  assert.ok(a[90].zcr > a[20].zcr && a[90].timbre > a[20].timbre);
  const data = new Float32Array(128 * 48);
  const silent = profileOf(audio(48000, data));
  assert.ok(silent.every(r => !r.radius && !r.strength && !r.light && !r.flux));
  data[0] = 1;
  data.fill(.1, 48 * 40, 48 * 60);
  data.fill(.01, 48 * 60, 48 * 90);
  const rings = profileOf(audio(48000, data));
  assert.ok(rings[0].radius > rings[50].radius && rings[50].radius > rings[80].radius);
  assert.ok(rings.slice(1, 40).every(r => r.radius === 0 && r.strength === 0));
  assert.ok(rings.slice(90).every(r => r.radius === 0));
});

test('long stems use bounded contiguous probes and a buffer cache', () => {
  const length = 48000 * 600;
  let reads = 0;
  const pcm = new Proxy({}, { get: (_, i) => {
    if (i === 'length') return length;
    assert.ok(++reads < 100000);
    return +i === 0 || +i === length - 1 ? 1 : 0;
  } });
  const buf = audio(48000, pcm);
  const rings = profileOf(buf);
  const before = reads;
  assert.ok(rings[0].radius && rings[127].radius);
  assert.equal(profileOf(buf), rings);
  assert.equal(reads, before);
});
