import test from 'node:test';
import assert from 'node:assert/strict';
import { Momentary, monitor, reading, thresholds } from '../../../src/roccia_music/studio/web/js/livelli.js';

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

test('72 channels recover after a failed module, stalled reports and a processor error', async t=>{
  const previous = globalThis.AudioWorkletNode;
  t.after(()=>{if(previous) globalThis.AudioWorkletNode=previous; else delete globalThis.AudioWorkletNode;});
  let node, loads=0, connections=0;
  globalThis.AudioWorkletNode=class {
    constructor(ctx, name, options) {
      this.port={postMessage() {}};
      this.inputs=options.numberOfInputs;
      node=this;
    }
    disconnect() {}
  };
  const ctx={currentTime:0, audioWorklet:{async addModule(url){
    assert.ok(url.endsWith('/livelli.js'));
    if (++loads===1) throw Error('unavailable');
  }}};
  const outputs=Array.from({length:72},()=>({
    connect(){connections++;}, disconnect(){connections--;},
  }));
  const attach=async()=>{
    const tap=monitor(ctx,outputs);
    await new Promise(resolve=>setImmediate(resolve));
    return tap;
  };
  const failed=await attach();
  assert.ok(failed.stale);
  assert.equal(connections,0);
  const tap=await attach();
  assert.equal(node.inputs,72);
  assert.equal(connections,72);
  ctx.currentTime=.7;
  node.port.onmessage({data:new Float32Array(72).fill(-22)});
  ctx.currentTime=1.2;
  assert.equal(tap.values[71],-22);
  assert.equal(tap.stale,false);
  tap.setActive(false);
  ctx.currentTime=4;
  assert.equal(tap.stale,false);
  assert.equal(tap.values,null);
  assert.equal(connections,72);
  tap.setActive(true);
  assert.equal(tap.stale,false);
  ctx.currentTime=6;
  assert.ok(tap.stale);
  tap.close();
  assert.equal(connections,0);
  const next=await attach();
  assert.equal(loads,2);
  node.onprocessorerror();
  assert.ok(next.stale);
  assert.equal(connections,0);
});
