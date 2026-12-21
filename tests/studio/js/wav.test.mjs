// node --test tests/studio/js/ — wav.js (D): WAV encode/parse round trip, loudness per step, the raw recording and
// the take slicing used by REGISTRA.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  encodeWav, encodeRecording, parseWav, stepPower, stemPower, powerToLevel, ampToDb, RawRecording, takeLayout, chooseChannels, fitLength,
} from '../../../src/roccia_music/studio/web/js/wav.js';

function sine(n, sr, hz, amp = 0.5, phase = 0) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin(phase + (2 * Math.PI * hz * i) / sr);
  return x;
}

function header(buf) {
  const v = new DataView(buf);
  const tag = (o) => String.fromCharCode(...new Uint8Array(buf, o, 4));
  return { v, tag };
}

test('encodeWav 24-bit: header fields and samples survive the round trip', () => {
  const sr = 48000;
  const l = sine(4800, sr, 440, 0.8);
  const r = sine(4800, sr, 220, -0.6);
  l[0] = 1.5;      // clipped to +1
  r[0] = -2;       // clipped to −1
  const buf = encodeWav([l, r], sr, 24);
  const { v, tag } = header(buf);
  assert.equal(tag(0), 'RIFF');
  assert.equal(v.getUint32(4, true), buf.byteLength - 8);
  assert.equal(tag(8), 'WAVE');
  assert.equal(tag(12), 'fmt ');
  assert.equal(v.getUint16(20, true), 1);            // PCM
  assert.equal(v.getUint16(22, true), 2);            // channels
  assert.equal(v.getUint32(24, true), sr);
  assert.equal(v.getUint32(28, true), sr * 6);       // byte rate
  assert.equal(v.getUint16(32, true), 6);            // block align
  assert.equal(v.getUint16(34, true), 24);
  assert.equal(tag(36), 'data');
  assert.equal(v.getUint32(40, true), 4800 * 6);
  assert.equal(buf.byteLength, 44 + 4800 * 6);

  const w = parseWav(buf);
  assert.equal(w.sampleRate, sr);
  assert.equal(w.bitDepth, 24);
  assert.equal(w.channels.length, 2);
  assert.equal(w.channels[0].length, 4800);
  assert.ok(Math.abs(w.channels[0][0] - 1) < 1e-6);
  assert.equal(w.channels[1][0], -1);
  let err = 0;
  for (let i = 1; i < 4800; i++) {
    err = Math.max(err, Math.abs(w.channels[0][i] - l[i]), Math.abs(w.channels[1][i] - r[i]));
  }
  assert.ok(err < 2 / 0x800000, `24-bit error ${err}`);
});

test('encodeWav 16-bit and mono', () => {
  const x = sine(1000, 44100, 1000, 0.9);
  const buf = encodeWav([x], 44100, 16);
  assert.equal(buf.byteLength, 44 + 2000);
  const w = parseWav(buf);
  assert.equal(w.bitDepth, 16);
  assert.equal(w.channels.length, 1);
  let err = 0;
  for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(w.channels[0][i] - x[i]));
  assert.ok(err < 2 / 0x8000, `16-bit error ${err}`);
});

test('encodeWav float32 uses format 3 with a fact chunk and keeps values beyond ±1', () => {
  const x = new Float32Array([0, 0.25, -0.5, 1.5, -3, 1e-7]);
  const buf = encodeWav([x, x], 48000, 32);
  const { v, tag } = header(buf);
  assert.equal(v.getUint32(16, true), 18);           // fmt size with cbSize
  assert.equal(v.getUint16(20, true), 3);            // IEEE float
  assert.equal(tag(38), 'fact');
  assert.equal(v.getUint32(46, true), x.length);     // frames
  assert.equal(tag(50), 'data');
  const w = parseWav(buf);
  assert.equal(w.format, 3);
  assert.deepEqual([...w.channels[1]], [...x]);
});

