import test from 'node:test';
import assert from 'node:assert/strict';
import { localEdit } from '../../../src/roccia_music/studio/web/js/forma-dsp.js';

function signal(channels, offset=0) {
  const length=48000;
  const pcm=Array.from({length:channels},(_,c)=>Float32Array.from({length},(_,i)=>.3*Math.sin(.07*i+c+offset)));
  return {length, numberOfChannels:channels, sampleRate:48000, getChannelData:c=>pcm[c],
    acquire(){
      // Simulate Web Audio taking the current channel data for a source.
      for (let c=0;c<channels;c++) {
        const old=pcm[c];
        pcm[c]=structuredClone(old,{transfer:[old.buffer]});
      }
    }};
}

test('repeated brush moves match fresh edits sample for sample, including after playback and source changes',()=>{
  const scratch=new WeakMap();
  const stereo=signal(2), original=signal(2), mono=signal(1,.8);
  const a=signal(2,1), b=signal(2,2);
  for (const [source,out,tool,at,radius,db] of [
    [stereo,a,'light',.2,.09,5], [mono,b,'width',.87,.15,4],
    [stereo,a,'body',.21,.02,-6], [mono,b,'width',.06,.08,3],
    [stereo,a,'volume',.99,.1,3], [stereo,a,'volume',.32,.04,0],
    [mono,a,'width',.33,.23,3], [stereo,b,'space',.3,.12,4],
  ]) {
    const params={tool,at,radius,db};
    const expected=localEdit(source,signal(2),params);
    localEdit(source,out,params,undefined,scratch);
    for (let c=0;c<2;c++) {
      assert.deepEqual(out.getChannelData(c),expected.getChannelData(c));
      assert.deepEqual(stereo.getChannelData(c),original.getChannelData(c));
    }
    source.acquire();
    out.acquire();
  }
});

test('a short stroke copies the entire take only once per gesture',()=>{
  const source=signal(1), out=signal(1);
  const data=out.getChannelData(0);
  let copied=0;
  data.set=(array,offset)=>{copied+=array.length; Float32Array.prototype.set.call(data,array,offset);};
  const scratch=new WeakMap();
  for(let i=0;i<20;i++) localEdit(source,out,{tool:'body',db:2,at:i/20,radius:.005},undefined,scratch);
  assert.ok(copied>=out.length && copied<=out.length+19*481);
  // External callers have no exclusive ownership. A fresh call restores
  // even a sample deliberately changed outside the previous region.
  delete data.set;
  data[500]=.99;
  localEdit(source,out,{tool:'body',db:0});
  assert.deepEqual(data,source.getChannelData(0));
});
