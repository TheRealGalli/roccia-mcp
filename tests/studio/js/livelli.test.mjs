import test from 'node:test';
import assert from 'node:assert/strict';
import { Momentary, reading, thresholds } from '../../../src/roccia_music/studio/web/js/livelli.js';

for (const rate of [44100,48000]) {
  test('LUFS-M per traccia a '+rate+' Hz, anche a cavallo dei blocchi audio', () => {
    const m = new Momentary(rate, 4);
    let frame;
    let reports = 0;
    for (let n=0; n<rate; n+=128) {
      const x = Float32Array.from({ length: Math.min(128,rate-n) }, (_,i) => Math.sin(2*Math.PI*1000*(n+i)/rate));
      const y = x.map(s => -.1*s);
      const next = m.push([[x],[x,x],[y],[]],x.length);
      if (next) { frame=next; reports++; }
    }
    assert.equal(reports,10);
    assert.ok(Math.abs(frame[0]+3.0)<.03, String(frame));
    assert.ok(Math.abs(frame[1])<.03);
    assert.ok(Math.abs(frame[0]-frame[2]-20)<.001);
    assert.equal(frame[3], -Infinity);
    const silent = () => m.push([[],[],[],[]],rate/10);
    assert.ok(Math.abs(silent()[0] - frame[0] - 10*Math.log10(.75)) < .03);
    silent();
    assert.ok(Math.abs(silent()[0] - frame[0] - 10*Math.log10(.25)) < .03);
    silent();
    assert.equal(reading(silent()[0]), '−∞');
  });
}
test('Valori mancanti, silenzio e scala dei dieci punti sono distinti', () => {
  assert.equal(reading(undefined),'—');
  assert.equal(reading(-Infinity),'−∞');
  assert.equal(reading(-14.31),'−14,3');
  assert.equal(thresholds.length,10);
  assert.deepEqual([...thresholds].sort((a,b)=>a-b),thresholds);
});