test('recorded WAV matches the old PCM24 bytes including pre-roll, gaps, final padding and input choice', async () => {
  const sr = 44100, frames = 100001, filled = 89337;
  const x = sine(46000, sr, 781, 1.2), y = sine(46000, sr, 896, .8);
  const zero = new Float32Array(x.length);
  for (const [first, second, autoChannels] of [
    [[x], [y], false], [[x,zero], [x,zero], false], [[x,x], [y,y], true],
    [[zero,x], [zero,y], true], [[x,zero], [zero,y], true], [[x], [x,y], true],
  ]) {
    const raw = new RawRecording();
    raw.push(0, first);
    raw.push(47012, second);
    const all = fitLength(raw.slice(109, filled), frames);
    const expected = encodeWav(autoChannels ? chooseChannels(all) : all, sr);
    const actual = await encodeRecording(raw, 109, frames, sr, { filled, autoChannels });
    assert.deepEqual(actual, expected);
  }
});

test('large saves use bounded scratch PCM, visit each frame once and yield before continuing', async () => {
  const raw = new RawRecording();
  const length = 400001;
  const sizes = [];
  raw.channels = 2;
  raw.slice = (_, n) => {
    sizes.push(n);
    return [new Float32Array(n), new Float32Array(n)];
  };
  const saving = encodeRecording(raw, 0, length, 48000);
  assert.equal(sizes.length, 1, 'main thread gets control before reading the rest');
  const result = await saving;
  assert.equal(result.byteLength, 44 + 6 * length);
  assert.equal(sizes.reduce((a,b) => a+b, 0), length);
  assert.ok(Math.max(...sizes) * 2 * 4 <= 256 * 1024);
  sizes.length = 0;
  let stop = false;
  const cancelled = encodeRecording(raw, 0, length, 48000, { autoChannels:true, cancelled: () => stop });
  stop = true;
  assert.equal(await cancelled, null);
  assert.equal(sizes.length, 1, 'stop interrupts even the channel detection pass');
});

test('encodeWav refuses what it cannot write', () => {
  assert.throws(() => encodeWav([], 48000));
  assert.throws(() => encodeWav([new Float32Array(4)], 48000, 8));
});

test('stepPower and powerToLevel: −48..0 dB → 0..1', () => {
  const sr = 1000;
  const x = new Float32Array(1000);
  x.fill(0.1, 0, 500);                               // −20 dBFS RMS for the first half
  const p = stepPower([x], sr, 0.25);
  assert.equal(p.length, 4);
  assert.ok(Math.abs(p[0] - 0.01) < 1e-9 && Math.abs(p[1] - 0.01) < 1e-9);
  assert.equal(p[2], 0);
  assert.ok(Math.abs(powerToLevel(p[0]) - 28 / 48) < 1e-6);
  assert.equal(powerToLevel(0), 0);
  assert.equal(powerToLevel(1), 1);
  assert.equal(powerToLevel(1e-6), 0);               // −60 dB: below the floor
  assert.equal(ampToDb(0), -Infinity);
  assert.ok(Math.abs(ampToDb(0.5) + 6.0206) < 1e-3);
  const q = stepPower([x], sr, 0.25, { start: 250, steps: 6 });
  assert.equal(q.length, 6);
  assert.ok(Math.abs(q[0] - 0.01) < 1e-9);
  assert.equal(q[1], 0);
  assert.equal(q[5], 0);                             // past the end
});

test('RawRecording: slices across chunks, silence where nothing arrived', () => {
  const rec = new RawRecording();
  const ch = (start, n) => Float32Array.from({ length: n }, (_, i) => start + i);
  rec.push(100, [ch(100, 50), ch(1100, 50)]);
  rec.push(150, [ch(150, 50), ch(1150, 50)]);
  rec.push(260, [ch(260, 40), ch(1260, 40)]);       // a gap 200..259
  rec.push(120, [ch(0, 10), ch(0, 10)]);            // out of order: ignored
  assert.equal(rec.firstFrame, 100);
  assert.equal(rec.endFrame, 300);
  const s = rec.slice(140, 140);
  assert.equal(s.length, 2);
  assert.equal(s[0].length, 140);
  assert.equal(s[0][0], 140);
  assert.equal(s[0][59], 199);
  assert.equal(s[0][60], 0);                         // gap
  assert.equal(s[0][119], 0);
  assert.equal(s[0][120], 260);
  assert.equal(s[1][120], 1260);
  assert.equal(s[0][139], 279);
  const before = rec.slice(80, 30);
  assert.equal(before[0][19], 0);
  assert.equal(before[0][20], 100);
  rec.dropBefore(200);
  assert.equal(rec.firstFrame, 260);
});

test('RawRecording: a mono input slices into its one channel; meter per absolute step', () => {
  const rec = new RawRecording({ meter: { startFrame: 10, stepFrames: 4 } });
  rec.push(0, [new Float32Array(30).fill(0.5)]);
  assert.equal(rec.channels, 1);
  assert.equal(rec.slice(0, 5).length, 1);
  assert.ok(Math.abs(rec.stepPowerAt(0) - 0.25) < 1e-9);
  assert.ok(Math.abs(rec.stepPowerAt(4) - 0.25) < 1e-9);   // frames 26..29
  assert.equal(rec.stepPowerAt(5), 0);
  assert.equal(rec.stepPowerAt(-1), 0);
});

test('takeLayout: every pass is a take of exactly the window; a last partial one only when stopped', () => {
  assert.deepEqual(takeLayout(1000, 400, 900), []);
  assert.deepEqual(takeLayout(1000, 400, 2300).map((t) => [t.index, t.start, t.filled]), [[0, 1000, 400], [1, 1400, 400], [2, 1800, 400]]);
  assert.deepEqual(takeLayout(1000, 400, 2300, { final: true }).map((t) => [t.index, t.filled]), [[0, 400], [1, 400], [2, 400], [3, 100]]);
  assert.equal(takeLayout(1000, 400, 2250, { final: true }).length, 3);   // 50 frames < 25 %: dropped
});

test('chooseChannels: one-sided interface input and dual mono become mono', () => {
  const v = sine(2000, 48000, 300, 0.5);
  const silent = new Float32Array(2000);
  assert.equal(chooseChannels([v, silent]).length, 1);
  assert.equal(chooseChannels([v, silent])[0], v);
  assert.equal(chooseChannels([silent, v])[0], v);
  assert.equal(chooseChannels([v, Float32Array.from(v)]).length, 1);
  const w = sine(2000, 48000, 450, 0.5);
  assert.equal(chooseChannels([v, w]).length, 2);
  assert.equal(chooseChannels([v]).length, 1);
});

test('fitLength pads with silence or cuts', () => {
  const [a, b] = fitLength([new Float32Array([1, 2, 3]), new Float32Array([1, 2, 3, 4, 5])], 4);
  assert.deepEqual([...a], [1, 2, 3, 0]);
  assert.deepEqual([...b], [1, 2, 3, 4]);
});

test('chunked stereo stem drawing matches every step including fractional boundaries and a short tail', () => {
  const sampleRate = 44100, length = 813217;
  const channels = [sine(length, sampleRate, 50), sine(length, sampleRate, 2100, .8)];
  channels[1][length-1] = -1;
  for (const step of [60 / 97 / 4, .15625, .125]) {
    const expected = stepPower(channels, sampleRate, step);
    const scan = stemPower({
      sampleRate, length, numberOfChannels: 2,
      copyFromChannel(to, ch, start) {
        assert.ok(to.length <= Math.ceil(sampleRate * step));
        to.set(channels[ch].subarray(start, start + to.length));
      }
    }, step);
    let result, yields = 0;
    while (!(result = scan.next()).done) yields++;
    assert.ok(yields >= 8);
    assert.deepEqual(result.value, expected);
  }
});
